import { buildNovelGamePlayer } from '@/core/exporter/toNovelGame'
import type { Staging } from '@/core/game'
import type { UserGameAsset } from '@/core/game/assets'
import { publicTextOf } from '@/core/glossary'
import type { Episode, GlossaryEntry, Work, WorkPlatform } from '@/core/schema'
import { WorkPresentationSchema } from '@/core/schema/work-presentation'

/**
 * novel platform への直接投稿クライアント。
 *
 * 認証は Clerk JWT（Bearer）。両アプリで同じ Clerk インスタンスを使うため
 * （執筆アカウント＝公開アカウント）、こちらのトークンをそのまま載せて呼べる。
 *
 * この機能は**無料アカウントでも使える**。課金の線は「配布」ではなく「保全」
 * （クラウド同期・版の履歴）側にある。
 *
 * 送信先は作品まるごと。再送すると platform 側で同じ作品へ完全上書きされるが、
 * 話は安定IDで突き合わせられるため、読者のいいね・投げ銭・コメントは保持される。
 * 話ごとの公開状態も作品と一緒に送り直す。
 */

type GetToken = () => Promise<string | null>

/**
 * 送信するバンドルの形式。platform 側と揃える。
 * v2 で work.platform、v3 で episodes[].visibility（話ごとの公開状態）、
 * v4 で episodes[].game（サウンドノベルの自己完結プレイヤー HTML）、
 * v5 で work.gameAssets（素材の実体を**作品ぶん1回だけ**送り、話は `asset:<id>` で参照）、
 * v6 で work.gameAssets に**音声**（運営テンプレの BGM・効果音ファイル・`data:audio/…`）を追加、
 * v7 で脚本の work.format を追加、
 * v8 で work.platform.presentation（表紙デザイン・帯・キャッチコピー・作品の雰囲気）と `gameUpdate` を追加、
 * v9 で双方向同期（groveWorkId・baseUpdatedAt・forceOverwrite・409 sync-conflict）に対応。
 */
export const SCHEMA_VERSION_GROVE_SYNC = 9
const SCHEMA_VERSION_WITH_PRESENTATION = 8
const SCHEMA_VERSION_WITH_FORMAT = 7
const SCHEMA_VERSION_WITH_SHARED_ASSETS = 5

/**
 * プレイヤー HTML が参照するフォントの配信パス（コトノハ-grove- 側が同名で持つ契約 v4）。
 * HTML へ埋めると話ごとに MB 単位で太るため、フォントだけ配信側の静的ファイルを指す。
 */
export const GAME_FONT_HREF = '/game-assets/fonts/shippori-mincho-b1.woff2'

/** platform のベースURL。未設定なら投稿UIを出さない */
export const PLATFORM_ORIGIN: string | undefined = import.meta.env.VITE_PLATFORM_ORIGIN

export const isPublishAvailable = Boolean(PLATFORM_ORIGIN)

/** 取り込みは成功したが公開はされなかった理由（契約 v2）。 */
export type PublishBlockedReason = 'declarations-missing' | 'moderated'

/** 契約の `work.platform` に載せてよいキー。ここに無いものはローカル専用。 */
export type PlatformPayload = Pick<
  WorkPlatform,
  | 'genre'
  | 'tags'
  | 'declaredAllAges'
  | 'declaredOriginal'
  | 'visibility'
  | 'isCompleted'
  | 'kind'
  | 'presentation'
>

export type PublishSuccess = {
  ok: true
  created: boolean
  episodesUpserted: number
  episodesRemoved: number
  /** 取り込み後の確認先（platform の絶対URL） */
  manageUrl: string
  /** いま公開状態か（v2）。誓約が欠けていれば取り込みは成功しても false になる。 */
  published: boolean
  /** 公開が阻まれた理由（v2）。阻まれていなければ null。 */
  publishBlocked: PublishBlockedReason | null
  /** 公開後に読者として開く先（v2・platform の絶対URL）。返らなければ undefined */
  workUrl?: string
  /** 契約 v9：grove 側の作品 UUID */
  workId?: string
  /** 契約 v9：grove 側の最新更新日時（ISO 8601） */
  serverUpdatedAt?: string
  /** 契約 v9：Pull API のパス */
  pullUrl?: string
}

/** 契約 v9：grove 側で新しい変更があり、巻き戻り防止のため 409 で拒否された応答。 */
export type PublishConflict = {
  ok: false
  conflict: true
  message: string
  workId: string
  serverUpdatedAt?: string
  pullUrl?: string
}

