import { shouldTriggerSuggest } from '@/core/glossary'

/** 本文を置換する範囲と、候補の絞り込みに使う文字列。 */
export interface RefInput {
  start: number
  end: number
  query: string
}

/** Ctrl+K のときだけ、カーソルを含む既存の参照全体を読み取る。 */
export function referenceAt(text: string, caret: number): RefInput | null {
  if (caret < 2) return null
  const start = text.lastIndexOf('[[', caret - 2)
  if (start < 0) return null
  const close = text.indexOf(']]', start + 2)
  if (close < caret) return null
  const query = text.slice(start + 2, close)
  if (query.includes('\n') || query.includes('[') || query.includes(']')) return null
  return { start, end: close + 2, query }
}

/** 入力された記号か、まだ開いている補完だけを扱う。移動・Esc 後の追記では再開しない。 */
export function typedReference(
  text: string,
  caret: number,
  before: string,
  activeStart: number | undefined,
): RefInput | null {
  for (let i = caret - 1; i >= 0 && caret - i <= 33; i--) {
    const ch = text[i] ?? ''
    if (/\s/u.test(ch) || ch === ']') break
    const at = ch === '@' || ch === '＠'
    if (!at && !(ch === '[' && text[i - 1] === '[')) continue
    if (at && !shouldTriggerSuggest(text.slice(Math.max(0, i - 1), i + 1))) return null
    const trigger = at ? i : i - 1
    const framed = at && i >= 2 && text.startsWith('[[', i - 2)
    const start = framed ? i - 2 : trigger
    if (activeStart !== start && before.slice(trigger, i + 1) === text.slice(trigger, i + 1)) {
      return null
    }
    const hasCloser = (!at || framed) && text.startsWith(']]', caret)
    return { start, end: caret + (hasCloser ? 2 : 0), query: text.slice(i + 1, caret) }
  }
  return null
}
