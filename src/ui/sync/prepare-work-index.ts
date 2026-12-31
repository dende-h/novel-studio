import { workspaceDb } from '@/ui/workspace-db'
import type { IndexRequest, WorkIndex } from './work-index'

/** 全作品の構造化複製・検証・直列化を画面から切り離す。通信と同期計画は呼び出し側に限定。 */
export async function prepareWorkIndex(request: IndexRequest): Promise<WorkIndex | null> {
  if (
    workspaceDb() !== 'novel-studio' ||
    typeof Worker === 'undefined' ||
    document.visibilityState === 'hidden'
  )
    return null
  let worker: Worker | undefined
  let timeout: ReturnType<typeof setTimeout> | undefined
  try {
    const job = new Worker(new URL('./work-index.worker.ts', import.meta.url), { type: 'module' })
    worker = job
    return await new Promise<WorkIndex | null>((resolve) => {
      timeout = setTimeout(() => resolve(null), 15_000)
      job.onmessage = (event) => resolve(event.data)
      job.onerror = job.onmessageerror = () => resolve(null)
      job.postMessage(request)
    })
  } catch {
    return null
  } finally {
    clearTimeout(timeout)
    worker?.terminate()
  }
}
