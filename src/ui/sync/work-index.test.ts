// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { MemoryStore } from '@/core/storage/memoryStore'
import { WorkRepository } from '@/core/storage/workRepository'
import { canonicalWorkJson, sha256Hex } from '@/core/sync/hash'
import { planReconcile } from '@/core/sync/plan'
import type { RemoteWorkMeta } from '@/core/sync/types'
import { readWorkIndex } from './work-index'

const work = { id: 'w', title: '長編', episodes: [], updatedAt: 20 }
const index = async () => {
  const store = new MemoryStore()
  const repo = new WorkRepository(store)
  await repo.saveWork(work)
  const initial = await readWorkIndex(repo, { remote: [], previous: new Map() })
  const row: RemoteWorkMeta = {
    workId: work.id,
    updatedAt: 10,
    trashedAt: 0,
    deleted: 0,
    docHash: await sha256Hex(canonicalWorkJson(work)),
    docSize: 1,
    syncedAt: 10,
  }
  return { store, repo, initial, row }
}

describe('同期前に作る作品一覧', () => {
  it('同じ本文は送り返さず、同じ更新時刻でも内容が変われば送信する', async () => {
    const { repo, initial, row } = await index()
    const request = { remote: [row], previous: initial.cache }
    const same = await readWorkIndex(repo, request)
    expect(same.bodies.size).toBe(0)
    expect(same.localWorks).toEqual(initial.localWorks)
    const changed = { ...work, title: '変更' }
    await repo.saveWork(changed)
    const next = await readWorkIndex(repo, request)
    expect(next.bodies.get('w')).toBe(canonicalWorkJson(changed))
    expect(next.localWorks[0]?.hash).toBe(await sha256Hex(canonicalWorkJson(changed)))
  })

  it('作品の復活やゴミ箱の伝播でも計画上の push に必ず対応する本文がある', async () => {
    const { repo, initial, row } = await index()
    for (const trash of [false, true]) {
      if (trash) await repo.trashWork('w', 25)
      const previous = (await readWorkIndex(repo, { remote: [row], previous: initial.cache })).cache
      for (const remote of [
        [],
        [row],
        [{ ...row, trashedAt: 10 }],
        [{ ...row, deleted: 1 as const }],
        [{ ...row, docHash: 'other' }],
      ]) {
        const result = await readWorkIndex(repo, { remote, previous })
        const { ops } = planReconcile({ ...result, now: 30, remote, bases: [] })
        for (const op of ops) {
          if (op.op === 'push') expect(result.bodies.get(op.workId)).toBe(canonicalWorkJson(work))
        }
      }
    }
  })

  it('破損や id 不一致は欠落と区別し、一覧取得エラーは空配列にしない', async () => {
    const { repo, store, initial, row } = await index()
    await store.set('work:w', { ...work, id: 'other' })
    await store.set('trash:broken', {})
    const request = { remote: [row], previous: initial.cache }
    const result = await readWorkIndex(repo, request)
    expect(result.maskedIds).toEqual(new Set(['w', 'broken']))
    expect(result.cache.size).toBe(0)
    vi.spyOn(repo, 'listWorksRaw').mockRejectedValue(new Error('read failed'))
    await expect(readWorkIndex(repo, request)).rejects.toThrow('read failed')
  })
})
