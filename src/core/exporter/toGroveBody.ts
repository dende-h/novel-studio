import type { Block, Inline } from '../schema'
import { illustrationReferences } from '../sites/illustrations'
import { postingTags } from '../sites/posting-tags'

function tagLabel(raw: string): string {
  return (
    /^\[(?:b|i|chapter):([^\]]+)\]$/i.exec(raw)?.[1] ??
    /^\[{1,2}jumpuri:([^>]+)>/i.exec(raw)?.[1]?.trim() ??
    ''
  )
}

/** grove に送る本文と、公開の管理に出す変更箇所。段落 ID は演出譜から参照されるため保つ。 */
export function prepareGroveBody(blocks: Block[]) {
  const changes: { line: number; offset: number; raw: string; replacement: string }[] = []
  const surroundingText = blocks
    .map(({ inlines }) =>
      inlines.map((inline) => (inline.type === 'text' ? inline.text : '')).join(''),
    )
    .join('\n')

  const result = blocks.map((block, index) => {
    const inlines: Inline[] = []
    let offset = 0
    const record = (raw: string, replacement: string, start = 0) =>
      changes.push({ line: index + 1, offset: offset + start, raw, replacement })

    for (let i = 0; i < block.inlines.length; i++) {
      const inline = block.inlines[i]
      if (!inline) continue
      if (inline.type !== 'text') {
        // エディタで [[jumpuri:…]] が用語参照として読まれた原稿も扱う。
        if (inline.type === 'ref' && !inline.children && /^jumpuri:[^>]+>.+$/i.test(inline.name)) {
          const raw = `[[${inline.name}]]`
          const replacement = tagLabel(raw)
          record(raw, replacement)
          if (replacement) inlines.push({ type: 'text', text: replacement })
        } else {
          inlines.push(inline)
        }
        offset +=
          inline.type === 'ruby'
            ? inline.base.length
            : inline.type === 'ref'
              ? inline.name.length
              : inline.text.length
        continue
      }

      // エスケープを読み戻すと、タグ内の「|」などが別の text inline になる。
      let text = inline.text
      while (block.inlines[i + 1]?.type === 'text') {
        const next = block.inlines[++i]
        if (next?.type === 'text') text += next.text
      }
      const tokens = [
        ...illustrationReferences(text).map(({ raw, offset }) => ({
          raw,
          offset,
          replacement: '【挿絵】',
        })),
        ...Array.from(postingTags(text, surroundingText), (match) => ({
          raw: match[0],
          offset: match.index,
          replacement: tagLabel(match[0]),
        })),
      ].sort((a, b) => a.offset - b.offset || b.raw.length - a.raw.length)
      let start = 0
      let cleaned = ''
      for (const token of tokens) {
        if (token.offset < start) continue
        record(token.raw, token.replacement, token.offset)
        cleaned += text.slice(start, token.offset) + token.replacement
        start = token.offset + token.raw.length
      }
      cleaned += text.slice(start)
      if (cleaned) inlines.push({ type: 'text', text: cleaned })
      offset += text.length
    }
    return changes.at(-1)?.line === index + 1 ? { ...block, inlines } : block
  })
  return { blocks: changes.length ? result : blocks, changes }
}
