import { z } from 'zod'
import { WorkPresentationSchema } from './work-presentation'

/**
 * 正本（canonical）スキーマ。エディタライブラリ非依存・純TS。
 * これが保存・バックアップ・端末移行・各公開先変換の単一正本になる。
 */

const TextInlineSchema = z.object({ type: z.literal('text'), text: z.string() })
const RubyInlineSchema = z.object({
  type: z.literal('ruby'),
  base: z.string(),
  reading: z.string(),
})
const EmphasisDotsInlineSchema = z.object({ type: z.literal('emphasisDots'), text: z.string() }) // 傍点

/**
 * @参照の中に重ねられる装飾（`[[｜言葉《ことば》]]` / `[[《《言葉》》]]`）。
 * ref の入れ子は作らない＝重ねは 1 段だけ（再帰スキーマを持ち込まないための境界）。
 */
export const RefChildSchema = z.discriminatedUnion('type', [
  TextInlineSchema,
  RubyInlineSchema,
  EmphasisDotsInlineSchema,
])
export type RefChild = z.infer<typeof RefChildSchema>

export const InlineSchema = z.discriminatedUnion('type', [
  TextInlineSchema,
  RubyInlineSchema,
  EmphasisDotsInlineSchema,
  // @参照（P1）。name は辞書 entry の name/alias で解決する**プレーン文字列**。
  // children はルビ・傍点を重ねたときの表示内容（省略時は name をそのまま表示）。
  // name は常に children のプレーン文字列と一致させる（解決・文字数集計が name を見るため）。
  z.object({
    type: z.literal('ref'),
    name: z.string(),
    children: z.array(RefChildSchema).optional(),
  }),
])
export type Inline = z.infer<typeof InlineSchema>

const ParagraphBlockSchema = z.object({
  id: z.string(),
  type: z.literal('paragraph'),
  inlines: z.array(InlineSchema),
})

/**
 * 本文ブロック。現状は paragraph のみ（将来: 'heading' | 'image'）。
 * かつて存在した sceneBreak（＊行）は廃止。旧データ互換のため、読み込み時に
 * sceneBreak ブロックは空段落へ正規化する（破損扱いで弾かず、空行として残す）。
 */
export const BlockSchema = z.preprocess((raw) => {
  if (raw && typeof raw === 'object' && (raw as { type?: unknown }).type === 'sceneBreak') {
    return { id: (raw as { id?: string }).id ?? '', type: 'paragraph', inlines: [] }
  }
  return raw
}, ParagraphBlockSchema)
export type Block = z.infer<typeof BlockSchema>

export const EpisodeSchema = z.object({
  id: z.string(),
  title: z.string(),
  blocks: z.array(BlockSchema),
})
export type Episode = z.infer<typeof EpisodeSchema>

/**
 * 話タイトルの文字数の上限（新規作成・名前の変更の入力に効かせる）。
 * 過去に保存した長いタイトルを読めなくしないよう、スキーマ（EpisodeSchema.title）には掛けない。
 */
export const EPISODE_TITLE_MAX = 50

/** 上限を超える話タイトルを切り詰める（サロゲートペアを割らないよう文字単位で数える）。 */
export function clampEpisodeTitle(title: string): string {
  const chars = Array.from(title)
  return chars.length > EPISODE_TITLE_MAX ? chars.slice(0, EPISODE_TITLE_MAX).join('') : title
}

/**
 * 用語集の「対話」（一問一答）の答え 1 つ（11-glossary-dialog.md §2）。
 * `text` が空のときは「スキップ／あとで」の印としてだけ使い、公開・下書きには使わない。
 */
export const DialogAnswerSchema = z.object({
  text: z.string(),
  /** 読者に見せるか。省略＝その問いの既定（D-DLG-VIS）。 */
  public: z.boolean().optional(),
  /** スキップした（聞き直さない）。 */
  skipped: z.boolean().optional(),
  /** あとで答える（次に開いたとき聞き直す）。 */
  later: z.boolean().optional(),
})
export type DialogAnswer = z.infer<typeof DialogAnswerSchema>

/**
 * 用語集の1項目（@参照の解決先）。P1。作品ごと（Work 相乗り）。
 * name + aliases が解決キー（trim 後の完全一致）。reading はサジェスト/ソート用で解決対象外。
 *
 * **この器は コトノハ-grove- へ送られる**（読者は初出の話まで読むと項目が開く＝段階公開）。
 * よって summary / body は「いずれ読者が読む文」であり、まだ伏せている真相や執筆の決め事は
 * ここへ書かない。項目ごとの内緒話は `authorNote`（公開時に落とす）、作品全体の決め事は
 * プロットの世界観設定（`Plot.world`）が受け持つ。
 */
