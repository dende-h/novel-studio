import type { Work } from '@/core/schema'
import type { Snapshot } from '@/core/snapshot'
import { workspaceDb } from '@/ui/workspace-db'

export interface SnapshotRequest {
  work: Work
  at: number
  id: string
  minIntervalMs: number
  known: Pick<Snapshot, 'id' | 'at' | 'name'>[]
}

// 保存済みの版は本文が不変。名前が変わった版、別タブが追加した版は本体ごと返す。
export function compactSnapshots(items: Snapshot[], known: SnapshotRequest['known']) {
  const byId = new Map(known.map((item) => [item.id, item]))
  return items.map((item) => {
    const seen = byId.get(item.id)
    return seen && seen.at === item.at && seen.name === item.name ? item.id : item
  })
}

/** 呼び出し元が作品単位のロックを保持する間に、その作品の履歴だけを更新する。 */
export async function recordInWorker(
  work: Work,
  at: number,
  id: string,
  minIntervalMs: number,
  current: Snapshot[],
): Promise<Snapshot[] | null> {
  if (
    !current.length ||
    workspaceDb() !== 'novel-studio' ||
    typeof Worker === 'undefined' ||
    document.visibilityState === 'hidden'
  )
    return null
  let worker: Worker | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const job = new Worker(new URL('./periodic-snapshot.worker.ts', import.meta.url), {
      type: 'module',
    })
    worker = job
    const result = await new Promise<(Snapshot | string)[] | null>((resolve) => {
      timer = setTimeout(() => resolve(null), 30_000)
      job.onmessage = (event) => resolve(event.data)
      job.onerror = job.onmessageerror = () => resolve(null)
      const known = current.map(({ id, at, name }) => ({ id, at, name }))
      job.postMessage({ work, at, id, minIntervalMs, known } satisfies SnapshotRequest)
    })
    if (!result) return null
    const cached = new Map(current.map((s) => [s.id, s]))
    const snapshots: Snapshot[] = []
    for (const item of result) {
      const snapshot = typeof item === 'string' ? cached.get(item) : item
      if (!snapshot) return null
      snapshots.push(snapshot)
    }
    return snapshots
  } catch {
    // 起動不可・転送失敗時は同じ記録時刻で通常の record に戻す。
    return null
  } finally {
    clearTimeout(timer)
    worker?.terminate()
  }
}
