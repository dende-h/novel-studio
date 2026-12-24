import type { Work } from '@/core/schema'
import { IdbStore } from '@/core/storage/idbStore'
import { WorkRepository } from '@/core/storage/workRepository'

// 保存側が作品ロックを保持している間の読み取り専用の照合。書き込みは行わない。
const repo = new WorkRepository(new IdbStore('novel-studio'))
self.onmessage = async ({ data }: MessageEvent<Work>) => {
  try {
    self.postMessage(await repo.matchesWork(data))
  } catch {
    self.postMessage(null)
  }
}
