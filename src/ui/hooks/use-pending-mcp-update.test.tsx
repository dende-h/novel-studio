import { act, renderHook } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { BackupService, LiveMeta } from '@/ui/backup/backup-service'
import { usePendingMcpUpdate } from './use-pending-mcp-update'

const service = (liveInfo: () => Promise<LiveMeta | null>) => ({ liveInfo }) as BackupService

afterEach(() => vi.useRealTimers())

it('finds an edit while idle, keeps the pending state on a failed check, and clears it after import', async () => {
  vi.useFakeTimers()
  const liveInfo = vi.fn().mockResolvedValue({ exists: true, aiEditedAt: null })
  const connected = service(liveInfo)
  const { result } = renderHook(() => usePendingMcpUpdate(connected))
  expect(result.current.pending).toBe(false)

  liveInfo.mockResolvedValue({ exists: true, aiEditedAt: 123 })
  await act(() => vi.advanceTimersByTimeAsync(15_000))
  expect(result.current.pending).toBe(true)

  liveInfo.mockResolvedValue(null)
  await act(() => result.current.refresh())
  expect(result.current.pending).toBe(true)

  liveInfo.mockResolvedValue({ exists: true, aiEditedAt: null })
  await act(async () => result.current.acknowledge())
  expect(result.current.pending).toBe(false)
})

it('discards late metadata from a different account and stops checking after sign-out', async () => {
  let finish!: (value: LiveMeta) => void
  const previous = service(
    vi.fn(
      () =>
        new Promise<LiveMeta>((resolve) => {
          finish = resolve
        }),
    ),
  )
  const readCurrent = vi.fn().mockResolvedValue({ exists: true, aiEditedAt: null })
  const current = service(readCurrent)
  const { result, rerender } = renderHook(
    ({ source }: { source: BackupService | null }) => usePendingMcpUpdate(source),
    { initialProps: { source: previous as BackupService | null } },
  )
  rerender({ source: current })
  await act(async () => finish({ exists: true, aiEditedAt: 123 }))
  expect(result.current.pending).toBe(false)

  rerender({ source: null })
  readCurrent.mockClear()
  await act(async () => window.dispatchEvent(new Event('focus')))
  expect(readCurrent).not.toHaveBeenCalled()
})
