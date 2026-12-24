import { afterEach, describe, expect, it, vi } from 'vitest'
import { createWorkChecker } from './check-current-work'

const work = { id: 'w', title: '長編', episodes: [] }

describe('保存前の作品照合', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('連続保存は同じ Worker に毎回照合し、競合を区別して待機後に終了する', async () => {
    vi.useFakeTimers()
    const stop = vi.fn()
    const post = vi.fn()
    const start = vi.fn()
    vi.stubGlobal(
      'Worker',
      class {
        constructor() {
          start()
        }
        terminate = stop
        onmessage?: (e: { data: boolean }) => void
        postMessage(input: typeof work) {
          post(input)
          this.onmessage?.({ data: post.mock.calls.length === 1 })
        }
      },
    )
    const check = createWorkChecker()
    expect(await check(work)).toBe(true)
    await vi.advanceTimersByTimeAsync(40_000)
    expect(await check(work)).toBe(false)
    expect(post).toHaveBeenCalledTimes(2)
    expect(start).toHaveBeenCalledOnce()
    await vi.advanceTimersByTimeAsync(40_000)
    expect(stop).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(20_000)
    expect(stop).toHaveBeenCalledOnce()
  })

  it('応答のない Worker は破棄し、起動失敗時も通常照合に戻す', async () => {
    vi.useFakeTimers()
    const stop = vi.fn()
    vi.stubGlobal(
      'Worker',
      class {
        terminate = stop
        postMessage() {}
      },
    )
    const check = createWorkChecker()
    const result = check(work)
    await vi.advanceTimersByTimeAsync(3000)
    expect(await result).toBeNull()
    expect(stop).toHaveBeenCalledOnce()
    vi.stubGlobal('Worker', undefined)
    expect(await check(work)).toBeNull()
  })
})
