import { describe, expect, it } from 'vitest'
import { parseEpisodeBody } from '../parser/parseNotation'
import type { Work } from '../schema'
import {
  findLocalWorkForRemote,
  type GrovePullResponse,
  type GroveWorkListItem,
  isRemoteNewer,
  mergePulledWork,
  planGroveListSync,
} from './index'

describe('isRemoteNewer', () => {
  it('前回同期時刻が無ければ新しいと判定する', () => {
    expect(isRemoteNewer('2026-12-05T03:00:00.000Z', undefined)).toBe(true)
  })

  it('ISO 8601 時刻を比較する', () => {
    expect(isRemoteNewer('2026-12-05T03:10:00.000Z', '2026-12-05T03:00:00.000Z')).toBe(true)
    expect(isRemoteNewer('2026-12-05T03:00:00.000Z', '2026-12-05T03:00:00.000Z')).toBe(false)
    expect(isRemoteNewer('2026-12-05T02:59:59.000Z', '2026-12-05T03:00:00.000Z')).toBe(false)
  })
})

describe('findLocalWorkForRemote / planGroveListSync', () => {
  const remoteGroveOnly: GroveWorkListItem = {
    workId: 'grove-new-1',
    externalId: null,
    externalSource: null,
    title: 'grove で書いた新作',
    visibility: 'draft',
    kind: 'serial',
    format: null,
    isCompleted: false,
    episodeCount: 2,
    coverUrl: null,
    serverUpdatedAt: '2026-12-05T03:00:00.000Z',
  }

  const remoteLinkedUpdated: GroveWorkListItem = {
    workId: 'grove-uuid-1',
    externalId: 'leaf-w1',
    externalSource: 'kotonoha',
    title: '既存作品（更新あり）',
    visibility: 'public',
    kind: 'serial',
    format: null,
    isCompleted: false,
    episodeCount: 3,
    coverUrl: null,
    serverUpdatedAt: '2026-12-05T03:10:00.000Z',
  }

  const remoteLinkedSynced: GroveWorkListItem = {
    workId: 'grove-uuid-2',
    externalId: 'leaf-w2',
    externalSource: 'kotonoha',
    title: '既存作品（同期済み）',
    visibility: 'public',
    kind: 'oneshot',
    format: null,
    isCompleted: true,
    episodeCount: 1,
    coverUrl: null,
    serverUpdatedAt: '2026-12-05T03:00:00.000Z',
  }

  it('groveWorkId → externalId → workId の優先順でローカル作品を突き合わせる', () => {
    const locals = [{ id: 'leaf-w1', groveWorkId: 'grove-uuid-1' }, { id: 'grove-direct-1' }]
    expect(findLocalWorkForRemote(remoteLinkedUpdated, locals)?.id).toBe('leaf-w1')
    expect(
      findLocalWorkForRemote({ ...remoteGroveOnly, workId: 'grove-direct-1' }, locals)?.id,
    ).toBe('grove-direct-1')
    expect(findLocalWorkForRemote(remoteGroveOnly, locals)).toBeUndefined()
  })

  it('手元に無い grove 作品は自動取り込み、更新がある既存作品は remoteUpdates に仕分ける', () => {
    const plan = planGroveListSync(
      [remoteGroveOnly, remoteLinkedUpdated, remoteLinkedSynced],
      [
        {
          id: 'leaf-w1',
          groveWorkId: 'grove-uuid-1',
          groveSyncedAt: '2026-12-05T03:00:00.000Z',
        },
        {
          id: 'leaf-w2',
          groveWorkId: 'grove-uuid-2',
          groveSyncedAt: '2026-12-05T03:00:00.000Z',
        },
      ],
    )

    expect(plan.toAutoImport).toEqual([remoteGroveOnly])
    expect(Object.keys(plan.remoteUpdates)).toEqual(['leaf-w1'])
    expect(plan.remoteUpdates['leaf-w1']).toEqual(remoteLinkedUpdated)
  })

  it('ゴミ箱に入っている作品は自動取り込みしない', () => {
    const plan = planGroveListSync([remoteGroveOnly], [], ['grove-new-1'])
    expect(plan.toAutoImport).toEqual([])
  })

  it('v9 以前の既存作品（groveSyncedAt 無し）は lastPublishedAt と比較して更新を検出する', () => {
    const plan = planGroveListSync(
      [remoteLinkedUpdated, remoteLinkedSynced],
      [
        {
          id: 'leaf-w1',
          platform: { lastPublishedAt: Date.parse('2026-12-05T03:00:00.000Z') },
        },
        {
          id: 'leaf-w2',
          platform: { lastPublishedAt: Date.parse('2026-12-05T03:05:00.000Z') },
        },
      ],
    )
    expect(Object.keys(plan.remoteUpdates)).toEqual(['leaf-w1'])
  })
})

