import { type RefObject, useLayoutEffect } from 'react'

/** 縦組みの面では通常の縦ホイールを右から左へのスクロールに変換する。 */
export function useVerticalWheel(ref: RefObject<HTMLElement | null>, vertical: boolean) {
  useLayoutEffect(() => {
    const el = ref.current
    if (!vertical || !el) return
    const wheel = (event: WheelEvent) => {
      if (event.ctrlKey || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return
      const unit =
        event.deltaMode === 1
          ? Number.parseFloat(getComputedStyle(el).lineHeight) || 32
          : event.deltaMode === 2
            ? el.clientWidth
            : 1
      const before = el.scrollLeft
      el.scrollLeft -= event.deltaY * unit
      if (el.scrollLeft !== before) event.preventDefault()
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  }, [ref, vertical])
}
