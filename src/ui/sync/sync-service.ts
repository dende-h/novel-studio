import type { DailyActivity } from '@/core/activity'
import { StagingSchema } from '@/core/game'
import { IdeaNoteSchema } from '@/core/idea'
import { PlotSchema } from '@/core/plot'
import { ProfileRepository, ProfileSchema } from '@/core/profile'
import { ProofreadRecordSchema } from '@/core/proofread/decisions'
import { NameDismissalsSchema } from '@/core/proofread/name-dismissals'
import { ProofreadRulesSchema } from '@/core/proofread/work-rules'
import type { Work } from '@/core/schema'
import { SnapshotRepository } from '@/core/snapshot/snapshotRepository'
import { ActivityRepository } from '@/core/storage/activityRepository'
import { IdbStore } from '@/core/storage/idbStore'
import { IdeaRepository } from '@/core/storage/ideaRepository'
import { NameDismissalRepository } from '@/core/storage/nameDismissalRepository'
import { PlotRepository } from '@/core/storage/plotRepository'
import { ProofreadRepository, proofreadIdOf } from '@/core/storage/proofreadRepository'
import { ProofreadRulesRepository } from '@/core/storage/proofreadRulesRepository'
import { StagingRepository, stagingIdOf } from '@/core/storage/stagingRepository'
import { StructureRepository } from '@/core/storage/structureRepository'
import { withWorkMutationLock } from '@/core/storage/workMutationLock'
import { WorkRepository } from '@/core/storage/workRepository'
import { StructureSchema } from '@/core/structure'
import { type ActivityDay, mergeActivity, toActivityDay } from '@/core/sync/activityMerge'
import { canonicalJson, canonicalWorkJson, parseSyncWork, sha256Hex } from '@/core/sync/hash'
import { mergeWork } from '@/core/sync/mergeWork'
import { planReconcile } from '@/core/sync/plan'
import { SyncBaseRepository } from '@/core/sync/syncBaseRepository'
import {
  type SyncLostEntry,
  type SyncLostReason,
  SyncLostRepository,
} from '@/core/sync/syncLostRepository'
import type { ConflictInfo, RemoteWorkMeta, SyncOp } from '@/core/sync/types'
import {
  deleteSyncWork as apiDelete,
  getSyncWork as apiGet,
  getSyncVersion as apiGetVersion,
  getSyncManifest as apiManifest,
  patchSyncWork as apiPatch,
  postSyncActivity as apiPostActivity,
  putSyncWork as apiPut,
  type PutSyncResult,
} from '@/ui/_api/sync'
import { isSyncSuspended, syncEpoch } from '@/ui/sync/sync-gate'
import { workspaceDb } from '@/ui/workspace-db'
import { prepareWorkIndex } from './prepare-work-index'
import { readWorkIndex, type WorkIndex } from './work-index'

/**
 * アイテム単位の自動同期（reconcile ループ）。対象＝Work＋構造レイヤー＋ネタ帳（CAS 同期）と
 * 執筆の記録（D1 max マージ・D-SYNC2-ACTIVITY-DB）。
 *
 * 1 回の reconcile ＝ ①ローカル全アイテム・ゴミ箱・base（最後に同期した点）を集め
 * ②サーバ manifest と突き合わせて純ロジック（core/sync/plan）で差分計画を立て
 * ③push（CAS 付き）／pull／ゴミ箱伝播／purge 伝播を実行し ④base を更新し
 * ⑤執筆の記録を max マージで往復する。
 *
 * 旧設計（2026-07 廃止）の失敗への対策：
 * - pull がローカルを上書きするのは「ローカルが base から未変更（clean）」の作品だけ。
 *   本文の双方変更は共通版から統合し、重なれば著者の確認を待つ。
 * - push は CAS（x-base-hash）付き。サーバ側が進んでいれば 409 で弾かれ、
 *   manifest を取り直して 1 回だけ再 reconcile する（それでも駄目なら次の機会）。
 * - 削除・ゴミ箱は共有ゴミ箱（D-SYNC-TOMBSTONE 改）として伝播し、復活・増殖を防ぐ。
 */

export type ReviewChoice = 'local' | 'cloud' | 'both'
export interface SyncReview {
  local: Work
  cloud: Work
  localHash: string
  cloudHash: string
  version: number
}
export interface ReconcileSummary {
  reviews?: SyncReview[]
  incomplete?: boolean
  pushed: number
  pulled: number
  conflicts: ConflictInfo[]
  /** pull・ゴミ箱移動などでローカルが変わったか（呼び出し側が store.init() で再読込する）。 */
  changedLocal: boolean
}

export interface SyncService {
  resolveConflict?(review: SyncReview, choice: ReviewChoice): Promise<ReconcileSummary | null>
  /** 1 回の同期。オフライン・未ログイン・非会員（manifest 不可）は null。多重呼び出しは合流する。 */
  reconcile(): Promise<ReconcileSummary | null>
  /**
   * 実際に同期（reconcile）が走っている間だけ true を流す。ヘッダーの「同期中…」表示用。
   * 軽量 poll（世代チェックだけで終わる往復）は走行に数えない＝5 秒ごとに点滅させない。
   */
  subscribeRunning(listener: (running: boolean) => void): () => void
  /**
   * 軽量ポーリング用：サーバの同期世代（/api/sync/version）を確かめ、前回から動いていた
   * ときだけ本同期を走らせる。変化なしなら往復 1 回の超軽量 GET で終わる＝~15 秒間隔で
   * 呼んでも安く、受け側のラグを縮められる。判定不能（オフライン等）は null。
   */
  poll(): Promise<ReconcileSummary | null>
  /**
   * 完了した実行すべての結果を受け取る（内部の追走・再試行を含む）。reconcile() の戻り値だけを
   * 見ると、実行中に合流した呼び出しの後に走る追走の pull・競合が取りこぼされるため、
   * UI の再読込・トーストはこちらで拾う。
   */
  subscribeSummary(listener: (summary: ReconcileSummary) => void): () => void
}

/**
 * 同期 id の種別。Work は素の id、構造・ネタ帳・プロフィール・プロット・演出譜・推敲の判断・
 * 推敲で外した語・推敲の作品の決まりは種別プレフィックス付き id（`structure:<id>` / `idea:<id>` /
 * `profile:me` / `plot:<id>` / `staging:<workId>:<episodeId>` / `proofread:<workId>:<episodeId>` /
 * `proofread-names:<workId>` / `proofread-rules:<workId>`）で同じ D1 `works`
 * テーブル・API に相乗りする（D-SYNC2-ITEMS・サーバ無改修。旧クライアントは未知の種類を読み飛ばす）。
 */
type ItemKind =
  | 'work'
  | 'structure'
  | 'idea'
  | 'profile'
  | 'plot'
  | 'staging'
  | 'proofread'
  | 'proofreadNames'
  | 'proofreadRules'

/** プロフィールは端末に 1 件だけの singleton（決定的 id）。 */
const PROFILE_SYNC_ID = 'profile:me'

const kindOf = (syncId: string): ItemKind =>
  syncId.startsWith('structure:')
    ? 'structure'
    : syncId.startsWith('idea:')
      ? 'idea'
      : syncId.startsWith('profile:')
        ? 'profile'
        : syncId.startsWith('plot:')
          ? 'plot'
          : syncId.startsWith('staging:')
            ? 'staging'
            : syncId.startsWith('proofread:')
              ? 'proofread'
              : syncId.startsWith('proofread-names:')
                ? 'proofreadNames'
                : syncId.startsWith('proofread-rules:')
                  ? 'proofreadRules'
                  : 'work'

