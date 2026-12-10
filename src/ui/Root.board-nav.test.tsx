import 'fake-indexeddb/auto'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ProfileRepository } from '@/core/profile'
import { SnapshotRepository } from '@/core/snapshot/snapshotRepository'
import { ActivityRepository } from '@/core/storage/activityRepository'
import { MemoryStore } from '@/core/storage/memoryStore'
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
vi.mock('./auth/clerk-user-button', () => ({
  default: () => <div data-testid="user-button" />,
}))

const member = {
  ...GUEST_AUTH_STATE,
  available: true,
  status: 'member' as const,
  isSignedIn: true,
  userId: 'user_member_1',
  getToken: async () => 'test-token',
}

beforeEach(() => {
  localStorage.setItem('ns-onboarded', '1')
  localStorage.setItem('ns-ui-guide-v1', '1')
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string) => {
      if (input.startsWith('/api/board/threads')) {
        return new Response(
          JSON.stringify({ threads: [], nextCursor: null, serverNow: Date.now() }),
          {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          },
        )
      }
      if (input.startsWith('/api/board/me')) {
        return new Response(
          JSON.stringify({
            profile: {
              userId: 'user_member_1',
              displayName: 'Dende',
              role: 'staff',
              bannedUntil: 0,
              deletedAt: 0,
              createdAt: 1,
              updatedAt: 1,
            },
            banned: false,
            posts: [],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }
      return new Response('{}', { status: 404 })
    }),
  )
  cloud.liveInfo.mockReset().mockResolvedValue({ exists: true, aiEditedAt: null })
  cloud.pullLive.mockReset()
})

afterEach(() => {
  localStorage.clear()
  window.history.replaceState({}, '', '/')
  vi.unstubAllGlobals()
})

function makeStore() {
  const kv = new MemoryStore()
  let id = 0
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

it('会員状態で掲示板からマイライブラリや他画面へ何度往復しても掲示板が残留せず遷移できる', async () => {
  const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
  try {
    const store = makeStore()
    render(
      <AuthContext.Provider value={member}>
        <ToastProvider>
          <Root store={store} />
        </ToastProvider>
      </AuthContext.Provider>,
    )

    expect(await screen.findByRole('heading', { name: 'マイライブラリ' })).toBeInTheDocument()

    // 1 回目: マイライブラリ -> 掲示板
    fireEvent.click(screen.getByRole('button', { name: '掲示板' }))
    expect(await screen.findByRole('heading', { name: '掲示板' })).toBeInTheDocument()

    // 掲示板 -> マイライブラリ（重複 key があると BoardModeProvider の DOM がアンマウントされず残留する）
    fireEvent.click(screen.getByRole('button', { name: 'マイライブラリ' }))
    expect(await screen.findByRole('heading', { name: 'マイライブラリ' })).toBeInTheDocument()
    await waitFor(() => {
      expect(screen.queryByRole('heading', { name: '掲示板' })).toBeNull()
    })

    // 他ページ（執筆の記録）へも遷移できる
    fireEvent.click(screen.getByRole('button', { name: '執筆の記録' }))
    expect(await screen.findByRole('heading', { name: '執筆の記録' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'マイライブラリ' })).toBeNull()

    // 2 回目: 掲示板 -> マイライブラリ
    fireEvent.click(screen.getByRole('button', { name: '掲示板' }))
    expect(await screen.findByRole('heading', { name: '掲示板' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'マイライブラリ' }))
    expect(await screen.findByRole('heading', { name: 'マイライブラリ' })).toBeInTheDocument()
    await waitFor(() => {
      expect(screen.queryByRole('heading', { name: '掲示板' })).toBeNull()
    })

    // 重複 key 警告が出ていないことも確認する
    const keyWarnings = consoleError.mock.calls.filter((args) =>
      args.some((arg) => typeof arg === 'string' && arg.includes('same key')),
    )
    expect(keyWarnings).toEqual([])
  } finally {
    consoleError.mockRestore()
  }
})
