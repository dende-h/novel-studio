import type { KeyValueStore } from './types'

/**
 * IndexedDB の薄い自前ラッパ（依存ゼロ・型付き・Promise 化）。
 * 単一オブジェクトストア 'kv'（key=string）に正本 JSON を格納する。
 * IndexedDB は put/get 時に構造化複製するため、値の隔離は自動。
 */
export class IdbStore implements KeyValueStore {
  private dbPromise: Promise<IDBDatabase> | null = null

  constructor(
    private dbName = 'novel-studio',
    private storeName = 'kv',
  ) {}

  private open(): Promise<IDBDatabase> {
    if (!this.dbPromise) {
      this.dbPromise = new Promise((resolve, reject) => {
        const req = indexedDB.open(this.dbName, 1)
        req.onupgradeneeded = () => {
          if (!req.result.objectStoreNames.contains(this.storeName)) {
            req.result.createObjectStore(this.storeName)
          }
        }
        req.onsuccess = () => resolve(req.result)
        req.onerror = () => reject(req.error)
      })
    }
    return this.dbPromise
  }

  private async tx<T>(
    mode: IDBTransactionMode,
    run: (store: IDBObjectStore) => IDBRequest,
  ): Promise<T> {
    const db = await this.open()
    return new Promise<T>((resolve, reject) => {
      const tx = db.transaction(this.storeName, mode)
      const req = run(tx.objectStore(this.storeName))
      // A successful request can still be rolled back by a later transaction abort.
      // Publish success only once IndexedDB has committed the transaction.
      tx.oncomplete = () => resolve(req.result as T)
      tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'))
      tx.onerror = () => reject(tx.error ?? req.error)
      req.onerror = () => reject(req.error)
    })
  }

  async get<T>(key: string): Promise<T | undefined> {
    const v = await this.tx<T | undefined>('readonly', (s) => s.get(key))
    return v === undefined ? undefined : v
  }

  async set<T>(key: string, value: T): Promise<void> {
    await this.tx('readwrite', (s) => s.put(value, key))
  }

  /** 複数タブから同時に所有者を登録しても先着の値を変えない。 */
  async claim(key: string, value: string): Promise<string> {
    try {
      await this.tx('readwrite', (store) => store.add(value, key))
      return value
    } catch (error) {
      const existing = await this.get<string>(key)
      if (!existing) throw error
      return existing
    }
  }

  async delete(key: string): Promise<void> {
    await this.tx('readwrite', (s) => s.delete(key))
  }

  async keys(prefix?: string): Promise<string[]> {
    const range = prefix ? prefixKeyRange(prefix) : undefined
    const keys = await this.tx<IDBValidKey[]>('readonly', (s) =>
      range ? s.getAllKeys(range) : s.getAllKeys(),
    )
    const strs = keys.map(String)
    return prefix && !range ? strs.filter((k) => k.startsWith(prefix)) : strs
  }

  async getByPrefix<T>(prefix: string): Promise<Array<{ key: string; value: T }>> {
    const db = await this.open()
    const range = prefixKeyRange(prefix)
    return new Promise<Array<{ key: string; value: T }>>((resolve, reject) => {
      const tx = db.transaction(this.storeName, 'readonly')
      const store = tx.objectStore(this.storeName)
      const keysReq = range ? store.getAllKeys(range) : store.getAllKeys()
      const valsReq = range ? store.getAll(range) : store.getAll()
      tx.oncomplete = () => {
        const keys = keysReq.result
        const vals = valsReq.result
        const out: Array<{ key: string; value: T }> = []
        for (let i = 0; i < keys.length; i++) {
          const key = String(keys[i])
          if (!range && !key.startsWith(prefix)) continue
          const value = vals[i] as T | undefined
          if (value !== undefined) out.push({ key, value })
        }
        resolve(out)
      }
      tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'))
      tx.onerror = () => reject(tx.error ?? keysReq.error ?? valsReq.error)
      keysReq.onerror = () => reject(keysReq.error)
      valsReq.onerror = () => reject(valsReq.error)
    })
  }
}

/** プレフィックス一致を厳密に表す IndexedDB キー範囲（`[prefix, nextPrefix)`）。 */
function prefixKeyRange(prefix: string): IDBKeyRange | undefined {
  if (prefix.length === 0 || typeof IDBKeyRange === 'undefined') return undefined
  const last = prefix.charCodeAt(prefix.length - 1)
  if (last >= 0xffff) return undefined
  const upper = `${prefix.slice(0, -1)}${String.fromCharCode(last + 1)}`
  return IDBKeyRange.bound(prefix, upper, false, true)
}
