import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { ASIDE_WIDTH_DEFAULT, resetPaneSizesForTest } from '@/ui/hooks/use-pane-sizes'
import { AppShell } from './app-shell'

beforeEach(() => {
  localStorage.clear()
  resetPaneSizesForTest()
})

describe('AppShell', () => {
  it('右パネル（aside）があるときだけ右パネルの幅調整ハンドルを出し、キーボード操作とリセットが効く', () => {
    const { rerender } = render(
      <AppShell sidebar={<nav aria-label="サイドバー" />}>
        <div>本文</div>
      </AppShell>,
    )
    expect(screen.queryByRole('separator', { name: '右パネルの幅を調整' })).toBeNull()

    rerender(
      <AppShell
        sidebar={<nav aria-label="サイドバー" />}
        aside={<aside aria-label="この話のプロット">プロット内容</aside>}
      >
        <div>本文</div>
      </AppShell>,
    )

    const handle = screen.getByRole('separator', { name: '右パネルの幅を調整' })
    expect(handle).toHaveAttribute('aria-valuenow', String(ASIDE_WIDTH_DEFAULT))

    // 左矢印で右パネルが広がる（+16px）
    fireEvent.keyDown(handle, { key: 'ArrowLeft' })
    expect(handle).toHaveAttribute('aria-valuenow', String(ASIDE_WIDTH_DEFAULT + 16))
    expect(localStorage.getItem('ns-aside-width')).toBe(String(ASIDE_WIDTH_DEFAULT + 16))

    // 右矢印で右パネルが狭まる（-16px）
    fireEvent.keyDown(handle, { key: 'ArrowRight' })
    expect(handle).toHaveAttribute('aria-valuenow', String(ASIDE_WIDTH_DEFAULT))

    // ダブルクリックで初期幅へ戻る
    fireEvent.keyDown(handle, { key: 'ArrowLeft' })
    fireEvent.doubleClick(handle)
    expect(handle).toHaveAttribute('aria-valuenow', String(ASIDE_WIDTH_DEFAULT))
    expect(localStorage.getItem('ns-aside-width')).toBeNull()
  })
})
