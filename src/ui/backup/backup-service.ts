import { type BackupState, deserializeBackup, serializeBackup } from '@/core/backup'
import { createBackupArchive, readBackupArchive } from '@/core/backup/archive'
import { ProfileRepository } from '@/core/profile'
import { ActivityRepository } from '@/core/storage/activityRepository'
import { GameAssetRepository } from '@/core/storage/gameAssetRepository'
import { IdbStore } from '@/core/storage/idbStore'
import { IdeaRepository } from '@/core/storage/ideaRepository'
import { NameDismissalRepository } from '@/core/storage/nameDismissalRepository'
import { PlotRepository } from '@/core/storage/plotRepository'
import { ProofreadRepository } from '@/core/storage/proofreadRepository'
import { ProofreadRulesRepository } from '@/core/storage/proofreadRulesRepository'
import { StagingRepository } from '@/core/storage/stagingRepository'
import { StructureRepository } from '@/core/storage/structureRepository'
import { WorkRepository } from '@/core/storage/workRepository'
import { SyncBaseRepository } from '@/core/sync/syncBaseRepository'
import {
  createBackup as apiCreate,
  deleteBackup as apiDelete,
  getBackup as apiGet,
  getLiveBackup as apiGetLive,
  getLiveMeta as apiGetLiveMeta,
  listBackups as apiList,
  putLiveBackup as apiPutLive,
  type BackupSummary,
  type LiveMeta,
} from '@/ui/_api/backup'
import { NarrationBackupIO } from '@/ui/narration/backup'
import { pauseNarrations, resumeNarrations } from '@/ui/narration/service'
import { withSyncSuspended } from '@/ui/sync/sync-gate'

export type { BackupSummary, LiveMeta }

/** バックアップ・サービスが必要とする I/O（テスト時に差し替え可能）。 */
export interface BackupDeps {
  gather(): Promise<BackupState>
  /** 全置換で現在のローカル状態を上書きする（不可逆・呼び出し前に安全退避済み）。 */
  replaceAll(state: BackupState): Promise<void>
  createRemote(plaintext: string): Promise<{ id: string; createdAt: number } | null>
  /**
   * ライブスナップショットの上書き。未取り込みの AI 編集があると 'ai_edit_pending'
   * （サーバが拒否＝AI の成果を守る）。force は取り込み直後のリセット専用。
   */
  putLiveRemote(
    plaintext: string,
    opts?: { force?: boolean; etag?: string },
  ): Promise<'ok' | 'ai_edit_pending' | 'failed'>
  /** ライブスナップショット（AI の書き込み反映先）を平文で取得。無ければ null。 */
  getLiveRemote(): Promise<{ plaintext: string; etag: string | null } | null>
  /** ライブスナップショットの軽量メタ（有無・AI 最終編集時刻）。 */
  getLiveMeta(): Promise<LiveMeta | null>
  listRemote(): Promise<BackupSummary[]>
  getRemote(id: string): Promise<string | null>
  deleteRemote(id: string): Promise<boolean>
  now(): number
}

export interface BackupService {
  /** 現在の全状態をクラウドへ手動バックアップ。成功で要約、失敗/未ログインで null。 */
  backupNow(): Promise<BackupSummary | null>
  /** バックアップ一覧（新しい順）。 */
  list(): Promise<BackupSummary[]>
  /**
   * 指定バックアップでローカル全体を置換（復元）。成功で true。
   * `backupCurrent: true` のときだけ、置換前に現在の状態をクラウドへ安全退避する（任意）。
   */
  restore(id: string, opts?: { backupCurrent?: boolean }): Promise<boolean>
  /** バックアップ 1 件を削除。 */
  remove(id: string): Promise<boolean>
  /** ライブスナップショットへ push。未取り込みの AI 編集があると 'ai_edit_pending'。 */
  pushLive(): Promise<'ok' | 'ai_edit_pending' | 'failed'>
  /** ライブスナップショットの有無・AI 最終編集時刻（取り込み画面の表示用）。 */
  liveInfo(): Promise<LiveMeta | null>
  /**
   * AI がライブスナップショットに書いた変更をローカルへ取り込む（全置換）。live 無し/失敗は false。
   * `backupCurrent: true` のときだけ、置換前に現在の状態をクラウドへ安全退避する（任意）。
   */
  pullLive(opts?: { backupCurrent?: boolean }): Promise<boolean>
}