export type PublishFailure = {
  ok: false
  conflict?: false
  /** UI にそのまま出せる日本語メッセージ */
  message: string
  /** 作者登録が必要なとき、その導線（platform の絶対URL） */
  registerUrl?: string
  /** 作者登録がまだ。公開ページはこの場に登録フォームを出す（先方へ飛ばさない） */
  needsAuthor?: boolean
}

export type PublishResult = PublishSuccess | PublishConflict | PublishFailure

export interface PublishOptions {
  /** コンフリクト時にユーザーが明示的に「leaf の内容で上書きする」を選んだときだけ true */
  forceOverwrite?: boolean
}

/**
 * 契約に定義されたキーだけを取り出す。ローカル専用（lastPublishedAt / workUrl / manageUrl）を
 * 送っても先方に無視されるだけだが、契約外のものは出さないほうが取り決めの境界がはっきりする。
 * 中身が空なら undefined＝platform ごと省略し、v1 と同じ「公開状態を変えない」挙動に倒す。
 */
export function toPlatformPayload(platform: WorkPlatform | undefined): PlatformPayload | undefined {
  if (!platform) return undefined
  const { genre, tags, declaredAllAges, declaredOriginal, visibility, isCompleted, kind } = platform
  const presentation = WorkPresentationSchema.parse(platform.presentation)
  const payload: PlatformPayload = {
    ...(presentation ? { presentation } : {}),
    ...(genre !== undefined ? { genre } : {}),
    ...(tags !== undefined ? { tags } : {}),
    ...(declaredAllAges !== undefined ? { declaredAllAges } : {}),
    ...(declaredOriginal !== undefined ? { declaredOriginal } : {}),
    ...(visibility !== undefined ? { visibility } : {}),
    ...(isCompleted !== undefined ? { isCompleted } : {}),
    ...(kind !== undefined ? { kind } : {}),
  }
  return Object.keys(payload).length > 0 ? payload : undefined
}

/**
 * 話ごとのサウンドノベル。
 * - `v: 1`（契約 v4）＝素材を内包した自己完結プレイヤー。
 * - `v: 2`（契約 v5）＝持ち込み素材を `asset:<id>` で参照し、実体は `work.gameAssets` にまとめる。
 *   同じ立ち絵を話数ぶん送り直さないための形（投稿1回の上限に十数話で当たっていた）。
 */
export type EpisodeGamePayload = { v: 1; html: string } | { v: 2; html: string; assets: string[] }

/** 作品ぶんの素材の実体（契約 v5）。話の `asset:<id>` はここを指す。 */
export interface BundleGameAsset {
  id: string
  dataUrl: string
}

/**
 * 送信する話。契約 v3 で `visibility`（話ごとの公開状態）、
 * v4 で `game`（サウンドノベルのプレイヤー HTML）を載せられるようになった。
 */
export type BundleEpisode = Episode & { visibility?: 'draft' | 'public'; game?: EpisodeGamePayload }

/** 契約 v4 でサウンドノベルを載せるときに渡す材料（作品ぶんの演出譜と手元の素材）。 */
export interface NovelGameBundleInput {
  stagings: Staging[]
  gameAssets: UserGameAsset[]
  /**
   * false ＝「サウンドノベルにする話がもう無い」の宣言。v4 は名乗るが game は 1 つも載せない
   * ＝先方が既存のプレイヤーを消す（v3 に落とすと旧クライアントと区別できず消せない）。
   * 省略は true。
   */
  enabled?: boolean
}

/** 送信する作品。ローカル専用キーを落とし、話に公開状態を載せた形。 */
export type BundleWork = Omit<
  Work,
  | 'episodes'
  | 'platform'
  | 'format'
  | 'synopsis'
  | 'manuscriptImport'
  | 'groveWorkId'
  | 'groveSyncedAt'
> & {
  format?: 'script'
  episodes: BundleEpisode[]
  platform: PlatformPayload
  /** 契約 v5：話から参照される素材の実体（使われた分だけ・1作品1回） */
  gameAssets?: BundleGameAsset[]
}

/**
 * 話ごとの公開状態を、送信する話の形（契約 v3 の `episodes[].visibility`）へ移す。
 *
 * 下書きも含めて全話ぶんを明示する。記録の無い話には旧形式の作品の公開状態を使う。
 */
export function toBundleEpisodes(work: Work): BundleEpisode[] {
  const fallback = work.platform?.visibility ?? 'draft'
  const byId = work.platform?.episodeVisibility
  return work.episodes.map((ep) => ({ ...ep, visibility: byId?.[ep.id] ?? fallback }))
}

