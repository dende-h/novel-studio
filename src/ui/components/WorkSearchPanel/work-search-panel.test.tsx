import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { WorkSearchPanel } from './work-search-panel'

const sources: [
  import('@/core/search/workSearch').SearchSource,
  import('@/core/search/workSearch').SearchSource,
] = [
  { episodeId: 'one', title: '第一話', text: '猫と猫' },
  { episodeId: 'two', title: '第二話', text: '猫' },
]
const setup = (textSources: import('@/core/search/workSearch').SearchSource[] = sources) => {
  const onReplace = vi.fn().mockResolvedValue(true)
  const onNavigate = vi.fn().mockResolvedValue(undefined)
  const onJump = vi.fn()
  const onApply = vi.fn().mockReturnValue(true)
  const onUndo = vi.fn().mockResolvedValue(true)
  const props = {
    sources: textSources,
    episodeId: 'one',
    value: '猫と猫',
    busy: false,
    onApply,
    onJump,
    onReplace,
    onNavigate,
    onUndo,
    onClose: vi.fn(),
  }
  const view = render(<WorkSearchPanel {...props} />)
  return { ...view, props, onReplace, onNavigate, onJump, onApply, onUndo }
}
const search = async () => {
  fireEvent.click(screen.getByRole('button', { name: '作品全体' }))
  fireEvent.change(screen.getByLabelText('検索する語'), { target: { value: '猫' } })
  fireEvent.change(screen.getByLabelText('置換後の語'), { target: { value: '犬' } })
  await screen.findByText('3件・2話')
}

