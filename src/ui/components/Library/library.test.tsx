import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ProfileRepository } from '@/core/profile'
import { SnapshotRepository } from '@/core/snapshot/snapshotRepository'
import { ActivityRepository } from '@/core/storage/activityRepository'
import { MemoryStore } from '@/core/storage/memoryStore'
import { WorkRepository } from '@/core/storage/workRepository'
import type { LocalBackupService } from '@/ui/backup/backup-service'
import { createEditorStore, type EditorStore } from '@/ui/store/editorStore'
import { Library } from './library'

// 公開ページが投稿の前に目録を読みに行く（fetch）のを止める＝投稿の fetch だけを数えられる
vi.mock('@/ui/_api/game-templates', () => ({
  fetchTemplateManifest: async () => null,
  fetchTemplateBytes: async () => null,
}))

const makeStore = (): EditorStore => {
  let n = 0
  const kv = new MemoryStore()
  return createEditorStore({
    repo: new WorkRepository(kv),
    snapshotRepo: new SnapshotRepository(kv),
    profileRepo: new ProfileRepository(kv),
    activityRepo: new ActivityRepository(kv),
    genId: () => `id${++n}`,
    now: () => Date.now(),
    snapshotMinIntervalMs: 0,
    trashTtlMs: Number.MAX_SAFE_INTEGER,
  })
}

/** ローカルバックアップは本テストの対象外なので no-op を渡す。 */
const fakeLocalBackup: LocalBackupService = {
  exportPlaintext: async () => '{}',
  restorePlaintext: async () => {},
}

// バックアップ案内（タスク4）は onboarded=false で無効化して既存テストに干渉させない。
const fakeActivityRepo = new ActivityRepository(new MemoryStore())

// 表示切替（カード／リスト）は localStorage に記憶されるのでテスト間で隔離する
beforeEach(() => {
  localStorage.clear()
})

describe('Library 作成・表示', () => {
  it('「作成」してもエディタへ遷移せず、一覧に作品が増える', async () => {
    const store = makeStore()
    const onEnter = vi.fn()
    render(
      <Library
        store={store}
        onEnterPublish={() => {}}
        onEnterEditor={onEnter}
        localBackup={fakeLocalBackup}
        isMember={false}
        onboarded={false}
        activityRepo={fakeActivityRepo}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: /新規プロジェクト/ }))
    const input = await screen.findByLabelText('作品タイトル')
    fireEvent.change(input, { target: { value: '新しい物語' } })
    fireEvent.click(screen.getByRole('button', { name: '作成' }))

    expect(await screen.findByRole('heading', { name: '新しい物語' })).toBeInTheDocument()
    expect(onEnter).not.toHaveBeenCalled()
  })

  it('リスト表示に切り替えても作品が出て、執筆で遷移する', async () => {
    const store = makeStore()
    await store.createWork('一覧作')
    const onEnter = vi.fn()
    render(
      <Library
        store={store}
        onEnterPublish={() => {}}
        onEnterEditor={onEnter}
        localBackup={fakeLocalBackup}
        isMember={false}
        onboarded={false}
        activityRepo={fakeActivityRepo}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'リスト表示' }))
    expect(screen.getByRole('heading', { name: '一覧作' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '執筆' }))
    await waitFor(() => expect(onEnter).toHaveBeenCalled())
  })
})

describe('Library 作品名検索', () => {
  it('タイトル部分一致で絞り込み、不一致は空メッセージを出す', async () => {
    const store = makeStore()
    await store.createWork('静謐の森')
    await store.createWork('春の列車')
    render(
      <Library
        store={store}
        onEnterPublish={() => {}}
        onEnterEditor={() => {}}
        localBackup={fakeLocalBackup}
        isMember={false}
        onboarded={false}
        activityRepo={fakeActivityRepo}
      />,
    )
    expect(await screen.findByRole('heading', { name: '静謐の森' })).toBeInTheDocument()

    const search = screen.getByRole('searchbox', { name: '作品名で検索' })
    fireEvent.change(search, { target: { value: '列車' } })
    expect(screen.getByRole('heading', { name: '春の列車' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: '静謐の森' })).toBeNull()

    fireEvent.change(search, { target: { value: '存在しない題名' } })
    expect(screen.getByText(/「存在しない題名」に一致する作品がありません/)).toBeInTheDocument()

    // 空に戻すと全件表示
    fireEvent.change(search, { target: { value: '' } })
    expect(screen.getByRole('heading', { name: '静謐の森' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '春の列車' })).toBeInTheDocument()
  })
})

