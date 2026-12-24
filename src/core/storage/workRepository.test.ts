import { describe, expect, it } from 'vitest'
import type { Work } from '../schema'
import { MemoryStore } from './memoryStore'
import { WorkRepository } from './workRepository'

const work = (id: string, title: string): Work => ({
  id,
  title,
  episodes: [
    {
      id: 'e1',
      title: '第一話',
      blocks: [
        { id: 'b1', type: 'paragraph', inlines: [{ type: 'emphasisDots', text: '重要' }] },
        { id: 'b2', type: 'paragraph', inlines: [] },
      ],
    },
  ],
})

const repo = () => new WorkRepository(new MemoryStore())

describe('WorkRepository（対 MemoryStore）', () => {
  it('saveWork → getWork で同一 Work を復元', async () => {
    const r = repo()
    const w = work('w1', 'A')
    await r.saveWork(w)
    expect(await r.getWork('w1')).toEqual(w)
  })

  it('getWork(存在しないid) は undefined', async () => {
    expect(await repo().getWork('nope')).toBeUndefined()
  })

  it('saveWork は既存 id を上書き（後勝ち）', async () => {
    const r = repo()
    await r.saveWork(work('w1', 'v1'))
    await r.saveWork(work('w1', 'v2'))
    expect((await r.getWork('w1'))?.title).toBe('v2')
  })

  it('matchesWork は同じ更新時刻でも本文・メタの変更と削除を検出する', async () => {
    const r = repo()
    const w = { ...work('w1', '初稿'), updatedAt: 123 }
    await r.saveWork(w)
    expect(await r.matchesWork(w)).toBe(true)
    expect(await r.matchesWork({ ...w, episodes: [] })).toBe(false)
    expect(await r.matchesWork({ ...w, title: '改題' })).toBe(false)
    await r.deleteWork(w.id)
    expect(await r.matchesWork(w)).toBe(false)
  })

  it('listWorks は保存済み全件の要約(id,title,話数,文字数)', async () => {
    const r = repo()
    await r.saveWork(work('w1', 'A'))
    await r.saveWork(work('w2', 'B'))
    const list = (await r.listWorks()).sort((a, b) => a.id.localeCompare(b.id))
    // work() は 1話・傍点「重要」(2文字) を持つ
    expect(list).toEqual([
      { id: 'w1', title: 'A', episodeCount: 1, charCount: 2 },
      { id: 'w2', title: 'B', episodeCount: 1, charCount: 2 },
    ])
  })

  it('listWorks（0件） は []', async () => {
    expect(await repo().listWorks()).toEqual([])
  })

  it('listWorks は表紙画像(coverImage)を要約に含める（ライブラリカード表示用）', async () => {
    const r = repo()
    await r.saveWork({ ...work('w1', 'A'), coverImage: 'data:image/jpeg;base64,SGk=' })
    const [summary] = await r.listWorks()
    expect(summary?.coverImage).toBe('data:image/jpeg;base64,SGk=')
  })

  it('deleteWork → getWork=undefined・listWorks から消える', async () => {
    const r = repo()
    await r.saveWork(work('w1', 'A'))
    await r.deleteWork('w1')
    expect(await r.getWork('w1')).toBeUndefined()
    expect(await r.listWorks()).toEqual([])
  })

  it('作品>話>block（傍点含む）の入れ子が無損失で往復', async () => {
    const r = repo()
    const w = work('w1', 'A')
    await r.saveWork(w)
    expect(await r.getWork('w1')).toEqual(w)
  })
})

describe('WorkRepository ゴミ箱（trash）', () => {
  it('trashWork → active から消え、ゴミ箱一覧に退避時刻つきで現れる', async () => {
    const r = repo()
    await r.saveWork(work('w1', 'A'))
    await r.trashWork('w1', 1000)
    expect(await r.getWork('w1')).toBeUndefined()
    expect(await r.listWorks()).toEqual([])
    const trash = await r.listTrash()
    expect(trash).toEqual([
      { id: 'w1', title: 'A', episodeCount: 1, charCount: 2, trashedAt: 1000 },
    ])
  })

  it('trashWork（存在しない id）は no-op', async () => {
    const r = repo()
    await r.trashWork('nope', 1000)
    expect(await r.listTrash()).toEqual([])
  })

  it('restoreWork → active へ戻りゴミ箱から消える（本体は無損失）', async () => {
    const r = repo()
    const w = work('w1', 'A')
    await r.saveWork(w)
    await r.trashWork('w1', 1000)
    const restored = await r.restoreWork('w1')
    expect(restored).toEqual(w)
    expect(await r.getWork('w1')).toEqual(w)
    expect(await r.listTrash()).toEqual([])
  })

  it('restoreWork（ゴミ箱に無い id）は undefined', async () => {
    expect(await repo().restoreWork('nope')).toBeUndefined()
  })

  it('purgeTrashedWork → ゴミ箱から完全に消える（active には戻らない）', async () => {
    const r = repo()
    await r.saveWork(work('w1', 'A'))
    await r.trashWork('w1', 1000)
    await r.purgeTrashedWork('w1')
    expect(await r.listTrash()).toEqual([])
    expect(await r.getWork('w1')).toBeUndefined()
  })

  it('purgeExpiredTrash は trashedAt+ttl<=now のみ削除し、削除した id を返す', async () => {
    const r = repo()
    await r.saveWork(work('old', 'O'))
    await r.saveWork(work('new', 'N'))
    await r.trashWork('old', 0)
    await r.trashWork('new', 1000)
    const ttl = 100
    // now=200 → old(0+100<=200)は期限切れ、new(1000+100>200)は残る
    const purged = await r.purgeExpiredTrash(200, ttl)
    expect(purged).toEqual(['old'])
    expect((await r.listTrash()).map((t) => t.id)).toEqual(['new'])
  })
})

describe('WorkRepository 全体バックアップ（listWorksFull / listTrashFull / replaceAll）', () => {
  it('listWorksFull は本体つきで全作品を返す', async () => {
    const r = repo()
    await r.saveWork(work('a', 'A'))
    await r.saveWork(work('b', 'B'))
    const all = await r.listWorksFull()
    expect(all.map((w) => w.id).sort()).toEqual(['a', 'b'])
    expect(all[0]?.episodes.length).toBeGreaterThan(0) // 要約ではなく本体
  })

  it('listTrashFull は本体＋trashedAt を返す', async () => {
    const r = repo()
    await r.saveWork(work('t', 'T'))
    await r.trashWork('t', 555)
    expect(await r.listTrashFull()).toEqual([{ work: work('t', 'T'), trashedAt: 555 }])
  })

  it('replaceAll は既存の作品・ゴミ箱を全消去してから置換する（全置換）', async () => {
    const r = repo()
    await r.saveWork(work('old1', '旧'))
    await r.saveWork(work('old2', '旧2'))
    await r.trashWork('old2', 100)

    await r.replaceAll([work('new', '新')], [{ work: work('trash', 'ゴミ'), trashedAt: 900 }])

    expect((await r.listWorks()).map((w) => w.id)).toEqual(['new']) // 旧作品は消えた
    expect(await r.getWork('old1')).toBeUndefined()
    expect((await r.listTrash()).map((t) => t.id)).toEqual(['trash']) // ゴミ箱も置換
  })
})
