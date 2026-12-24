import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Snapshot } from '@/core/snapshot'
import { compactSnapshots, recordInWorker, type SnapshotRequest } from './periodic-snapshot'

const work = { id: 'w', title: '作品', episodes: [] }
const first: Snapshot = { work, id: '1', at: 1 }
const manual: Snapshot = { work, id: '2', at: 2, name: '改名前', origin: 'manual' }
const latest: Snapshot = { work, id: '3', at: 3 }

describe('定期復元履歴の保存', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('既知の版を再利用し、別タブでの追加、改名、切り詰めを反映する', async () => {
    const renamed = { ...manual, name: '改名後' }
    const current = [manual, first, { ...first, id: 'old' }]
    const stop = vi.fn()
    let sent: SnapshotRequest | undefined
    vi.stubGlobal(
      'Worker',
      class {
        terminate = stop
        onmessage?: (e: { data: (string | Snapshot)[] }) => void
        postMessage(req: SnapshotRequest) {
          sent = req
          this.onmessage?.({ data: compactSnapshots([latest, renamed, first], req.known) })
        }
      },
    )
    const result = await recordInWorker(work, 3, '3', 100, current)
    expect(result).toEqual([latest, renamed, first])
    expect(result?.[2]).toBe(first)
    expect(sent?.known[0]).not.toHaveProperty('work')
    expect(stop).toHaveBeenCalledOnce()
  })

  it('同じ ID でも記録時刻が違う版は再利用しない', () => {
    expect(compactSnapshots([first], [{ ...first, at: 123 }])).toEqual([first])
  })

  it('Worker が応答しない場合は停止して従来の記録に戻す', async () => {
    vi.useFakeTimers()
    const stop = vi.fn()
    vi.stubGlobal(
      'Worker',
      class {
        terminate = stop
        postMessage() {}
      },
    )
    const result = recordInWorker(work, 3, '3', 100, [first])
    await vi.advanceTimersByTimeAsync(30_000)
    expect(await result).toBeNull()
    expect(stop).toHaveBeenCalledOnce()
  })

  it('初回・Worker 使用不可は従来の記録に戻す', async () => {
    const start = vi.fn()
    vi.stubGlobal('Worker', start)
    expect(await recordInWorker(work, 1, '1', 100, [])).toBeNull()
    expect(start).not.toHaveBeenCalled()
    vi.stubGlobal('Worker', undefined)
    expect(await recordInWorker(work, 2, '2', 100, [first])).toBeNull()
  })
})
