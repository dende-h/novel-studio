import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BoardMeResponse, BoardThread, MyBoardPost } from '@/core/board/types'
import { AuthContext, type AuthState } from '@/ui/auth/auth-context'
import { BoardNotificationsProvider } from '@/ui/board/board-notifications-provider'
import { BoardPage } from './board-page'

// アカウントメニューは Clerk を遅延読み込みするのでスタブに差し替える（TopAppBar のテストと同じ）。
vi.mock('@/ui/auth/clerk-user-button', () => ({
  default: () => <div data-testid="user-button" />,
}))

const NOW = Date.UTC(2026, 7, 28, 12, 0, 0)
const HOUR = 60 * 60 * 1000

// ---------------------------------------------------------------------------
// 足場
// ---------------------------------------------------------------------------

const threadOf = (over: Partial<BoardThread> = {}): BoardThread => ({
  id: 't1',
  kind: 'request',
  title: '章ごとの文字数を出してほしい',
  author: { displayName: '青井', staff: false, retired: false },
  mine: false,
  status: '',
  statusNote: '',
  shippedVersion: '',
  pinned: false,
  locked: false,
  replyCount: 2,
  likeCount: 3,
  liked: false,
  hasPoll: false,
  excerpt: '話ごとではなく章ごとに知りたいです',
  createdAt: NOW - 3 * HOUR,
  bumpedAt: NOW - HOUR,
  deleted: false,
  ...over,
})

const myPostOf = (over: Partial<MyBoardPost> = {}): MyBoardPost => ({
  id: 'p1',
  threadId: 't1',
  threadTitle: '章ごとの文字数を出してほしい',
  threadKind: 'request',
  seq: 1,
  excerpt: '話ごとではなく章ごとに知りたいです',
  replyTo: 0,
  deleted: false,
  hidden: false,
  createdAt: NOW - 3 * HOUR,
  ...over,
})

const meOf = (over: Partial<BoardMeResponse> = {}): BoardMeResponse => ({
  profile: {
    userId: 'u1',
    displayName: '青井',
    role: 'member',
    bannedUntil: 0,
    deletedAt: 0,
    createdAt: NOW - 10 * HOUR,
    updatedAt: NOW - 10 * HOUR,
  },
  banned: false,
  posts: [],
  ...over,
})

/** `Response` の代わり。`board.ts` が触るのは `ok` / `status` / `json()` だけ。 */
const jsonRes = (body: unknown, status = 200): Response =>
  ({ ok: status >= 200 && status < 300, status, json: async () => body }) as unknown as Response

type Handler = (url: string, init?: RequestInit) => Response | Promise<Response>

/** URL ごとの応答を差し替える。想定外の URL は落として、取りこぼしをテストで見つける。 */
function stubFetch(handler: Handler) {
  const fn = vi.fn(async (input: string, init?: RequestInit) => await handler(input, init))
  vi.stubGlobal('fetch', fn)
  return fn
}

function authState(over: Partial<AuthState> = {}): AuthState {
  return {
    available: true,
    status: 'guest',
    isSignedIn: false,
    userId: null,
    graceUntil: null,
    canRestore: false,
    displayName: null,
    openSignIn: vi.fn(),
    openSignUp: vi.fn(),
    signOut: vi.fn(),
    getToken: async () => null,
    ...over,
  }
}

const signedInAuth = (over: Partial<AuthState> = {}): AuthState =>
  authState({
    status: 'free',
    isSignedIn: true,
    userId: 'u1',
    displayName: '青井',
    getToken: async () => 'jwt',
    ...over,
  })