describe('Library ゴミ箱導線', () => {
  it('削除→ゴミ箱へ移動→復元 が UI で一周する', async () => {
    const store = makeStore()
    await store.createWork('テスト作')
    render(
      <Library
        store={store}
        onEnterPublish={() => {}}
        onEnterEditor={() => {}}
        localBackup={fakeLocalBackup}
        isMember={false}
        onboarded={false}
        activityRepo={fakeActivityRepo}
      />,
    )

    // 作品カードが見えている。まだゴミ箱ボタンは無い。
    expect(screen.getByRole('heading', { name: 'テスト作' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /ゴミ箱/ })).not.toBeInTheDocument()

    // ケバブメニュー→「ゴミ箱へ移動」→確認ダイアログ「ゴミ箱へ移動」
    fireEvent.click(screen.getByRole('button', { name: '「テスト作」のメニュー' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'ゴミ箱へ移動' }))
    fireEvent.click(screen.getByRole('button', { name: 'ゴミ箱へ移動' }))

    // カードが消え、ゴミ箱ボタン（件数つき）が出る
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'テスト作' })).toBeNull())
    const trashButton = screen.getByRole('button', { name: /ゴミ箱/ })
    expect(trashButton).toBeInTheDocument()

    // ゴミ箱を開いて復元
    fireEvent.click(trashButton)
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('テスト作')).toBeInTheDocument()
    fireEvent.click(within(dialog).getByRole('button', { name: '復元' }))

    // 復元され、グリッドに戻る（ダイアログ表示中は背景が aria-hidden なので hidden も探す）
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'テスト作', hidden: true })).toBeInTheDocument(),
    )
    expect(screen.queryByRole('button', { name: /ゴミ箱/ })).not.toBeInTheDocument()
  })

  it('ゴミ箱から完全に削除すると復元できなくなる', async () => {
    const store = makeStore()
    await store.createWork('消す作')
    render(
      <Library
        store={store}
        onEnterPublish={() => {}}
        onEnterEditor={() => {}}
        localBackup={fakeLocalBackup}
        isMember={false}
        onboarded={false}
        activityRepo={fakeActivityRepo}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: '「消す作」のメニュー' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'ゴミ箱へ移動' }))
    fireEvent.click(screen.getByRole('button', { name: 'ゴミ箱へ移動' }))
    await waitFor(() => expect(screen.queryByRole('heading', { name: '消す作' })).toBeNull())

    fireEvent.click(screen.getByRole('button', { name: /ゴミ箱/ }))
    const dialog = await screen.findByRole('dialog')
    // 2段クリック確認：完全削除アイコン→「削除」
    fireEvent.click(within(dialog).getByRole('button', { name: /完全に削除/ }))
    fireEvent.click(within(dialog).getByRole('button', { name: '削除' }))

    await waitFor(() => expect(within(dialog).getByText('ゴミ箱は空です。')).toBeInTheDocument())
  })
})

/**
 * コトノハ-grove- への投稿導線。投稿先（VITE_PLATFORM_ORIGIN）は取り込み時に読まれるので、
 * stub してからモジュールを読み直す。
 */
const PLATFORM_ORIGIN = 'https://platform.example'

async function loadLibraryWithPlatform() {
  vi.stubEnv('VITE_PLATFORM_ORIGIN', PLATFORM_ORIGIN)
  vi.resetModules()
  const { Library: PublishableLibrary } = await import('./library')
  return PublishableLibrary
}

async function seedWork(store: EditorStore, visibility?: 'draft' | 'public') {
  await store.createWork('投稿する作品')
  const created = store.getSnapshot().workList[0]
  if (!created) throw new Error('作品の作成に失敗した')
  if (visibility) {
    await store.updateWorkMeta(created.id, {
      platform: { visibility, declaredAllAges: true, declaredOriginal: true, lastPublishedAt: 1 },
    })
  }
  return created.id
}