/**
 * この話をサウンドノベルにするか。**作者が明示的に ON にした話だけ**（D-GAME-EPISODE-PICK）。
 *
 * 演出の有無で推し量らない。演出は書きかけの状態でも保存される——それを「出したい」と
 * 読み替えると、調整の途中の話が黙って読者に出てしまう。公開は必ず作者の一手で決まる。
 */
export function novelGameEpisodeOf(
  map: Record<string, boolean> | undefined,
  episodeId: string,
): boolean {
  return map?.[episodeId] === true
}

/** 演出譜が「付いている」と言えるか（器だけ作られて中身が空のものは数えない）。 */
export function hasStagingCues(staging: Staging | undefined): boolean {
  return (staging?.cues.length ?? 0) > 0
}

/**
 * 契約 v4：公開する話にサウンドノベル（自己完結プレイヤー HTML）を添える。
 * 対象は **公開作品の公開話のうち、作者が行ごとのスイッチで ON にした話だけ**
 * （下書きの話には作らない＝読者に出ない分で太らせない）。選ばれていない話は
 * 演出譜が付いていても載せない＝調整中の話が黙って出ることはない。
 * 演出譜が無い話も、作者が選べば「演出ゼロでプレイできる」不変条件どおり成立する。
 *
 * **載せなかった話は先方でプレイヤーが外れる**（v4 は全話ぶんの宣言）。
 * つまり行ごとのスイッチを切ることが、そのまま「この話のゲームをやめる」になる。
 */
export function attachEpisodeGames(
  work: Work,
  episodes: BundleEpisode[],
  novelGame: NovelGameBundleInput,
): { episodes: BundleEpisode[]; withGame: boolean; assets: BundleGameAsset[]; shared: boolean } {
  // enabled: false は「やめた」の宣言＝v4 のまま game を載せない（先方が既存分を消す）。
  // **公開判定より先に見る**：下書きへ戻すのと同時に切っても、宣言は先方へ届かせる
  // （ここで v2/v3 に落とすと先方は据え置き＝あとで再公開したとき古いプレイヤーが復活する）
  if (novelGame.enabled === false) {
    return { episodes, withGame: episodes.length > 0, assets: [], shared: false }
  }
  const stagingByEpisode = new Map(novelGame.stagings.map((s) => [s.episodeId, s]))
  const selected = work.platform?.novelGameEpisodes
  let withGame = false
  // 話をまたいで使われた素材の id。実体は作品ぶん1回だけ送る（契約 v5）
  const usedAssetIds = new Set<string>()
  const next = episodes.map((ep): BundleEpisode => {
    if (ep.visibility !== 'public') return ep
    if (!novelGameEpisodeOf(selected, ep.id)) return ep
    const staging = stagingByEpisode.get(ep.id)
    const source = work.episodes.find((e) => e.id === ep.id)
    if (!source) return ep
    const { html, assetIds } = buildNovelGamePlayer(work, source, staging, {
      fontHref: GAME_FONT_HREF,
      gameAssets: novelGame.gameAssets,
    })
    withGame = true
    // 持ち込み素材を使わない話は自己完結（v: 1）のまま＝**使わない版は名乗らない**。
    // テンプレだけの作品は、先方が v5 を知らなくても今までどおり投稿できる
    if (assetIds.length === 0) return { ...ep, game: { v: 1, html } }
    for (const id of assetIds) usedAssetIds.add(id)
    return { ...ep, game: { v: 2, html, assets: assetIds } }
  })
  const assets = novelGame.gameAssets
    .filter((a) => usedAssetIds.has(a.id))
    .map((a): BundleGameAsset => ({ id: a.id, dataUrl: a.dataUrl }))
  return { episodes: next, withGame, assets, shared: assets.length > 0 }
}

/**
 * 送信する用語集を組み立てる。**作者メモ（authorNote）と対話ノート（dialog）は必ず落とす**。
 *
 * 用語集そのものは読者に見せる前提で送っている（先方が初出の話まで読んだ読者に開く＝段階公開）。
 * その中で authorNote だけは「項目に紐づくが、まだ読者に見せない情報」の置き場なので、
 * ここで確実に取り除く。作品全体の設定・執筆の決め事はプロットの世界観設定側にあり、
 * プロットはそもそもこのバンドルに載らない。
 *
 * 公開情報は 1 欄（D-GLOS-PUBLIC-ONE）：ローカルに旧形式（summary + body）が残っていても、
 * ここで summary へ一本化して送る＝先方は summary だけ読めば公開情報の全文になる。
 */
