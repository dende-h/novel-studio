import { SnapshotRepository } from '@/core/snapshot/snapshotRepository'
import { IdbStore } from '@/core/storage/idbStore'
import { compactSnapshots, type SnapshotRequest } from './periodic-snapshot'

self.onmessage = async ({ data }: MessageEvent<SnapshotRequest>) => {
  try {
    const { work, at, id, minIntervalMs, known } = data
    const repo = new SnapshotRepository(new IdbStore('novel-studio'))
    const snapshots = await repo.record(work, at, id, minIntervalMs)
    self.postMessage(compactSnapshots(snapshots, known))
  } catch {
    self.postMessage(null)
  }
}
