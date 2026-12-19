import type { Block, Inline } from '../schema'
import { illustrationReferences } from '../sites/illustrations'

/**
 * 正本 block 列 → ライブプレビュー用 HTML 文字列。
 * 傍点は em.dots（CSS text-emphasis 用）で描画する。
 * テキスト・ルビ内はすべて HTML エスケープする。
 */

function escapeHtml(s: string): string {
  return s.replace(/[&<>]/g, (c) => (c === '&' ? '&amp;' : c === '<' ? '&lt;' : '&gt;'))
}

function escapeAttr(s: string): string {
  return s.replace(/[&<>"]/g, (c) =>
    c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : '&quot;',
  )
}

/**
 * 縦書き時に半角数字や半角の感嘆符・疑問符（! / ?）が横倒し（text-orientation: mixed の既定挙動）になるのを防ぐため、
 * 縦中横（CSS text-combine-upright）用の span で包む。
 * - 半角数字：1〜2 桁は 1 つの span.tcy で縦中横。3 桁以上はそのまま（漢数字推奨の組版慣習）。
 * - 半角 `!` / `?`：1 文字（`!` `?`）と 2 文字連続（`!!` `!?` `?!` `??`）は 1 つの span.tcy で正立／縦中横。
 *   3 文字以上（`!!!` など）は 1 マスに潰さず 1 文字ずつ span.tcy で包んで縦に正立させる。
 * 入力は HTML エスケープ済み文字列を渡すこと（数字・`!`・`?` は実体参照に含まれないため順序は安全）。
 */
export function wrapTcy(escaped: string): string {
  return escaped.replace(/\d+|[!?]+/g, (run) => {
    if (run.length <= 2) return `<span class="tcy">${run}</span>`
    if (run[0] === '!' || run[0] === '?') {
      return Array.from(run, (ch) => `<span class="tcy">${ch}</span>`).join('')
    }
    return run
  })
}

/**
 * 段落ごとの HTML 文字列配列を返す（ライブプレビューの前後一致差分更新用）。
 */
export function blocksToHtmlList(
  blocks: Block[],
  resolvedNames?: Set<string>,
  showIllustrations = false,
): string[] {
  return blocks.map((b) => blockToHtml(b, resolvedNames, showIllustrations))
}

/**
 * @param resolvedNames 解決済み @参照名の集合。
 *   - 指定あり（プレビュー）: ref を `<span class="ref">`（解決）/ `ref ref--unresolved`（未解決）で描画。
 *   - 未指定（EPUB 等）: ref は名前のプレーンテキストへ degrade（リンク化しない）。辞書非依存を保つ。
 */
export function blocksToHtml(
  blocks: Block[],
  resolvedNames?: Set<string>,
  showIllustrations = false,
): string {
  return blocksToHtmlList(blocks, resolvedNames, showIllustrations).join('')
}

/** inline 列だけを HTML 化する（マークダウンプレビュー等、段落を自前で組む呼び出し側用）。 */
export function inlinesToHtml(inlines: Inline[], resolvedNames?: Set<string>): string {
  return inlines.map((inl) => inlineToHtml(inl, resolvedNames)).join('')
}

function blockToHtml(block: Block, resolvedNames?: Set<string>, showIllustrations = false): string {
  if (block.inlines.length === 0) return '<p class="blank"></p>'
  return `<p>${block.inlines.map((inl) => inlineToHtml(inl, resolvedNames, showIllustrations)).join('')}</p>`
}

function inlineToHtml(
  inline: Inline,
  resolvedNames?: Set<string>,
  showIllustrations = false,
): string {
  switch (inline.type) {
    case 'text': {
      const plain = (value: string) => wrapTcy(escapeHtml(value))
      if (!showIllustrations) return plain(inline.text)
      let html = ''
      let start = 0
      for (const ref of illustrationReferences(inline.text)) {
        html += plain(inline.text.slice(start, ref.offset))
        html +=
          '<span class="illustration-reference" title="挿絵の参照 ' +
          escapeAttr(ref.name) +
          '">' +
          escapeHtml(ref.raw) +
          '</span>'
        start = ref.offset + ref.raw.length
      }
      return html + plain(inline.text.slice(start))
    }
    case 'ruby':
      // <rp> は ruby 対応環境では非表示になり、非対応環境では「漢字（かんじ）」と読める保険。
      return `<ruby>${escapeHtml(inline.base)}<rp>（</rp><rt>${escapeHtml(inline.reading)}</rt><rp>）</rp></ruby>`
    case 'emphasisDots':
      return `<em class="dots">${wrapTcy(escapeHtml(inline.text))}</em>`
    case 'ref': {
      // 装飾を重ねた ref（[[｜言葉《ことば》]]）は children をそのまま描く＝
      // ルビ／傍点つきのまま用語集リンクになる。children は ref を含まない（重ねは 1 段）。
      const label = inline.children
        ? inline.children.map((c) => inlineToHtml(c, resolvedNames)).join('')
        : wrapTcy(escapeHtml(inline.name))
      // プレーンモード（EPUB 等）= リンク化せずテキストノードへ
      if (!resolvedNames) return label
      const key = inline.name.trim()
      const resolved = key !== '' && resolvedNames.has(key)
      const cls = resolved ? 'ref' : 'ref ref--unresolved'
      return `<span class="${cls}" data-ref-name="${escapeAttr(inline.name)}">${label}</span>`
    }
  }
}