export const GlossaryEntrySchema = z.object({
  id: z.string(),
  name: z.string(),
  aliases: z.array(z.string()),
  category: z.string().optional(),
  reading: z.string().optional(),
  /** 公開情報（読者に見える説明文）。概要と詳細はこの 1 欄に統合された（D-GLOS-PUBLIC-ONE）。 */
  summary: z.string().optional(),
  /**
   * 旧「詳細」欄。**新規には書かない**（読み出しは `publicTextOf` が summary と結合し、
   * 保存時に summary へ一本化される）。旧データ・旧バックアップを受けるためだけに残す。
   */
  body: z.string().optional(),
  /**
   * 作者だけが見るメモ。**公開バンドルから必ず落とす**（publish.ts の toBundleWork）。
   * 「この人物の正体」「この場所で後に起きること」など、項目に紐づくがまだ読者に見せない情報。
   */
  authorNote: z.string().optional(),
  // サムネイル画像（リサイズ済み JPEG の data URL）。P1.1。1枚・任意・旧データ互換。
  thumbnail: z
    .string()
    .refine((s) => s.startsWith('data:image/'), 'data URL が必要')
    .optional(),
  /**
   * 対話ノート（D-DLG-STORE）。鍵は質問の key（追い質問は `親__子`・種類は `kind`）。
   * 無い＝対話を始めていない。共通 4 問（名前・読み・別名・公開情報）は既存の欄に入り、ここには持たない。
   * **公開バンドルからは落とす**（第 1 段・D-DLG-PUBLISH。publish.ts の toBundleGlossary）。
   */
  dialog: z.record(z.string(), DialogAnswerSchema).optional(),
  /** 答えたときの質問セットの版（`DIALOG_VERSION`）。質問を足したり消したりしても旧データを壊さないための印。 */
  dialogVersion: z.number().optional(),
  createdAt: z.number(),
  updatedAt: z.number(),
})
export type GlossaryEntry = z.infer<typeof GlossaryEntrySchema>

/**
 * コトノハ-grove-の運営固定ジャンル。先方の GENRES
 * （novel-platform: apps/novel/src/server/import/kotonoha-bundle.ts）と同一・同順に保つ。
 * ここに無い言葉を genre で送っても先方で自由タグへ格下げされるため、選択肢も先方と揃える。
 * 一覧に収まらない言葉は自由タグ（tags）へ回す、という住み分け。
 */
export const PLATFORM_GENRES = [
  'ファンタジー',
  'ミステリー',
  'SF',
  '歴史',
  '恋愛',
  'ホラー',
  '社会',
  '児童',
  'サスペンス',
  '冒険',
  'その他',
] as const

/** コトノハ-grove- へ投稿するときの自由タグの上限（先方の受け入れ条件と同じ）。 */
export const PLATFORM_MAX_TAGS = 5
export const PLATFORM_MAX_TAG_LENGTH = 30

/**
 * あらすじ（`Work.description`）の長さ。
 *
 * 作品情報の編集と公開の管理は**同じ1つの項目**を書いているので、上限も1つにする
 * （かつて 250 と 2000 で食い違っていて、片方で書いた文がもう片方で足せなくなっていた）。
 * コトノハ-grove- は 2000 字まで受けるが、あらすじは読者が最初に読む数行という位置づけなので、
 * 短いほう（EPUB の dc:description と同じ 250 字）に合わせる。
 */
export const MAX_DESCRIPTION_LENGTH = 250
/** 脚本の梗概（提出用のあらすじ）。募集要項は 400〜1200 字が多いので上限をそこに置く。 */
export const MAX_SYNOPSIS_LENGTH = 1200

/**
 * コトノハ-grove- （novel platform）へ投稿するときだけ意味を持つ設定。
 * コトノハ-leaf- の本質は執筆なので、公開先固有の項目は Work 直下に散らさずここへまとめる。
 * すべて任意＝未投稿の作品・旧データはキーごと持たない。
 */
