import { describe, expect, it } from 'vitest'
import type { Work } from '../schema'
import { MemoryStore } from '../storage/memoryStore'
import { SnapshotRepository } from './snapshotRepository'

const work = (id: string, title: string): Work => ({ id, title, episodes: [] })

const repo = (max?: number) => new SnapshotRepository(new MemoryStore(), max)

describe('SnapshotRepository（対 MemoryStore）', () => {
  it('append → list で新しい順に取得', async () => {
    const r = repo()
    await r.append(work('w1', 'v1'), 100, 's1')
    await r.append(work('w1', 'v2'), 200, 's2')
    const list = await r.list('w1')
    expect(list.map((s) => s.id)).toEqual(['s2', 's1'])
    expect(list[0]?.work.title).toBe('v2')
  })

  it('max を超えると古いものから切り詰める', async () => {
    const r = repo(2)
    await r.append(work('w1', 'a'), 1, 's1')
    await r.append(work('w1', 'b'), 2, 's2')
    await r.append(work('w1', 'c'), 3, 's3')
    const list = await r.list('w1')
    expect(list.map((s) => s.id)).toEqual(['s3', 's2'])
  })

  it('別 work の履歴は独立', async () => {
    const r = repo()
    await r.append(work('w1', 'a'), 1, 's1')
    await r.append(work('w2', 'b'), 1, 's2')
    expect(await r.list('w1')).toHaveLength(1)
    expect(await r.list('w2')).toHaveLength(1)
  })

  it('未保存 work の list は []', async () => {
    expect(await repo().list('nope')).toEqual([])
  })

  it('clear で履歴を消す', async () => {
    const r = repo()
    await r.append(work('w1', 'a'), 1, 's1')
    await r.clear('w1')
    expect(await r.list('w1')).toEqual([])
  })

  it('append は Work の深いコピーを保持（後続変更の影響を受けない）', async () => {
    const r = repo()
    const w = work('w1', 'orig')
    await r.append(w, 1, 's1')
    w.title = 'mutated'
    const list = await r.list('w1')
    expect(list[0]?.work.title).toBe('orig')
  })

  describe('record（定期記録）', () => {
    it('初回は新しい版を追加する', async () => {
      const r = repo()
      const list = await r.record(work('w1', 'v1'), 1000, 's1', 90_000)
      expect(list.map((s) => s.id)).toEqual(['s1'])
    })

    it('間隔（minIntervalMs）を超えたら新しい版を prepend する', async () => {
      const r = repo()
      await r.record(work('w1', 'v1'), 1000, 's1', 90_000)
      const list = await r.record(work('w1', 'v2'), 1000 + 90_000, 's2', 90_000)
      expect(list.map((s) => s.id)).toEqual(['s2', 's1'])
      expect(list[0]?.work.title).toBe('v2')
    })

    it('間隔内は最初の原稿を保持する', async () => {
      const r = repo()
      await r.record(work('w1', 'v1'), 1000, 's1', 90_000)
      const list = await r.record(work('w1', 'v2'), 1000 + 5_000, 's2', 90_000)
      // 版は増えず1件のまま、id/at は初回のまま、内容も初回
      expect(list).toHaveLength(1)
      expect(list[0]?.id).toBe('s1')
      expect(list[0]?.at).toBe(1000)
      expect(list[0]?.work.title).toBe('v1')
    })

    it('連続保存後にさらに間隔を超えると新しい版が増える', async () => {
      const r = repo()
      await r.record(work('w1', 'v1'), 0, 's1', 100)
      await r.record(work('w1', 'v2'), 50, 's2', 100) // 記録なし
      const list = await r.record(work('w1', 'v3'), 200, 's3', 100) // 間隔超過→追加
      expect(list.map((s) => s.id)).toEqual(['s3', 's1'])
      expect(list[1]?.work.title).toBe('v1')
    })

    it('max を超えると古いものから切り詰める', async () => {
      const r = repo(2)
      await r.record(work('w1', 'a'), 0, 's1', 10)
      await r.record(work('w1', 'b'), 100, 's2', 10)
      const list = await r.record(work('w1', 'c'), 200, 's3', 10)
      expect(list.map((s) => s.id)).toEqual(['s3', 's2'])
    })

    it('Work の深いコピーを保持する', async () => {
      const r = repo()
      const w = work('w1', 'orig')
      await r.record(w, 0, 's1', 10)
      w.title = 'mutated'
      const list = await r.list('w1')
      expect(list[0]?.work.title).toBe('orig')
    })
  })
})

it('15分ごとの20件は手動30件、操作前の退避とは独立する', async () => {
  const r = repo()
  for (let i = 0; i < 31; i++) {
    const w = work('w', String(i))
    await r.manual(w, String(i), i * 900000, `m${i}`)
    await r.record(w, i * 900000, `a${i}`, 900000)
    await r.record(w, i * 900000 + 899999, 'skip', 900000)
  }
  await r.rename('w', 'm1', '初稿')
  await r.append(work('w', '退避'), 31 * 900000, 's')
  const list = await r.list('w')
  expect(list.filter((s) => s.origin === 'manual')).toHaveLength(30)
  expect(list.find((s) => s.id === 'm1')?.name).toBe('初稿')
  const auto = list.filter((s) => !s.origin)
  expect(auto).toHaveLength(20)
  expect(auto.at(-1)?.id).toBe('a11')
  expect(list).toHaveLength(51)
})
