import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { setSidebarLayout } from '@/ui/hooks/use-preferences'
import { UiOnboardingDialog } from './ui-onboarding-dialog'

describe('UiOnboardingDialog', () => {
  afterEach(() => {
    localStorage.clear()
    setSidebarLayout('list')
  })

  it('ステップ 1 でサイドバーの 3 スタイルをその場で切り替えられる', () => {
    render(<UiOnboardingDialog open onClose={() => {}} />)

    expect(screen.getByText('サイドバーの表示を 3 種類から選べます')).toBeInTheDocument()
    const compactBtn = screen.getByRole('button', { name: /コンパクト/ })
    expect(compactBtn).toHaveAttribute('aria-pressed', 'false')

    fireEvent.click(compactBtn)
    expect(compactBtn).toHaveAttribute('aria-pressed', 'true')
    expect(localStorage.getItem('ns-sidebar-layout')).toBe('compact')

    const tabsBtn = screen.getByRole('button', { name: /タブ/ })
    fireEvent.click(tabsBtn)
    expect(tabsBtn).toHaveAttribute('aria-pressed', 'true')
    expect(localStorage.getItem('ns-sidebar-layout')).toBe('tabs')
  })

  it('全 5 ステップを順に進めて「はじめる」で閉じられる', () => {
    const onClose = vi.fn()
    render(<UiOnboardingDialog open onClose={onClose} />)

    fireEvent.click(screen.getByRole('button', { name: '次へ' }))
    expect(screen.getByText('境界線のドラッグで幅を調整できます')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '次へ' }))
    expect(screen.getByText('取り込み・書き出しが専用ページに')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '次へ' }))
    expect(screen.getByText('縦横切替と、AI からの更新通知')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '次へ' }))
    expect(screen.getByText('ライブラリの絞り込みと並び替え')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'はじめる' }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('前へ・スキップ・ステップドットでの移動が動く', () => {
    const onClose = vi.fn()
    render(<UiOnboardingDialog open onClose={onClose} />)

    fireEvent.click(screen.getByRole('tab', { name: /ステップ 3/ }))
    expect(screen.getByText('取り込み・書き出しが専用ページに')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '前へ' }))
    expect(screen.getByText('境界線のドラッグで幅を調整できます')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'スキップ' }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})