function toBundleGlossary(glossary: GlossaryEntry[] | undefined): GlossaryEntry[] | undefined {
  if (!glossary) return undefined
  return glossary.map((entry) => {
    // 対話ノート（dialog）も第 1 段では契約に載せない（D-DLG-PUBLISH）＝作者メモと同じく落とす。
    const {
      authorNote: _authorNote,
      body: _body,
      summary: _summary,
      dialog: _dialog,
      dialogVersion: _dialogVersion,
      ...rest
    } = entry
    const merged = publicTextOf(entry)
    return merged ? { ...rest, summary: merged } : rest
  })
}

/** 送信するバンドルの work を組み立てる（契約に無いローカル専用キーを落とす）。 */
export function toBundleWork(work: Work, novelGame?: NovelGameBundleInput): BundleWork {
  // 梗概（結末まで書く提出用のあらすじ）は読者に見せない。契約にも無い。
  // groveWorkId / groveSyncedAt は POST ボディのトップレベルへ載せるため work からは外す。
  const {
    platform: _local,
    episodes: _episodes,
    glossary,
    format,
    synopsis: _synopsis,
    manuscriptImport: _manuscriptImport,
    groveWorkId: _groveWorkId,
    groveSyncedAt: _groveSyncedAt,
    ...rest
  } = work
  const sendable = toBundleGlossary(glossary)
  let episodes = toBundleEpisodes(work)
  const visibility = episodes.some((ep) => ep.visibility === 'public') ? 'public' : 'draft'
  let gameAssets: BundleGameAsset[] = []
  if (novelGame) {
    const attached = attachEpisodeGames(work, episodes, novelGame)
    episodes = attached.episodes
    gameAssets = attached.assets
  }
  return {
    ...rest,
    ...(format === 'script' ? { format } : {}),
    ...(sendable ? { glossary: sendable } : {}),
    episodes,
    platform: { ...toPlatformPayload(work.platform), visibility },
    ...(gameAssets.length > 0 ? { gameAssets } : {}),
  }
}

/**
 * 「公開して投稿」を選べるか。誓約 2 つが揃っていることが条件で、これは platform 側の
 * DB 制約と同じ。揃わないまま public を送っても、取り込みは通るが公開はされない。
 */
export function canPublishPublicly(
  platform: Pick<WorkPlatform, 'declaredAllAges' | 'declaredOriginal'> | undefined,
): boolean {
  return platform?.declaredAllAges === true && platform?.declaredOriginal === true
}

/** 公開が阻まれた理由を、作者に「何が足りないか」が伝わる日本語にする。 */
export function describePublishBlocked(reason: PublishBlockedReason): string {
  if (reason === 'declarations-missing') {
    return '投稿は下書きとして保存されました。公開するには、「全年齢」と「一次創作」の2つの約束にチェックを入れて、もう一度「公開状態を更新」してください。'
  }
  return '投稿は保存できましたが、この作品は コトノハ-grove- の運営が非表示にしているため公開できません。コトノハ-grove- の管理画面をご確認ください。'
}

/**
 * 作品を platform へ送る（契約 v9：双方向同期・巻き戻り防止対応）。
 * `work.groveWorkId` と `work.groveSyncedAt`（`baseUpdatedAt`）をトップレベルに添える。
 * 競合（409 `sync-conflict`）が返ったら `conflict: true` で返し、ユーザーが明示的に上書きを
 * 選んだときだけ `options.forceOverwrite: true` で再送する。
 */
