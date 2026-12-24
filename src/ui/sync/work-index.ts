import { WorkSchema } from '@/core/schema'
import type { WorkRepository } from '@/core/storage/workRepository'
import { sha256Hex } from '@/core/sync/hash'
import type { PlanInput, RemoteWorkMeta } from '@/core/sync/types'

interface WorkDigest {
  rawDigest: string
  hash: string
  updatedAt: number
}

export interface IndexRequest {
  remote: RemoteWorkMeta[]
  previous: Map<string, WorkDigest>
}

export interface WorkIndex {
  localWorks: PlanInput['localWorks']
  localTrash: PlanInput['localTrash']
  bodies: Map<string, string>
  maskedIds: Set<string>
  cache: Map<string, WorkDigest>
}

/** 同期用の読み取り専用の一覧。取得失敗は「作品なし」に変換せず、同期そのものを中断させる。 */
export async function readWorkIndex(
  repo: WorkRepository,
  { remote, previous }: IndexRequest,
  yieldIfNeeded?: () => Promise<void>,
): Promise<WorkIndex> {
  const [active, trash] = await Promise.all([
    typeof repo.listWorksRaw === 'function'
      ? repo.listWorksRaw()
      : repo.listWorksFull().then((list) => list.map((w) => ({ id: w.id, raw: w }))),
    typeof repo.listTrashRaw === 'function'
      ? repo.listTrashRaw()
      : repo.listTrashFull().then((list) => list.map((t) => ({ id: t.work.id, raw: t }))),
  ])
  const localWorks: WorkIndex['localWorks'] = []
  const localTrash: WorkIndex['localTrash'] = []
  const bodies = new Map<string, string>()
  const cache = new Map<string, WorkDigest>()
  const maskedIds = new Set<string>()
  const remotes = new Map(remote.map((row) => [row.workId, row]))

  const index = async (id: string, raw: unknown, trashedAt?: number) => {
    await yieldIfNeeded?.()
    const key = trashedAt === undefined ? `work:${id}` : `trash:${id}`
    const rawDigest = await sha256Hex(JSON.stringify(raw))
    const prev = previous.get(key)
    const row = remotes.get(id)
    // planReconcile で push が無い場合だけ本文の転送を省く。両端が通常の作品で一致、
    // またはローカルがゴミ箱でリモートに実体があれば、送るとしても状態の更新だけ。
    // 削除後の復活やゴミ箱からの復元は同じハッシュでも本文が必要。
    const canOmitBody = (hash: string) =>
      row?.deleted === 0 &&
      (trashedAt !== undefined || (row.trashedAt === 0 && row.docHash === hash))
    if (prev && prev.rawDigest === rawDigest && canOmitBody(prev.hash)) {
      cache.set(key, prev)
      return { workId: id, hash: prev.hash, updatedAt: prev.updatedAt }
    }
    await yieldIfNeeded?.()
    const work = WorkSchema.parse(raw)
    if (work.id !== id) throw new Error('id mismatch')
    const body = JSON.stringify(work)
    const hash = await sha256Hex(body)
    const updatedAt = work.updatedAt ?? 0
    cache.set(key, { rawDigest, hash, updatedAt })
    if (!canOmitBody(hash)) bodies.set(id, body)
    return { workId: id, hash, updatedAt }
  }

  for (const { id, raw } of active) {
    try {
      localWorks.push(await index(id, raw))
    } catch {
      maskedIds.add(id)
    }
  }
  for (const { id, raw } of trash) {
    try {
      const rec = raw as { work?: unknown; trashedAt?: unknown }
      if (typeof rec?.trashedAt !== 'number') throw new Error('invalid trashedAt')
      localTrash.push({ ...(await index(id, rec.work, rec.trashedAt)), trashedAt: rec.trashedAt })
    } catch {
      maskedIds.add(id)
    }
  }
  return { localWorks, localTrash, bodies, cache, maskedIds }
}
