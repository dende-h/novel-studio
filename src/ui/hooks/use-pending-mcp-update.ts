import { useCallback, useEffect, useRef, useState } from 'react'
import type { BackupService } from '@/ui/backup/backup-service'

const POLL_MS = 15_000

/** Check only the live metadata, including when no local document is being edited. */
export function usePendingMcpUpdate(service: BackupService | null) {
  const [pendingSource, setPendingSource] = useState<BackupService | null>(null)
  const currentService = useRef(service)
  currentService.current = service
  const generation = useRef(0)

  const refresh = useCallback(async () => {
    if (!service || document.hidden || service !== currentService.current) return
    const request = ++generation.current
    const meta = await service.liveInfo().catch(() => null)
    if (!meta || request !== generation.current || service !== currentService.current) return
    setPendingSource(meta.exists && meta.aiEditedAt ? service : null)
  }, [service])

  const acknowledge = useCallback(() => {
    if (service !== currentService.current) return
    generation.current++
    setPendingSource(null)
    void refresh()
  }, [refresh, service])

  useEffect(() => {
    if (!service) return
    const check = () => void refresh()
    const timer = window.setInterval(check, POLL_MS)
    check()
    document.addEventListener('visibilitychange', check)
    window.addEventListener('focus', check)
    window.addEventListener('online', check)
    return () => {
      generation.current++
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', check)
      window.removeEventListener('focus', check)
      window.removeEventListener('online', check)
    }
  }, [refresh, service])

  return { pending: service !== null && pendingSource === service, refresh, acknowledge }
}
