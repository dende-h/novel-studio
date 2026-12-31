import type { Work } from '../schema'
import { type KeyValueStore, listEntriesByPrefix } from '../storage/types'
import { parseSyncWork, sha256Hex } from './hash'
import type { SyncBase } from './types'

/**
 * 同期 base（最後に同期した時点の記録）の永続化。KeyValueStore 上に
 * `syncbase:<workId>` で 1 作品 1 レコード保持する。三方向差分の base であり、
 * これが消えると当該作品は「新品の端末」として再同期される（復元後は clearAll する）。
 */

const keyOf = (workId: string) => `syncbase:${workId}`

export class SyncBaseRepository {
  constructor(private store: KeyValueStore) {}

  async get(workId: string): Promise<SyncBase | undefined> {
    return this.store.get<SyncBase>(keyOf(workId))
  }

  async list(): Promise<SyncBase[]> {
    const entries = await listEntriesByPrefix<SyncBase>(this.store, 'syncbase:')
    return entries.map(({ value }) => value)
  }

  // 一覧取得では大きな本文を読まない。旧版や途中中断で本文が無ければ手動確認へ。
  async ancestor(workId: string, hash: string): Promise<Work | undefined> {
    const json = await this.store.get<string>('syncancestor:' + workId)
    if (typeof json !== 'string' || (await sha256Hex(json)) !== hash) return
    try {
      return parseSyncWork(JSON.parse(json), workId)
    } catch {
      return undefined
    }
  }

  async set(base: SyncBase, json?: string): Promise<void> {
    if (json !== undefined && (await sha256Hex(json)) === base.baseHash) {
      await this.store.set('syncancestor:' + base.workId, json)
      base = { ...base, hasAncestor: true }
    }
    await this.store.set(keyOf(base.workId), base)
  }

  async delete(workId: string): Promise<void> {
    await this.store.delete(keyOf(workId))
    await this.store.delete('syncancestor:' + workId)
    await this.store.delete('syncpurge:' + workId)
  }

  /** 全 base を削除する。復元（replaceAll）後に呼ぶ＝端末を「新品」として再同期。 */
  async clearAll(): Promise<void> {
    const keys = (
      await Promise.all(
        ['syncbase:', 'syncancestor:', 'syncpurge:'].map((prefix) => this.store.keys(prefix)),
      )
    ).flat()
    await Promise.all(keys.map((k) => this.store.delete(k)))
  }
}
