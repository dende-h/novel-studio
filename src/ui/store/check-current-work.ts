import type { Work } from '@/core/schema'
import { workspaceDb } from '@/ui/workspace-db'

/**
 * 保存を直列化しているストアごとに一つ。執筆が続く間はスキーマのロードを繰り返さない。
 * 読み取りに失敗した場合は null を返して通常の照合に戻す。false は競合なので区別する。
 */
export function createWorkChecker() {
  let worker: Worker | undefined
  let idle: ReturnType<typeof setTimeout> | undefined
  const stop = () => {
    worker?.terminate()
    worker = undefined
  }

  return async (work: Work): Promise<boolean | null> => {
    if (
      workspaceDb() !== 'novel-studio' ||
      typeof Worker === 'undefined' ||
      document.visibilityState === 'hidden'
    )
      return null
    clearTimeout(idle)
    let timeout: ReturnType<typeof setTimeout> | undefined
    try {
      worker ??= new Worker(new URL('./check-current-work.worker.ts', import.meta.url), {
        type: 'module',
      })
      const job = worker
      const result = await new Promise<boolean | null>((resolve) => {
        timeout = setTimeout(() => resolve(null), 3000)
        job.onmessage = ({ data }) => resolve(typeof data === 'boolean' ? data : null)
        job.onerror = job.onmessageerror = () => resolve(null)
        job.postMessage(work)
      })
      job.onmessage = job.onerror = job.onmessageerror = null
      if (result === null) stop()
      else idle = setTimeout(stop, 60_000)
      return result
    } catch {
      stop()
      return null
    } finally {
      clearTimeout(timeout)
    }
  }
}
