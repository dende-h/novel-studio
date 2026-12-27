import { afterEach, describe, expect, it, vi } from 'vitest'
import { prepareLiveSnapshot } from './live-snapshot'

describe('prepareLiveSnapshot', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('生成された Blob を受け取ったら Worker を終了する', async () => {
    const blob = new Blob(['{}'])
    const terminate = vi.fn()
    vi.stubGlobal(
      'Worker',
      class {
        onmessage?: (event: { data: Blob }) => void
        postMessage() {
          this.onmessage?.({ data: blob })
        }
        terminate = terminate
      },
    )
    expect(await prepareLiveSnapshot()).toBe(blob)
    expect(terminate).toHaveBeenCalledOnce()
  })

  it('起動失敗時は通常の収集に戻す', async () => {
    vi.stubGlobal(
      'Worker',
      class {
        constructor() {
          throw new Error('unavailable')
        }
      },
    )
    expect(await prepareLiveSnapshot()).toBeNull()
  })

  it('応答のない Worker は終了して通常の収集に戻す', async () => {
    vi.useFakeTimers()
    const terminate = vi.fn()
    vi.stubGlobal(
      'Worker',
      class {
        postMessage() {}
        terminate = terminate
      },
    )
    const result = prepareLiveSnapshot()
    await vi.advanceTimersByTimeAsync(30_000)
    expect(await result).toBeNull()
    expect(terminate).toHaveBeenCalledOnce()
  })
})
