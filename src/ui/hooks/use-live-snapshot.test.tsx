import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BackupService } from '@/ui/backup/backup-service'
import type { EditorStore } from '@/ui/store/editorStore'
import { touchSync } from '@/ui/sync/sync-touch'
import { useLiveSnapshot } from './use-live-snapshot'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

/** subscribe だけ本物っぽく動く最小ストア（emit で変更を発火）。 */
function makeStore() {
  const listeners = new Set<() => void>()
  const store = {
    subscribe: (l: () => void) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
  } as unknown as EditorStore
  return {
    store,
    emit: () => {
      for (const l of listeners) l()
    },
  }
}

const makeService = () => {
  const pushLive = vi.fn(async () => {})
  return { service: { pushLive } as unknown as BackupService, pushLive }
}

describe('useLiveSnapshot', () => {
  it('保存が続いても最初の未送信分から 30 秒で一度送る', () => {
    const { store, emit } = makeStore()
    const { service, pushLive } = makeService()
    renderHook(() => useLiveSnapshot(store, service, true))
    pushLive.mockClear()
    act(() => {
      for (let i = 0; i < 30; i++) {
        emit()
        vi.advanceTimersByTime(1_000)
      }
    })
    expect(pushLive).toHaveBeenCalledTimes(1)
    act(() => vi.advanceTimersByTime(5_000))
    expect(pushLive).toHaveBeenCalledTimes(1)
  })

  it('編集後、静止で 1 回だけ pushLive する（デバウンス）', () => {
    const { store, emit } = makeStore()
    const { service, pushLive } = makeService()
    renderHook(() => useLiveSnapshot(store, service, true))

    act(() => emit())
    act(() => emit())
    expect(pushLive).not.toHaveBeenCalled()
    act(() => vi.advanceTimersByTime(4000))
    expect(pushLive).toHaveBeenCalledTimes(1)
  })

  it('enabled=false では一切 push しない（オプトインした人だけ上げる）', () => {
    const { store, emit } = makeStore()
    const { service, pushLive } = makeService()
    renderHook(() => useLiveSnapshot(store, service, false))
    act(() => emit())
    act(() => vi.advanceTimersByTime(10000))
    expect(pushLive).not.toHaveBeenCalled()
  })

  it('タブが隠れると未送信分を即 flush する', () => {
    const { store, emit } = makeStore()
    const { service, pushLive } = makeService()
    renderHook(() => useLiveSnapshot(store, service, true))

    act(() => emit())
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    act(() => document.dispatchEvent(new Event('visibilitychange')))
    expect(pushLive).toHaveBeenCalledTimes(1)
  })

  it('無効化（アンマウント）時に未送信分を flush する', () => {
    const { store, emit } = makeStore()
    const { service, pushLive } = makeService()
    const { unmount } = renderHook(() => useLiveSnapshot(store, service, true))
    act(() => emit())
    unmount()
    expect(pushLive).toHaveBeenCalledTimes(1)
  })
})

describe('useLiveSnapshot：AI が読む内容を古いままにしない', () => {
  it('構造・プロット・ネタ帳の編集（sync-touch）でも push する', () => {
    const { store } = makeStore()
    const { service, pushLive } = makeService()
    renderHook(() => useLiveSnapshot(store, service, true))

    act(() => touchSync()) // プロットだけを直した状態
    act(() => vi.advanceTimersByTime(4000))
    expect(pushLive).toHaveBeenCalledTimes(1)
  })

  it('送信に失敗したら次の契機で送り直す（黙って古いままにしない）', async () => {
    const { store, emit } = makeStore()
    const pushLive = vi.fn(async () => 'failed' as const)
    const service = { pushLive } as unknown as BackupService
    renderHook(() => useLiveSnapshot(store, service, true))

    act(() => emit())
    await act(async () => {
      vi.advanceTimersByTime(4000)
    })
    expect(pushLive).toHaveBeenCalledTimes(1)

    // 失敗ぶんが残っているので、次の flush 契機（離脱）でもう一度送る
    act(() => window.dispatchEvent(new Event('pagehide')))
    expect(pushLive).toHaveBeenCalledTimes(2)
  })

  it('執筆再開中（dirty=true）は全量バックアップ送信を先送りし、離脱時は即時 flush する', () => {
    const uiListeners = new Set<() => void>()
    const persistListeners = new Set<() => void>()
    let dirtyDraft = false
    const store = {
      getSnapshot: () => ({ dirty: dirtyDraft }),
      subscribe: (l: () => void) => {
        uiListeners.add(l)
        return () => uiListeners.delete(l)
      },
      subscribePersist: (l: () => void) => {
        persistListeners.add(l)
        return () => persistListeners.delete(l)
      },
    } as unknown as EditorStore
    const { service, pushLive } = makeService()
    renderHook(() => useLiveSnapshot(store, service, true))

    act(() => {
      for (const l of persistListeners) l()
    })
    dirtyDraft = true
    act(() => {
      for (const l of uiListeners) l()
    })
    act(() => vi.advanceTimersByTime(6_000))
    expect(pushLive).not.toHaveBeenCalled()

    // タブ離脱時は執筆中でも取りこぼさず即座に送る
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    act(() => document.dispatchEvent(new Event('visibilitychange')))
    expect(pushLive).toHaveBeenCalledTimes(1)
  })
})