function renderPage(
  auth: AuthState,
  props: {
    onOpenThread?: (id: string) => void
    onNavigateBoard?: () => void
    notifications?: boolean
  } = {},
) {
  const wrap = (page: React.ReactNode) =>
    props.notifications ? (
      <BoardNotificationsProvider userId={auth.userId} getToken={auth.getToken}>
        {page}
      </BoardNotificationsProvider>
    ) : (
      page
    )
  return render(
    <AuthContext.Provider value={auth}>
      {wrap(
        <BoardPage
          onNavigateCollection={() => {}}
          onNavigateBoard={props.onNavigateBoard}
          onOpenThread={props.onOpenThread ?? (() => {})}
          now={NOW}
        />,
      )}
    </AuthContext.Provider>,
  )
}

/** 取得の `.then` で走る setState まで流す。 */
const settle = async () => {
  await act(async () => {
    await Promise.resolve()
  })
}

beforeEach(() => {
  localStorage.clear()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

// ---------------------------------------------------------------------------

describe('BoardPage（掲示板の一覧）', () => {
  it('未ログインでも一覧が読める。トークンは付けず、/api/board/me も呼ばない', async () => {
    const fetchMock = stubFetch((url) => {
      if (url.startsWith('/api/board/threads')) {
        return jsonRes({ threads: [threadOf()], nextCursor: null })
      }
      throw new Error(`想定外の取得: ${url}`)
    })

    renderPage(authState())

    expect(await screen.findByText('章ごとの文字数を出してほしい')).toBeInTheDocument()
    // 認証ヘッダを付けない（未ログインでも読める・設計 §2）。
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/board/threads',
      expect.objectContaining({ headers: {} }),
    )
    expect(fetchMock.mock.calls.some(([url]) => url === '/api/board/me')).toBe(false)
  })

  it('未ログインでは「スレッドを立てる」を出さず、ログインの導線を出す', async () => {
    stubFetch(() => jsonRes({ threads: [threadOf()], nextCursor: null }))
    const openSignIn = vi.fn()
    renderPage(authState({ openSignIn }))

    await screen.findByText('章ごとの文字数を出してほしい')
    expect(screen.queryByRole('button', { name: 'スレッドを立てる' })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'ログイン' }))
    expect(openSignIn).toHaveBeenCalledTimes(1)
  })

  it('行を押すと onOpenThread にスレッドの id を返す（ハッシュ遷移は止める）', async () => {
    stubFetch(() => jsonRes({ threads: [threadOf({ id: 't 1' })], nextCursor: null }))
    const onOpenThread = vi.fn()
    renderPage(authState(), { onOpenThread })

    const link = await screen.findByRole('link', { name: /章ごとの文字数を出してほしい/ })
    fireEvent.click(link)
    // href は encode されている（`#/board/t%201`）ので、戻すところまで確かめる。
    expect(onOpenThread).toHaveBeenCalledWith('t 1')
  })

  it('表示名が未設定のままスレを立てようとすると、先に表示名のダイアログを出す', async () => {
    const fetchMock = stubFetch((url) => {
      if (url.startsWith('/api/board/threads')) {
        return jsonRes({ threads: [threadOf()], nextCursor: null })
      }
      if (url === '/api/board/me') return jsonRes(meOf({ profile: null }))
      throw new Error(`想定外の取得: ${url}`)
    })

    renderPage(signedInAuth())

    await waitFor(() => {
      expect(fetchMock.mock.calls.some(([url]) => url === '/api/board/me')).toBe(true)
    })
    await settle()

    fireEvent.click(screen.getByRole('button', { name: 'スレッドを立てる' }))

    expect(await screen.findByText('表示名を決める')).toBeInTheDocument()
    // 表示名を決めるまでスレ立ての画面は出さない（見出しは同じ文言なので説明文で見る）。
    expect(screen.queryByText(/常設の板に当てはまらない話題/)).toBeNull()
  })

  it('表示名を決めたら、そのままスレ立ての画面へ進む', async () => {
    stubFetch((url, init) => {
      if (url === '/api/board/me' && init?.method === 'PUT') return jsonRes(meOf(), 201)
      if (url === '/api/board/me') return jsonRes(meOf({ profile: null }))
      if (url.startsWith('/api/board/threads')) {
        return jsonRes({ threads: [threadOf()], nextCursor: null })
      }
      throw new Error(`想定外の取得: ${url}`)
    })

    renderPage(signedInAuth())

    await screen.findByText('章ごとの文字数を出してほしい')
    await settle()
    fireEvent.click(screen.getByRole('button', { name: 'スレッドを立てる' }))

    fireEvent.change(await screen.findByLabelText('表示名'), { target: { value: 'あおい' } })
    fireEvent.click(screen.getByRole('button', { name: 'この名前にする' }))

    // 押し直させない＝表示名のダイアログが閉じたら、続けてスレ立てが開く。
    expect(await screen.findByText(/常設の板に当てはまらない話題/)).toBeInTheDocument()
  })

  it('立てたスレッドが、読み込み直さなくても一覧に出る', async () => {
    // 立てた直後に一覧へ出ないと、成功したのか分からず同じスレを二度立てる。
    let created = false
    stubFetch((url, init) => {
      if (url === '/api/board/me') return jsonRes(meOf())
      if (url.startsWith('/api/board/threads') && init?.method === 'POST') {
        created = true
        return jsonRes({ id: 't2', postId: 'p2', seq: 1 }, 201)
      }
      if (url.startsWith('/api/board/threads')) {
        const threads = created
          ? [threadOf({ id: 't2', title: '新しく立てたスレ' }), threadOf()]
          : [threadOf()]
        return jsonRes({ threads, nextCursor: null })
      }
      throw new Error(`想定外の取得: ${url}`)
    })

    renderPage(signedInAuth())
    await screen.findByText('章ごとの文字数を出してほしい')
    await settle()

    fireEvent.click(screen.getByRole('button', { name: 'スレッドを立てる' }))
    fireEvent.change(await screen.findByLabelText('タイトル'), {
      target: { value: '新しく立てたスレ' },
    })
    fireEvent.change(screen.getByLabelText('本文'), { target: { value: '本文です' } })
    fireEvent.click(screen.getByRole('button', { name: '立てる' }))

    expect(await screen.findByText('新しく立てたスレ')).toBeInTheDocument()
  })

  it('常設の板をカードで表示し、押すとスレッドを開け、折りたたみ状態を保存する', async () => {
    const rooms: BoardThread[] = [
      threadOf({
        id: 'room-intro',
        kind: 'intro',
        title: '自己紹介',
        replyCount: 3,
        bumpedAt: NOW - HOUR,
      }),
      threadOf({
        id: 'room-book',
        kind: 'chat',
        title: 'おすすめの一冊',
        replyCount: 0,
        bumpedAt: 0,
      }),
    ]
    stubFetch((url) => {
      if (url === '/api/board/notifications?summary=1') {
        return jsonRes({
          scope: 'all',
          unreadThreadIds: ['room-intro'],
          silentUntil: null,
          serverNow: NOW,
        })
      }
      if (url.startsWith('/api/board/threads')) {
        return jsonRes({ rooms, threads: [threadOf()], nextCursor: null })
      }
      if (url === '/api/board/me') return jsonRes(meOf())
      throw new Error(`想定外の取得: ${url}`)
    })
    const onOpenThread = vi.fn()
    renderPage(signedInAuth(), { onOpenThread, notifications: true })

    const introLink = await screen.findByRole('link', { name: /自己紹介/ })
    expect(introLink).toHaveTextContent('新着')
    expect(screen.getByRole('link', { name: /おすすめの一冊/ })).toHaveTextContent(
      'まだ書き込みなし',
    )

    fireEvent.click(introLink)
    expect(onOpenThread).toHaveBeenCalledWith('room-intro')

    // 折りたたみと展開
    fireEvent.click(screen.getByRole('button', { name: /たたむ/ }))
    expect(screen.queryByRole('link', { name: /自己紹介/ })).toBeNull()
    expect(localStorage.getItem('ns-board-rooms-collapsed')).toBe('1')

    fireEvent.click(screen.getByRole('button', { name: /開く/ }))
    expect(screen.getByRole('link', { name: /自己紹介/ })).toBeInTheDocument()
    expect(localStorage.getItem('ns-board-rooms-collapsed')).toBe('0')
  })

  it('「自分の書き込み」を見ているときに立てても、スレッド一覧へ戻して見せる', async () => {
    let created = false
    stubFetch((url, init) => {
      if (url === '/api/board/me') return jsonRes(meOf())
      if (url.startsWith('/api/board/threads') && init?.method === 'POST') {
        created = true
        return jsonRes({ id: 't2', postId: 'p2', seq: 1 }, 201)
      }
      if (url.startsWith('/api/board/threads')) {
        const threads = created
          ? [threadOf({ id: 't2', title: '新しく立てたスレ' }), threadOf()]
          : [threadOf()]
        return jsonRes({ threads, nextCursor: null })
      }
      throw new Error(`想定外の取得: ${url}`)
    })

    renderPage(signedInAuth())
    await screen.findByText('章ごとの文字数を出してほしい')
    await settle()

    fireEvent.click(screen.getByRole('button', { name: /自分の書き込み/ }))
    fireEvent.click(screen.getByRole('button', { name: 'スレッドを立てる' }))
    fireEvent.change(await screen.findByLabelText('タイトル'), {
      target: { value: '新しく立てたスレ' },
    })
    fireEvent.change(screen.getByLabelText('本文'), { target: { value: '本文です' } })
    fireEvent.click(screen.getByRole('button', { name: '立てる' }))

    expect(await screen.findByText('新しく立てたスレ')).toBeInTheDocument()
  })

  it('ヘッダーとスレッド行に同じアカウントの未読を表示し、自分の書き込みを開いても既読にしない', async () => {
    const fetchMock = stubFetch((url) => {
      if (url === '/api/board/notifications?summary=1') {
        return jsonRes({ scope: 'all', unreadThreadIds: ['t1'], silentUntil: null, serverNow: NOW })
      }
      if (url.startsWith('/api/board/threads')) {
        return jsonRes({ threads: [threadOf({ mine: true })], nextCursor: null })
      }
      if (url === '/api/board/me') return jsonRes(meOf({ posts: [myPostOf()] }))
      throw new Error('想定外の取得: ' + url)
    })

    renderPage(signedInAuth(), { notifications: true })
    expect(await screen.findByRole('button', { name: '通知、未読 1 スレッド' })).toBeInTheDocument()
    expect(await screen.findByText('未読', { exact: true })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '自分の書き込み' }))
    expect(
      await screen.findByRole('link', { name: /章ごとの文字数を出してほしい/ }),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '通知、未読 1 スレッド' })).toBeInTheDocument()
    expect(fetchMock.mock.calls.some(([path]) => path === '/api/board/notifications/read')).toBe(
      false,
    )
  })

  it('スレ立てで profile_required が返っても、書いた本文を閉じずに表示名を挟む', async () => {
    stubFetch((url, init) => {
      if (url.startsWith('/api/board/threads') && init?.method === 'POST') {
        return jsonRes({ error: 'profile_required' }, 409)
      }
      if (url.startsWith('/api/board/threads')) {
        return jsonRes({ threads: [threadOf()], nextCursor: null })
      }
      if (url === '/api/board/me') return jsonRes(meOf())
      throw new Error(`想定外の取得: ${url}`)
    })

    renderPage(signedInAuth())

    fireEvent.click(await screen.findByRole('button', { name: 'スレッドを立てる' }))
    fireEvent.change(await screen.findByLabelText('タイトル'), {
      target: { value: '章ごとの文字数' },
    })
    fireEvent.change(screen.getByLabelText('本文'), { target: { value: '知りたいです' } })
    fireEvent.click(screen.getByRole('button', { name: '立てる' }))

    expect(await screen.findByText('表示名を決める')).toBeInTheDocument()
    // 本文を書いた画面は開いたまま（閉じると 4000 字が消える）。
    expect(screen.getByLabelText('本文')).toHaveValue('知りたいです')
  })

  it('取得に失敗したら理由をそのまま出し、押し直せる', async () => {
    let calls = 0
    stubFetch((url) => {
      if (!url.startsWith('/api/board/threads')) throw new Error(`想定外の取得: ${url}`)
      calls += 1
      if (calls === 1) return jsonRes({}, 500)
      return jsonRes({ threads: [threadOf()], nextCursor: null })
    })

    renderPage(authState())

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('サーバー側で処理できませんでした')

    fireEvent.click(screen.getByRole('button', { name: 'もう一度読み込む' }))
    expect(await screen.findByText('章ごとの文字数を出してほしい')).toBeInTheDocument()
  })

  it('nextCursor があるときだけ「もっと読む」を出し、押すと続きを足す', async () => {
    stubFetch((url) => {
      if (!url.startsWith('/api/board/threads')) throw new Error(`想定外の取得: ${url}`)
      if (url.includes('cursor=')) {
        return jsonRes({ threads: [threadOf({ id: 't2', title: '次の1本' })], nextCursor: null })
      }
      return jsonRes({ threads: [threadOf()], nextCursor: 'c1' })
    })

    renderPage(authState())

    fireEvent.click(await screen.findByRole('button', { name: 'もっと読む' }))

    expect(await screen.findByText('次の1本')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'もっと読む' })).toBeNull()
  })

  it('続きの取得中にタブを切り替えて戻しても、「もっと読む」が押せなくならない', async () => {
    // 続き（cursor 付き）の応答だけ手元で止めて、タブ切り替えに追い越させる。
    let releaseMore: () => void = () => {}
    const pendingMore = new Promise<void>((resolve) => {
      releaseMore = () => resolve()
    })

    stubFetch(async (url) => {
      if (!url.startsWith('/api/board/threads')) throw new Error(`想定外の取得: ${url}`)
      if (url.includes('cursor=')) {
        await pendingMore
        return jsonRes({ threads: [threadOf({ id: 't2', title: '次の1本' })], nextCursor: null })
      }
      if (url.includes('kind=event')) {
        return jsonRes({
          threads: [
            threadOf({
              id: 'e1',
              kind: 'event',
              title: 'イベントの1本',
              event: { startsAt: NOW - HOUR, endsAt: NOW + HOUR, cancelledAt: null },
            }),
          ],
          nextCursor: null,
          serverNow: NOW,
        })
      }
      return jsonRes({ threads: [threadOf()], nextCursor: 'c1' })
    })

    renderPage(authState())

    fireEvent.click(await screen.findByRole('button', { name: 'もっと読む' }))
    // 追い越し。続きが返る前にイベントタブへ切り替え、もう一度広場へ戻る。
    fireEvent.click(screen.getByRole('button', { name: 'イベント' }))
    expect(await screen.findByText('イベントの1本')).toBeInTheDocument()

    releaseMore()
    await settle()

    fireEvent.click(screen.getByRole('button', { name: '広場・スレッド' }))
    const more = await screen.findByRole('button', { name: 'もっと読む' })
    await waitFor(() => {
      expect(more).toBeEnabled()
    })
    // 追い越された続きは、切り替えたあとの一覧に混ぜない。
    expect(screen.queryByText('次の1本')).toBeNull()
  })

  it('onNavigateBoard を渡すと、サイドバーの掲示板が現在地になる', async () => {
    stubFetch(() => jsonRes({ threads: [threadOf()], nextCursor: null }))
    renderPage(authState(), { onNavigateBoard: () => {} })

    await screen.findByText('章ごとの文字数を出してほしい')
    const row = screen.getByRole('button', { name: '掲示板' })
    expect(row).toHaveAttribute('aria-current', 'page')
  })
})
