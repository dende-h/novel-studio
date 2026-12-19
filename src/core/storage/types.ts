/**
 * 永続化の抽象。差し替え可能な KeyValue ストア契約（MemoryStore / IndexedDB が実装）。
 */
export interface KeyValueStore {
  get<T>(key: string): Promise<T | undefined>
  set<T>(key: string, value: T): Promise<void>
  delete(key: string): Promise<void>
  keys(prefix?: string): Promise<string[]>
  /** 指定プレフィックスの全エントリを 1 トランザクションでまとめて読む（実装は任意）。 */
  getByPrefix?<T>(prefix: string): Promise<Array<{ key: string; value: T }>>
}

/**
 * プレフィックス一致の全エントリを取得する。
 * ストアが `getByPrefix` を持てば単一トランザクションで一括取得し、無ければ keys+get へフォールバックする。
 */
export async function listEntriesByPrefix<T>(
  store: KeyValueStore,
  prefix: string,
): Promise<Array<{ key: string; value: T }>> {
  if (typeof store.getByPrefix === 'function') {
    return store.getByPrefix<T>(prefix)
  }
  const keys = await store.keys(prefix)
  const values = await Promise.all(keys.map((k) => store.get<T>(k)))
  const out: Array<{ key: string; value: T }> = []
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i]
    const value = values[i]
    if (key !== undefined && value !== undefined) out.push({ key, value })
  }
  return out
}
