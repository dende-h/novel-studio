import { prepareGroveBody } from '@/core/exporter/toGroveBody'
import { buildNovelGamePlayer } from '@/core/exporter/toNovelGame'
import type { Staging } from '@/core/game'
import type { UserGameAsset } from '@/core/game/assets'
import { publicTextOf } from '@/core/glossary'
import {
  type Episode,
  type GlossaryEntry,
  MAX_DESCRIPTION_LENGTH,
  type Work,
  type WorkPlatform,
} from '@/core/schema'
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
 * つまり「公開／下書きの切り替え」も、visibility だけ変えた再送で安全に行える。
 */

type GetToken = () => Promise<string | null>

/**
 * 送信するバンドルの形式。platform 側と揃える。
 * v2 で work.platform、v3 で episodes[].visibility（話ごとの公開状態）、
 * v4 で episodes[].game（サウンドノベルの自己完結プレイヤー HTML）、
 * v5 で work.gameAssets（素材の実体を**作品ぶん1回だけ**送り、話は `asset:<id>` で参照）、
 * v8 で work.platform.presentation（気分・キャッチコピー・装丁・帯）と gameUpdate（プレイヤー更新の指定）を追加。
 * v7 は脚本の work.format を追加（小説では従来の版を維持）。
 * v6 で work.gameAssets に**音声**（運営テンプレの BGM・効果音ファイル・`data:audio/…`）を追加。
 *
 * 使わない機能の版は名乗らない（**最小の版で送る**）。先方が新しい版を知らないあいだも
 * 「本文の更新だけは通る」ようにしておく（新しすぎるバンドルは 409 で弾かれる契約）。
 */
const SCHEMA_VERSION_WITH_GAME_UPDATE = 8
const SCHEMA_VERSION_WITH_FORMAT = 7
const SCHEMA_VERSION_WITH_AUDIO_ASSETS = 6
const SCHEMA_VERSION_WITH_SHARED_ASSETS = 5
const SCHEMA_VERSION_WITH_GAME = 4
const SCHEMA_VERSION_WITH_EPISODES = 3
const SCHEMA_VERSION_BASE = 2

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
}

export type PublishFailure = {
  ok: false
  /** UI にそのまま出せる日本語メッセージ */
  message: string
  /** 作者登録が必要なとき、その導線（platform の絶対URL） */
  registerUrl?: string
  /** 作者登録がまだ。公開ページはこの場に登録フォームを出す（先方へ飛ばさない） */
  needsAuthor?: boolean
}

export type PublishResult = PublishSuccess | PublishFailure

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
export type BundleWork = Omit<Work, 'episodes' | 'platform' | 'format' | 'synopsis'> & {
  format?: 'script'
  episodes: BundleEpisode[]
  platform?: PlatformPayload
  /** 契約 v5：話から参照される素材の実体（使われた分だけ・1作品1回） */
  gameAssets?: BundleGameAsset[]
}

/**
 * 話ごとの公開状態を、送信する話の形（契約 v3 の `episodes[].visibility`）へ移す。
 *
 * 載せるのは**作品を公開するときだけ**。下書きのまま送る作品で話ごとの状態を宣言しても
 * 先方は効かせないし、こちらから「公開」と言い続ける理由も無い。
 * 記録の無い話は作品の公開状態（＝公開）に従うので、明示して全話ぶんの宣言にする
 * （契約は「1つでも載っていれば全話ぶんの宣言」＝部分更新はしない）。
 */
