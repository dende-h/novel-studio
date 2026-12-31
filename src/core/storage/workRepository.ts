import { type Work, type WorkPlatform, WorkSchema } from '../schema'
import { countWorkChars } from '../stats'
import { canonicalWorkJson, sha256Hex } from '../sync/hash'
import type { SyncBase } from '../sync/types'
import { type KeyValueStore, listEntriesByPrefix } from './types'

/**
 * Work の永続化リポジトリ。KeyValueStore 上に `work:<id>` で保存し、
 * 入出力で WorkSchema 検証して破損データを弾く。
 */

const keyOf = (id: string) => `work:${id}`
const trashKeyOf = (id: string) => `trash:${id}`

/** ゴミ箱に退避した作品の記録（本体＋退避時刻）。`trash:<id>` に保存。 */
interface TrashedRecord {
  work: Work
  trashedAt: number
}

export interface WorkSummary {
  format?: Work['format']
  id: string
  title: string
  /** 話数（ライブラリカード表示用の派生値） */
  episodeCount: number
  /** 総文字数（派生値） */
  charCount: number
  /** 著者名（メタ編集ダイアログの初期値・カード表示用） */
  author?: string
  /** あらすじ（メタ編集ダイアログの初期値用） */
  description?: string
  /** 脚本の梗概（メタ編集ダイアログの初期値用。無いと保存時に '' 扱いで消えてしまう） */
  synopsis?: string
  /** 最終更新時刻（未設定の旧データは undefined） */
  updatedAt?: number
  /** 表紙画像の data URL（ライブラリカード表示用。未設定なら undefined） */
  coverImage?: string
  /** コトノハ-grove- への投稿設定（ライブラリから公開／下書きを切り替える導線の出し分けに使う） */
  platform?: WorkPlatform
  /** コトノハ-grove- 側の作品 UUID（双方向同期・契約 v9） */
  groveWorkId?: string
  /** コトノハ-grove- と最後に同期したサーバー側更新日時（ISO 8601・契約 v9） */
  groveSyncedAt?: string
}

/** ゴミ箱一覧の要約（WorkSummary に退避時刻を加えたもの）。 */
export interface TrashSummary {
  id: string
  title: string
  episodeCount: number
  charCount: number
  /** ゴミ箱へ移した時刻（30日後に自動 purge する起点） */
  trashedAt: number
  coverImage?: string
}

/** Work から一覧表示用の要約（WorkSummary）を作る。 */
export function workSummaryOf(parsed: Work): WorkSummary {
  return {
    id: parsed.id,
    title: parsed.title,
    episodeCount: parsed.episodes.length,
    charCount: countWorkChars(parsed),
    author: parsed.author,
    description: parsed.description,
    synopsis: parsed.synopsis,
    updatedAt: parsed.updatedAt,
    coverImage: parsed.coverImage,
    format: parsed.format,
    platform: parsed.platform,
    groveWorkId: parsed.groveWorkId,
    groveSyncedAt: parsed.groveSyncedAt,
  }
}

export class WorkRepository {
  constructor(private store: KeyValueStore) {}

  async saveWork(work: Work): Promise<void> {
    await this.store.set(keyOf(work.id), WorkSchema.parse(work))
  }

  async getWork(id: string): Promise<Work | undefined> {
    const raw = await this.store.get(keyOf(id))
    return raw === undefined ? undefined : WorkSchema.parse(raw)
  }

  /** 最終更新時刻が同じでも、別タブや同期で本文・メタ情報が変わっていないか調べる。 */
  async matchesWork(work: Work): Promise<boolean> {
    const persisted = await this.getWork(work.id)
    return !!persisted && JSON.stringify(persisted) === JSON.stringify(WorkSchema.parse(work))
  }

  async listWorks(): Promise<WorkSummary[]> {
    const entries = await listEntriesByPrefix<unknown>(this.store, 'work:')
    return entries.map(({ value }) => workSummaryOf(WorkSchema.parse(value)))
  }

  async deleteWork(id: string): Promise<void> {
    await this.store.delete(keyOf(id))
  }

  /** 全作品を本体つきで取得（全体バックアップ用）。 */
  async listWorksFull(): Promise<Work[]> {
    const entries = await listEntriesByPrefix<unknown>(this.store, 'work:')
    return entries.map(({ value }) => WorkSchema.parse(value))
  }

  /** 全作品を生のまま取得（同期のハッシュキャッシュ用。スキーマ検証と破損除外は呼び出し側で行う）。 */
  async listWorksRaw(): Promise<Array<{ id: string; raw: unknown }>> {
    const entries = await listEntriesByPrefix<unknown>(this.store, 'work:')
    return entries.map(({ key, value }) => ({ id: key.slice('work:'.length), raw: value }))
  }

