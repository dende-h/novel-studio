import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { GrovePullResponse } from '@/core/grove'
import { ProfileRepository } from '@/core/profile'
import { SnapshotRepository } from '@/core/snapshot/snapshotRepository'
import { ActivityRepository } from '@/core/storage/activityRepository'
import { MemoryStore } from '@/core/storage/memoryStore'
import { PlotRepository } from '@/core/storage/plotRepository'
import { StagingRepository } from '@/core/storage/stagingRepository'
import { WorkRepository } from '@/core/storage/workRepository'
import { createEditorStore } from '@/ui/store/editorStore'

const ORIGIN = 'https://platform.example'

async function loadModules() {
  vi.stubEnv('VITE_PLATFORM_ORIGIN', ORIGIN)
  vi.resetModules()
  const [grove, publish] = await Promise.all([import('./grove'), import('./publish')])
  return { ...grove, ...publish }
}

beforeEach(() => {
  vi.restoreAllMocks()
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('fetchGroveWorks / fetchGroveWork', () => {
  it('Clerk JWT を Bearer で載せて一覧を取得する', async () => {
    const { fetchGroveWorks } = await loadModules()
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          ok: true,
          schemaVersion: 9,
          works: [
            {
              workId: 'grove-uuid-1',
              externalId: null,
              externalSource: null,
              title: 'grove 作品',
              visibility: 'draft',
              kind: 'serial',
              format: null,
              isCompleted: false,
              episodeCount: 1,
              coverUrl: null,
              serverUpdatedAt: '2026-12-05T03:00:00.000Z',
            },
          ],
        }),
        { status: 200 },
      ),
    )
    vi.stubGlobal('fetch', fetchMock)

    const res = await fetchGroveWorks(async () => 'jwt-token')

    expect(fetchMock).toHaveBeenCalledOnce()
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe(`${ORIGIN}/api/kotonoha/works`)
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer jwt-token')
    expect(res.ok).toBe(true)
    if (res.ok) {
      expect(res.works).toHaveLength(1)
      expect(res.works[0]?.workId).toBe('grove-uuid-1')
    }
  })

  it('単一作品を Pull して v9 構造で返す', async () => {
    const { fetchGroveWork } = await loadModules()
    const payload: GrovePullResponse = {
      ok: true,
      schemaVersion: 9,
      groveWorkId: 'grove-uuid-1',
      serverUpdatedAt: '2026-12-05T03:00:00.000Z',
      work: {
        id: 'grove-uuid-1',
        title: 'grove 作品',
        description: 'あらすじ',
        format: null,
        coverUrl: null,
        updatedAt: 1_796_439_600_000,
        platform: {
          genre: 'ファンタジー',
          tags: ['魔法'],
          declaredAllAges: true,
          declaredOriginal: true,
          visibility: 'public',
          isCompleted: false,
          kind: 'serial',
        },
        episodes: [
          {
            id: 'grove-ep-uuid-1',
            groveEpisodeId: 'grove-ep-uuid-1',
            position: 1,
            title: '第一話',
            visibility: 'public',
            scheduledAt: null,
            blocks: [{ id: 'bl_1', type: 'paragraph', inlines: [{ type: 'text', text: '本文' }] }],
          },
        ],
        glossary: [],
      },
    }
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify(payload), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    const res = await fetchGroveWork(async () => 'jwt-token', 'grove-uuid-1')
    expect(fetchMock.mock.calls[0]?.[0]).toBe(`${ORIGIN}/api/kotonoha/works/grove-uuid-1`)
    expect(res.ok).toBe(true)
    if (res.ok) {
      expect(res.data.groveWorkId).toBe('grove-uuid-1')
      expect(res.data.work.episodes[0]?.id).toBe('grove-ep-uuid-1')
    }
  })

  it('未サインインなら fetch せずに失敗を返す', async () => {
    const { fetchGroveWorks, fetchGroveWork } = await loadModules()
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    expect((await fetchGroveWorks(async () => null)).ok).toBe(false)
    expect((await fetchGroveWork(async () => null, 'grove-uuid-1')).ok).toBe(false)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('Pull → 編集 → Push の往復フロー', () => {
  it('grove 作成作品を取り込んで leaf で編集・再送信してもエピソード ID と leaf 独自データが保たれる', async () => {
    const { fetchGroveWork, publishWorkToPlatform } = await loadModules()
    const kv = new MemoryStore()
    const workRepo = new WorkRepository(kv)
    const plotRepo = new PlotRepository(kv)
    const stagingRepo = new StagingRepository(kv)
    let idSeq = 0
    const store = createEditorStore({
      repo: workRepo,
      snapshotRepo: new SnapshotRepository(kv),
      profileRepo: new ProfileRepository(kv),
      activityRepo: new ActivityRepository(kv),
      genId: () => `gen-${++idSeq}`,
      now: () => 1_796_440_000_000,
      snapshotMinIntervalMs: 0,
      trashTtlMs: Number.MAX_SAFE_INTEGER,
    })

    const initialPull: GrovePullResponse = {
      ok: true,
      schemaVersion: 9,
      groveWorkId: 'grove-work-uuid',
      serverUpdatedAt: '2026-12-05T03:00:00.000Z',
      work: {
        id: 'grove-work-uuid',
        title: 'grove 生まれの作品',
        description: '初稿あらすじ',
        format: null,
        coverUrl: null,
        updatedAt: 1_796_439_600_000,
        platform: {
          genre: 'SF',
          tags: ['星'],
          declaredAllAges: true,
          declaredOriginal: true,
          visibility: 'public',
          isCompleted: false,
          kind: 'serial',
        },
        episodes: [
          {
            id: 'grove-ep-uuid-1',
            groveEpisodeId: 'grove-ep-uuid-1',
            position: 1,
            title: '第一話',
            visibility: 'public',
            scheduledAt: null,
            blocks: [
              { id: 'bl_1', type: 'paragraph', inlines: [{ type: 'text', text: '最初の文' }] },
            ],
          },
        ],
        glossary: [
          {
            id: 'g-1',
            name: 'ミア',
            reading: 'みあ',
            category: '人物',
            summary: '主人公',
          },
        ],
      },
    }

    const fetchMock = vi
      .fn()
      // 1. Pull
      .mockResolvedValueOnce(new Response(JSON.stringify(initialPull), { status: 200 }))
      // 2. Push
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            ok: true,
            created: false,
            workId: 'grove-work-uuid',
            serverUpdatedAt: '2026-12-05T03:05:00.000Z',
            pullUrl: '/api/kotonoha/works/grove-work-uuid',
            manageUrl: '/dashboard/works/grove-work-uuid/episodes',
            workUrl: '/works/grove-work-uuid',
            published: true,
            publishBlocked: null,
          }),
          { status: 200 },
        ),
      )
    vi.stubGlobal('fetch', fetchMock)

    // 1. Pull して保存
    const pulled = await fetchGroveWork(async () => 'jwt', 'grove-work-uuid')
    expect(pulled.ok).toBe(true)
    if (!pulled.ok) return
    const saved = await store.applyGrovePull(pulled.data, { platformOrigin: ORIGIN })
    expect(saved.id).toBe('grove-work-uuid')
    expect(saved.groveWorkId).toBe('grove-work-uuid')
    expect(saved.groveSyncedAt).toBe('2026-12-05T03:00:00.000Z')

    // leaf 独自データ（プロット・演出譜・用語集の作者メモ）を後から追加
    const plot = await plotRepo.create(saved.id, 'kishotenketsu')
    await plotRepo.save({ ...plot, premise: 'leaf 独自のプロット' })
    await stagingRepo.save({
      workId: saved.id,
      episodeId: 'grove-ep-uuid-1',
      cues: [{ blockId: 'bl_1', speaker: 'ミア' }],
      updatedAt: 1_000,
    })

    // 2. leaf で開いて本文と用語集作者メモを編集
    await store.openWork(saved.id)
    await store.updateGlossaryEntry('g-1', { authorNote: '秘密の設定' })
    store.setDraft('最初の文\nleaf で追記した二行目')
    await store.save()

    // 3. Push（契約 v9）
    const current = store.getSnapshot().work
    expect(current).not.toBeNull()
    if (!current) return
    const pushed = await publishWorkToPlatform(async () => 'jwt', current)
    expect(pushed.ok).toBe(true)
    if (!pushed.ok) return

    const pushBody = JSON.parse(
      (fetchMock.mock.calls[1] as [string, RequestInit])[1].body as string,
    )
    expect(pushBody.schemaVersion).toBe(9)
    expect(pushBody.groveWorkId).toBe('grove-work-uuid')
    expect(pushBody.baseUpdatedAt).toBe('2026-12-05T03:00:00.000Z')
    // grove のエピソード ID がそのまま維持されて送信される（いいね・閲覧・コメントが失われない）
    expect(pushBody.work.episodes[0].id).toBe('grove-ep-uuid-1')
    // 作者メモは送らない
    expect(pushBody.work.glossary[0]).not.toHaveProperty('authorNote')

    // 4. 正常応答の同期メタを更新
    await store.updateWorkMeta(current.id, {
      groveWorkId: pushed.workId,
      groveSyncedAt: pushed.serverUpdatedAt,
    })
    expect(store.getSnapshot().work?.groveSyncedAt).toBe('2026-12-05T03:05:00.000Z')

    // 5. さらに grove 側の更新を Pull してもプロット・演出譜・作者メモは消えない
    await store.applyGrovePull({
      ...initialPull,
      serverUpdatedAt: '2026-12-05T03:10:00.000Z',
      work: {
        ...initialPull.work,
        title: 'grove で更新した題名',
      },
    })
    expect((await plotRepo.get(plot.id))?.premise).toBe('leaf 独自のプロット')
    expect((await stagingRepo.get(saved.id, 'grove-ep-uuid-1'))?.cues[0]?.speaker).toBe('ミア')
    expect(store.getSnapshot().work?.glossary?.[0]?.authorNote).toBe('秘密の設定')
    expect(store.getSnapshot().work?.title).toBe('grove で更新した題名')
    expect(store.getSnapshot().work?.groveSyncedAt).toBe('2026-12-05T03:10:00.000Z')
  })
})
