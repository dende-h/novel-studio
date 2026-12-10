import 'fake-indexeddb/auto'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { parseEpisodeBody } from '@/core/parser/parseNotation'
import { ProfileRepository } from '@/core/profile'
import { SnapshotRepository } from '@/core/snapshot/snapshotRepository'
import { ActivityRepository } from '@/core/storage/activityRepository'
import { IdbStore } from '@/core/storage/idbStore'
import { MemoryStore } from '@/core/storage/memoryStore'
import { PlotRepository } from '@/core/storage/plotRepository'
import { WorkRepository } from '@/core/storage/workRepository'
import { AuthContext, GUEST_AUTH_STATE } from './auth/auth-context'
import { ToastProvider } from './components/Toast/toast'
import { Root } from './Root'
import { createEditorStore } from './store/editorStore'

const cloud = vi.hoisted(() => ({ liveInfo: vi.fn(), pullLive: vi.fn() }))

vi.mock('./backup/backup-service', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./backup/backup-service')>()),
  createDefaultBackupService: () => cloud,
}))
vi.mock('./hooks/use-auto-sync', () => ({ useAutoSync: () => {} }))
vi.mock('./hooks/use-auto-backup', () => ({ useAutoBackup: () => {} }))

const member = {
  ...GUEST_AUTH_STATE,
  status: 'member' as const,
  isSignedIn: true,
  userId: 'account',
  getToken: async () => 'test-token',
}

beforeEach(() => {
  localStorage.setItem('ns-onboarded', '1')
  localStorage.setItem('ns-ui-guide-v1', '1')
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response('{}', { status: 404 })),
  )
  cloud.liveInfo.mockReset().mockResolvedValue({ exists: true, aiEditedAt: null })
  cloud.pullLive.mockReset()
})

afterEach(() => {
  localStorage.clear()
  window.history.replaceState({}, '', '/')
  vi.unstubAllGlobals()
})

async function openWork() {
  const kv = new MemoryStore()
  const repo = new WorkRepository(kv)
  let id = 0
  const store = createEditorStore({
    repo,
    snapshotRepo: new SnapshotRepository(kv),
    profileRepo: new ProfileRepository(kv),
    activityRepo: new ActivityRepository(kv),
    genId: () => `id${++id}`,
    now: () => Date.now(),
    snapshotMinIntervalMs: 0,
    trashTtlMs: Number.MAX_SAFE_INTEGER,
  })
  await store.createWork('編集中の作品')
  await store.createEpisode('第一話')
  window.history.replaceState({}, '', '/#/write')
  render(
    <AuthContext.Provider value={member}>
      <ToastProvider>
        <Root store={store} />
      </ToastProvider>
    </AuthContext.Provider>,
  )
  await screen.findByRole('textbox', { name: '本文' })
  await waitFor(() => expect(cloud.liveInfo).toHaveBeenCalledOnce())
  return { store, repo }
}

async function receiveMcpUpdate() {
  cloud.liveInfo.mockResolvedValue({ exists: true, aiEditedAt: 123 })
  await act(async () => {
    window.dispatchEvent(new Event('focus'))
  })
  return screen.findByText('MCPからの更新があります。')
}

it('opens import from the editing toast and refreshes the current episode after confirmation', async () => {
  const { repo, store } = await openWork()
  const work = store.getSnapshot().work
  if (!work) throw new Error('expected an open work')
  const draft = screen.getByRole('textbox', { name: '本文' })
  fireEvent.change(draft, { target: { value: 'まだ保存していない本文' } })
  let before = ''
  cloud.pullLive.mockImplementation(async () => {
    const saved = await repo.getWork(work.id)
    const first = saved?.episodes[0]
    if (!saved || !first) return false
    before = JSON.stringify(first.blocks)
    await repo.saveWork({
      ...saved,
      episodes: [{ ...first, blocks: parseEpisodeBody('MCPで更新した本文') }],
    })
    cloud.liveInfo.mockResolvedValue({ exists: true, aiEditedAt: null })
    return true
  })

  const toast = await receiveMcpUpdate()
  const update = toast.closest('[role=status]')
  if (!update) throw new Error('missing toast')
  fireEvent.click(within(update as HTMLElement).getByRole('button', { name: '取り込む' }))
  const dialog = await screen.findByRole('dialog', { name: 'AIの変更を取り込む' })
  expect(cloud.pullLive).not.toHaveBeenCalled()
  const prepare = within(dialog).getByRole('button', { name: 'AIの変更を取り込む（全置換）' })
  await waitFor(() => expect(prepare).toBeEnabled())
  fireEvent.click(prepare)
  fireEvent.click(within(dialog).getByRole('button', { name: '取り込む' }))

  await waitFor(() => expect(draft).toHaveValue('MCPで更新した本文'))
  expect(before).toContain('まだ保存していない本文')
  expect(cloud.pullLive).toHaveBeenCalledWith({ backupCurrent: true })
  expect(window.location.hash).toBe('#/write')
  await waitFor(() =>
    expect(screen.queryByRole('button', { name: 'MCPの未取り込みの更新を確認' })).toBeNull(),
  )
  await act(async () => window.dispatchEvent(new Event('focus')))
  expect(screen.queryByText('MCPからの更新があります。')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'マイライブラリ' }))
  const data = await screen.findByRole('button', { name: 'データ管理' })
  expect(data).not.toHaveAttribute('aria-description', 'MCPの未取り込みの更新があります')
})