describe('WorkSearchPanel', () => {
  it('この話は下書きへ即時適用し、フッターの元に戻すで全置換を戻せる', async () => {
    const { onApply, onUndo, props } = setup()
    fireEvent.change(screen.getByLabelText('検索する語'), { target: { value: '猫' } })
    fireEvent.change(screen.getByLabelText('置換後の語'), { target: { value: '$&' } })
    fireEvent.click(screen.getByRole('button', { name: 'すべて置換' }))
    expect(onApply).toHaveBeenCalledWith('$&と$&', 2)
    expect(props.onClose).not.toHaveBeenCalled()
    const undo = screen.getByRole('button', { name: '元に戻す' })
    fireEvent.click(undo)
    await waitFor(() =>
      expect(onUndo).toHaveBeenCalledWith({
        mode: 'persisted',
        count: 2,
        changes: [{ episodeId: 'one', before: '猫と猫', after: '$&と$&' }],
      }),
    )
    await waitFor(() => expect(screen.queryByRole('button', { name: '元に戻す' })).toBeNull())
  })
  it('この話の結果をクリックするとカーソル移動し、Tab/矢印で選んで1件置換・Undoできる', async () => {
    const { onJump, onApply, onUndo, props, rerender } = setup()
    fireEvent.change(screen.getByLabelText('検索する語'), { target: { value: '猫' } })
    fireEvent.change(screen.getByLabelText('置換後の語'), { target: { value: '犬' } })
    const items = screen.getAllByRole('button', { name: /1段落目/ })
    expect(items).toHaveLength(2)
    expect(items[0]).toHaveAttribute('data-selected', 'true')

    // 矢印キーで2件目を選び、クリックでカーソルを飛ばす（モーダルは閉じない）
    fireEvent.keyDown(items[0] as HTMLElement, { key: 'ArrowDown' })
    expect(items[1]).toHaveAttribute('data-selected', 'true')
    fireEvent.click(items[1] as HTMLElement)
    expect(onJump).toHaveBeenCalledWith(expect.objectContaining({ start: 2, end: 3 }))
    expect(props.onClose).not.toHaveBeenCalled()

    // フッターの「この1件を置換」は選んでいる2件目を置換する
    expect(screen.getAllByRole('button', { name: 'この1件を置換' })).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: 'この1件を置換' }))
    expect(onApply).toHaveBeenLastCalledWith('猫と犬', 1, true)
    expect(props.onClose).not.toHaveBeenCalled()

    rerender(<WorkSearchPanel {...props} value="猫と犬" />)
    expect(screen.getByLabelText('検索する語')).toHaveValue('猫')
    expect(screen.getByLabelText('置換後の語')).toHaveValue('犬')
    expect(screen.getAllByRole('button', { name: /1段落目/ })).toHaveLength(1)

    // 残りの1件も置換すると、2回連続で Undo できる
    fireEvent.click(screen.getByRole('button', { name: 'この1件を置換' }))
    expect(onApply).toHaveBeenLastCalledWith('犬と犬', 1, true)

    fireEvent.click(screen.getByRole('button', { name: '元に戻す' }))
    await waitFor(() =>
      expect(onUndo).toHaveBeenNthCalledWith(1, {
        mode: 'draft',
        count: 1,
        changes: [{ episodeId: 'one', before: '猫と犬', after: '犬と犬' }],
      }),
    )
    fireEvent.click(screen.getByRole('button', { name: '元に戻す' }))
    await waitFor(() =>
      expect(onUndo).toHaveBeenNthCalledWith(2, {
        mode: 'draft',
        count: 1,
        changes: [{ episodeId: 'one', before: '猫と猫', after: '猫と犬' }],
      }),
    )
    await waitFor(() => expect(screen.queryByRole('button', { name: '元に戻す' })).toBeNull())
  })
  it('フォーカス移動（Tab相当）と矢印キーで検索結果を選べる', () => {
    setup()
    fireEvent.change(screen.getByLabelText('検索する語'), { target: { value: '猫' } })
    const items = screen.getAllByRole('button', { name: /1段落目/ })
    fireEvent.focus(items[1] as HTMLElement)
    expect(items[1]).toHaveAttribute('data-selected', 'true')
    fireEvent.keyDown(items[1] as HTMLElement, { key: 'ArrowUp' })
    expect(items[0]).toHaveAttribute('data-selected', 'true')
  })
  it('全話結果から移動と選択中の1件置換・Undoをそれぞれ操作する', async () => {
    const { onReplace, onNavigate, onUndo } = setup()
    await search()
    fireEvent.click(screen.getByRole('button', { name: /第二話・1段落目/ }))
    await waitFor(() =>
      expect(onNavigate).toHaveBeenCalledWith(
        sources,
        '猫',
        expect.objectContaining({ episodeId: 'two', start: 0 }),
      ),
    )
    // 第一話の2件目を選んでフッターの「この1件を置換」を押す
    const firstEpItems = screen.getAllByRole('button', { name: /第一話・1段落目/ })
    fireEvent.focus(firstEpItems[1] as HTMLElement)
    fireEvent.click(screen.getByRole('button', { name: 'この1件を置換' }))
    await waitFor(() =>
      expect(onReplace).toHaveBeenCalledWith(
        sources,
        '猫',
        '犬',
        expect.objectContaining({ episodeId: 'one', start: 2 }),
      ),
    )
    const undo = await screen.findByRole('button', { name: '元に戻す' })
    fireEvent.click(undo)
    await waitFor(() =>
      expect(onUndo).toHaveBeenCalledWith({
        mode: 'persisted',
        count: 1,
        changes: [{ episodeId: 'one', before: '猫と猫', after: '猫と犬' }],
      }),
    )
  })
  it('全置換は確認し、キャンセルでは何も保存せず、確定後はすべて元に戻せる', async () => {
    const { onReplace, onUndo } = setup()
    await search()
    fireEvent.click(screen.getByRole('button', { name: 'すべて置換' }))
    expect(screen.getByText('3件を置換しますか？')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'キャンセル' }))
    expect(onReplace).not.toHaveBeenCalled()
    expect(screen.queryByRole('button', { name: '元に戻す' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'すべて置換' }))
    fireEvent.click(screen.getByRole('button', { name: /^置換$/ }))
    await waitFor(() => expect(onReplace).toHaveBeenCalledWith(sources, '猫', '犬', 'all'))
    const undo = await screen.findByRole('button', { name: '元に戻す' })
    fireEvent.click(undo)
    await waitFor(() =>
      expect(onUndo).toHaveBeenCalledWith({
        mode: 'persisted',
        count: 3,
        changes: [
          { episodeId: 'one', before: '猫と猫', after: '犬と犬' },
          { episodeId: 'two', before: '猫', after: '犬' },
        ],
      }),
    )
  })
  it('検索元更新後のdebounce中は古い結果を操作できない', async () => {
    const { rerender, props } = setup()
    await search()
    rerender(<WorkSearchPanel {...props} sources={[{ ...sources[0], text: '犬' }]} />)
    expect(screen.getByRole('button', { name: 'すべて置換' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'この1件を置換' })).toBeDisabled()
    await screen.findByText('見つかりませんでした')
  })
  it('IME中は検索せず確定後に件数を表示する', async () => {
    setup()
    fireEvent.click(screen.getByRole('button', { name: '作品全体' }))
    const input = screen.getByLabelText('検索する語')
    fireEvent.compositionStart(input)
    fireEvent.change(input, { target: { value: '猫' } })
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 180))
    })
    expect(screen.queryByText('3件・2話')).not.toBeInTheDocument()
    fireEvent.compositionEnd(input)
    await screen.findByText('3件・2話')
  })
  it('100件ずつ表示し件数と全件置換は全結果を対象にする', async () => {
    setup([{ ...sources[0], text: '猫'.repeat(201) }])
    fireEvent.click(screen.getByRole('button', { name: '作品全体' }))
    fireEvent.change(screen.getByLabelText('検索する語'), { target: { value: '猫' } })
    await screen.findByText('201件・1話')
    expect(screen.getAllByRole('button', { name: /第一話・1段落目/ })).toHaveLength(100)
    fireEvent.click(screen.getByRole('button', { name: 'さらに表示' }))
    expect(screen.getAllByRole('button', { name: /第一話・1段落目/ })).toHaveLength(200)
  })
  it('保存失敗を表示し同じ語と処理中の置換を止める', async () => {
    const { onReplace, props, rerender } = setup()
    onReplace.mockRejectedValue(new Error('本文は変更していません。もう一度お試しください'))
    await search()
    fireEvent.click(screen.getByRole('button', { name: 'この1件を置換' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('本文は変更していません')
    expect(screen.queryByRole('button', { name: '元に戻す' })).toBeNull()
    fireEvent.change(screen.getByLabelText('置換後の語'), { target: { value: '猫' } })
    expect(screen.getByRole('button', { name: 'すべて置換' })).toBeDisabled()
    rerender(<WorkSearchPanel {...props} busy />)
    expect(screen.getByRole('button', { name: 'すべて置換' })).toBeDisabled()
  })
  it('参照は検索・移動でき、1件置換と全置換の件数から除外する', async () => {
    const { onNavigate, onReplace } = setup([
      { episodeId: 'one', title: '第一話', text: '猫 [[猫]]' },
      { episodeId: 'two', title: '第二話', text: '[[猫]]' },
    ])
    await search()
    expect(screen.getAllByText('用語集の参照・置換対象外')).toHaveLength(2)
    expect(screen.getByText('1件を置換できます')).toBeInTheDocument()
    const oneButton = screen.getByRole('button', { name: 'この1件を置換' })
    // 先頭は通常本文なので1件置換できる
    expect(oneButton).toBeEnabled()
    // 参照の結果を選ぶと1件置換が無効になり、移動はできる
    const refItems = screen.getAllByRole('button', { name: /用語集の参照・置換対象外/ })
    fireEvent.focus(refItems[0] as HTMLElement)
    expect(oneButton).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: /第二話・1段落目/ }))
    expect(oneButton).toBeDisabled()
    await waitFor(() =>
      expect(onNavigate).toHaveBeenCalledWith(
        expect.any(Array),
        '猫',
        expect.objectContaining({ isReference: true }),
      ),
    )
    fireEvent.click(screen.getByRole('button', { name: 'すべて置換' }))
    expect(screen.getByText('1件を置換しますか？')).toBeInTheDocument()
    expect(screen.getByRole('dialog')).toHaveTextContent('1話の本文を変更します')
    fireEvent.click(screen.getByRole('button', { name: 'キャンセル' }))
    expect(onReplace).not.toHaveBeenCalled()
  })
  it('参照だけならすべて置換できず、この話でも括弧を変更しない', async () => {
    const { props, rerender, onApply } = setup([
      { episodeId: 'one', title: '第一話', text: '[[猫]]' },
    ])
    fireEvent.click(screen.getByRole('button', { name: '作品全体' }))
    fireEvent.change(screen.getByLabelText('検索する語'), { target: { value: '猫' } })
    fireEvent.change(screen.getByLabelText('置換後の語'), { target: { value: '犬' } })
    await screen.findByText('0件を置換できます')
    expect(screen.getByRole('button', { name: 'すべて置換' })).toBeDisabled()
    rerender(<WorkSearchPanel {...props} value="[猫] [[猫]]" />)
    fireEvent.click(screen.getByRole('button', { name: 'この話' }))
    fireEvent.change(screen.getByLabelText('検索する語'), { target: { value: '[' } })
    fireEvent.change(screen.getByLabelText('置換後の語'), { target: { value: '' } })
    expect(screen.getByText('1件を置換できます')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'すべて置換' }))
    expect(onApply).toHaveBeenCalledWith('猫] [[猫]]', 1)
  })
  it('この話の個別結果も参照・同じ語・処理中は置換できない', () => {
    const { props, rerender } = setup()
    rerender(<WorkSearchPanel {...props} value="猫 [[猫]]" />)
    fireEvent.change(screen.getByLabelText('検索する語'), { target: { value: '猫' } })
    fireEvent.change(screen.getByLabelText('置換後の語'), { target: { value: '犬' } })
    const items = screen.getAllByRole('button', { name: /1段落目/ })
    const oneButton = screen.getByRole('button', { name: 'この1件を置換' })
    expect(oneButton).toBeEnabled()
    fireEvent.focus(items[1] as HTMLElement)
    expect(oneButton).toBeDisabled()
    fireEvent.focus(items[0] as HTMLElement)
    expect(oneButton).toBeEnabled()
    fireEvent.change(screen.getByLabelText('置換後の語'), { target: { value: '猫' } })
    expect(oneButton).toBeDisabled()
    rerender(<WorkSearchPanel {...props} value="猫 [[猫]]" busy />)
    expect(oneButton).toBeDisabled()
  })
})
