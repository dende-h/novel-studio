import { useEffect, useRef, useState } from 'react'
import { cn } from '@/lib/utils'

interface ResizeHandleProps {
  /** スクリーンリーダー用の説明（例：「サイドバーの幅を調整」）。 */
  label: string
  /** 現在値・最小値・最大値（支援技術向けの整数表現）。 */
  value: number
  min: number
  max: number
  /** ドラッグ中のポインタ X 座標（clientX）を通知する。 */
  onDrag: (clientX: number) => void
  /** キーボード操作（ArrowLeft = -1 / ArrowRight = +1）。 */
  onStep: (direction: -1 | 1) => void
  /** ダブルクリックまたは Home キーで初期幅へ戻す。 */
  onReset: () => void
  className?: string
}

/**
 * ペイン境界の垂直ドラッグハンドル。
 * 見た目は 1px の控えめな境界線のまま、左右に当たり判定を広げて掴みやすくしている。
 * ドラッグ中は本文やプレビューのテキスト選択を抑止し、ダブルクリックで初期幅へ戻せる。
 */
export function ResizeHandle({
  label,
  value,
  min,
  max,
  onDrag,
  onStep,
  onReset,
  className,
}: ResizeHandleProps) {
  const [dragging, setDragging] = useState(false)
  const draggingRef = useRef(false)
  const onDragRef = useRef(onDrag)
  onDragRef.current = onDrag

  useEffect(() => {
    return () => {
      if (draggingRef.current) {
        document.body.style.cursor = ''
        document.body.style.userSelect = ''
      }
    }
  }, [])

  const finishDrag = (el: HTMLElement, pointerId: number) => {
    if (!draggingRef.current) return
    draggingRef.current = false
    setDragging(false)
    document.body.style.cursor = ''
    document.body.style.userSelect = ''
    if (el.hasPointerCapture?.(pointerId)) {
      el.releasePointerCapture(pointerId)
    }
  }

  return (
    // biome-ignore lint/a11y/useSemanticElements: フォーカス可能かつ子要素にグリップを持つ縦分割ハンドル（WAI-ARIA Window Splitter パターン）
    <div
      role="separator"
      tabIndex={0}
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={Math.round(value)}
      aria-valuemin={Math.round(min)}
      aria-valuemax={Math.round(max)}
      title="ドラッグで幅を調整（ダブルクリックで初期幅に戻す）"
      onPointerDown={(e) => {
        if (e.button !== 0) return
        e.preventDefault()
        draggingRef.current = true
        setDragging(true)
        document.body.style.cursor = 'col-resize'
        document.body.style.userSelect = 'none'
        e.currentTarget.setPointerCapture?.(e.pointerId)
      }}
      onPointerMove={(e) => {
        if (!draggingRef.current) return
        onDragRef.current(e.clientX)
      }}
      onPointerUp={(e) => finishDrag(e.currentTarget, e.pointerId)}
      onPointerCancel={(e) => finishDrag(e.currentTarget, e.pointerId)}
      onDoubleClick={onReset}
      onKeyDown={(e) => {
        if (e.key === 'ArrowLeft') {
          e.preventDefault()
          onStep(-1)
        } else if (e.key === 'ArrowRight') {
          e.preventDefault()
          onStep(1)
        } else if (e.key === 'Home') {
          e.preventDefault()
          onReset()
        }
      }}
      className={cn(
        'group relative z-20 w-px shrink-0 cursor-col-resize touch-none select-none bg-outline-variant/30 transition-colors',
        // 1px の線を保ちつつ、左右 4px ずつ（合計 9px）掴みやすいヒット領域を重ねる
        'after:absolute after:inset-y-0 after:-inset-x-1 after:content-[""]',
        'hover:bg-primary/50 focus-visible:bg-primary/70 focus-visible:outline-none',
        dragging && 'bg-primary/80',
        className,
      )}
    >
      {/* ドラッグできることが一目で分かる控えめなグリップ（常時表示・ホバー/ドラッグ時に強調） */}
      <span
        aria-hidden="true"
        className={cn(
          'pointer-events-none absolute top-1/2 left-1/2 flex h-7 w-2.5 -translate-x-1/2 -translate-y-1/2 flex-col items-center justify-center gap-[3px] rounded-full border border-outline-variant/45 bg-surface-container-lowest/95 shadow-2xs transition-colors',
          'group-hover:border-primary/50 group-hover:bg-accent group-focus-visible:border-primary/60 group-focus-visible:bg-accent',
          dragging && 'border-primary bg-primary-container',
        )}
      >
        <span
          className={cn(
            'size-[2.5px] rounded-full bg-on-surface-variant/50 transition-colors group-hover:bg-primary group-focus-visible:bg-primary',
            dragging && 'bg-primary',
          )}
        />
        <span
          className={cn(
            'size-[2.5px] rounded-full bg-on-surface-variant/50 transition-colors group-hover:bg-primary group-focus-visible:bg-primary',
            dragging && 'bg-primary',
          )}
        />
        <span
          className={cn(
            'size-[2.5px] rounded-full bg-on-surface-variant/50 transition-colors group-hover:bg-primary group-focus-visible:bg-primary',
            dragging && 'bg-primary',
          )}
        />
      </span>
    </div>
  )
}