const rawIdOf = (syncId: string): string =>
  syncId.replace(
    /^(?:structure|idea|profile|plot|staging|proofread|proofread-names|proofread-rules):/,
    '',
  )

/** ネタ帳の 1 行目を退避一覧の見出しに使う（長文は切り詰める）。 */
const ideaTitle = (text: string | undefined): string | undefined => {
  const head = text?.split('\n', 1)[0]?.trim()
  if (!head) return undefined
  return head.length > 24 ? `${head.slice(0, 24)}…` : head
}

/** 同じ作品の競合は 1 件に畳む（1 回目と再計画で二重に数えない）。 */
const dedupeConflicts = (conflicts: ConflictInfo[]): ConflictInfo[] => [
  ...new Map(conflicts.map((c) => [c.workId, c])).values(),
]

/** テストで差し替える I/O。既定実装は createDefaultSyncService が結線する。 */
export interface SyncDeps {
  prepareWorks?: typeof prepareWorkIndex
  repo: WorkRepository
  snapshotRepo: SnapshotRepository
  structures: StructureRepository
  ideas: IdeaRepository
  profile: ProfileRepository
  plots: PlotRepository
  stagings: StagingRepository
  /** 推敲の判断（COT-40）。競合・削除の伝播でも synclost へ退避しない（退避一覧を押し出さないため）。 */
  proofreads: ProofreadRepository
  /** 推敲で候補から外した語（COT-59・作品ごと）。推敲の判断と同じく synclost へ退避しない。 */
  proofreadNames: NameDismissalRepository
  /** 推敲の作品の決まり（COT-62・作品ごと）。外した語と同じく synclost へ退避しない。 */
  proofreadRules: ProofreadRulesRepository
  bases: SyncBaseRepository
  /**
   * 競合の敗者・purge 直前の内容の退避先（`synclost:<syncId>`・1 アイテム 1 世代・件数上限つき）。
   * 作品の競合は履歴（snapshot）が内容を持つので記録だけを残し、履歴を開けなくなる削除の伝播と、
   * 履歴を持たない構造・プロット・ネタ帳・プロフィールは JSON 本体も残す。
   * UI（データ管理 →「同期で退避した版」）がこの一覧を見せる。
   */
  saveLost(entry: SyncLostEntry): Promise<void>
  /**
   * 全置換（復元・AI の変更の取り込み）との排他。世代が変わった／保留中の間は、
   * 取り込み前の前提で書き戻さない（base 書き戻しによる purgeRemote 誤爆の防止）。
   * 省略時は常に「変化なし・保留なし」＝テストの既定挙動。
   */
  epoch?: () => number
  suspended?: () => boolean
  /** 執筆の記録の同期（D1 max マージ）。全日分を送り、マージ済み全量を受け取る。失敗は null。 */
  postActivity(days: ActivityDay[]): Promise<ActivityDay[] | null>
  /** 執筆の記録のローカル一覧・全置換（マージ結果の反映先）。 */
  listActivity(): Promise<DailyActivity[]>
  replaceActivity(days: DailyActivity[]): Promise<void>
  manifest(): Promise<RemoteWorkMeta[] | null>
  getWork(
    workId: string,
  ): Promise<{ json: string; updatedAt: number; trashedAt: number; docHash: string } | null>
  putWork(
    workId: string,
    plaintext: string,
    opts: { baseVersion?: number; baseHash: string; updatedAt: number; trashedAt: number },
  ): Promise<PutSyncResult | null>
  patchWork(
    workId: string,
    body: { baseVersion?: number; trashedAt: number; updatedAt: number },
  ): Promise<
    { ok: true } | { ok: false; conflict: RemoteWorkMeta } | { ok: false; rateLimited: true } | null
  >
  deleteWork(workId: string, at: number, version?: number): Promise<boolean>
  /** サーバの同期世代（poll 用の軽量チェック）。失敗は null。 */
  getVersion(): Promise<{ works: number; activity: number } | null>
  now(): number
  genId(): string
  /**
   * いま執筆画面で開いている作品の状態（無ければ null）。
   * - pull：dirty（下書きに未保存の編集がある）の間だけ見送る。それ以外は開いたまま反映し、
   *   呼び出し側（Root）が store.refreshOpenWork() でエディタ状態を追随させる
   *   （＝用語集・本文の変更もページ遷移なしで届く）。
   * - trashLocal / purgeLocal：開いている間は常に見送る（作品が editor の下から消えるのは
   *   破壊的すぎるため。画面を離れた後の reconcile に委ねる）。
   */
  getOpenWork?: () => { id: string; dirty: boolean } | null
}

/** 異なる workId の同期 I/O を同時実行する上限（D1/R2 への過負荷を避けつつ待ち時間を短縮）。 */
const SYNC_CONCURRENCY = 4

interface CachedHash {
  rawDigest: string
  canonicalHash: string
  updatedAt: number
  trashedAt?: number
}

interface RunOutcome {
  summary: ReconcileSummary
  /** リモートの取り込み（getWork）に失敗したか（true なら lastSeenVersion を進めない）。 */
  pullFailed: boolean
}