export async function publishWorkToPlatform(
  getToken: GetToken,
  work: Work,
  novelGame?: NovelGameBundleInput,
  options?: PublishOptions,
): Promise<PublishResult> {
  if (!PLATFORM_ORIGIN) {
    return { ok: false, message: '公開先が設定されていません' }
  }

  const jwt = await getToken()
  if (!jwt) {
    return { ok: false, message: '公開するにはサインインが必要です' }
  }

  const bundleWork = toBundleWork(work, novelGame)
  // v8/v9 ではトップレベル `gameUpdate: true` のときだけ grove がサウンドノベルの更新を適用する。
  const withGame =
    bundleWork.episodes.some((ep) => ep.game) ||
    (novelGame !== undefined &&
      bundleWork.episodes.length > 0 &&
      (bundleWork.platform.visibility === 'public' || novelGame.enabled === false))
  const requestBody: Record<string, unknown> = {
    schemaVersion: SCHEMA_VERSION_GROVE_SYNC,
    ...(withGame ? { gameUpdate: true } : {}),
    work: bundleWork,
    ...(work.groveWorkId ? { groveWorkId: work.groveWorkId } : {}),
    ...(work.groveSyncedAt ? { baseUpdatedAt: work.groveSyncedAt } : {}),
    ...(options?.forceOverwrite ? { forceOverwrite: true } : {}),
  }

  let res: Response
  try {
    res = await fetch(`${PLATFORM_ORIGIN}/api/import/kotonoha`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${jwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(requestBody),
    })
  } catch {
    return { ok: false, message: '公開先に接続できませんでした。通信環境を確認してください' }
  }

  let payload: Record<string, unknown> = {}
  try {
    payload = (await res.json()) as Record<string, unknown>
  } catch {
    // 本文が読めなくてもステータスから判断する
  }

  if (res.ok) {
    return {
      ok: true,
      created: payload.created === true,
      episodesUpserted: typeof payload.episodesUpserted === 'number' ? payload.episodesUpserted : 0,
      episodesRemoved: typeof payload.episodesRemoved === 'number' ? payload.episodesRemoved : 0,
      manageUrl: `${PLATFORM_ORIGIN}${typeof payload.manageUrl === 'string' ? payload.manageUrl : '/dashboard'}`,
      published: payload.published === true,
      publishBlocked: toBlockedReason(payload.publishBlocked),
      // v1 の platform は workUrl を返さない。無ければキーごと持たない（公開ページ導線を出さない）。
      ...(typeof payload.workUrl === 'string'
        ? { workUrl: `${PLATFORM_ORIGIN}${payload.workUrl}` }
        : {}),
      ...(typeof payload.workId === 'string' ? { workId: payload.workId } : {}),
      ...(typeof payload.serverUpdatedAt === 'string'
        ? { serverUpdatedAt: payload.serverUpdatedAt }
        : {}),
      ...(typeof payload.pullUrl === 'string' ? { pullUrl: payload.pullUrl } : {}),
    }
  }

  // 契約 v9：grove 側で新しい変更が行われている（409 sync-conflict）。
  if (res.status === 409 && payload.error === 'sync-conflict') {
    const workId = typeof payload.workId === 'string' ? payload.workId : (work.groveWorkId ?? '')
    return {
      ok: false,
      conflict: true,
      message:
        typeof payload.message === 'string'
          ? payload.message
          : 'コトノハ-grove- 側で新しい変更が行われています。先に変更を取り込むか、上書き送信を選んでください。',
      workId,
      ...(typeof payload.serverUpdatedAt === 'string'
        ? { serverUpdatedAt: payload.serverUpdatedAt }
        : {}),
      ...(typeof payload.pullUrl === 'string' ? { pullUrl: payload.pullUrl } : {}),
    }
  }

  // 先方がまだこの版を知らないときの案内（supported を添えて返る契約）。
  if (payload.error === 'unsupported-schema-version') {
    const supported = typeof payload.supported === 'number' ? payload.supported : 0
    return {
      ok: false,
      message:
        bundleWork.platform.presentation && supported < SCHEMA_VERSION_WITH_PRESENTATION
          ? '公開先がまだ表紙デザイン・帯・雰囲気の設定に対応していません。設定を外してから、もう一度お試しください。'
          : bundleWork.format && supported < SCHEMA_VERSION_WITH_FORMAT
            ? '公開先がまだ脚本の体裁に対応していません。作品情報で形式を小説にしてから、もう一度お試しください。'
            : supported >= SCHEMA_VERSION_WITH_SHARED_ASSETS
              ? '公開先がまだ音の素材（BGM・効果音）に対応していません。演出から BGM と効果音を外してから、もう一度お試しください。'
              : '公開先がまだビジュアルノベル公開に対応していません。話ごとの「ビジュアルノベル」をすべて切ってから、もう一度お試しください。',
    }
  }
  const message = typeof payload.message === 'string' ? payload.message : defaultMessage(res.status)
  const registerUrl =
    typeof payload.registerUrl === 'string' ? `${PLATFORM_ORIGIN}${payload.registerUrl}` : undefined
  return {
    ok: false,
    message,
    registerUrl,
    ...(payload.error === 'not-author' ? { needsAuthor: true } : {}),
  }
}

/** 知らない理由コードが増えても壊れないよう、契約で決まった 2 つ以外は「阻まれていない」に倒す。 */
function toBlockedReason(raw: unknown): PublishBlockedReason | null {
  return raw === 'declarations-missing' || raw === 'moderated' ? raw : null
}

function defaultMessage(status: number): string {
  if (status === 401) return '公開するにはサインインが必要です'
  if (status === 413) return '作品が大きすぎます。話を分けて送ってください'
  if (status === 503) return '公開先が一時的に利用できません。時間をおいて試してください'
  return '公開に失敗しました。時間をおいて試してください'
}