describe('mergePulledWork', () => {
  const samplePull: GrovePullResponse = {
    ok: true,
    schemaVersion: 9,
    groveWorkId: 'grove-uuid-1',
    serverUpdatedAt: '2026-12-05T03:10:00.000Z',
    work: {
      id: 'grove-uuid-1',
      title: 'grove 側で直した題名',
      description: 'grove のあらすじ',
      format: null,
      coverUrl: 'https://cdn.example/cover.webp',
      updatedAt: 1_796_440_200_000,
      platform: {
        genre: 'SF',
        tags: ['宇宙', '旅'],
        declaredAllAges: true,
        declaredOriginal: true,
        visibility: 'public',
        isCompleted: false,
        kind: 'serial',
        presentation: { catchcopy: '星の海へ', showObi: true },
      },
      episodes: [
        {
          id: 'ep-2',
          groveEpisodeId: 'ep-2',
          position: 2,
          title: '第二話（grove編集）',
          visibility: 'draft',
          scheduledAt: '2026-12-10T12:00:00Z',
          blocks: [
            { id: 'bl_2', type: 'paragraph', inlines: [{ type: 'text', text: '二話の本文' }] },
          ],
        },
        {
          id: 'ep-1',
          groveEpisodeId: 'ep-1',
          position: 1,
          title: '第一話（grove編集）',
          visibility: 'public',
          scheduledAt: null,
          blocks: [
            {
              id: 'bl_a',
              type: 'paragraph',
              inlines: [{ type: 'text', text: '変わらない一行目' }],
            },
            { id: 'bl_b', type: 'paragraph', inlines: [{ type: 'text', text: '直した二行目' }] },
          ],
        },
      ],
      glossary: [
        {
          id: 'g1',
          name: 'ミア',
          reading: 'みあ',
          category: '人物',
          summary: 'grove で更新した紹介文',
          body: '補足説明',
        },
      ],
    },
  }

  it('grove で新規作成した作品をそのまま編集できる Work として組み立て、話の id と順番を維持する', () => {
    const created = mergePulledWork(samplePull, undefined, {
      now: 1_796_440_300_000,
      defaultAuthor: '結',
      platformOrigin: 'https://platform.example',
    })

    expect(created.id).toBe('grove-uuid-1')
    expect(created.groveWorkId).toBe('grove-uuid-1')
    expect(created.groveSyncedAt).toBe('2026-12-05T03:10:00.000Z')
    expect(created.title).toBe('grove 側で直した題名')
    expect(created.description).toBe('grove のあらすじ')
    expect(created.author).toBe('結')
    // coverUrl (https) は data URL 専用の coverImage に入れない
    expect(created.coverImage).toBeUndefined()
    // position 昇順に並び、grove のエピソード id を維持する
    expect(created.episodes.map((e) => e.id)).toEqual(['ep-1', 'ep-2'])
    expect(created.episodes[0]?.title).toBe('第一話（grove編集）')
    expect(created.platform).toMatchObject({
      genre: 'SF',
      tags: ['宇宙', '旅'],
      declaredAllAges: true,
      declaredOriginal: true,
      visibility: 'public',
      isCompleted: false,
      kind: 'serial',
      episodeVisibility: { 'ep-1': 'public', 'ep-2': 'draft' },
      manageUrl: 'https://platform.example/dashboard/works/grove-uuid-1/episodes',
      presentation: { catchcopy: '星の海へ', showObi: true },
    })
    expect(created.glossary?.[0]).toMatchObject({
      id: 'g1',
      name: 'ミア',
      reading: 'みあ',
      category: '人物',
      summary: 'grove で更新した紹介文\n\n補足説明',
      aliases: [],
    })
  })

  it('既存作品への Pull で leaf 独自データ（synopsis・表紙・図鑑メモ/対話/別名・サウンドノベル・ブロックID）を失わない', () => {
    const existing: Work = {
      id: 'leaf-w1',
      title: '旧タイトル',
      author: '既存の著者',
      description: '旧あらすじ',
      synopsis: '結末まで書いた脚本の梗概',
      coverImage: 'data:image/jpeg;base64,AAAA',
      updatedAt: 1_000,
      groveWorkId: 'grove-uuid-1',
      groveSyncedAt: '2026-12-05T03:00:00.000Z',
      episodes: [
        {
          id: 'ep-1',
          title: '第一話',
          blocks: [
            {
              id: 'anchor-1',
              type: 'paragraph',
              inlines: [{ type: 'text', text: '変わらない一行目' }],
            },
            {
              id: 'anchor-2',
              type: 'paragraph',
              inlines: [{ type: 'text', text: '元の二行目' }],
            },
          ],
        },
      ],
      glossary: [
        {
          id: 'g1',
          name: 'ミア',
          aliases: ['少女'],
          summary: '古い紹介文',
          authorNote: '正体は管理AI。第六編まで伏せる',
          thumbnail: 'data:image/jpeg;base64,BBBB',
          dialog: { secret: { text: '秘密のメモ' } },
          dialogVersion: 1,
          createdAt: 500,
          updatedAt: 600,
        },
      ],
      platform: {
        visibility: 'public',
        novelGame: true,
        novelGameEpisodes: { 'ep-1': true },
        workUrl: 'https://platform.example/works/grove-uuid-1',
        manageUrl: 'https://platform.example/dashboard/works/grove-uuid-1/episodes',
      },
    }

    const merged = mergePulledWork(
      { ...samplePull, work: { ...samplePull.work, id: 'leaf-w1' } },
      existing,
      { now: 2_000 },
    )

    // leaf 独自データがすべて保持される
    expect(merged.id).toBe('leaf-w1')
    expect(merged.author).toBe('既存の著者')
    expect(merged.synopsis).toBe('結末まで書いた脚本の梗概')
    expect(merged.coverImage).toBe('data:image/jpeg;base64,AAAA')
    expect(merged.platform?.novelGame).toBe(true)
    expect(merged.platform?.novelGameEpisodes).toEqual({ 'ep-1': true })
    expect(merged.platform?.workUrl).toBe('https://platform.example/works/grove-uuid-1')
    // 既存ブロック ID が引き継がれ、サウンドノベル演出譜のアンカーが守られる
    expect(merged.episodes[0]?.blocks.map((b) => b.id)).toEqual(['anchor-1', 'anchor-2'])
    // 図鑑の公開情報は更新されつつ、authorNote / dialog / thumbnail / aliases / createdAt は維持
    expect(merged.glossary?.[0]).toMatchObject({
      id: 'g1',
      name: 'ミア',
      aliases: ['少女'],
      summary: 'grove で更新した紹介文\n\n補足説明',
      authorNote: '正体は管理AI。第六編まで伏せる',
      thumbnail: 'data:image/jpeg;base64,BBBB',
      dialog: { secret: { text: '秘密のメモ' } },
      dialogVersion: 1,
      createdAt: 500,
    })
    // 同期メタも更新される
    expect(merged.groveWorkId).toBe('grove-uuid-1')
    expect(merged.groveSyncedAt).toBe('2026-12-05T03:10:00.000Z')
  })

  it('脚本形式（format: script）も取り込んで反映する', () => {
    const scriptPull: GrovePullResponse = {
      ...samplePull,
      work: {
        ...samplePull.work,
        format: 'script',
        episodes: [
          {
            id: 'ep-s1',
            title: '第一幕',
            position: 1,
            visibility: 'draft',
            blocks: parseEpisodeBody('○教室（昼）'),
          },
        ],
      },
    }
    const merged = mergePulledWork(scriptPull, undefined, { now: 1_000 })
    expect(merged.format).toBe('script')
  })
})