export const WorkPlatformSchema = z.object({
  // ジャンルは PLATFORM_GENRES のいずれかを入れる。型を enum に狭めないのは、先方が種類を
  // 増やしたときに保存済みデータが検証で落ちるのを避けるため（外れ値は先方が無視するだけ）。
  genre: z.string().optional(),
  tags: z.array(z.string()).optional(),
  /** 全年齢向けである、の誓約。規約同意なので既定値は持たせない（＝未誓約）。 */
  declaredAllAges: z.boolean().optional(),
  /** 一次創作である（無断転載でない）、の誓約。 */
  declaredOriginal: z.boolean().optional(),
  visibility: z.enum(['draft', 'public']).optional(),
  isCompleted: z.boolean().optional(),
  kind: z.enum(['serial', 'oneshot']).optional(),
  presentation: WorkPresentationSchema,

  /**
   * 話ごとの公開状態（話ID → 公開状態）。記録の無い話は作品の公開状態に従う。
   *
   * コトノハ-grove- へは `platform` の中ではなく **episodes[].visibility として送る**（契約 v3）。
   * こちらでまとめて持つのは、公開先固有の設定を Work 直下・Episode 直下へ散らさないため。
   */
  episodeVisibility: z.record(z.string(), z.enum(['draft', 'public'])).optional(),

  // ---- ここから下は コトノハ-grove- との取り決めに無い＝コトノハ-leaf- のローカル専用。
  //      送信時に落とす（src/ui/_api/publish.ts の toBundleWork）。 ----
  /**
   * **前回の投稿にサウンドノベル（プレイヤー付きの話）を載せたか**の控え（契約 v4）。
   * 作品ぜんたいの切り替えは持たない——対象は novelGameEpisodes だけで決まる。この印は
   * 「載せた実績はあるが、いまは1話も選ばれていない」＝先方へ解除を宣言すべき場合の判定に使う。
   * ローカル専用で、先方へは episodes[].game の有無として伝わる。
   */
  novelGame: z.boolean().optional(),
  /**
   * 話ごとのサウンドノベル（話ID → する / しない）。**ここに true がある話だけ**が対象で、
   * 記録の無い話はしない（`novelGameEpisodeOf`）＝公開は作者の明示的な一手で決まる。
   *
   * 話ごとの公開（episodeVisibility）と同じく、先方へは `platform` では無く
   * episodes[].game の有無として伝わる。こちらでまとめて持つのは、公開先固有の
   * 設定を Work 直下・Episode 直下へ散らさないため。
   */
  novelGameEpisodes: z.record(z.string(), z.boolean()).optional(),
  /** 最後に投稿できた時刻。ライブラリで「投稿済みか」を判定して公開切替を出すのに使う。 */
  lastPublishedAt: z.number().optional(),
  /** 前回の投稿で返ってきた読者ページ／管理画面（コトノハ-grove- の絶対URL）。 */
  workUrl: z.string().optional(),
  manageUrl: z.string().optional(),
})
export type WorkPlatform = z.infer<typeof WorkPlatformSchema>

export const WorkFormatSchema = z.enum(['novel', 'script'])
export type WorkFormat = z.infer<typeof WorkFormatSchema>

export const WorkSchema = z.object({
  id: z.string(),
  title: z.string(),
  episodes: z.array(EpisodeSchema),
  // 著者名・あらすじ（EPUB の dc:creator / dc:description に反映）。任意・旧データ互換。
  author: z.string().optional(),
  description: z.string().optional(),
  // 最終更新時刻（ライブラリの「最終編集」表示・EPUB の dcterms:modified 用）。旧データ互換のため任意。
  updatedAt: z.number().optional(),
  // オブジェクト辞書（@参照の解決先）。P1。旧データ互換のため任意。
  glossary: z.array(GlossaryEntrySchema).optional(),
  // 表紙画像（リサイズ済み JPEG の data URL）。P1.1。EPUB cover 用・1枚・任意・旧データ互換。
  coverImage: z
    .string()
    .refine((s) => s.startsWith('data:image/'), 'data URL が必要')
    .optional(),
  // コトノハ-grove- （novel platform）への投稿設定。投稿しない作品は持たない・旧データ互換のため任意。
  platform: WorkPlatformSchema.optional(),
  format: WorkFormatSchema.optional(),
  /** 投稿サイト原稿の作者用取込情報と、明示的に対応付けられた挿絵。 */
  manuscriptImport: z
    .object({
      notes: z.string(),
      assets: z.array(
        z.object({
          path: z.string(),
          image: z.string().regex(/^data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/=]+$/),
        }),
      ),
    })
    .optional(),
  // 脚本の梗概（結末まで書く提出用のあらすじ）。description（読者向け・grove 公開）とは別物。
  // 脚本の書き出しだけが使う。任意・旧データ互換。
  synopsis: z.string().optional(),
  /** コトノハ-grove- 側の作品 UUID（双方向同期・契約 v9）。未連携・旧データは持たない。 */
  groveWorkId: z.string().optional(),
  /** コトノハ-grove- と最後に同期したサーバー側更新日時（ISO 8601・契約 v9）。 */
  groveSyncedAt: z.string().optional(),
})
export type Work = z.infer<typeof WorkSchema>