export function toBundleEpisodes(work: Work): { episodes: BundleEpisode[]; declared: boolean } {
  if (work.platform?.visibility !== 'public') {
    return { episodes: work.episodes, declared: false }
  }
  const byId = work.platform.episodeVisibility ?? {}
  return {
    episodes: work.episodes.map((ep) => ({ ...ep, visibility: byId[ep.id] ?? 'public' })),
    // 話が1つも無ければ何も宣言していないのと同じ（v2 のまま送る）
    declared: work.episodes.length > 0,
  }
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
  if (work.platform?.visibility !== 'public') {
    return { episodes, withGame: false, assets: [], shared: false }
  }
  const stagingByEpisode = new Map(novelGame.stagings.map((s) => [s.episodeId, s]))
  const selected = work.platform?.novelGameEpisodes
  let withGame = false
  // 話をまたいで使われた素材の id。実体は作品ぶん1回だけ送る（契約 v5）
  const usedAssetIds = new Set<string>()
  const next = episodes.map((ep): BundleEpisode => {
    if (ep.visibility === 'draft') return ep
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
  const {
    platform: _local,
    episodes: _episodes,
    glossary,
    format,
    synopsis: _synopsis,
    manuscriptImport: _manuscriptImport,
    ...rest
  } = work
  const payload = toPlatformPayload(work.platform)
  const sendable = toBundleGlossary(glossary)
  let episodes = toBundleEpisodes(work).episodes.map((episode) => ({
    ...episode,
    blocks: prepareGroveBody(episode.blocks).blocks,
  }))
  let gameAssets: BundleGameAsset[] = []
  if (novelGame) {
    const attached = attachEpisodeGames({ ...work, episodes }, episodes, novelGame)
    episodes = attached.episodes
    gameAssets = attached.assets
  }
  const base: BundleWork = {
    ...rest,
    ...(format === 'script' ? { format } : {}),
    ...(sendable ? { glossary: sendable } : {}),
    episodes,
    ...(gameAssets.length > 0 ? { gameAssets } : {}),
  }
  return payload ? { ...base, platform: payload } : base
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
    return '投稿は保存できましたが、まだ公開されていません。「全年齢向け」と「一次創作」の2つの誓約にチェックを入れて、もう一度「公開して投稿」してください。'
  }
  return '投稿は保存できましたが、この作品は コトノハ-grove- の運営が非表示にしているため公開できません。コトノハ-grove- の管理画面をご確認ください。'
}

/** 取り込み済みの作品やライブラリからの再送でも、投稿時に同じ上限を使う。 */
export function validatePublishDescription(description: string): string | null {
  return description.length > MAX_DESCRIPTION_LENGTH
    ? `あらすじは${MAX_DESCRIPTION_LENGTH}字までです。公開の管理で短くしてから、もう一度お試しください。`
    : null
}

/** 作品を送る。'preserve' は公開先にあるプレイヤーを維持する指定（契約 v8）。 */
export async function publishWorkToPlatform(
  getToken: GetToken,
  work: Work,
  game?: NovelGameBundleInput | 'preserve',
): Promise<PublishResult> {
  if (!PLATFORM_ORIGIN) {
    return { ok: false, message: '公開先が設定されていません' }
  }

  const descriptionError = validatePublishDescription(work.description ?? '')
  if (descriptionError) return { ok: false, message: descriptionError }

  const jwt = await getToken()
  if (!jwt) {
    return { ok: false, message: '公開するにはサインインが必要です' }
  }

  const novelGame = game === 'preserve' ? undefined : game
  const bundleWork = toBundleWork(work, novelGame)
  // 「やめた」の宣言（enabled: false）でも v4 を名乗る＝先方が既存プレイヤーを消せる。
  // 宣言は作品が下書きでも有効（attachEpisodeGames の注記を参照）
  const withGame =
    bundleWork.episodes.some((ep) => ep.game) ||
    (novelGame !== undefined &&
      work.episodes.length > 0 &&
      (work.platform?.visibility === 'public' || novelGame.enabled === false))
  const withPresentation = bundleWork.platform?.presentation !== undefined
  // 脚本は v7 でも送れるが、下書き化で v7 を使うと grove が同梱されていないプレイヤーを外す。
  const preserveGames =
    game === 'preserve' ||
    (bundleWork.format === 'script' && work.platform?.visibility === 'draft' && !withGame)
  const withAudio = bundleWork.gameAssets?.some((a) => a.dataUrl.startsWith('data:audio/'))
  const withImages = bundleWork.gameAssets?.some((a) => a.dataUrl.startsWith('data:image/'))
  const schemaVersion = Math.max(
    withPresentation || preserveGames ? SCHEMA_VERSION_WITH_GAME_UPDATE : SCHEMA_VERSION_BASE,
    bundleWork.format ? SCHEMA_VERSION_WITH_FORMAT : SCHEMA_VERSION_BASE,
    withAudio ? SCHEMA_VERSION_WITH_AUDIO_ASSETS : SCHEMA_VERSION_BASE,
    bundleWork.gameAssets ? SCHEMA_VERSION_WITH_SHARED_ASSETS : SCHEMA_VERSION_BASE,
    withGame ? SCHEMA_VERSION_WITH_GAME : SCHEMA_VERSION_BASE,
    bundleWork.episodes.some((episode) => episode.visibility !== undefined)
      ? SCHEMA_VERSION_WITH_EPISODES
      : SCHEMA_VERSION_BASE,
  )
  let res: Response
  try {
    res = await fetch(`${PLATFORM_ORIGIN}/api/import/kotonoha`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${jwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        schemaVersion,
        ...(schemaVersion >= SCHEMA_VERSION_WITH_GAME_UPDATE && withGame
          ? { gameUpdate: true }
          : {}),
        work: bundleWork,
      }),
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
    }
  }

  if (payload.error === 'unsupported-schema-version') {
    const supported = typeof payload.supported === 'number' ? payload.supported : 0
    const steps: string[] = []
    if (withPresentation && supported < SCHEMA_VERSION_WITH_GAME_UPDATE) {
      steps.push('公開の管理で「見た目の送信設定をすべて外す」を選んでください。')
    }
    if (bundleWork.format && supported < SCHEMA_VERSION_WITH_FORMAT) {
      steps.push('作品情報で形式を小説に変更してください。')
    }
    if (
      withGame &&
      (supported < SCHEMA_VERSION_WITH_GAME ||
        (withImages && supported < SCHEMA_VERSION_WITH_SHARED_ASSETS))
    ) {
      if (novelGame?.enabled !== false)
        steps.push('話ごとの「サウンドノベル」をすべて切ってください。')
    } else if (withAudio && supported < SCHEMA_VERSION_WITH_AUDIO_ASSETS) {
      steps.push('演出から BGM と効果音を外してください。')
    }
    if (
      (preserveGames && supported < SCHEMA_VERSION_WITH_GAME_UPDATE) ||
      (novelGame?.enabled === false && supported < SCHEMA_VERSION_WITH_GAME)
    ) {
      steps.push('プレイヤーの設定を反映するには、公開先の更新をお待ちください。')
    }
    return {
      ok: false,
      message:
        '公開先がこの投稿形式に対応していません。' +
        (steps.length ? steps.join('') : '公開先の更新をお待ちください。'),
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
