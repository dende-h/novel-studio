import { renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import * as html from '@/core/exporter/toHtml'
import { parseEpisodeBody } from '@/core/parser/parseNotation'
import { usePreviewHtml } from './use-preview-html'

describe('usePreviewHtml', () => {
  it('長文の途中で分割・結合しても変更した段落だけを HTML にする', () => {
    const names = new Set<string>()
    const before = '上\n'.repeat(500)
    const after = '\n下'.repeat(500)
    const { result, rerender } = renderHook(
      (middle: string) => usePreviewHtml(before + middle + after, names, null),
      { initialProps: '本文' },
    )
    const render = vi.spyOn(html, 'blocksToHtmlList')
    try {
      rerender('本\n文')
      expect(render.mock.calls[0]?.[0]).toHaveLength(2)
      rerender('本文')
      expect(render.mock.calls[1]?.[0]).toHaveLength(1)
      rerender('本文')
      expect(render).toHaveBeenCalledTimes(2)
      expect(result.current).toHaveLength(1001)
    } finally {
      render.mockRestore()
    }
  })

  it.each([
    true,
    false,
  ])('空行・削除・用語集更新・再表示で全文の変換と一致する（解析済み %s）', (parsed) => {
    const names = new Set<string>()
    const { result, rerender } = renderHook(
      ({ text, names }: { text: string | null; names: Set<string> }) =>
        usePreviewHtml(text, names, parsed && text !== null ? parseEpisodeBody(text) : null),
      { initialProps: { text: null as string | null, names } },
    )
    for (const text of [
      '上\n漢字《かんじ》\n下',
      '上\n下',
      '上\n\n下',
      '上\n\n下\n',
      '\n下\n',
      '',
      '\n',
      '[[美月]]\n《《月》》\n[挿絵参照:moon.png]\n<空>',
    ]) {
      rerender({ text, names })
      expect(result.current).toEqual(html.blocksToHtmlList(parseEpisodeBody(text), names, true))
    }
    const resolved = new Set(['美月'])
    const text = '[[美月]]\n《《月》》\n[挿絵参照:moon.png]\n<空>'
    rerender({ text, names: resolved })
    expect(result.current).toEqual(html.blocksToHtmlList(parseEpisodeBody(text), resolved, true))
    rerender({ text: null, names })
    expect(result.current).toEqual([])
    rerender({ text, names })
    expect(result.current).toEqual(html.blocksToHtmlList(parseEpisodeBody(text), names, true))
  })
})