/** 純ロジック（直列化）と注入 I/O を束ねる。破壊的処理（restore の replaceAll）の単一経路。 */
export function createBackupService(deps: BackupDeps): BackupService {
  return {
    async backupNow() {
      const plaintext = serializeBackup(await deps.gather(), deps.now())
      const res = await deps.createRemote(plaintext)
      return res ? { ...res, size: plaintext.length } : null
    },
    list: () => deps.listRemote(),
    async restore(id, opts = {}) {
      // 任意の安全網：希望時だけ、全置換の前に現在のローカル状態をクラウドへ退避する
      // （常に退避するとバックアップが増え続けるため、ユーザーが選べるようにした）。
      if (opts.backupCurrent) {
        if (!(await deps.createRemote(serializeBackup(await deps.gather(), deps.now()))))
          return false
      }
      const json = await deps.getRemote(id)
      if (!json) return false
      const backup = deserializeBackup(json) // version/スキーマ検証。壊れていれば throw して置換しない。
      await deps.replaceAll({
        works: backup.works,
        trash: backup.trash,
        profile: backup.profile,
        activity: backup.activity,
        ideas: backup.ideas,
        structures: backup.structures,
        plots: backup.plots,
        stagings: backup.stagings,
        proofreads: backup.proofreads,
        nameDismissals: backup.nameDismissals,
        proofreadRules: backup.proofreadRules,
        gameAssets: backup.gameAssets,
        narrations: backup.narrations,
      })
      return true
    },
    remove: (id) => deps.deleteRemote(id),
    async pushLive() {
      // 未取り込みの AI 編集があるときはサーバが拒否する（'ai_edit_pending'）。
      // 呼び出し側はそれを見て「AI の変更が待っています」と知らせる。
      try {
        return await deps.putLiveRemote(serializeBackup(await deps.gather(), deps.now()))
      } catch {
        return 'failed'
      }
    },
    liveInfo: () => deps.getLiveMeta(),
    async pullLive(opts = {}) {
      // 復元と同じ安全網：希望時だけ、全置換の前に現在のローカル状態をクラウドへ退避する。
      if (opts.backupCurrent) {
        if (!(await deps.createRemote(serializeBackup(await deps.gather(), deps.now()))))
          return false
      }
      const live = await deps.getLiveRemote()
      if (!live) return false
      const backup = deserializeBackup(live.plaintext) // スキーマを確認してから置換する。
      await deps.replaceAll({
        works: backup.works,
        trash: backup.trash,
        profile: backup.profile,
        activity: backup.activity,
        ideas: backup.ideas,
        structures: backup.structures,
        plots: backup.plots,
        stagings: backup.stagings,
        proofreads: backup.proofreads,
        nameDismissals: backup.nameDismissals,
        proofreadRules: backup.proofreadRules,
        gameAssets: backup.gameAssets,
        narrations: backup.narrations,
      })
      // 取得した版の目印だけを消す。取り込み中に届いた次の MCP 更新はクラウドに残す。
      // ETag が取れない旧サーバ応答でも、端末への取り込みは成立する。
      if (live.etag) await deps.putLiveRemote(live.plaintext, { force: true, etag: live.etag })
      return true
    },
  }
}

/**
 * 課金に依存しないローカル I/O（gather＝全状態収集 / replaceAll＝全置換）。
 * IndexedDB('novel-studio') 上の Repository を束ねる。ローカル・クラウド双方の土台。
 */
