import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ResizeHandle } from './resize-handle'

describe('ResizeHandle', () => {
  it('ポインタのドラッグで onDrag を呼び、解放後は呼ばない', () => {
    const onDrag = vi.fn()
    render(
      <ResizeHandle
        label="サイドバーの幅を調整"
        value={248}
        min={180}
        max={420}
        onDrag={onDrag}
        onStep={() => {}}
        onReset={() => {}}
      />,
    )
    const handle = screen.getByRole('separator', { name: 'サイドバーの幅を調整' })
    fireEvent.pointerMove(handle, { clientX: 300 })
    expect(onDrag).not.toHaveBeenCalled()

    fireEvent.pointerDown(handle, { button: 0, pointerId: 1, clientX: 248 })
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 310 })
    expect(onDrag).toHaveBeenCalledWith(310)
    expect(document.body.style.cursor).toBe('col-resize')

    fireEvent.pointerUp(handle, { pointerId: 1 })
    expect(document.body.style.cursor).toBe('')
    onDrag.mockClear()
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 340 })
    expect(onDrag).not.toHaveBeenCalled()
  })

  it('ダブルクリックとキーボード操作で調整・初期化できる', () => {
    const onStep = vi.fn()
    const onReset = vi.fn()
    render(
      <ResizeHandle
        label="本文とプレビューの幅を調整"
        value={57}
        min={25}
        max={78}
        onDrag={() => {}}
        onStep={onStep}
        onReset={onReset}
      />,
    )
    const handle = screen.getByRole('separator', { name: '本文とプレビューの幅を調整' })
    fireEvent.keyDown(handle, { key: 'ArrowLeft' })
    fireEvent.keyDown(handle, { key: 'ArrowRight' })
    expect(onStep).toHaveBeenNthCalledWith(1, -1)
    expect(onStep).toHaveBeenNthCalledWith(2, 1)

    fireEvent.keyDown(handle, { key: 'Home' })
    fireEvent.doubleClick(handle)
    expect(onReset).toHaveBeenCalledTimes(2)
  })
})