export function createSyncService(deps: SyncDeps): SyncService {
  let inFlight: Promise<ReconcileSummary | null> | null = null
  let rerunRequested = false
  let decision: { review: SyncReview; choice: ReviewChoice } | undefined
  // 執筆の記録の送信スキップ判定：最後に送信した内容の署名と「リモート側が動いた」印。
  let lastActivitySig = ''
  let activityRemoteDirty = true
  // 未変更アイテムの Zod 再検証を省くインメモリキャッシュ（raw の SHA-256 一致時のみ再利用）。
  const hashCache = new Map<string, CachedHash>()
  let workCache: WorkIndex['cache'] = new Map()

  async function runOnce(depth: number): Promise<RunOutcome | null> {
    // 全置換（復元・AI の変更の取り込み）の最中は走り出さない。
    if (deps.suspended?.()) return null
    // この実行が握る世代。全置換が始まると進むので、以後の書き込みをすべて止める
    // （base を書き戻して purgeRemote を誤爆させない・取り込み前の本文で push しない）。
    const epoch0 = deps.epoch?.() ?? 0
    const stale = () => (deps.epoch?.() ?? 0) !== epoch0 || (deps.suspended?.() ?? false)

    const remote = await deps.manifest()
    if (remote === null) return null

    const now = deps.now()
    // 作品・設定件数が多いときに JSON.stringify / Zod 検証がメインスレッドを占有しないよう、
    // ブラウザ実行時は 8ms を超えたらイベントループへ制御を戻して打鍵や描画を優先させる。
    let sliceStart = typeof performance !== 'undefined' ? performance.now() : 0
    const yieldIfNeeded = async () => {
      if (typeof window === 'undefined' || typeof performance === 'undefined') return
      if (performance.now() - sliceStart < 8) return
      await new Promise<void>((resolve) => setTimeout(resolve, 0))
      sliceStart = performance.now()
    }

    const loadWorks = async () => {
      const request = { remote, previous: workCache }
      return (
        (await deps.prepareWorks?.(request)) ?? readWorkIndex(deps.repo, request, yieldIfNeeded)
      )
    }
    const [
      works,
      bases,
      structures,
      ideaNotes,
      plotList,
      stagingList,
      proofreadRows,
      nameRows,
      ruleRows,
      profileRecord,
    ] = await Promise.all([
      loadWorks(),
      deps.bases.list(),
      deps.structures.list(),
      deps.ideas.list(),
      deps.plots.list(),
      deps.stagings.list(),
      deps.proofreads.listRaw(),
      deps.proofreadNames.listRaw(),
      deps.proofreadRules.listRaw(),
      deps.profile.get(),
    ])

    // push 本体と dirty 判定で同一文字列を使う（ハッシュ対象＝送信バイト列）。
    // 直列化（スキーマ検証）に失敗したレコードは、この回の同期から**完全に外す**（masked）。
    // 1 件の壊れたレコードで reconcile 全体が死ぬと「すべて同期されない」になり、
    // 逆に「ローカル欠落」として扱うと誤って purgeRemote が走るため、外して素通しする。
    // 未変更アイテムは raw JSON の SHA-256 が一致すれば Zod 検証を丸ごとスキップし、
    // push が必要になったときだけ lazyCanon で直列化する。
    const { localWorks, localTrash, bodies: canon, maskedIds } = works
    workCache = works.cache
    const lazyCanon = new Map<string, () => string>()
    const seenCacheKeys = new Set<string>()

    const resolveCached = async (
      cacheKey: string,
      syncId: string,
      raw: unknown,
      serialize: () => { str: string; updatedAt: number; trashedAt?: number },
    ): Promise<{ hash: string; updatedAt: number; trashedAt?: number }> => {
      await yieldIfNeeded()
      seenCacheKeys.add(cacheKey)
      const rawDigest = await sha256Hex(JSON.stringify(raw))
      const cached = hashCache.get(cacheKey)
      if (cached && cached.rawDigest === rawDigest) {
        lazyCanon.set(syncId, () => serialize().str)
        return {
          hash: cached.canonicalHash,
          updatedAt: cached.updatedAt,
          trashedAt: cached.trashedAt,
        }
      }
      await yieldIfNeeded()
      const { str, updatedAt, trashedAt } = serialize()
      const canonicalHash = await sha256Hex(str)
      canon.set(syncId, str)
      hashCache.set(cacheKey, { rawDigest, canonicalHash, updatedAt, trashedAt })
      return { hash: canonicalHash, updatedAt, trashedAt }
    }

    // 構造レイヤー・ネタ帳も同じ CAS 同期に載せる（種別プレフィックス付き id・D-SYNC2-ITEMS）。
    // ゴミ箱概念が無いので localTrash には入れず、削除はトゥームストーン直行になる。
    const localItems: Array<{ workId: string; updatedAt: number; hash: string }> = []
    for (const s of structures) {
      const syncId = `structure:${s.id}`
      try {
        const resolved = await resolveCached(syncId, syncId, s, () => ({
          str: canonicalJson(StructureSchema, s),
          updatedAt: s.updatedAt,
        }))
        localItems.push({ workId: syncId, updatedAt: resolved.updatedAt, hash: resolved.hash })
      } catch {
        maskedIds.add(syncId)
      }
    }
    for (const n of ideaNotes) {
      const syncId = `idea:${n.id}`
      try {
        const resolved = await resolveCached(syncId, syncId, n, () => ({
          str: canonicalJson(IdeaNoteSchema, n),
          updatedAt: n.updatedAt,
        }))
        localItems.push({ workId: syncId, updatedAt: resolved.updatedAt, hash: resolved.hash })
      } catch {
        maskedIds.add(syncId)
      }
    }
    // プロット（幕×ビート）も構造レイヤーと同じ流儀で相乗りする。
    for (const p of plotList) {
      const syncId = `plot:${p.id}`
      try {
        const resolved = await resolveCached(syncId, syncId, p, () => ({
          str: canonicalJson(PlotSchema, p),
          updatedAt: p.updatedAt,
        }))
        localItems.push({ workId: syncId, updatedAt: resolved.updatedAt, hash: resolved.hash })
      } catch {
        maskedIds.add(syncId)
      }
    }
    // 演出譜（ビジュアルノベルの Staging）もプロットと同じ流儀で相乗りする。
    for (const s of stagingList) {
      const syncId = `staging:${stagingIdOf(s.workId, s.episodeId)}`
      try {
        const resolved = await resolveCached(syncId, syncId, s, () => ({
          str: canonicalJson(StagingSchema, s),
          updatedAt: s.updatedAt,
        }))
        localItems.push({ workId: syncId, updatedAt: resolved.updatedAt, hash: resolved.hash })
      } catch {
        maskedIds.add(syncId)
      }
    }
    // 推敲の判断（COT-40）も演出譜と同じ流儀で相乗りする。生のまま列挙し、読めないレコードは
    // masked に回す（黙って外すと「端末で消した」と計画され、ほかの端末の判断まで消えるため）。
    for (const { id, raw } of proofreadRows) {
      const syncId = `proofread:${id}`
      try {
        const resolved = await resolveCached(syncId, syncId, raw, () => {
          const r = ProofreadRecordSchema.parse(raw)
          if (proofreadIdOf(r.workId, r.episodeId) !== id) throw new Error('id mismatch')
          return { str: JSON.stringify(r), updatedAt: r.updatedAt }
        })
        localItems.push({ workId: syncId, updatedAt: resolved.updatedAt, hash: resolved.hash })
      } catch {
        maskedIds.add(syncId)
      }
    }
    // 推敲で外した語（COT-59・作品ごと）も推敲の判断と同じ流儀。読めない記録は masked に回す。
    for (const { id, raw } of nameRows) {
      const syncId = `proofread-names:${id}`
      try {
        const resolved = await resolveCached(syncId, syncId, raw, () => {
          const r = NameDismissalsSchema.parse(raw)
          if (r.workId !== id) throw new Error('id mismatch')
          return { str: JSON.stringify(r), updatedAt: r.updatedAt }
        })
        localItems.push({ workId: syncId, updatedAt: resolved.updatedAt, hash: resolved.hash })
      } catch {
        maskedIds.add(syncId)
      }
    }
    // 推敲の作品の決まり（COT-62・作品ごと）も外した語と同じ流儀。読めない記録は masked に回す。
    for (const { id, raw } of ruleRows) {
      const syncId = `proofread-rules:${id}`
      try {
        const resolved = await resolveCached(syncId, syncId, raw, () => {
          const r = ProofreadRulesSchema.parse(raw)
          if (r.workId !== id) throw new Error('id mismatch')
          return { str: JSON.stringify(r), updatedAt: r.updatedAt }
        })
        localItems.push({ workId: syncId, updatedAt: resolved.updatedAt, hash: resolved.hash })
      } catch {
        maskedIds.add(syncId)
      }
    }
    // 廃止済みの朗読同期レコード（narration:*）がクラウドや旧 base に残っていても、
    // 作品として pull したり、ローカル欠落扱いでリモート削除したりしない。
    for (const row of [...remote, ...bases]) {
      if (row.workId.startsWith('narration:')) maskedIds.add(row.workId)
    }
    // プロフィール（ペンネーム・アバター）も 1 レコードとして相乗りする。
    // updatedAt が無い＝一度も設定していない端末は push しない（新端末では remote から
    // 普通に pull される。ローカル欠落と誤認した purgeRemote も起きない：プロフィールは
    // 一度設定すると空には戻らないため、base があるのに local が無い状況が生じない）。
    if (profileRecord.updatedAt != null) {
      const profileUpdatedAt = profileRecord.updatedAt
      try {
        const resolved = await resolveCached(
          PROFILE_SYNC_ID,
          PROFILE_SYNC_ID,
          profileRecord,
          () => ({
            str: canonicalJson(ProfileSchema, profileRecord),
            updatedAt: profileUpdatedAt,
          }),
        )
        localItems.push({
          workId: PROFILE_SYNC_ID,
          updatedAt: resolved.updatedAt,
          hash: resolved.hash,
        })
      } catch {
        maskedIds.add(PROFILE_SYNC_ID)
      }
    }

    // 削除されたアイテムのキャッシュを掃除してメモリ膨張を防ぐ。
    for (const key of hashCache.keys()) {
      if (!seenCacheKeys.has(key)) hashCache.delete(key)
    }

    const remoteMap = new Map(remote.map((r) => [r.workId, r]))
    const activeIds = new Set(localWorks.map((w) => w.workId))
    const trashById = new Map(localTrash.map((t) => [t.workId, t]))
    // 計画時点のローカル内容ハッシュ。pull 実行直前の「その後に編集されていないか」再検証に使う。
    const planHash = new Map([
      ...localWorks.map((w) => [w.workId, w.hash] as const),
      ...localTrash.map((t) => [t.workId, t.hash] as const),
      ...localItems.map((i) => [i.workId, i.hash] as const),
    ])
    const baseMap = new Map(bases.map((b) => [b.workId, b]))
    const manuscripts = new Set(
      [...remoteMap.keys(), ...planHash.keys()].filter((id) => kindOf(id) === 'work'),
    )
    const { ops, conflicts } = planReconcile({
      now,
      manuscripts,
      purgeIntents: await deps.repo.purgeIntents(),
      localWorks: [...localWorks, ...localItems].filter((item) => !maskedIds.has(item.workId)),
      localTrash: localTrash.filter((item) => !maskedIds.has(item.workId)),
      // masked（壊れたレコード）の base/remote も外し、当該 id をこの回の同期から完全に消す
      // （残すと「ローカル欠落」と誤認して purgeRemote が走る）。
      bases: bases.filter((b) => !maskedIds.has(b.workId)),
      remote: remote.filter((r) => !maskedIds.has(r.workId)),
    })
    const conflictIds = new Set(conflicts.map((c) => c.workId))
    const conflictById = new Map(conflicts.map((c) => [c.workId, c]))

    const summary: ReconcileSummary = { pushed: 0, pulled: 0, conflicts: [], changedLocal: false }
    // 実際に決着した競合だけを積む。計画したが実行できなかったもの（オフラインで pull できない・
    // 往復中に編集されて再計画へ回した・開いている作品で見送った）は**まだ競合していない**ので
    // 報告しない：ここを計画ベースにしていたため、何も起きていないのに通知が出ていた。
    const resolved: ConflictInfo[] = []
    const markResolved = (workId: string) => {
      const c = conflictById.get(workId)
      if (c) resolved.push(c)
    }
    // purge の伝播に失敗した workId（base を消すと次回 pull で復活してしまうので温存する）。
    const failedPurges = new Set<string>()
    let replanNeeded = false
    let rateLimited = false
    let pullFailed = maskedIds.size > 0
    // op 実行のたびに問い直す：reconcile 開始後（ネットワーク往復中）にユーザーが
    // 執筆画面でその作品を開いた場合も、破壊的 op を確実に見送るため。
    const openWork = () => deps.getOpenWork?.() ?? null
    const isOpenWork = (workId: string) => openWork()?.id === workId
    const isOpenWorkDirty = (workId: string) => {
      const o = openWork()
      return o !== null && o.id === workId && o.dirty
    }

    // Revalidate content and active/trash state inside the shared write lock.
    // The planning snapshot can be stale after waiting for a local replacement.
    const readUnchangedWork = async (workId: string) => {
      const active = await deps.repo.getWork(workId)
      const trashed = active
        ? undefined
        : (await deps.repo.listTrashFull()).find((entry) => entry.work.id === workId)
      const work = active ?? trashed?.work
      const hash = work ? await sha256Hex(canonicalWorkJson(work)) : undefined
      if (
        hash !== planHash.get(workId) ||
        Boolean(active) !== activeIds.has(workId) ||
        (trashed?.trashedAt ?? null) !== (trashById.get(workId)?.trashedAt ?? null)
      ) {
        replanNeeded = true
        return { unchanged: false as const }
      }
      return { unchanged: true as const, active, trashed, work }
    }

    // base の書き込みは stale チェックの後ろに通す。全置換（復元・取り込み）が base を
    // 全消しした**後**にここが書き戻すと、次の reconcile が「base はあるのにローカルに無い」＝
    // 削除済みと誤認して purgeRemote を出し、全端末から作品が消える（事故の芯）。
    const setBase = async (
      base: {
        workId: string
        baseHash: string
        remoteUpdatedAt: number
        syncedAt: number
      },
      body?: string,
    ) => {
      if (stale()) return
      await deps.bases.set(base, kindOf(base.workId) === 'work' ? body : undefined)
    }
    /**
     * 消える／置き換わる直前の内容を退避の一覧へ記録する。
     * json を渡さないのは作品の競合だけ（内容は履歴が持ち、一覧は履歴への道しるべになる）。
     */
    const recordLost = async (
      syncId: string,
      reason: SyncLostReason,
      title: string | undefined,
      json?: string,
    ) => {
      const kind = kindOf(syncId)
      // 推敲の判断・外した語・作品の決まりは退避一覧に載せない（件数上限のある一覧でほかの退避を押し出さないため）。
      if (kind === 'proofread' || kind === 'proofreadNames' || kind === 'proofreadRules') return
      await deps.saveLost({
        syncId,
        at: deps.now(),
        kind,
        reason,
        title,
        json,
      })
    }

    // 同一 workId の op 順序を保ちつつ、異なる workId は上限付きで並列実行する。
    const opGroups: SyncOp[][] = []
    const groupIndex = new Map<string, number>()
    for (const op of ops) {
      const idx = groupIndex.get(op.workId)
      if (idx === undefined) {
        groupIndex.set(op.workId, opGroups.length)
        opGroups.push([op])
      } else {
        opGroups[idx]!.push(op)
      }
    }

    const executeOp = async (op: SyncOp) => {
      switch (op.op) {
        case 'compare': {
          const id = op.workId
          const row = remoteMap.get(id)
          const localHash = planHash.get(id)
          if (!row || !localHash || isOpenWorkDirty(id)) {
            pullFailed = true
            break
          }
          const got = await deps.getWork(id)
          if (
            !got ||
            got.docHash !== row.docHash ||
            got.trashedAt !== row.trashedAt ||
            (await sha256Hex(got.json)) !== row.docHash
          ) {
            pullFailed = true
            break
          }
          const cloud = parseSyncWork(JSON.parse(got.json), id)
          const base = baseMap.get(id)
          const ancestor = base && (await deps.bases.ancestor(id, base.baseHash))
          await withWorkMutationLock(id, async () => {
            const fresh = await readUnchangedWork(id)
            if (!fresh.unchanged || !fresh.work || stale() || isOpenWorkDirty(id)) {
              pullFailed = true
              return
            }
            const local = fresh.work
            const review = {
              local,
              cloud,
              localHash,
              cloudHash: row.docHash,
              version: row.syncedAt,
            }
            const selected = decision?.review
            const choice =
              selected?.local.id === id &&
              selected.localHash === localHash &&
              selected.cloudHash === row.docHash &&
              selected.version === row.syncedAt
                ? decision?.choice
                : undefined
            const merged =
              ancestor && !fresh.trashed && !row.trashedAt
                ? mergeWork(ancestor, local, cloud)
                : null
            if (!choice && !merged) {
              summary.reviews ??= []
              summary.reviews.push(review)
              return
            }
            // 先に退避する。端末への書き込みが失敗したら、元の二版も同期点も動かさない。
            const saved = choice === 'local' ? cloud : local
            await deps.snapshotRepo.append(saved, deps.now(), deps.genId(), 'sync')
            if (choice) {
              await recordLost(id, 'conflict', saved.title, canonicalWorkJson(saved))
              if (choice === 'both') {
                const copyId = deps.genId()
                if (copyId === id || remoteMap.has(copyId) || planHash.has(copyId))
                  throw new Error('duplicate copy id')
                await deps.repo.saveWork({
                  ...local,
                  id: copyId,
                  title: `${local.title}（この端末の版）`,
                  groveWorkId: undefined,
                  groveSyncedAt: undefined,
                  platform: undefined,
                })
                summary.changedLocal = true
              }
            }
            if (stale() || isOpenWorkDirty(id)) {
              pullFailed = true
              return
            }
            const next = choice ? (choice === 'local' ? local : cloud) : merged
            if (!next) return
            if (next !== local || fresh.trashed) {
              await deps.repo.saveWork(next)
              if (fresh.trashed) await deps.repo.removeTrashRecord(id)
              summary.changedLocal = true
              summary.pulled++
            }
            // クラウドを新たな共通版として、統合結果の公開は次の通常 CAS に任せる。
            // 中断しても端末の未送信差分が残る。古い確認操作は二つのハッシュで無効化する。
            await setBase(
              {
                workId: id,
                baseHash: row.docHash,
                remoteUpdatedAt: row.updatedAt,
                syncedAt: deps.now(),
              },
              got.json,
            )
            if (choice)
              resolved.push({ workId: id, winner: choice === 'local' ? 'local' : 'remote' })
            replanNeeded = true
          })
          break
        }
        case 'push': {
          if (rateLimited) break
          const body = canon.get(op.workId) ?? lazyCanon.get(op.workId)?.()
          if (body === undefined) {
            pullFailed = true
            break
          }
          const res = await deps.putWork(op.workId, body, {
            baseVersion: remoteMap.get(op.workId)?.syncedAt ?? 0,
            baseHash: op.baseHash,
            updatedAt: op.updatedAt,
            trashedAt: op.trashedAt,
          })
          if (res === null) {
            pullFailed = true
            break
          } // オフライン等：base を触らず次の機会に任せる
          if (!res.ok && 'rateLimited' in res) {
            rateLimited = true
            break
          }
          if (!res.ok) {
            replanNeeded = true // サーバが進んでいた。再 reconcile で三方向差分に回す
            break
          }
          summary.pushed++
          // 競合でこちら（ローカル）が勝った＝サーバ側の版が置き換わった。決着として記録する。
          markResolved(op.workId)
          await setBase(
            {
              workId: op.workId,
              baseHash: res.docHash,
              remoteUpdatedAt: op.updatedAt,
              syncedAt: deps.now(),
            },
            body,
          )
          break
        }
        case 'pullContent': {
          const kind = kindOf(op.workId)
          // 開いている作品でも、下書きに未保存の編集が無ければ pull を適用する
          // （適用後は Root が store.refreshOpenWork() でエディタ状態を追随させる）。
          // 未保存編集の最中だけ見送り、自動保存で確定した後の reconcile に委ねる。
          if (kind === 'work' && isOpenWorkDirty(op.workId)) {
            pullFailed = true
            break
          }
          const got = await deps.getWork(op.workId)
          if (got === null) {
            pullFailed = true
            break
          }
          // 往復の間に全置換が走っていたら、取り込み後のローカルを古い内容で上書きしない。
          if (stale()) break

          if (kind === 'work') {
            const row = remoteMap.get(op.workId)
            if (
              !row ||
              got.docHash !== row.docHash ||
              got.trashedAt !== row.trashedAt ||
              (await sha256Hex(got.json)) !== got.docHash
            ) {
              pullFailed = true
              break
            }
            let pulled: Work
            try {
              pulled = parseSyncWork(JSON.parse(got.json), op.workId)
            } catch {
              pullFailed = true
              break // 壊れた/未知形式はローカルを触らない（backup 系と同じ防波堤）
            }
            const applied = await withWorkMutationLock(op.workId, async () => {
              if (stale() || isOpenWorkDirty(op.workId)) return false
              const fresh = await readUnchangedWork(op.workId)
              if (!fresh.unchanged || stale() || isOpenWorkDirty(op.workId)) return false
              if (conflictIds.has(op.workId) && fresh.work) {
                await deps.snapshotRepo.append(fresh.work, deps.now(), deps.genId(), 'sync')
                await recordLost(op.workId, 'conflict', fresh.work.title)
              }
              if (stale() || isOpenWorkDirty(op.workId)) return false
              await deps.repo.saveWork(pulled)
              await deps.repo.cancelPurge(op.workId)
              if (fresh.trashed && op.toTrashedAt === null)
                await deps.repo.removeTrashRecord(op.workId)
              if (op.toTrashedAt !== null) {
                await deps.repo.trashWork(op.workId, op.toTrashedAt)
              }
              return true
            })
            if (!applied) {
              pullFailed = true
              break
            }
          } else {
            // 構造・ネタ帳：スキーマ検証 → 開いている作品の構造は見送り → 直前再検証 →
            // 敗者を synclost へ退避 → 素通し put（updatedAt を刻印しない）。
            const rawId = rawIdOf(op.workId)
            let currentJson: string | undefined
            try {
              if (kind === 'structure') {
                // 開いている作品の構造でも pull は適用する：構造ビューは自前 state で表示して
                // おり IDB 上書きと衝突しない。見送ると /write 内の構造画面で待つ端末が
                // 永遠に受信できない（stg で実発生）。
                const pulled = StructureSchema.parse(JSON.parse(got.json))
                const cur = await deps.structures.get(rawId)
                currentJson = cur ? canonicalJson(StructureSchema, cur) : undefined
                if (currentJson !== undefined) {
                  const currentHash = await sha256Hex(currentJson)
                  if (currentHash !== planHash.get(op.workId)) {
                    replanNeeded = true
                    break
                  }
                  if (conflictIds.has(op.workId)) {
                    await recordLost(op.workId, 'conflict', cur?.title, currentJson)
                  }
                }
                await deps.structures.put(pulled)
              } else if (kind === 'idea') {
                const pulled = IdeaNoteSchema.parse(JSON.parse(got.json))
                const cur = await deps.ideas.get(rawId)
                currentJson = cur ? canonicalJson(IdeaNoteSchema, cur) : undefined
                if (currentJson !== undefined) {
                  const currentHash = await sha256Hex(currentJson)
                  if (currentHash !== planHash.get(op.workId)) {
                    replanNeeded = true
                    break
                  }
                  if (conflictIds.has(op.workId)) {
                    await recordLost(op.workId, 'conflict', ideaTitle(cur?.text), currentJson)
                  }
                }
                await deps.ideas.put(pulled)
              } else if (kind === 'plot') {
                // プロットも構造と同じく開いている作品でも適用する：プロットビューは自前 state で
                // 表示しており IDB 上書きと衝突しない（sync-applied 通知で再読込する）。
                const pulled = PlotSchema.parse(JSON.parse(got.json))
                const cur = await deps.plots.get(rawId)
                currentJson = cur ? canonicalJson(PlotSchema, cur) : undefined
                if (currentJson !== undefined) {
                  const currentHash = await sha256Hex(currentJson)
                  if (currentHash !== planHash.get(op.workId)) {
                    replanNeeded = true
                    break
                  }
                  if (conflictIds.has(op.workId)) {
                    await recordLost(op.workId, 'conflict', cur?.title, currentJson)
                  }
                }
                await deps.plots.put(pulled)
              } else if (kind === 'staging') {
                // 演出譜も同じく素通し put（演出エディタは sync-applied 通知で再読込する）。
                const pulled = StagingSchema.parse(JSON.parse(got.json))
                const cur = await deps.stagings.getById(rawId)
                currentJson = cur ? canonicalJson(StagingSchema, cur) : undefined
                if (currentJson !== undefined) {
                  const currentHash = await sha256Hex(currentJson)
                  if (currentHash !== planHash.get(op.workId)) {
                    replanNeeded = true
                    break
                  }
                  if (conflictIds.has(op.workId)) {
                    await recordLost(op.workId, 'conflict', 'ビジュアルノベルの演出', currentJson)
                  }
                }
                await deps.stagings.put(pulled)
              } else if (kind === 'proofread') {
                // 推敲の判断も素通し put。競合は LWW で新しいほうを採り、負けた側は synclost へ
                // 退避しない（退避一覧は全種類で件数上限があり、話ごとの判断がほかの退避を押し出すため）。
                const pulled = ProofreadRecordSchema.parse(JSON.parse(got.json))
                const cur = await deps.proofreads.getById(rawId)
                currentJson = cur ? canonicalJson(ProofreadRecordSchema, cur) : undefined
                if (currentJson !== undefined) {
                  const currentHash = await sha256Hex(currentJson)
                  if (currentHash !== planHash.get(op.workId)) {
                    replanNeeded = true
                    break
                  }
                }
                await deps.proofreads.put(pulled)
              } else if (kind === 'proofreadNames') {
                // 推敲で外した語も推敲の判断と同じく素通し put・負けた側は synclost へ退避しない。
                const pulled = NameDismissalsSchema.parse(JSON.parse(got.json))
                // 中身の workId が同期 id と食い違う記録は、別の作品の記録を上書きしうるので採らない。
                if (pulled.workId !== rawId) throw new Error('id mismatch')
                const cur = await deps.proofreadNames.getById(rawId)
                currentJson = cur ? canonicalJson(NameDismissalsSchema, cur) : undefined
                if (currentJson !== undefined) {
                  const currentHash = await sha256Hex(currentJson)
                  if (currentHash !== planHash.get(op.workId)) {
                    replanNeeded = true
                    break
                  }
                }
                await deps.proofreadNames.put(pulled)
              } else if (kind === 'proofreadRules') {
                // 推敲の作品の決まりも外した語と同じく素通し put・負けた側は synclost へ退避しない。
                const pulled = ProofreadRulesSchema.parse(JSON.parse(got.json))
                // 中身の workId が同期 id と食い違う記録は、別の作品の記録を上書きしうるので採らない。
                if (pulled.workId !== rawId) throw new Error('id mismatch')
                const cur = await deps.proofreadRules.getById(rawId)
                currentJson = cur ? canonicalJson(ProofreadRulesSchema, cur) : undefined
                if (currentJson !== undefined) {
                  const currentHash = await sha256Hex(currentJson)
                  if (currentHash !== planHash.get(op.workId)) {
                    replanNeeded = true
                    break
                  }
                }
                await deps.proofreadRules.put(pulled)
              } else {
                // プロフィール：競合の敗者は synclost へ退避してから LWW 勝者を採用する。
                const pulled = ProfileSchema.parse(JSON.parse(got.json))
                const cur = await deps.profile.get()
                if (cur.updatedAt != null) {
                  currentJson = canonicalJson(ProfileSchema, cur)
                  const currentHash = await sha256Hex(currentJson)
                  if (currentHash !== planHash.get(op.workId)) {
                    replanNeeded = true
                    break
                  }
                  if (conflictIds.has(op.workId)) {
                    await recordLost(op.workId, 'conflict', 'プロフィール', currentJson)
                  }
                }
                await deps.profile.save(pulled)
              }
            } catch {
              pullFailed = true
              break // 壊れた/未知形式はローカルを触らない
            }
          }
          summary.pulled++
          summary.changedLocal = true
          // 競合でリモートが勝った＝ローカル版を退避してから置き換えた。決着として記録する。
          markResolved(op.workId)
          await setBase(
            {
              workId: op.workId,
              baseHash: got.docHash,
              remoteUpdatedAt: got.updatedAt,
              syncedAt: deps.now(),
            },
            got.json,
          )
          break
        }
        case 'patchTrash': {
          if (kindOf(op.workId) !== 'work') break // ゴミ箱状態を持つのは Work のみ（防御）
          if (rateLimited) break
          const res = await deps.patchWork(op.workId, {
            baseVersion: remoteMap.get(op.workId)?.syncedAt,
            trashedAt: op.trashedAt,
            updatedAt: op.updatedAt,
          })
          if (res === null) {
            pullFailed = true
            break
          }
          if (!res.ok && 'rateLimited' in res) {
            rateLimited = true
            break
          }
          if (!res.ok) {
            replanNeeded = true
            break
          }
          const r = remoteMap.get(op.workId)
          if (r) {
            await setBase({
              workId: op.workId,
              baseHash: r.docHash,
              remoteUpdatedAt: op.updatedAt,
              syncedAt: deps.now(),
            })
          }
          break
        }
        case 'trashLocal': {
          if (kindOf(op.workId) !== 'work') break // ゴミ箱状態を持つのは Work のみ（防御）
          // 開いている作品をゴミ箱へ移すのは見送る（エディタ表示と食い違うため・後の reconcile に委ねる）。
          if (isOpenWork(op.workId)) {
            pullFailed = true
            break
          }
          const applied = await withWorkMutationLock(op.workId, async () => {
            if (stale() || isOpenWork(op.workId)) return false
            const fresh = await readUnchangedWork(op.workId)
            if (!fresh.unchanged || stale() || isOpenWork(op.workId)) return false
            // Re-tagging an existing trash entry retains the repository contract.
            if (!fresh.active) await deps.repo.restoreWork(op.workId)
            await deps.repo.trashWork(op.workId, op.trashedAt)
            return true
          })
          if (!applied) {
            pullFailed = true
            break
          }
          summary.changedLocal = true
          // リモートのゴミ箱移動に追随した＝ローカルの編集が引っ込んだ。決着として記録する。
          markResolved(op.workId)
          const r = remoteMap.get(op.workId)
          if (r) {
            await setBase({
              workId: op.workId,
              baseHash: r.docHash,
              remoteUpdatedAt: r.updatedAt,
              syncedAt: deps.now(),
            })
          }
          break
        }
        case 'restoreLocal': {
          if (kindOf(op.workId) !== 'work') break // ゴミ箱状態を持つのは Work のみ（防御）
          const applied = await withWorkMutationLock(op.workId, async () => {
            if (stale() || isOpenWork(op.workId)) return false
            const fresh = await readUnchangedWork(op.workId)
            if (!fresh.unchanged || stale() || isOpenWork(op.workId)) return false
            await deps.repo.restoreWork(op.workId)
            return true
          })
          if (!applied) {
            pullFailed = true
            break
          }
          summary.changedLocal = true
          break
        }
        case 'purgeLocal': {
          const kind = kindOf(op.workId)
          if (kind === 'work') {
            // 開いている作品の purge は見送る（後の reconcile に委ねる）。
            if (isOpenWork(op.workId)) {
              failedPurges.add(op.workId)
              pullFailed = true
              break
            }
            const applied = await withWorkMutationLock(op.workId, async () => {
              if (stale() || isOpenWork(op.workId)) return false
              const fresh = await readUnchangedWork(op.workId)
              if (!fresh.unchanged || stale() || isOpenWork(op.workId)) return false
              // Deleted works cannot expose their snapshots; retain the content in sync-lost.
              if (fresh.work) {
                if (planHash.get(op.workId) !== baseMap.get(op.workId)?.baseHash) {
                  // 削除された作品に未送信の原稿が残るときは独立した作品として救出する。
                  const copyId = deps.genId()
                  if (copyId === op.workId || remoteMap.has(copyId) || planHash.has(copyId))
                    throw new Error('duplicate copy id')
                  await deps.repo.saveWork({
                    ...fresh.work,
                    id: copyId,
                    title: `${fresh.work.title}（未同期の版）`,
                    platform: undefined,
                    groveWorkId: undefined,
                    groveSyncedAt: undefined,
                  })
                  replanNeeded = true
                }
                await recordLost(
                  op.workId,
                  'remoteDelete',
                  fresh.work.title,
                  canonicalWorkJson(fresh.work),
                )
              }
              if (stale() || isOpenWork(op.workId)) return false
              await deps.repo.deleteWork(op.workId)
              await deps.repo.removeTrashRecord(op.workId)
              await deps.snapshotRepo.clear(op.workId)
              return true
            })
            if (!applied) {
              failedPurges.add(op.workId)
              pullFailed = true
              break
            }
          } else if (kind === 'structure') {
            const cur = await deps.structures.get(rawIdOf(op.workId))
            // snapshot 機構が無いので synclost へ退避してから消す（黙って消えない）。
            if (cur) {
              await recordLost(
                op.workId,
                'remoteDelete',
                cur.title,
                canonicalJson(StructureSchema, cur),
              )
            }
            await deps.structures.remove(rawIdOf(op.workId))
          } else if (kind === 'idea') {
            const cur = await deps.ideas.get(rawIdOf(op.workId))
            if (cur) {
              await recordLost(
                op.workId,
                'remoteDelete',
                ideaTitle(cur.text),
                canonicalJson(IdeaNoteSchema, cur),
              )
            }
            await deps.ideas.remove(rawIdOf(op.workId))
          } else if (kind === 'plot') {
            const cur = await deps.plots.get(rawIdOf(op.workId))
            if (cur) {
              await recordLost(op.workId, 'remoteDelete', cur.title, canonicalJson(PlotSchema, cur))
            }
            await deps.plots.remove(rawIdOf(op.workId))
          } else if (kind === 'staging') {
            const cur = await deps.stagings.getById(rawIdOf(op.workId))
            if (cur) {
              await recordLost(
                op.workId,
                'remoteDelete',
                'ビジュアルノベルの演出',
                canonicalJson(StagingSchema, cur),
              )
            }
            await deps.stagings.removeById(rawIdOf(op.workId))
          } else if (kind === 'proofread') {
            // 推敲の判断は synclost へ退避せずに消す（pull の競合と同じ理由）。
            await deps.proofreads.removeById(rawIdOf(op.workId))
          } else if (kind === 'proofreadNames') {
            // 推敲で外した語も退避せずに消す（推敲の判断と同じ理由）。
            await deps.proofreadNames.removeById(rawIdOf(op.workId))
          } else if (kind === 'proofreadRules') {
            // 推敲の作品の決まりも退避せずに消す（推敲の判断と同じ理由）。
            await deps.proofreadRules.removeById(rawIdOf(op.workId))
          } else {
            break // プロフィールはローカルから消さない（tombstone が来ても保持＝防御）
          }
          summary.changedLocal = true
          // 未同期の編集を消した場合は plan が競合として記録している。決着として報告する。
          markResolved(op.workId)
          break
        }
        case 'purgeRemote': {
          if (rateLimited) {
            failedPurges.add(op.workId)
            break
          }
          // 失敗（オフライン・レート制限・409＝purge 後にリモートが前進）したら base を温存する。
          // ここで base を消すと次の reconcile が「他端末の新規」と誤認して pull し、
          // 消したはずの作品が復活してしまう（旧設計の失敗の再来）ため。
          const sendDelete = () =>
            deps.deleteWork(op.workId, op.at, remoteMap.get(op.workId)?.syncedAt)
          const deleted =
            kindOf(op.workId) === 'work'
              ? await withWorkMutationLock(op.workId, async () => {
                  const current = await readUnchangedWork(op.workId)
                  if (!current.unchanged || current.work || isOpenWork(op.workId)) return false
                  if (!(await deps.repo.purgeIntents()).has(op.workId) || stale()) return false
                  return sendDelete()
                })
              : await sendDelete()
          if (!deleted) {
            failedPurges.add(op.workId)
            replanNeeded = true
          }
          break
        }
        case 'adoptBase': {
          const current =
            kindOf(op.workId) === 'work' ? await deps.repo.getWork(op.workId) : undefined
          await setBase(
            {
              workId: op.workId,
              baseHash: op.hash,
              remoteUpdatedAt: op.remoteUpdatedAt,
              syncedAt: deps.now(),
            },
            current ? canonicalWorkJson(current) : undefined,
          )
          break
        }
        case 'dropBase': {
          if (failedPurges.has(op.workId)) break // purge 伝播に失敗した base は温存（上記）
          if (stale()) break // 全置換の base 全消しの後に書き戻さない（setBase と同じ理由）
          await deps.bases.delete(op.workId)
          break
        }
      }
    }

    let cursor = 0
    const workerCount = Math.min(SYNC_CONCURRENCY, opGroups.length)
    await Promise.all(
      Array.from({ length: workerCount }, async () => {
        while (cursor < opGroups.length) {
          if (stale()) break
          const group = opGroups[cursor++]!
          for (const op of group) {
            if (stale()) break
            try {
              await executeOp(op)
            } catch {
              pullFailed = true
              break
            }
          }
        }
      }),
    )

    // 執筆の記録（activity）は加算的データなので、CAS ではなく D1 max マージで同期する
    // （D-SYNC2-ACTIVITY-DB）。往復中のローカル増分を守るため、応答は**現在の**ローカルと
    // もう一度 max マージしてから書き戻す（max は単調なので二重適用しても安全）。
    // ローカルが前回送信から不変で、リモート世代（poll の activity 版）も動いていなければ
    // 送らない：coalesce 2.5 秒化で reconcile 頻度が上がるぶん、変更系リクエストを削って
    // レート制限（60 req/min）の余裕を保つ。再計画（depth>0）では走らせない。
    if (depth === 0 && !stale()) {
      const localDays = await deps.listActivity()
      const sig = JSON.stringify(localDays.map(toActivityDay))
      if (sig !== lastActivitySig || activityRemoteDirty) {
        const res = await deps.postActivity(localDays.map(toActivityDay))
        if (res) {
          const fresh = await deps.listActivity()
          const { merged, changed } = mergeActivity(fresh, res)
          // 表示は各画面がマウント時に読み直すため、changedLocal（store.init）は立てない。
          if (changed) await deps.replaceActivity(merged)
          lastActivitySig = JSON.stringify(merged.map(toActivityDay))
          activityRemoteDirty = false
        }
      }
    }

    // 決着した競合だけを報告する（見送り・オフライン・再計画へ回したものは未決着なので出さない）。
    summary.conflicts = resolved

    // 全置換に追い越された実行の結果は使わない（取り込み後の画面を古い前提で書き換えない）。
    if (stale()) return null

    // CAS で弾かれた・実行中にローカルが動いた作品は、最新 manifest を取り直して
    // 1 回だけ再計画する（三方向差分に入り、勝敗と退避が正しく付く）。連敗したら次のトリガに任せる。
    if (replanNeeded && depth === 0 && !rateLimited) {
      const again = await runOnce(depth + 1)
      if (again) {
        return {
          summary: {
            ...again.summary,
            pushed: summary.pushed + again.summary.pushed,
            pulled: summary.pulled + again.summary.pulled,
            // 同じ作品が 1 回目と再計画の両方に出たら 1 件に畳む（同じ競合を二重に数えない）。
            conflicts: dedupeConflicts([...summary.conflicts, ...again.summary.conflicts]),
            changedLocal: summary.changedLocal || again.summary.changedLocal,
          },
          pullFailed: again.pullFailed,
        }
      }
      return { summary, pullFailed: true }
    }
    return {
      summary,
      pullFailed: pullFailed || rateLimited || replanNeeded,
    }
  }

  const listeners = new Set<(summary: ReconcileSummary) => void>()
  const runningListeners = new Set<(running: boolean) => void>()
  const setRunning = (running: boolean) => {
    for (const l of runningListeners) l(running)
  }

  // poll が最後に見たサーバ世代。同じなら本同期を省略する（reconcile 後は自分の push で
  // 世代が進むため、取り直して記録し、無限に自分の変更へ反応するのを防ぐ）。
  let lastSeenVersion: { works: number; activity: number } | null = null

  const service: SyncService = {
    async resolveConflict(review, choice) {
      while (inFlight) await inFlight
      if (decision) return null
      decision = { review, choice }
      try {
        return await service.reconcile()
      } finally {
        decision = undefined
      }
    },
    async poll() {
      // すでに本同期が実行中なら、定期 poll から余分な追走（rerunRequested）を積まない。
      if (inFlight) return null
      const v = await deps.getVersion()
      if (v === null) {
        lastSeenVersion = null
        return null
      }
      if (
        lastSeenVersion &&
        v.works === lastSeenVersion.works &&
        v.activity === lastSeenVersion.activity
      ) {
        return { pushed: 0, pulled: 0, conflicts: [], changedLocal: false }
      }
      // 別端末が執筆の記録を進めた＝次の reconcile ではローカル不変でも送受信して取り込む。
      if (lastSeenVersion && v.activity !== lastSeenVersion.activity) activityRemoteDirty = true
      const summary = await service.reconcile()
      return summary
    },
    reconcile() {
      // 実行中の呼び出しに合流させ、終了後に 1 回だけ追走する（編集中の連打を潰す）。
      if (inFlight) {
        rerunRequested = true
        return inFlight
      }
      setRunning(true) // ヘッダーの「同期中…」を灯す（消すのは finally＝追走も含めて必ず消える）
      inFlight = runOnce(0)
        .then(async (outcome) => {
          if (!outcome) {
            lastSeenVersion = null
            return null
          }
          const { summary, pullFailed } = outcome
          // pull の取りこぼしが無ければサーバ世代を記録し、直後の poll が自分の変更で再同期するのを防ぐ。
          if (pullFailed || summary.reviews?.length) summary.incomplete = true
          if (pullFailed) {
            lastSeenVersion = null
          } else if (!deps.suspended?.()) {
            const v = await deps.getVersion().catch(() => null)
            lastSeenVersion = v
          }
          // 追走・再試行の結果も含め、完了した実行はすべて listener に届ける
          // （reconcile() の戻り値だけだと合流後の追走分が取りこぼされる）。
          for (const l of listeners) l(summary)
          return summary
        })
        .catch(() => {
          lastSeenVersion = null
          return null
        }) // 想定外の失敗も飲み込み、次のトリガで再試行（オフライン耐性と同線）
        .finally(() => {
          inFlight = null
          if (rerunRequested) {
            rerunRequested = false
            void service.reconcile()
            return
          }
          setRunning(false)
        })
      return inFlight
    },
    subscribeSummary(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    subscribeRunning(listener) {
      runningListeners.add(listener)
      return () => {
        runningListeners.delete(listener)
      }
    },
  }
  return service
}

/** 本番用：IndexedDB 上の各リポジトリと `/api/sync` を結線する（会員のときだけ生成すること）。 */
export function createDefaultSyncService(
  getToken: () => Promise<string | null>,
  getOpenWork?: () => { id: string; dirty: boolean } | null,
): SyncService {
  const store = new IdbStore(workspaceDb())
  const activityRepo = new ActivityRepository(store)
  return createSyncService({
    prepareWorks: prepareWorkIndex,
    repo: new WorkRepository(store),
    snapshotRepo: new SnapshotRepository(store),
    structures: new StructureRepository(store),
    ideas: new IdeaRepository(store),
    profile: new ProfileRepository(store),
    plots: new PlotRepository(store),
    stagings: new StagingRepository(store),
    proofreads: new ProofreadRepository(store),
    proofreadNames: new NameDismissalRepository(store),
    proofreadRules: new ProofreadRulesRepository(store),
    bases: new SyncBaseRepository(store),
    // 競合の敗者・purge 直前の内容の 1 世代退避（synclost:<syncId>・件数上限つき押し出し）。
    saveLost: (entry) => new SyncLostRepository(store).save(entry),
    // 全置換（復元・AI の変更の取り込み）との排他（sync-gate）。
    epoch: syncEpoch,
    suspended: isSyncSuspended,
    postActivity: (days) => apiPostActivity(getToken, days),
    listActivity: () => activityRepo.list(),
    replaceActivity: (days) => activityRepo.replaceAll(days),
    manifest: () => apiManifest(getToken),
    getWork: (id) => apiGet(getToken, id),
    putWork: (id, body, opts) => apiPut(getToken, id, body, opts),
    patchWork: (id, body) => apiPatch(getToken, id, body),
    deleteWork: (id, at, version) => apiDelete(getToken, id, at, version),
    getVersion: () => apiGetVersion(getToken),
    now: () => Date.now(),
    genId: () => crypto.randomUUID(),
    getOpenWork,
  })
}
