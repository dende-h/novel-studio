import type { Work } from '../schema'
import type { KeyValueStore } from '../storage/types'
import { createSnapshot, type Snapshot } from './index'

/**
 * スナップショット履歴の永続化。KeyValueStore 上に `snap:<workId>` で
 * 手動・自動・操作時の退避を独立した件数で保持する。
 */

const keyOf = (workId: string) => `snap:${workId}`
const DEFAULT_MAX = 20

export class SnapshotRepository {
  constructor(
    private store: KeyValueStore,
    private max: number = DEFAULT_MAX,
  ) {}

  private trim(items: Snapshot[]) {
    const counts = new Map<string, number>()
    return items
      .sort((a, b) => b.at - a.at)
      .filter((item) => {
        const group =
          item.origin === 'manual'
            ? 'manual'
            : item.origin === 'sync' || item.origin === 'safety'
              ? 'safety'
              : 'auto'
        const count = (counts.get(group) ?? 0) + 1
        counts.set(group, count)
        return count <= (group === 'manual' ? 30 : this.max)
      })
  }

  private async put(workId: string, items: Snapshot[]) {
    const next = this.trim(items)
    await this.store.set(keyOf(workId), next)
    return next
  }

  async manual(work: Work, text: string, at: number, id: string) {
    const item = createSnapshot(work, at, id)
    return this.put(work.id, [{ ...item, origin: 'manual', text }, ...(await this.list(work.id))])
  }

  async rename(workId: string, id: string, name: string) {
    const list = await this.list(workId)
    const item = list.find((s) => s.id === id && s.origin === 'manual')
    if (!item) throw new Error('保存版が見つかりません')
    item.name = name.trim().slice(0, 60)
    return this.put(workId, list)
  }

  /** 新しい順のスナップショット一覧。 */
  async list(workId: string): Promise<Snapshot[]> {
    const raw = await this.store.get<Snapshot[]>(keyOf(workId))
    return this.trim(raw ?? [])
  }

  /**
   * 現在の Work を履歴へ追加し、切り詰めた最新一覧を返す。
   * origin='sync' は同期の退避（競合の敗者・他端末の削除の直前）＝履歴パネルで区別して見せる。
   */
  async append(work: Work, at: number, id: string, origin?: 'edit' | 'sync'): Promise<Snapshot[]> {
    const item = createSnapshot(work, at, id, origin)
    if (origin !== 'sync') item.origin = 'safety'
    return this.put(work.id, [item, ...(await this.list(work.id))])
  }

  /** 定期版は記録時点の内容を固定し、手動保存や操作前の退避とは独立させる。 */
  async record(work: Work, at: number, id: string, minIntervalMs: number): Promise<Snapshot[]> {
    const existing = await this.list(work.id)
    const latest = existing.find((s) => !s.origin || s.origin === 'edit')
    if (latest && at - latest.at < minIntervalMs) return existing
    return this.put(work.id, [createSnapshot(work, at, id), ...existing])
  }

  async clear(workId: string): Promise<void> {
    await this.store.delete(keyOf(workId))
  }
}