describe('Library コトノハ-grove- への投稿導線', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  it('投稿先が未設定なら投稿の項目を出さない', async () => {
    const store = makeStore()
    await seedWork(store, 'draft')
    render(
      <Library
        store={store}
        onEnterPublish={() => {}}
        onEnterEditor={() => {}}
        localBackup={fakeLocalBackup}
        isMember={false}
        onboarded={false}
        activityRepo={fakeActivityRepo}
      />,
    )

    fireEvent.click(await screen.findByRole('button', { name: '「投稿する作品」のメニュー' }))
    expect(screen.queryByRole('menuitem', { name: 'コトノハ-grove- へ投稿' })).toBeNull()
  })

  it.each([
    undefined,
    'draft',
    'public',
  ] as const)('作品の公開状態が %s でも、投稿メニューは作品を開いて公開ページへ進む', async (visibility) => {
    const LibraryWithPlatform = await loadLibraryWithPlatform()
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const store = makeStore()
    const id = await seedWork(store, visibility)
    await store.createWork('別の作品')
    const onEnterPublish = vi.fn(() => expect(store.getSnapshot().work?.id).toBe(id))

    render(
      <LibraryWithPlatform
        store={store}
        onEnterPublish={onEnterPublish}
        onEnterEditor={() => {}}
        localBackup={fakeLocalBackup}
        isMember={false}
        onboarded={false}
        activityRepo={fakeActivityRepo}
      />,
    )

    fireEvent.click(await screen.findByRole('button', { name: '「投稿する作品」のメニュー' }))
    expect(screen.queryByRole('menuitem', { name: '公開する' })).toBeNull()
    expect(screen.queryByRole('menuitem', { name: '非公開（下書き）に戻す' })).toBeNull()
    fireEvent.click(screen.getByRole('menuitem', { name: 'コトノハ-grove- へ投稿' }))

    await waitFor(() => expect(onEnterPublish).toHaveBeenCalledOnce())
    expect(fetchMock).not.toHaveBeenCalled()
    expect(store.getSnapshot().work?.platform?.visibility).toBe(visibility)
  })
})

describe('Library の掲示板導線', () => {
  it('onNavigateBoard を渡すとサイドバーに「掲示板」が出て、押すと呼ばれる', async () => {
    const onNavigateBoard = vi.fn()
    render(
      <Library
        store={makeStore()}
        onEnterPublish={() => {}}
        onEnterEditor={() => {}}
        localBackup={fakeLocalBackup}
        isMember={false}
        onboarded={false}
        activityRepo={fakeActivityRepo}
        onNavigateBoard={onNavigateBoard}
      />,
    )
    fireEvent.click(await screen.findByRole('button', { name: '掲示板' }))
    expect(onNavigateBoard).toHaveBeenCalled()
  })

  it('onNavigateBoard を渡さなければ行を出さない（行き先の無い行を作らない）', async () => {
    render(
      <Library
        store={makeStore()}
        onEnterPublish={() => {}}
        onEnterEditor={() => {}}
        localBackup={fakeLocalBackup}
        isMember={false}
        onboarded={false}
        activityRepo={fakeActivityRepo}
      />,
    )
    await screen.findByRole('button', { name: 'マイライブラリ' })
    expect(screen.queryByRole('button', { name: '掲示板' })).toBeNull()
  })
})

it('脚本バッジはカードとリストに表示し、小説には表示しない', async () => {
  const store = makeStore()
  await store.createWork('脚本作品')
  await store.updateWorkMeta(store.getSnapshot().work?.id ?? '', { format: 'script' })
  await store.createWork('小説作品')
  render(
    <Library
      store={store}
      onEnterPublish={() => {}}
      onEnterEditor={() => {}}
      localBackup={fakeLocalBackup}
      isMember={false}
      onboarded={false}
      activityRepo={fakeActivityRepo}
    />,
  )
  expect(screen.getAllByText('脚本', { exact: true, selector: 'span' })).toHaveLength(1)
  fireEvent.click(screen.getByRole('button', { name: 'リスト表示' }))
  expect(screen.getAllByText('脚本', { exact: true, selector: 'span' })).toHaveLength(1)
})

it('新しい作品のダイアログから、テキストの取り込みへ移れる', () => {
  const store = makeStore()
  const onEnterImport = vi.fn()
  render(
    <Library
      store={store}
      onEnterPublish={() => {}}
      onEnterEditor={() => {}}
      onEnterImport={onEnterImport}
      localBackup={fakeLocalBackup}
      isMember={false}
      onboarded={false}
      activityRepo={fakeActivityRepo}
    />,
  )
  fireEvent.click(screen.getByRole('button', { name: /新規プロジェクト/ }))
  expect(
    screen.getByText('書きためた原稿があるときは、.txt や貼り付けた本文から作れます。'),
  ).toBeInTheDocument()
  fireEvent.click(screen.getByRole('radio', { name: '脚本' }))
  fireEvent.click(screen.getByRole('button', { name: 'テキストから作る' }))
  expect(screen.queryByRole('dialog', { name: '新しいプロジェクト' })).toBeNull()
  // 新しいプロジェクトで選んだ形式を引き継いで取り込みページへ遷移する
  expect(onEnterImport).toHaveBeenCalledWith({ format: 'script' })
})

