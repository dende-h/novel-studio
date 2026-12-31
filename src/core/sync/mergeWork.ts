import { type Episode, type Work, WorkSchema } from '../schema'

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/** 片側だけの変更はそのまま採用する。両側変更時だけ、同じ順序の一意なIDで照合する。 */
function mergeList<T extends { id: string }>(
  base: T[],
  local: T[],
  cloud: T[],
  mergeItem?: (b: T, l: T, r: T) => T | null,
): T[] | null {
  if (same(local, cloud) || same(base, cloud)) return local
  if (same(base, local)) return cloud
  if (
    base.length !== local.length ||
    base.length !== cloud.length ||
    new Set(base.map((x) => x.id)).size !== base.length
  )
    return null
  const result: T[] = []
  for (const [i, b] of base.entries()) {
    const l = local[i]
    const r = cloud[i]
    if (!l || !r || l.id !== b.id || r.id !== b.id) return null
    if (same(l, r) || same(b, r)) result.push(l)
    else if (same(b, l)) result.push(r)
    else {
      const merged = mergeItem?.(b, l, r)
      if (!merged) return null
      result.push(merged)
    }
  }
  return result
}

function mergeEpisode(b: Episode, l: Episode, r: Episode): Episode | null {
  if (l.title !== r.title && l.title !== b.title && r.title !== b.title) return null
  const blocks = mergeList(b.blocks, l.blocks, r.blocks)
  return blocks && { id: b.id, title: l.title === b.title ? r.title : l.title, blocks }
}

// 連携設定・画像などはまとまり単位で扱い、別の版の属性を組み合わせない。
const metadata = ({ episodes: _episodes, updatedAt: _updatedAt, ...rest }: Work) => rest

/** 共通版からの三方向統合。時刻は結果の表示用のみ。曖昧なら作品全体を確認に回す。 */
export function mergeWork(base: Work, local: Work, cloud: Work): Work | null {
  if (base.id !== local.id || base.id !== cloud.id) return null
  const b = metadata(base),
    l = metadata(local),
    r = metadata(cloud)
  if (!same(l, r) && !same(l, b) && !same(r, b)) return null
  const episodes = mergeList(base.episodes, local.episodes, cloud.episodes, mergeEpisode)
  if (!episodes) return null
  return WorkSchema.parse({
    ...(same(l, b) ? r : l),
    episodes,
    updatedAt: Math.max(local.updatedAt ?? 0, cloud.updatedAt ?? 0),
  })
}
