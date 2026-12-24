import { changedRange } from './changedRange'

/**
 * textarea のキャレット位置のピクセル座標（要素内 top/left）を求める。
 * ミラー div に同じ字形・余白を複製し、キャレット直前までのテキストを流し込んで、
 * 続く span の offset を読む定番手法（component/textarea-caret-position 由来）。
 * @ サジェストのポップアップをキャレットに追従させるために使う。
 * レイアウトを持たない環境（テストの happy-dom 等）では 0 にフォールバックする。
 */

// ミラーへ複製する字送り・余白関連のスタイル。これらが一致しないと座標がずれる。
const MIRRORED: string[] = [
  'writingMode',
  'textOrientation',
  'direction',
  'boxSizing',
  'width',
  'borderTopWidth',
  'borderRightWidth',
  'borderBottomWidth',
  'borderLeftWidth',
  'paddingTop',
  'paddingRight',
  'paddingBottom',
  'paddingLeft',
  'fontStyle',
  'fontVariant',
  'fontWeight',
  'fontStretch',
  'fontSize',
  'lineHeight',
  'fontFamily',
  'textAlign',
  'textTransform',
  'textIndent',
  'letterSpacing',
  'wordSpacing',
  'tabSize',
]

export interface CaretCoordinates {
  width?: number
  top: number
  left: number
  height: number
}

export function getCaretCoordinates(el: HTMLTextAreaElement, position: number): CaretCoordinates {
  const doc = el.ownerDocument
  const win = doc.defaultView
  if (!win) return { top: 0, left: 0, height: 0 }
  try {
    if (win.getComputedStyle(el).writingMode === 'vertical-rl') {
      const measurer = createCaretMeasurer(el)
      try {
        return measurer.measure(position)
      } finally {
        measurer.dispose()
      }
    }
    const computed = win.getComputedStyle(el)
    const div = doc.createElement('div')
    const ds = div.style as unknown as Record<string, string>
    const cs = computed as unknown as Record<string, string>
    ds.position = 'absolute'
    ds.visibility = 'hidden'
    ds.whiteSpace = 'pre-wrap'
    ds.wordWrap = 'break-word'
    ds.overflow = 'hidden'
    for (const prop of MIRRORED) ds[prop] = cs[prop] ?? ''
    doc.body.appendChild(div)

    div.textContent = el.value.slice(0, position)
    const span = doc.createElement('span')
    // 末尾位置でも高さを得るためダミー文字を入れる。
    span.textContent = el.value.slice(position) || '.'
    div.appendChild(span)

    const lineHeight = Number.parseInt(computed.lineHeight, 10)
    const fontSize = Number.parseInt(computed.fontSize, 10)
    const coords: CaretCoordinates = {
      top: span.offsetTop + (Number.parseInt(computed.borderTopWidth, 10) || 0) - el.scrollTop,
      left: span.offsetLeft + (Number.parseInt(computed.borderLeftWidth, 10) || 0) - el.scrollLeft,
      height: Number.isNaN(lineHeight) ? fontSize || 0 : lineHeight,
    }
    doc.body.removeChild(div)
    return {
      top: Number.isFinite(coords.top) ? coords.top : 0,
      left: Number.isFinite(coords.left) ? coords.left : 0,
      height: Number.isFinite(coords.height) ? coords.height : 0,
    }
  } catch {
    return { top: 0, left: 0, height: 0 }
  }
}

/**
 * 連続入力向けの計測器。段落のDOMを再利用し、変わった段落だけ再組版する。
 * 使い終えたらdisposeする（単発の補完位置取得はgetCaretCoordinatesを使う）。
 */