it('種別フィルタと並び替えで作品を絞り込み・整列できる', async () => {
  const store = makeStore()
  await store.createWork('うさぎの旅', 'novel')
  await store.createWork('あしたの脚本', 'script')
  render(
    <Library
      store={store}
      onEnterPublish={() => {}}
      onEnterEditor={() => {}}
      localBackup={fakeLocalBackup}
      isMember={false}
      onboarded={false}
      activityRepo={fakeActivityRepo}
    />,
  )
  expect(await screen.findByRole('heading', { name: 'うさぎの旅' })).toBeInTheDocument()
  const filterGroup = within(screen.getByRole('group', { name: '作品の絞り込み' }))
  fireEvent.click(filterGroup.getByRole('button', { name: '脚本' }))
  expect(screen.getByRole('heading', { name: 'あしたの脚本' })).toBeInTheDocument()
  expect(screen.queryByRole('heading', { name: 'うさぎの旅' })).toBeNull()

  fireEvent.click(filterGroup.getByRole('button', { name: '公開中' }))
  expect(screen.getByText('条件に一致する作品がありません。')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '絞り込みを解除' }))
  expect(screen.getByRole('heading', { name: 'うさぎの旅' })).toBeInTheDocument()

  fireEvent.change(screen.getByRole('combobox', { name: '作品の並び替え' }), {
    target: { value: 'title' },
  })
  const headings = screen.getAllByRole('heading', { level: 3 }).map((el) => el.textContent)
  expect(headings).toEqual(['あしたの脚本', 'うさぎの旅'])
})

it('新規作成時に脚本を選択でき、次の作成は小説に戻る', async () => {
  const store = makeStore()
  render(
    <Library
      store={store}
      onEnterPublish={() => {}}
      onEnterEditor={() => {}}
      localBackup={fakeLocalBackup}
      isMember={false}
      onboarded={false}
      activityRepo={fakeActivityRepo}
    />,
  )
  fireEvent.click(screen.getByRole('button', { name: /新規プロジェクト/ }))
  expect(screen.getByRole('radio', { name: '小説' })).toBeChecked()
  fireEvent.change(screen.getByLabelText('作品タイトル'), { target: { value: '新規脚本' } })
  fireEvent.click(screen.getByRole('radio', { name: '脚本' }))
  fireEvent.click(screen.getByRole('button', { name: '作成' }))
  await screen.findByRole('heading', { name: '新規脚本' })
  expect(store.getSnapshot().work?.format).toBe('script')
  const id = store.getSnapshot().work?.id ?? ''
  await store.openWork(id)
  expect(store.getSnapshot().work?.format).toBe('script')
  fireEvent.click(screen.getByRole('button', { name: /新規プロジェクト/ }))
  expect(screen.getByRole('radio', { name: '小説' })).toBeChecked()
  fireEvent.change(screen.getByLabelText('作品タイトル'), { target: { value: '新規小説' } })
  fireEvent.click(screen.getByRole('button', { name: '作成' }))
  await screen.findByRole('heading', { name: '新規小説' })
  expect(store.getSnapshot().work).not.toHaveProperty('format')
})

