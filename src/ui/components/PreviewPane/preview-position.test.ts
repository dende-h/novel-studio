import { describe, expect, it, vi } from 'vitest'
import * as parser from '@/core/parser/parseNotation'
import { createPreviewLocator } from './preview-position'

describe('プレビュー追従の表示位置', () => {
  it('段落移動、逆戻り、空行、参照、ルビ、本文の置換でも先頭から調べた結果と同じ', () => {
    const locate = createPreviewLocator()
    for (const value of [
      '一行目\n\n[[名前]]と｜漢字《かんじ》に《《傍点》》[[末尾]]\n',
      'あ[[参照]]う\n先頭に戻る\n[[用語]]\n\\!《\n🌙',
      '',
    ]) {
      const positions = Array.from({ length: value.length + 1 }, (_, i) => i)
      for (const offset of positions.concat([...positions].reverse())) {
        const before = value.slice(0, offset).split('\n')
        const blockIndex = before.length - 1
        const raw = before.at(-1)?.length ?? 0
        const { sourceOf } = parser.plainOffsetMap(value.split('\n')[blockIndex] ?? '')
        const next = sourceOf.findIndex((n) => n !== null && n >= raw)
        expect(locate({ value, offset })).toEqual({
          blockIndex,
          charIndex: next < 0 ? sourceOf.length : next,
        })
      }
    }
  })

  it('長い同一段落でカーソルだけ動いたときは記法を再解析しない', () => {
    const locate = createPreviewLocator()
    const parse = vi.spyOn(parser, 'plainOffsetMap')
    try {
      const value = '夜。'.repeat(20_000)
      for (let offset = value.length; offset > value.length - 100; offset--) {
        expect(locate({ value, offset }).charIndex).toBe(offset)
      }
      expect(parse).toHaveBeenCalledTimes(1)
      expect(locate({ value: '[[星]]', offset: 0 }).charIndex).toBe(1)
      expect(parse).toHaveBeenCalledTimes(2)
    } finally {
      parse.mockRestore()
    }
  })
})