  /** ゴミ箱を本体つきで取得（全体バックアップ用）。 */
  async listTrashFull(): Promise<Array<{ work: Work; trashedAt: number }>> {
    const entries = await listEntriesByPrefix<TrashedRecord>(this.store, 'trash:')
    return entries.map(({ value: r }) => ({
      work: WorkSchema.parse(r.work),
      trashedAt: r.trashedAt,
    }))
  }

  /** ゴミ箱を生のまま取得（同期のハッシュキャッシュ用）。 */
  async listTrashRaw(): Promise<Array<{ id: string; raw: unknown }>> {
    const entries = await listEntriesByPrefix<unknown>(this.store, 'trash:')
    return entries.map(({ key, value }) => ({ id: key.slice('trash:'.length), raw: value }))
  }

  /**
   * 全体バックアップの復元：既存の全作品・ゴミ箱を消してから与えられた状態で**全置換**する。
   * 呼び出し側は置換前に安全バックアップを取ること（不可逆な置換）。スナップショット履歴は触らない。
   */
  async replaceAll(works: Work[], trash: Array<{ work: Work; trashedAt: number }>): Promise<void> {
    const workKeys = await this.store.keys('work:')
    const trashKeys = await this.store.keys('trash:')
    await Promise.all([...workKeys, ...trashKeys].map((k) => this.store.delete(k)))
    await Promise.all(works.map((w) => this.store.set(keyOf(w.id), WorkSchema.parse(w))))
    await Promise.all(
      trash.map((t) =>
        this.store.set<TrashedRecord>(trashKeyOf(t.work.id), {
          work: WorkSchema.parse(t.work),
          trashedAt: t.trashedAt,
        }),
      ),
    )
  }

  /**
   * 作品をゴミ箱へ退避（active → trashed）。`work:<id>` を消し `trash:<id>` へ移す。
   * 別名前空間なので listWorks（同期対象）には出ず、ローカルにのみ残る。存在しなければ no-op。
   */
  async trashWork(id: string, at: number): Promise<void> {
    const work = await this.getWork(id)
    if (!work) return
    await this.store.set<TrashedRecord>(trashKeyOf(id), { work, trashedAt: at })
    await this.store.delete(keyOf(id))
  }

  /** ゴミ箱の一覧（要約）。listWorks とは独立。 */
  async listTrash(): Promise<TrashSummary[]> {
    const entries = await listEntriesByPrefix<TrashedRecord>(this.store, 'trash:')
    return entries.map(({ value: r }) => {
      const parsed = WorkSchema.parse(r.work)
      return {
        id: parsed.id,
        title: parsed.title,
        episodeCount: parsed.episodes.length,
        charCount: countWorkChars(parsed),
        trashedAt: r.trashedAt,
        coverImage: parsed.coverImage,
      }
    })
  }

  /** ゴミ箱から復元（trashed → active）。復元した Work を返す。無ければ undefined。 */
  async restoreWork(id: string): Promise<Work | undefined> {
    const rec = await this.store.get<TrashedRecord>(trashKeyOf(id))
    if (rec === undefined) return undefined
    const work = WorkSchema.parse(rec.work)
    await this.saveWork(work)
    await this.store.delete(trashKeyOf(id))
    return work
  }

  /** 端末で完全削除を確定し、伝播を待っている作品。 */
  async purgeIntents() {
    return new Set((await this.store.keys('syncpurge:')).map((k) => k.slice('syncpurge:'.length)))
  }

  async cancelPurge(id: string) {
    await this.store.delete(`syncpurge:${id}`)
  }

  /** 期限切れでも、最後の同期より後の変更は自動で消さない。 */
  async canExpire(id: string) {
    if (await this.store.get(keyOf(id))) return false
    const base = await this.store.get<SyncBase>(`syncbase:${id}`)
    if (!base) return true
    const item = await this.store.get<TrashedRecord>(trashKeyOf(id))
    return !!item && (await sha256Hex(canonicalWorkJson(item.work))) === base.baseHash
  }

  async purgeTrashedWork(id: string): Promise<void> {
    if ((await this.store.get(trashKeyOf(id))) && (await this.store.get(`syncbase:${id}`)))
      await this.store.set(`syncpurge:${id}`, true)
    await this.removeTrashRecord(id)
  }

  async removeTrashRecord(id: string) {
    await this.store.delete(trashKeyOf(id))
  }

  /** 期限切れ（trashedAt + ttlMs <= now）のゴミ箱項目を完全削除し、削除した作品 id を返す。 */
  async purgeExpiredTrash(now: number, ttlMs: number): Promise<string[]> {
    const keys = await this.store.keys('trash:')
    const records = await Promise.all(keys.map((k) => this.store.get<TrashedRecord>(k)))
    const expired = records.filter(
      (r): r is TrashedRecord => r !== undefined && r.trashedAt + ttlMs <= now,
    )
    const removed: string[] = []
    for (const { work } of expired) {
      if (!(await this.canExpire(work.id))) continue
      await this.purgeTrashedWork(work.id)
      removed.push(work.id)
    }
    return removed
  }
}
