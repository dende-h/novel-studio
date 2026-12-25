import { plainOffsetMap } from '@/core/parser/parseNotation'

/** 追従中の1段落だけ保持する。本文やプレビューが切り替わるときに破棄する。 */
export function createPreviewLocator() {
  let text: string | undefined
  let blockIndex = 0
  let start = 0
  let end = -1
  let offsets: (number | null)[] = []
  type Position = { value: string; offset: number }
  const contains = ({ value, offset }: Position) =>
    text === value && offset >= start && offset <= end
  function locate(position: Position) {
    const { value, offset } = position
    if (!contains(position)) {
      text = value
      blockIndex = 0
      start = 0
      for (let i = value.indexOf('\n'); i !== -1 && i < offset; i = value.indexOf('\n', start)) {
        blockIndex++
        start = i + 1
      }
      end = value.indexOf('\n', start)
      if (end === -1) end = value.length
      offsets = plainOffsetMap(value.slice(start, end)).sourceOf
      // [[参照]] 自体には移動できない。直前の位置で埋めれば、二分探索で必ず
      // 直前の本物の文字か、参照の次の文字が見つかる。行頭の参照は -1 にする。
      for (let i = 0; i < offsets.length; i++) {
        if (offsets[i] === null) offsets[i] = offsets[i - 1] ?? -1
      }
    }
    const raw = offset - start
    let lo = 0
    let hi = offsets.length
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if ((offsets[mid] ?? -1) < raw) lo = mid + 1
      else hi = mid
    }
    return { blockIndex, charIndex: lo }
  }
  // 入力イベント中は範囲判定だけ行い、新しい段落の解析は描画フレームに残す。
  locate.contains = contains
  return locate
}
