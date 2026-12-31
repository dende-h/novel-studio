import { IdbStore } from '@/core/storage/idbStore'

const LEGACY = 'novel-studio'
const OWNER = 'workspace-owner'
const LAST = 'workspace-last'
const secondary = (id: string) => `${LEGACY}:user:${id}`
const registry = new IdbStore(LEGACY)

// 既に開いたリポジトリ・ワーカーの参照先はページの途中では切り替えない。
let current = LEGACY
export const workspaceDb = () => current
export function openWorkspace(name: string) {
  current = name
}

export interface WorkspaceLocation {
  name: string
  owner?: string
}

export async function locateWorkspace(
  account: string | null,
  db = registry,
): Promise<WorkspaceLocation> {
  const owner = await db.get<string>(OWNER)
  if (!account) {
    const last = await db.get<string>(LAST)
    if (last && last !== owner) return { name: secondary(last), owner: last }
    return { name: LEGACY, owner }
  }
  if (!owner) {
    const keys = await db.keys()
    // 既存データの帰属はプロフィールだけで推測しない。
    if (keys.length) return { name: LEGACY }
    return bindWorkspace(account, db)
  }
  return { name: owner === account ? LEGACY : secondary(account), owner: account }
}

export async function bindWorkspace(account: string, db = registry): Promise<WorkspaceLocation> {
  const owner = await db.claim(OWNER, account)
  return { name: owner === account ? LEGACY : secondary(account), owner: account }
}

export async function rememberWorkspace(account: string, member: boolean) {
  await registry.set(LAST, account)
  const key = `workspace-synced:${account}`
  if (member) await registry.set(key, true)
  return member || (await registry.get<boolean>(key)) === true
}