export function createCaretMeasurer(el: HTMLTextAreaElement): {
  measure: (position: number) => CaretCoordinates
  dispose: () => void
} {
  const vertical = getComputedStyle(el).writingMode === 'vertical-rl'
  const doc = el.ownerDocument
  const mirror = doc.createElement('div')
  mirror.setAttribute('aria-hidden', 'true')
  Object.assign(mirror.style, {
    position: 'fixed',
    blockSize: '0',
    visibility: 'hidden',
    pointerEvents: 'none',
    whiteSpace: 'pre-wrap',
    overflowWrap: 'break-word',
    overflow: 'hidden',
    left: '0',
    top: '0',
  })
  const span = doc.createElement('span')
  const nodes = mirror.children
  let value: string | undefined
  let lines: string[] = []
  let activeText = ''
  let signature = ''
  doc.body.append(mirror)

  return {
    measure(position) {
      try {
        const computed = getComputedStyle(el)
        const lineHeight = Number.parseFloat(computed.lineHeight)
        const inlineSize = vertical ? el.clientHeight : el.clientWidth
        if (!Number.isFinite(lineHeight) || inlineSize <= 0) return { top: 0, left: 0, height: 0 }
        const values = MIRRORED.map((key) => computed[key as keyof CSSStyleDeclaration])
        const nextSignature = `${values.join('|')}|${inlineSize}`
        if (signature !== nextSignature) {
          for (const key of MIRRORED) {
            if (key === 'width') continue
            mirror.style.setProperty(
              key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`),
              String(computed[key as keyof CSSStyleDeclaration]),
            )
          }
          mirror.style.boxSizing = 'border-box'
          const borders =
            (Number.parseFloat(computed.borderInlineStartWidth) || 0) +
            (Number.parseFloat(computed.borderInlineEndWidth) || 0)
          mirror.style.inlineSize = `${inlineSize + borders}px`
          mirror.style.setProperty('--caret-line', `${lineHeight}px`)
          signature = nextSignature
        }

        // 移動だけなら本文を分割し直さない。改行の増減でも末尾の同じ段落は再利用する。
        const textValue = el.value
        if (textValue !== value) {
          const next = textValue.split('\n')
          const { start, end, nextEnd } = changedRange(lines, next)
          for (let i = end - 1; i >= nextEnd; i--) nodes[i]?.remove()
          const anchor = nodes[end] ?? null
          for (let i = end; i < nextEnd; i++) {
            const node = doc.createElement('div')
            node.style.minBlockSize = 'var(--caret-line)'
            mirror.insertBefore(node, anchor)
          }
          for (let i = start; i < nextEnd; i++) {
            const node = nodes[i]
            if (node) node.textContent = next[i] ?? ''
          }
          lines = next
          value = textValue
        }
        const caret = Math.max(0, Math.min(textValue.length, position))
        let index = 0
        let column = caret
        while (index < lines.length - 1 && column > (lines[index]?.length ?? 0)) {
          column -= (lines[index]?.length ?? 0) + 1
          index++
        }
        const previousNode = span.parentElement
        if (previousNode && previousNode !== nodes[index]) {
          // マーカーの前後はこの段落の本文。改行の挿入で添字が変わっても元の文字列を戻す。
          previousNode.textContent = activeText
        }
        const node = nodes[index]
        if (!node) return { top: 0, left: 0, height: 0 }
        const text = lines[index] ?? ''
        activeText = text
        node.textContent = text.slice(0, column)
        span.textContent = text.slice(column, column + 1) || '.'
        node.append(span, doc.createTextNode(text.slice(column + 1)))
        const box = span.getBoundingClientRect()
        const origin = mirror.getBoundingClientRect()
        // 縦書きは右端からの距離を textarea の負の scrollLeft に対応させる。
        if (vertical) {
          return {
            left: el.clientWidth + box.left - origin.right - el.scrollLeft,
            top: box.top - origin.top - el.scrollTop,
            width: lineHeight,
            height: Number.parseFloat(computed.fontSize) || 0,
          }
        }
        return {
          top: box.top - origin.top - el.scrollTop,
          left: box.left - origin.left - el.scrollLeft,
          height: lineHeight,
        }
      } catch {
        return { top: 0, left: 0, height: 0 }
      }
    },
    dispose: () => mirror.remove(),
  }
}