describe('Library コトノハ-grove- 双方向同期（契約 v9）', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  it('ログイン済みで開くと grove 作成作品を自動取り込みし、更新あり既存作品にバッジと取り込みボタンを出す', async () => {
    const LibraryWithPlatform = await loadLibraryWithPlatform()
    const store = makeStore()
    await store.createWork('手元の既存作品')
    const existingId = store.getSnapshot().workList[0]?.id ?? ''
    await store.updateWorkMeta(existingId, {
      groveWorkId: 'grove-existing-uuid',
      groveSyncedAt: '2026-12-05T03:00:00.000Z',
      platform: { visibility: 'public', lastPublishedAt: 1 },
    })

    const fetchMock = vi.fn((url: string) => {
      if (url === `${PLATFORM_ORIGIN}/api/kotonoha/works`) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              ok: true,
              schemaVersion: 9,
              works: [
                {
                  workId: 'grove-new-uuid',
                  externalId: null,
                  externalSource: null,
                  title: 'grove で作った新作',
                  visibility: 'draft',
                  kind: 'serial',
                  format: null,
                  isCompleted: false,
                  episodeCount: 1,
                  coverUrl: null,
                  serverUpdatedAt: '2026-12-05T03:05:00.000Z',
                },
                {
                  workId: 'grove-existing-uuid',
                  externalId: existingId,
                  externalSource: 'kotonoha',
                  title: '手元の既存作品（更新）',
                  visibility: 'public',
                  kind: 'serial',
                  format: null,
                  isCompleted: false,
                  episodeCount: 1,
                  coverUrl: null,
                  serverUpdatedAt: '2026-12-05T03:10:00.000Z',
                },
              ],
            }),
            { status: 200 },
          ),
        )
      }
      if (url === `${PLATFORM_ORIGIN}/api/kotonoha/works/grove-new-uuid`) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              ok: true,
              schemaVersion: 9,
              groveWorkId: 'grove-new-uuid',
              serverUpdatedAt: '2026-12-05T03:05:00.000Z',
              work: {
                id: 'grove-new-uuid',
                title: 'grove で作った新作',
                description: 'grove から来たあらすじ',
                format: null,
                coverUrl: null,
                updatedAt: 1_796_439_900_000,
                platform: { visibility: 'draft', kind: 'serial', isCompleted: false },
                episodes: [
                  {
                    id: 'grove-ep-1',
                    groveEpisodeId: 'grove-ep-1',
                    position: 1,
                    title: 'プロローグ',
                    visibility: 'draft',
                    scheduledAt: null,
                    blocks: [
                      {
                        id: 'bl_1',
                        type: 'paragraph',
                        inlines: [{ type: 'text', text: 'はじまり' }],
                      },
                    ],
                  },
                ],
                glossary: [],
              },
            }),
            { status: 200 },
          ),
        )
      }
      if (url === `${PLATFORM_ORIGIN}/api/kotonoha/works/grove-existing-uuid`) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              ok: true,
              schemaVersion: 9,
              groveWorkId: 'grove-existing-uuid',
              serverUpdatedAt: '2026-12-05T03:10:00.000Z',
              work: {
                id: existingId,
                title: '手元の既存作品（更新）',
                description: 'grove 側で直したあらすじ',
                format: null,
                coverUrl: null,
                updatedAt: 1_796_440_200_000,
                platform: { visibility: 'public', kind: 'serial', isCompleted: false },
                episodes: [],
                glossary: [],
              },
            }),
            { status: 200 },
          ),
        )
      }
      return Promise.resolve(new Response('{}', { status: 404 }))
    })
    vi.stubGlobal('fetch', fetchMock)

    const onNotify = vi.fn()
    render(
      <LibraryWithPlatform
        store={store}
        onEnterPublish={() => {}}
        onEnterEditor={() => {}}
        localBackup={fakeLocalBackup}
        isMember={false}
        onboarded={false}
        activityRepo={fakeActivityRepo}
        isSignedIn
        getToken={async () => 'jwt-token'}
        onNotify={onNotify}
      />,
    )

    expect(await screen.findByRole('heading', { name: 'grove で作った新作' })).toBeInTheDocument()
    const importedSummary = store.getSnapshot().workList.find((w) => w.id === 'grove-new-uuid')
    expect(importedSummary?.groveWorkId).toBe('grove-new-uuid')
    expect(importedSummary?.groveSyncedAt).toBe('2026-12-05T03:05:00.000Z')

    expect(await screen.findByText('コトノハ-grove- に新しい変更')).toBeInTheDocument()
    const pullBtn = screen.getByRole('button', { name: 'コトノハ-grove- から取り込む' })
    fireEvent.click(pullBtn)

    expect(
      await screen.findByRole('heading', { name: '手元の既存作品（更新）' }),
    ).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByText('コトノハ-grove- に新しい変更')).toBeNull())
    const updatedSummary = store.getSnapshot().workList.find((w) => w.id === existingId)
    expect(updatedSummary?.groveSyncedAt).toBe('2026-12-05T03:10:00.000Z')
    expect(onNotify).toHaveBeenCalledWith('コトノハ-grove- から取り込みました')
  })

  it('明示的な「コトノハ-grove- と同期」ボタンで再同期できる', async () => {
    const LibraryWithPlatform = await loadLibraryWithPlatform()
    const store = makeStore()
    const fetchMock = vi
      .fn()
      .mockImplementation(() =>
        Promise.resolve(
          new Response(JSON.stringify({ ok: true, schemaVersion: 9, works: [] }), { status: 200 }),
        ),
      )
    vi.stubGlobal('fetch', fetchMock)
    const onNotify = vi.fn()

    render(
      <LibraryWithPlatform
        store={store}
        onEnterPublish={() => {}}
        onEnterEditor={() => {}}
        localBackup={fakeLocalBackup}
        isMember={false}
        onboarded={false}
        activityRepo={fakeActivityRepo}
        isSignedIn
        getToken={async () => 'jwt-token'}
        onNotify={onNotify}
      />,
    )

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))

    fireEvent.click(screen.getByRole('button', { name: 'コトノハ-grove- と同期' }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
    expect(onNotify).toHaveBeenCalledWith('コトノハ-grove- と最新の状態です')
  })
})