export function createLocalBackupIO(
  narration = new NarrationBackupIO(),
): Pick<BackupDeps, 'gather' | 'replaceAll'> {
  const store = new IdbStore('novel-studio')
  const repo = new WorkRepository(store)
  const profileRepo = new ProfileRepository(store)
  const activityRepo = new ActivityRepository(store)
  const ideaRepo = new IdeaRepository(store)
  const structureRepo = new StructureRepository(store)
  const plotRepo = new PlotRepository(store)
  const stagingRepo = new StagingRepository(store)
  const proofreadRepo = new ProofreadRepository(store)
  const nameDismissalRepo = new NameDismissalRepository(store)
  const proofreadRulesRepo = new ProofreadRulesRepository(store)
  const gameAssetRepo = new GameAssetRepository(store)
  const syncBases = new SyncBaseRepository(store)
  return {
    gather: async () => ({
      works: await repo.listWorksFull(),
      trash: await repo.listTrashFull(),
      profile: await profileRepo.get(),
      activity: await activityRepo.list(),
      ideas: await ideaRepo.list(),
      structures: await structureRepo.list(),
      plots: await plotRepo.list(),
      stagings: await stagingRepo.list(),
      proofreads: await proofreadRepo.list(),
      nameDismissals: await nameDismissalRepo.list(),
      proofreadRules: await proofreadRulesRepo.list(),
      gameAssets: await gameAssetRepo.list(),
      narrations: await narration.gatherAll(),
    }),
    // 全置換は自動同期と**排他**で行う（sync-gate）。同期は 5〜10 秒おきに走るので、
    // 置換の最中に走っている reconcile が base を書き戻すと、base 全消しの意味が消えて
    // 次の同期が「base はあるのにローカルに無い」＝削除済みと誤認し、サーバから purge
    // してしまう（AI の変更の取り込み・クラウド復元・ファイル取り込みに共通の事故）。
    replaceAll: (state) =>
      withSyncSuspended(async () => {
        if (state.narrations) await narration.prepare(state.narrations)
        try {
          await pauseNarrations(narration.owner)
          await repo.replaceAll(state.works, state.trash)
          await profileRepo.save(state.profile)
          await activityRepo.replaceAll(state.activity)
          await ideaRepo.replaceAll(state.ideas)
          await structureRepo.replaceAll(state.structures)
          await plotRepo.replaceAll(state.plots)
          await stagingRepo.replaceAll(state.stagings)
          await proofreadRepo.replaceAll(state.proofreads)
          await nameDismissalRepo.replaceAll(state.nameDismissals)
          await proofreadRulesRepo.replaceAll(state.proofreadRules)
          await gameAssetRepo.replaceAll(state.gameAssets)
          if (state.narrations) {
            const entries = state.narrations.map((entry) => ({
              ...entry,
              record: { ...entry.record, updatedAt: Date.now() },
            }))
            await narration.repository.replaceAll(entries.map((entry) => entry.record))
            await narration.apply(entries)
          }
          // 同期 base（最後に同期した点の記録）は復元後の実態と食い違うため全消しする。
          // 消すとこの端末は「新品」として三方向差分に入り、復元で消えた作品を誤って
          // リモート purge する事故（base 残留→ケース6誤爆）を防げる。
          await syncBases.clearAll()
        } finally {
          await resumeNarrations(narration.owner)
        }
      }),
  }
}

/** 本番用：ローカル I/O と `/api/backup` を結線する（クラウドバックアップ・要ログイン）。 */
export function createDefaultBackupService(
  getToken: () => Promise<string | null>,
  owner = 'local',
): BackupService {
  const narration = new NarrationBackupIO(owner, getToken)
  const io = createLocalBackupIO(narration)
  return createBackupService({
    gather: async () => {
      const state = await io.gather()
      await narration.upload(state.narrations ?? [])
      return state
    },
    replaceAll: io.replaceAll,
    createRemote: (plaintext) => apiCreate(getToken, plaintext),
    putLiveRemote: (plaintext, opts) => apiPutLive(getToken, plaintext, opts),
    getLiveRemote: () => apiGetLive(getToken),
    getLiveMeta: () => apiGetLiveMeta(getToken),
    listRemote: () => apiList(getToken),
    getRemote: (id) => apiGet(getToken, id),
    deleteRemote: (id) => apiDelete(getToken, id),
    now: () => Date.now(),
  })
}

/** ローカル（ファイル）バックアップ。課金非依存で全状態を平文 JSON 化／全置換で復元する。 */
export interface LocalBackupService {
  /** 現在の全状態を平文 JSON（CloudBackup 形式）で書き出す。 */
  exportPlaintext(): Promise<string>
  exportFile?(): Promise<{ data: Uint8Array; mime: string; extension: string }>
  restoreFile?(bytes: Uint8Array): Promise<void>
  /** バックアップ JSON でローカル全体を置換（復元）。不可逆。壊れた JSON は throw。 */
  restorePlaintext(json: string): Promise<void>
}

/**
 * 本番用：ローカル I/O だけで完結するファイルバックアップ（誰でも使える）。
 * io/now はテスト時に注入可能。
 */
export function createLocalBackupService(
  io: Pick<BackupDeps, 'gather' | 'replaceAll'> = createLocalBackupIO(),
  now: () => number = () => Date.now(),
  narration = new NarrationBackupIO(),
): LocalBackupService {
  return {
    exportPlaintext: async () => serializeBackup(await io.gather(), now()),
    exportFile: async () => {
      const state = await io.gather()
      const audio = new Map<string, Uint8Array>()
      for (const entry of state.narrations ?? [])
        for (const [id, hash] of Object.entries(entry.audio))
          if (!audio.has(hash))
            audio.set(hash, new Uint8Array(await (await narration.audio(id)).arrayBuffer()))
      return {
        data: createBackupArchive(serializeBackup(state, now()), audio),
        mime: 'application/zip',
        extension: 'zip',
      }
    },
    restoreFile: async (bytes) => {
      const { json, audio } = readBackupArchive(bytes)
      const state = deserializeBackup(json)
      await narration.prepare(state.narrations ?? [], audio)
      await io.replaceAll(state)
    },
    restorePlaintext: async (json) => {
      await io.replaceAll(deserializeBackup(json))
    },
  }
}