it('retains the editor shortcut and the data menu badge when the toast is dismissed', async () => {
  await openWork()
  await receiveMcpUpdate()
  fireEvent.click(screen.getByRole('button', { name: '通知を閉じる' }))
  expect(screen.queryByText('MCPからの更新があります。')).toBeNull()
  expect(screen.getByRole('button', { name: 'MCPの未取り込みの更新を確認' })).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'マイライブラリ' }))
  const data = await screen.findByRole('button', { name: 'データ管理' })
  expect(data).toHaveAttribute('aria-description', 'MCPの未取り込みの更新があります')
  fireEvent.click(data)
  expect(screen.getByRole('menuitem', { name: /AIの変更を取り込む/ })).toHaveTextContent(
    '未取り込み',
  )
  expect(cloud.pullLive).not.toHaveBeenCalled()
})

it('refreshes an open plot after import without leaving the Plot view', async () => {
  const { store } = await openWork()
  const work = store.getSnapshot().work
  if (!work) throw new Error('expected an open work')
  const repo = new PlotRepository(new IdbStore('novel-studio'))
  const plot = await repo.create(work.id, 'custom')
  await repo.save({ ...plot, premise: '取り込む前のプロット' })
  fireEvent.click(screen.getByRole('button', { name: 'プロット' }))
  const premise = await screen.findByRole('textbox', { name: 'ログライン' })
  expect(premise).toHaveValue('取り込む前のプロット')

  cloud.pullLive.mockImplementation(async () => {
    await repo.put({ ...plot, updatedAt: Date.now() + 1000, premise: 'MCPで更新したプロット' })
    cloud.liveInfo.mockResolvedValue({ exists: true, aiEditedAt: null })
    return true
  })

  await receiveMcpUpdate()
  fireEvent.click(screen.getByRole('button', { name: '取り込む' }))
  const dialog = await screen.findByRole('dialog', { name: 'AIの変更を取り込む' })
  const prepare = within(dialog).getByRole('button', { name: 'AIの変更を取り込む（全置換）' })
  await waitFor(() => expect(prepare).toBeEnabled())
  fireEvent.click(prepare)
  fireEvent.click(within(dialog).getByRole('button', { name: '取り込む' }))

  await waitFor(() => expect(premise).toHaveValue('MCPで更新したプロット'))
  expect(screen.getByRole('heading', { name: 'プロット' })).toBeInTheDocument()
  expect(window.location.hash).toBe('#/write')
})

it('shows the global AI update button across Library, Import, Export, and Settings pages', async () => {
  await openWork()
  await receiveMcpUpdate()
  fireEvent.click(screen.getByRole('button', { name: '通知を閉じる' }))

  // マイライブラリでもヘッダーに出る
  fireEvent.click(screen.getByRole('button', { name: 'マイライブラリ' }))
  await screen.findByRole('heading', { name: 'マイライブラリ' })
  expect(screen.getByRole('button', { name: 'MCPの未取り込みの更新を確認' })).toBeInTheDocument()

  // 取り込みページでもヘッダーに出る
  fireEvent.click(screen.getByRole('button', { name: '取り込み' }))
  await screen.findByRole('heading', { name: '原稿を取り込む' })
  expect(screen.getByRole('button', { name: 'MCPの未取り込みの更新を確認' })).toBeInTheDocument()

  // 設定ページ（PageLayout）でもヘッダーに出て、その場で取り込みダイアログを開ける
  await act(async () => {
    window.location.hash = '/settings'
    window.dispatchEvent(new Event('hashchange'))
  })
  await screen.findByRole('heading', { name: '設定' })
  const btn = screen.getByRole('button', { name: 'MCPの未取り込みの更新を確認' })
  fireEvent.click(btn)
  expect(await screen.findByRole('dialog', { name: 'AIの変更を取り込む' })).toBeInTheDocument()
})
