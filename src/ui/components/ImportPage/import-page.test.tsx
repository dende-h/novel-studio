import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ProfileRepository } from '@/core/profile'
import { SnapshotRepository } from '@/core/snapshot/snapshotRepository'
import { ActivityRepository } from '@/core/storage/activityRepository'
import { MemoryStore } from '@/core/storage/memoryStore'
import { WorkRepository } from '@/core/storage/workRepository'
import { createEditorStore } from '@/ui/store/editorStore'
import { ImportPage } from './import-page'

function makeStore() {
  let id = 0
  const kv = new MemoryStore()
  return createEditorStore({
    repo: new WorkRepository(kv),
    snapshotRepo: new SnapshotRepository(kv),
    profileRepo: new ProfileRepository(kv),
    activityRepo: new ActivityRepository(kv),
    genId: () => `id${++id}`,
    now: () => Date.now(),
    snapshotMinIntervalMs: 0,
    trashTtlMs: Number.MAX_SAFE_INTEGER,
  })
}

describe('ImportPage（取り込み専用ページ）', () => {
  it('貼り付けた本文を見出し行・罫線区切りで話に分けて作品を作成できる', async () => {
    const store = makeStore()
    const onSaved = vi.fn()
    render(
      <ImportPage
        tab="manuscript"
        onSelectTab={() => {}}
        onBack={() => {}}
        store={store}
        works={[]}
        defaultAuthor="作者"
        defaultFormat="novel"
        onSaved={onSaved}
        onImportBundle={async () => {}}
      />,
    )

    fireEvent.click(screen.getByRole('checkbox', { name: '本文を貼り付けて取り込む' }))
    fireEvent.change(screen.getByRole('textbox', { name: '貼り付ける原稿' }), {
      target: { value: '第1話　出会い\n本文1\n---\n本文2' },
    })
    fireEvent.change(screen.getByRole('combobox', { name: '話の分け方' }), {
      target: { value: 'heading' },
    })
    expect(screen.getByRole('heading', { name: '取り込む話（1話）' })).toBeInTheDocument()

    // 罫線区切りを有効にすると2話に分かれる
    fireEvent.click(screen.getByRole('switch', { name: /罫線だけの行/ }))
    expect(screen.getByRole('heading', { name: '取り込む話（2話）' })).toBeInTheDocument()

    // 見出し行を本文にも残す
    fireEvent.click(screen.getByRole('switch', { name: '見出し行を本文にも残す' }))
    expect(screen.getByLabelText('元の本文')).toHaveValue('第1話　出会い\n本文1')

    fireEvent.change(screen.getByLabelText('作品名'), { target: { value: '分割テスト' } })
    fireEvent.click(screen.getByRole('button', { name: '作品を作る' }))

    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1))
    const works = await store.getAllWorks()
    expect(works).toHaveLength(1)
    expect(works[0]?.title).toBe('分割テスト')
    expect(works[0]?.episodes).toHaveLength(2)
  })

  it('左メニューで「バックアップを復元」タブに切り替えられる', () => {
    const store = makeStore()
    const onSelectTab = vi.fn()
    const { rerender } = render(
      <ImportPage
        tab="manuscript"
        onSelectTab={onSelectTab}
        onBack={() => {}}
        store={store}
        works={[]}
        defaultAuthor=""
        defaultFormat="novel"
        onSaved={() => {}}
        onImportBundle={async () => {}}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: /バックアップを復元/ }))
    expect(onSelectTab).toHaveBeenCalledWith('backup')

    rerender(
      <ImportPage
        tab="backup"
        onSelectTab={onSelectTab}
        onBack={() => {}}
        store={store}
        works={[]}
        defaultAuthor=""
        defaultFormat="novel"
        onSaved={() => {}}
        onImportBundle={async () => {}}
      />,
    )
    expect(screen.getByRole('heading', { name: 'バックアップを復元' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'バックアップを選択' })).toBeInTheDocument()
  })
})
