import 'fake-indexeddb/auto'
import { expect, it } from 'vitest'
import { IdbStore } from '@/core/storage/idbStore'
import { bindWorkspace, locateWorkspace } from './workspace-db'

it('既存原稿を移動せず、明示したアカウントだけが元の保存先を使う', async () => {
  const db = new IdbStore('migration-test')
  const raw = { id: 'one', title: '元の作品', episodes: [] }
  await db.set('work:one', raw)
  expect(await locateWorkspace('a', db)).toEqual({ name: 'novel-studio' })
  expect(await db.keys()).toEqual(['work:one'])
  const first = await bindWorkspace('a', db)
  expect(first.owner).toBe('a')
  expect(await locateWorkspace(null, db)).toEqual(first)
  expect(await locateWorkspace('b', db)).toEqual({ name: 'novel-studio:user:b', owner: 'b' })
  expect(await locateWorkspace('a', db)).toEqual(first)
  expect(await db.get('work:one')).toEqual(raw)
})

it('別タブとの同時移行で同じ作業場所を二人に割り当てない', async () => {
  const db = new IdbStore('race-test')
  const [a, b] = await Promise.all([bindWorkspace('a', db), bindWorkspace('b', db)])
  expect(a.name).not.toBe(b.name)
  expect(await locateWorkspace('a', db)).toEqual(a)
  expect(await locateWorkspace('b', db)).toEqual(b)
})
