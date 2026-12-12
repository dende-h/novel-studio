import type { Work } from '../schema'

/**
 * 最小版管理。Work の深いコピーを時刻付きで保持し、復元・件数切り詰めを行う純ロジック。
 */

export interface Snapshot {
  id: string
  at: number
  work: Work
  /** 旧版と edit は定期記録。manual は手動保存、safety は操作時、sync は同期時の退避。 */
  origin?: 'edit' | 'sync' | 'manual' | 'safety'
  name?: string
  /** 手動保存は現在話の記法をそのまま保持する。 */
  text?: string
}

export function createSnapshot(
  work: Work,
  at: number,
  id: string,
  origin?: 'edit' | 'sync',
): Snapshot {
  const clone = structuredClone(work)
  // 画像（表紙・用語集サムネ）は正本（IDB の Work）にのみ持ち、版管理しない。
  // 復元は本文（episodes）しか使わないため不要で、相乗りさせると履歴が肥大する（最大版数ぶん複製される）。
  clone.coverImage = undefined
  if (clone.glossary) for (const e of clone.glossary) e.thumbnail = undefined
  return origin === 'sync' ? { id, at, work: clone, origin } : { id, at, work: clone }
}

export function restoreSnapshot(snap: Snapshot): Work {
  return structuredClone(snap.work)
}

export function trimSnapshots(snaps: Snapshot[], max: number): Snapshot[] {
  return [...snaps].sort((a, b) => b.at - a.at).slice(0, Math.max(0, max))
}
