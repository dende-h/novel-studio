import { publicTextOf } from '../glossary'
import { dialogToPlainText } from '../glossary/dialog'
import type { Block, GlossaryEntry, Inline, Work } from '../schema'
import { blocksToNotation } from './blocksToNotation'

/**
 * 正本 → AI が読める / コピーできるプレーンテキスト。
 * 無料の「AI へコピー」導線と、リモート MCP の `get_work`（本文だけ notation で記法のまま）の共通土台。
 * 辞書非依存（ref は名前へ degrade）。記法マークアップ（｜《》・傍点）は持ち込まず、
 * 読者が読む素のプロダクトに近い文字列にする（AI の読解を妨げないため）。
 */

function inlineToPlainText(inline: Inline): string {
  switch (inline.type) {
    case 'text':
      return inline.text
    case 'ruby':
      // 読み（ふりがな）を全角括弧で添える＝読者体験に忠実かつ AI に発音情報を渡す
      return `${inline.base}（${inline.reading}）`
    case 'emphasisDots':
      // 傍点は視覚的強調であって本文内容ではない → 素のテキストへ
      return inline.text
    case 'ref':
      // @参照はプレーン名へ degrade（exporter は辞書非依存）。
      // ルビを重ねた ref は読みも残す（[[｜言葉《ことば》]] → 言葉（ことば））。
      return inline.children ? inline.children.map(inlineToPlainText).join('') : inline.name
  }
}

function blockToPlainText(block: Block): string {
  return block.inlines.map(inlineToPlainText).join('')
}

/** block 列 → 1 話分の本文テキスト（block 区切り＝改行）。 */
export function blocksToPlainText(blocks: Block[]): string {
  return blocks.map(blockToPlainText).join('\n')
}

/**
 * Work 全体 → 1 ドキュメント。タイトル/著者/あらすじの見出し＋各話を Markdown 風の
 * 見出しで連結し、AI が構造（作品名・話境界）を把握できるようにする。
 *
 * `notation` のときは各話の本文を正本記法（blocksToNotation）で出す。MCP の get_work 用＝
 * 読んだ本文を直して set_episode へ書き戻す往復で、ルビ・傍点・[[参照]] を落とさないため。
 */
export function workToPlainText(work: Work, opts: { notation?: boolean } = {}): string {
  const bodyOf = opts.notation ? blocksToNotation : blocksToPlainText
  const meta = [`# ${work.title}`]
  if (work.author) meta.push(`著者: ${work.author}`)
  if (opts.notation)
    meta.push(
      '本文の記法: ｜漢字《よみ》（漢字だけなら 漢字《よみ》）はルビ、《《語》》は傍点、[[名前]] は用語集への参照。\\! は直後の記号を本文の文字として扱う印（例: 漢字\\!《かんじ》）。set_episode へは \\! を残して記法のまま渡す。',
    )

  if (work.format === 'script')
    meta.push(
      '形式: 脚本',
      '脚本の書き方: *** だけの行は場面転換、○・〇で始まる行は柱、字下げした行はト書き、名前（補足も可）＋「」・『』または鉤括弧で始まる行はセリフ、それ以外はト書き。',
    )

  const sections = [meta.join('\n')]
  if (work.description) sections.push(work.description)
  if (work.format === 'script' && work.synopsis) sections.push(`梗概:\n${work.synopsis}`)
  for (const ep of work.episodes) {
    sections.push(`## ${ep.title}\n\n${bodyOf(ep.blocks)}`)
  }
  return sections.join('\n\n')
}

/**
 * 用語集1項目 → 見出し＋メタ（分類/よみ/別名）＋公開情報＋作者メモ。画像・時刻は持ち込まない。
 * `withId` のときだけ見出しに entry_id を添える（MCP の更新/削除対象の指定に必要）。
 *
 * 公開情報は 1 欄（D-GLOS-PUBLIC-ONE）＝旧データの summary / body は publicTextOf で結合して出す。
 * 作者メモは公開バンドルには載らない情報なので、非公開であることが読み手（AI・作者本人）に
 * 分かる見出しを必ず添える。
 */
function entryToPlainText(entry: GlossaryEntry, withId = false): string {
  const meta: string[] = []
  if (entry.category) meta.push(`分類: ${entry.category}`)
  if (entry.reading) meta.push(`よみ: ${entry.reading}`)
  if (entry.aliases.length > 0) meta.push(`別名: ${entry.aliases.join(', ')}`)

  const head = [withId ? `## ${entry.name} [entry_id: ${entry.id}]` : `## ${entry.name}`]
  if (meta.length > 0) head.push(meta.join(' ・ '))

  const blocks = [head.join('\n')]
  const pub = publicTextOf(entry)
  if (pub) blocks.push(pub)
  if (entry.authorNote) blocks.push(`### 作者メモ（非公開）\n${entry.authorNote}`)
  // 対話ノート（一問一答の答え）。鍵つきで出す＝ upsert の dialog で鍵ごとに直せる。
  // 「読者に見せる」の答えも第 1 段では公開バンドルに載らない（下書きに使うだけ）。
  const dialog = dialogToPlainText(entry)
  if (dialog) blocks.push(`### ${dialog}`)
  return blocks.join('\n\n')
}

/**
 * 用語集 → AI が読める1ドキュメント。
 * read-only リモート MCP の `get_glossary` ペイロード、および「用語集も一緒にコピー」導線の共通土台。
 * 入力の並び順を保つ（並べ替えは呼び出し側の責務）。空なら空文字。
 * `withIds`（MCP 用）を立てると各エントリに entry_id を添える＝更新/削除の対象を指定できる。
 * 無料コピー導線は既定（ID 無し）のまま＝ユーザーに内部 id を見せない。
 */
export function glossaryToPlainText(
  glossary: GlossaryEntry[],
  opts: { withIds?: boolean } = {},
): string {
  if (glossary.length === 0) return ''
  return ['# 用語集', ...glossary.map((e) => entryToPlainText(e, opts.withIds))].join('\n\n')
}
