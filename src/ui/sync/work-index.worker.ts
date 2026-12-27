import { IdbStore } from '@/core/storage/idbStore'
import { WorkRepository } from '@/core/storage/workRepository'
import { type IndexRequest, readWorkIndex } from './work-index'

self.onmessage = async ({ data }: MessageEvent<IndexRequest>) => {
  try {
    const repo = new WorkRepository(new IdbStore('novel-studio'))
    self.postMessage(await readWorkIndex(repo, data))
  } catch {
    self.postMessage(null)
  }
}
