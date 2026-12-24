import { useLayoutEffect, useMemo, useRef } from 'react'
import { blocksToHtmlList } from '@/core/exporter/toHtml'
import { parseEpisodeBody } from '@/core/parser/parseNotation'
import type { Block } from '@/core/schema'
import { changedRange } from '@/ui/_utils/changedRange'

interface PreviewCache {
  lines: string[]
  parts: string[]
  resolvedNames: Set<string>
}

const EMPTY_PARTS: readonly string[] = []

/**
 * 記法は改行を跨がない。プレビュー専用に直前の1版だけを持ち、表示が変わる段落だけ組み直す。
 * 用語集の解決状態が変わったら全文を再生成。非表示時はキャッシュを手放す。
 */
export function usePreviewHtml(
  text: string | null,
  resolvedNames: Set<string>,
  parsed: Block[] | null,
) {
  const committed = useRef<PreviewCache | null>(null)
  const next = useMemo(() => {
    if (text === null) return null
    const lines = text.split('\n')
    const prev = committed.current
    if (!prev || prev.resolvedNames !== resolvedNames) {
      return {
        lines,
        parts: blocksToHtmlList(parsed ?? parseEpisodeBody(text), resolvedNames, true),
        resolvedNames,
      }
    }
    const { start, end, nextEnd } = changedRange(prev.lines, lines)
    if (start === end && start === nextEnd) return prev
    // 削除のみのときは空段落を足さない。プロット・推敲で解析済みならその段落を使う。
    let changed: string[] = []
    if (start < nextEnd) {
      const blocks = parsed
        ? parsed.slice(start, nextEnd)
        : parseEpisodeBody(lines.slice(start, nextEnd).join('\n'))
      changed = blocksToHtmlList(blocks, resolvedNames, true)
    }
    const parts = prev.parts.slice(0, start).concat(changed, prev.parts.slice(end))
    return { lines, parts, resolvedNames }
  }, [text, resolvedNames, parsed])
  useLayoutEffect(() => {
    committed.current = next
  }, [next])
  return next?.parts ?? EMPTY_PARTS
}
