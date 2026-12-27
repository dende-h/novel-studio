/** 画面離脱時には Worker の起動を待たず、従来の端末内読み出しへ戻す。 */
export async function prepareLiveSnapshot(): Promise<Blob | null> {
  if (typeof Worker === 'undefined' || document.visibilityState === 'hidden') return null

  let worker: Worker
  try {
    worker = new Worker(new URL('./live-snapshot.worker.ts', import.meta.url), { type: 'module' })
  } catch {
    return null
  }

  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await new Promise<Blob | null>((resolve) => {
      timer = setTimeout(() => resolve(null), 30_000)
      worker.onmessage = (event: MessageEvent<Blob | null>) => resolve(event.data)
      worker.onerror = worker.onmessageerror = () => resolve(null)
      worker.postMessage(null)
    })
  } finally {
    clearTimeout(timer)
    worker.terminate()
  }
}
