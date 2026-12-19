import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { PreviewPane } from './preview-pane'

describe('PreviewPane（Presentational）', () => {
  it('渡された HTML をそのまま描画（ruby/傍点）', () => {
    const { container } = render(
      <PreviewPane html="<p><ruby>漢字<rt>かんじ</rt></ruby></p><p><em class=&quot;dots&quot;>重要</em></p>" />,
    )
    expect(container.querySelector('ruby rt')?.textContent).toBe('かんじ')
    expect(container.querySelector('em.dots')?.textContent).toBe('重要')
  })

  it('空 HTML でも落ちない', () => {
    const { container } = render(<PreviewPane html="" />)
    expect(container.querySelector('.preview')).not.toBeNull()
  })

  it('既定は縦書き（writing-mode: vertical-rl）、orientation=horizontal で横書きになる', () => {
    const { container, rerender } = render(<PreviewPane html="" />)
    expect(container.querySelector('.preview')?.className).toContain('[writing-mode:vertical-rl]')
    rerender(<PreviewPane html="" orientation="horizontal" />)
    expect(container.querySelector('.preview')?.className).not.toContain(
      '[writing-mode:vertical-rl]',
    )
  })

  it('縦書きプレビューは不透明背景を保ち、重い GPU 固定ヒント（will-change / contain）を付けない', () => {
    const { container } = render(<PreviewPane html="<p>一段落目</p><p>二段落目</p>" />)
    const className = container.querySelector('.preview')?.className ?? ''
    expect(className).toContain('bg-surface-variant')
    expect(className).not.toContain('will-change')
    expect(className).not.toContain('contain:')
  })

  it('htmlParts は前後一致で未変更の段落 DOM ノードを再利用し、改行削除でも後続段落を壊さない', () => {
    const { container, rerender } = render(
      <PreviewPane
        htmlParts={['<p>一段落目</p>', '<p>二段落目</p>', '<p>三段落目</p>', '<p>四段落目</p>']}
        onRefClick={() => {}}
      />,
    )
    const [p0, , , p3] = Array.from(container.querySelectorAll('p'))
    // 2・3 段落目が 1 段落に結合（改行削除）されても、1 段落目と 4 段落目の DOM ノードは再利用される。
    rerender(
      <PreviewPane
        htmlParts={['<p>一段落目</p>', '<p>二段落目三段落目</p>', '<p>四段落目</p>']}
        onRefClick={() => {}}
      />,
    )
    const after = Array.from(container.querySelectorAll('p'))
    expect(after).toHaveLength(3)
    expect(after[0]).toBe(p0)
    expect(after[1]?.textContent).toBe('二段落目三段落目')
    expect(after[2]).toBe(p3)
  })
})

const refHtml =
  '<p><span class="ref" data-ref-name="アリス">アリス</span>と<span class="ref ref--unresolved" data-ref-name="謎">謎</span></p>'

describe('PreviewPane（@参照リンクの操作）', () => {
  it('onRefClick 指定時、.ref はフォーカス可能なリンクになる', () => {
    const { container } = render(<PreviewPane html={refHtml} onRefClick={() => {}} />)
    const ref = container.querySelector('[data-ref-name="アリス"]')
    expect(ref?.getAttribute('role')).toBe('link')
    expect(ref?.getAttribute('tabindex')).toBe('0')
  })

  it('解決/未解決どちらの ref クリックでも名前を通知する', () => {
    const onRefClick = vi.fn()
    render(<PreviewPane html={refHtml} onRefClick={onRefClick} />)
    // 装飾後は role=link になる（解決/未解決とも）。
    fireEvent.click(screen.getByRole('link', { name: 'アリス' }))
    expect(onRefClick).toHaveBeenLastCalledWith('アリス')
    fireEvent.click(screen.getByRole('link', { name: '謎' }))
    expect(onRefClick).toHaveBeenLastCalledWith('謎')
  })

  it('Enter キーで ref を起動できる（キーボード a11y）', () => {
    const onRefClick = vi.fn()
    render(<PreviewPane html={refHtml} onRefClick={onRefClick} />)
    fireEvent.keyDown(screen.getByRole('link', { name: 'アリス' }), { key: 'Enter' })
    expect(onRefClick).toHaveBeenCalledWith('アリス')
  })

  it('onRefClick 未指定なら .ref はリンク化しない', () => {
    const { container } = render(<PreviewPane html={refHtml} />)
    expect(container.querySelector('[data-ref-name="アリス"]')?.getAttribute('tabindex')).toBeNull()
  })
})

describe('PreviewPane（縦書きのホイール）', () => {
  it('縦のホイールを横へ変換し、Ctrl・横ジェスチャー・横書きはそのまま通す', () => {
    const { container, rerender } = render(<PreviewPane html="<p>本文</p>" />)
    const article = container.querySelector('article') as HTMLElement
    const wheel = (options: WheelEventInit) => {
      const event = new WheelEvent('wheel', { cancelable: true, ...options })
      // happy-dom の WheelEvent は修飾キーを初期化しない。実ブラウザの値を補う。
      Object.defineProperty(event, 'ctrlKey', { value: options.ctrlKey ?? false })
      article.dispatchEvent(event)
      return event.defaultPrevented
    }
    expect(wheel({ deltaY: 80 })).toBe(true)
    expect(article.scrollLeft).toBe(-80)
    expect(wheel({ deltaY: 80, ctrlKey: true })).toBe(false)
    expect(wheel({ deltaY: 20, deltaX: 60 })).toBe(false)
    expect(article.scrollLeft).toBe(-80)
    rerender(<PreviewPane html="<p>本文</p>" orientation="horizontal" />)
    expect(wheel({ deltaY: 80 })).toBe(false)
    expect(article.scrollLeft).toBe(-80)
  })

  it('スクロール端ではホイールを奪わない', () => {
    const { container } = render(<PreviewPane html="<p>本文</p>" />)
    const article = container.querySelector('article') as HTMLElement
    Object.defineProperty(article, 'scrollLeft', { get: () => 0, set: () => {} })
    const event = new WheelEvent('wheel', { deltaY: 80, cancelable: true })
    article.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(false)
  })
})
