import { beforeEach, describe, expect, it, vi } from 'vitest'
import { parseEpisodeBody } from '../../core/parser/parseNotation'
import { ProfileRepository } from '../../core/profile'
import { illustrationFileTag } from '../../core/sites/illustrations'
import { SnapshotRepository } from '../../core/snapshot/snapshotRepository'
import { ActivityRepository } from '../../core/storage/activityRepository'
import { MemoryStore } from '../../core/storage/memoryStore'
import { NameDismissalRepository } from '../../core/storage/nameDismissalRepository'
import { ProofreadRepository } from '../../core/storage/proofreadRepository'
import { ProofreadRulesRepository } from '../../core/storage/proofreadRulesRepository'
import { WorkRepository } from '../../core/storage/workRepository'
import { createEditorStore, type EditorStore } from './editorStore'

const makeStore = (opts?: {
  now?: () => number
  snapshotMinIntervalMs?: number
  trashTtlMs?: number
}): EditorStore => {
  let n = 0
  let clock = 0
  const store = new MemoryStore()
  const repo = new WorkRepository(store)
  const snapshotRepo = new SnapshotRepository(store)
  const profileRepo = new ProfileRepository(store)
  const activityRepo = new ActivityRepository(store)
  return createEditorStore({
    repo,
    snapshotRepo,
    profileRepo,
    activityRepo,
    genId: () => `id${++n}`,
    now: opts?.now ?? (() => ++clock),
    // 既定 0：間隔判定で常に新版を積む（既存テストの挙動を維持）
    snapshotMinIntervalMs: opts?.snapshotMinIntervalMs ?? 0,
    // 既定は十分大きく＝テスト中に勝手に期限切れ purge しない
    trashTtlMs: opts?.trashTtlMs ?? Number.MAX_SAFE_INTEGER,
  })
}

describe('editorStore（自前ストア・useSyncExternalStore 用）', () => {
  let store: EditorStore

  beforeEach(() => {
    store = makeStore()
  })

  it('初期状態は空（作品なし・draft 空・clean）', () => {
    const s = store.getSnapshot()
    expect(s.workList).toEqual([])
    expect(s.work).toBeNull()
    expect(s.currentEpisodeId).toBeNull()
    expect(s.draft).toBe('')
    expect(s.dirty).toBe(false)
  })

  it('別の挿絵が同じ保存パスを使った場合は画像を割り当てず、再追加でも誤って関連付けない', async () => {
    const path = 'abcd-8/画像.png'
    const body = illustrationFileTag('画像.png', 'abcd-8')
    const parts = (id: string, image: string) => ({
      id,
      title: '作品',
      episodes: [{ id, title: '話', blocks: parseEpisodeBody(body) }],
      manuscriptImport: { notes: '', assets: [{ path, image }] },
    })
    const first = parts('first', 'data:image/png;base64,AA==')
    await store.importWorks([first])
    await store.openWork(first.id)
    await store.appendImportedEpisodes(first.id, parts('second', 'data:image/png;base64,AQ=='))
    expect(store.getSnapshot().work?.manuscriptImport?.assets).toEqual([])
    await store.appendImportedEpisodes(first.id, parts('third', 'data:image/png;base64,AA=='))
    expect(store.getSnapshot().work?.manuscriptImport?.assets).toEqual([])
    expect(store.getSnapshot().work?.episodes.map((episode) => episode.blocks)).toEqual(
      Array.from({ length: 3 }, () => parseEpisodeBody(body)),
    )
  })

  it('init は保存済み作品一覧を読み込む', async () => {
    await store.createWork('既存作')
    const store2 = makeStore()
    // 別ストアだが同じ MemoryStore ではないので空。ここでは init の冪等のみ確認
    await store2.init()
    expect(store2.getSnapshot().workList).toEqual([])
  })

  it('createWork は作品を追加して開く', async () => {
    await store.createWork('新作')
    const s = store.getSnapshot()
    expect(s.work?.title).toBe('新作')
    expect(s.workList).toEqual([
      { id: 'id1', title: '新作', episodeCount: 0, charCount: 0, updatedAt: expect.any(Number) },
    ])
  })

  it('workList は updatedAt の新しい順（降順）に並ぶ', async () => {
    await store.createWork('古い作')
    await store.createWork('新しい作')
    const titles = store.getSnapshot().workList.map((w) => w.title)
    expect(titles).toEqual(['新しい作', '古い作'])
  })

  describe('プロフィール（ペンネーム・アバター）', () => {
    it('updateProfile は state へ反映し、空文字は未設定として落とす', async () => {
      await store.updateProfile({ penName: '  夢野久作  ', avatar: 'data:image/jpeg;base64,AA' })
      expect(store.getSnapshot().profile).toEqual({
        penName: '夢野久作',
        avatar: 'data:image/jpeg;base64,AA',
        // updatedAt は端末間 LWW（クラウド同期）用に毎回打たれる。
        updatedAt: expect.any(Number),
      })

      await store.updateProfile({ penName: '夢野久作', avatar: '' })
      expect(store.getSnapshot().profile).toEqual({
        penName: '夢野久作',
        updatedAt: expect.any(Number),
      })
    })

    it('init はプロフィールを読み込む（別ストアで同一 MemoryStore を共有）', async () => {
      const kv = new MemoryStore()
      const make = () =>
        createEditorStore({
          repo: new WorkRepository(kv),
          snapshotRepo: new SnapshotRepository(kv),
          profileRepo: new ProfileRepository(kv),
          activityRepo: new ActivityRepository(kv),
          genId: () => 'x',
          now: () => 1,
          snapshotMinIntervalMs: 0,
          trashTtlMs: Number.MAX_SAFE_INTEGER,
        })
      await make().updateProfile({ penName: '保存者', avatar: '' })
      const reloaded = make()
      await reloaded.init()
      expect(reloaded.getSnapshot().profile).toEqual({ penName: '保存者', updatedAt: 1 })
    })

    it('createWork はペンネームを著者の既定に入れる', async () => {
      await store.updateProfile({ penName: '初期著者', avatar: '' })
      await store.createWork('新作')
      expect(store.getSnapshot().work?.author).toBe('初期著者')
    })

    it('ペンネーム未設定なら著者は付かない', async () => {
      await store.createWork('新作')
      expect(store.getSnapshot().work?.author).toBeUndefined()
    })

    it('updateProfile は accountId を据え置く（1 欄の更新で他の欄を落とさない）', async () => {
      await store.updateProfile({ penName: '夜半', avatar: '', accountId: 'user_1' })
      expect(store.getSnapshot().profileAccountId).toBe('user_1')

      // アバターだけ差し替えても、どのアカウントの名前かは残る。
      await store.updateProfile({ penName: '夜半', avatar: 'data:image/jpeg;base64,AA' })
      expect(store.getSnapshot().profileAccountId).toBe('user_1')

      // 名前を消したら印も残さない（次のサインインで拾い直す）。
      await store.updateProfile({ penName: '', avatar: '' })
      expect(store.getSnapshot().profileAccountId).toBeUndefined()
    })

    it('どのアカウントの名前かの印は Profile に混ぜない（同期・バックアップを揺らさない）', async () => {
      // `profile` は端末間で同期され（profile:me・LWW）、バックアップにも入る。
      // そこへ欄が増えると canonical JSON が変わり、旧版の端末と押し合いになる。
      await store.updateProfile({ penName: '夜半', avatar: '', accountId: 'user_1' })
      expect(store.getSnapshot().profile).toEqual({
        penName: '夜半',
        updatedAt: expect.any(Number),
      })
    })

    it('adoptPenName は名前だけ入れ替え、アバターは端末に残す', async () => {
      await store.updateProfile({ penName: '前の人', avatar: 'data:image/jpeg;base64,AA' })

      await store.adoptPenName('夜半', 'user_2')
      expect(store.getSnapshot().profile).toEqual({
        penName: '夜半',
        avatar: 'data:image/jpeg;base64,AA',
        updatedAt: expect.any(Number),
      })
      expect(store.getSnapshot().profileAccountId).toBe('user_2')

      // 別アカウントの名前を伏せるとき（clear）。アバターは触らない。
      await store.adoptPenName('', null)
      expect(store.getSnapshot().profile).toEqual({
        avatar: 'data:image/jpeg;base64,AA',
        updatedAt: expect.any(Number),
      })
      expect(store.getSnapshot().profileAccountId).toBeUndefined()
    })

    it('init は印も読み直す（別ストアで同一 MemoryStore を共有）', async () => {
      const kv = new MemoryStore()
      const make = () =>
        createEditorStore({
          repo: new WorkRepository(kv),
          snapshotRepo: new SnapshotRepository(kv),
          profileRepo: new ProfileRepository(kv),
          activityRepo: new ActivityRepository(kv),
          genId: () => 'x',
          now: () => 1,
          snapshotMinIntervalMs: 0,
          trashTtlMs: Number.MAX_SAFE_INTEGER,
        })
      await make().updateProfile({ penName: '夜半', avatar: '', accountId: 'user_1' })
      const reloaded = make()
      await reloaded.init()
      expect(reloaded.getSnapshot().profileAccountId).toBe('user_1')
    })
  })

  it('createEpisode は話を追加して開き、draft を空にする', async () => {
    await store.createWork('作')
    await store.createEpisode('第一話')
    const s = store.getSnapshot()
    expect(s.work?.episodes).toHaveLength(1)
    expect(s.currentEpisodeId).toBe('id2')
    expect(s.draft).toBe('')
  })

  it('setDraft は draft 更新して dirty=true', async () => {
    await store.createWork('作')
    await store.createEpisode('話')
    store.setDraft('本文を書く')
    const s = store.getSnapshot()
    expect(s.draft).toBe('本文を書く')
    expect(s.dirty).toBe(true)
  })

  it('save は draft をパースして永続化し dirty=false', async () => {
    await store.createWork('作')
    await store.createEpisode('話')
    store.setDraft('私は漢字《かんじ》を書く\n＊\n《《重要》》')
    await store.save()
    expect(store.getSnapshot().dirty).toBe(false)

    // 再読込ストアで復元できる（往復）
    const s = store.getSnapshot()
    const ep = s.work?.episodes[0]
    expect(
      ep?.blocks.some(
        (b) =>
          b.type === 'paragraph' && b.inlines.some((i) => i.type === 'text' && i.text === '＊'),
      ),
    ).toBe(true)
    expect(
      ep?.blocks.some((b) => b.type === 'paragraph' && b.inlines.some((i) => i.type === 'ruby')),
    ).toBe(true)
  })

  it('save は行を挿入しても、変わっていない行の block id を保つ（演出譜アンカーの安定）', async () => {
    await store.createWork('作')
    await store.createEpisode('話')
    store.setDraft('一行目。\n「二行目」\n三行目。')
    await store.save()
    const before = store.getSnapshot().work?.episodes[0]?.blocks ?? []
    expect(before.map((b) => b.id)).toEqual(['b1', 'b2', 'b3'])

    store.setDraft('冒頭に足した。\n一行目。\n「二行目」\n三行目。')
    await store.save()
    const after = store.getSnapshot().work?.episodes[0]?.blocks ?? []
    // 既存3行は位置がずれても旧 id のまま。新行だけ別 id
    expect(after.slice(1).map((b) => b.id)).toEqual(['b1', 'b2', 'b3'])
    expect(['b1', 'b2', 'b3']).not.toContain(after[0]?.id)
  })

  it('openEpisode は blocks をカクヨム記法に戻して draft へ（ロスレス往復）', async () => {
    await store.createWork('作')
    await store.createEpisode('話')
    const src = '私は漢字《かんじ》を書く\n＊\n《《重要》》'
    store.setDraft(src)
    await store.save()
    store.setDraft('別の下書き')
    store.openEpisode(store.getSnapshot().currentEpisodeId as string)
    expect(store.getSnapshot().draft).toBe(src)
    expect(store.getSnapshot().dirty).toBe(false)
  })

  it('subscribe は状態変化で通知し、unsubscribe で停止', async () => {
    let calls = 0
    const unsub = store.subscribe(() => {
      calls++
    })
    await store.createWork('作')
    expect(calls).toBeGreaterThan(0)
    const after = calls
    unsub()
    await store.createWork('作2')
    expect(calls).toBe(after)
  })

  it('getSnapshot は同一状態で同一参照を返す（再描画安定）', async () => {
    const a = store.getSnapshot()
    const b = store.getSnapshot()
    expect(a).toBe(b)
  })

  it('getAllWorks は永続化済み全作品（フル）を返す', async () => {
    await store.importWorks([
      { id: 'x1', title: 'A', episodes: [] },
      { id: 'x2', title: 'B', episodes: [{ id: 'e1', title: '話', blocks: [] }] },
    ])
    const all = (await store.getAllWorks()).sort((a, b) => a.id.localeCompare(b.id))
    expect(all).toHaveLength(2)
    expect(all[1]?.episodes).toHaveLength(1)
  })

  it('importWorks は全作品を永続化して一覧へ反映', async () => {
    await store.importWorks([
      { id: 'x1', title: '取込A', episodes: [] },
      { id: 'x2', title: '取込B', episodes: [] },
    ])
    const list = store.getSnapshot().workList.sort((a, b) => a.id.localeCompare(b.id))
    expect(list).toEqual([
      { id: 'x1', title: '取込A', episodeCount: 0, charCount: 0 },
      { id: 'x2', title: '取込B', episodeCount: 0, charCount: 0 },
    ])
  })

  it('createWork は updatedAt を設定する', async () => {
    await store.createWork('作')
    expect(store.getSnapshot().work?.updatedAt).toEqual(expect.any(Number))
  })

  it('save は履歴スナップショットを新しい順に積む', async () => {
    await store.createWork('作')
    await store.createEpisode('話')
    store.setDraft('一回目')
    await store.save()
    store.setDraft('二回目')
    await store.save()
    const snaps = store.getSnapshot().snapshots
    expect(snaps).toHaveLength(2)
    expect(snaps[0]?.at).toBeGreaterThan(snaps[1]?.at as number)
  })

  it('本文が変わらない save は版を増やさず書き込みもしない（status=saved・dirty=false）', async () => {
    await store.createWork('作')
    await store.createEpisode('話')
    store.setDraft('本文')
    await store.save()
    const before = store.getSnapshot().snapshots
    expect(before).toHaveLength(1)

    // 下書きを変えずに再保存 → 版は増えず、スナップショット参照も不変
    await store.save()
    const s = store.getSnapshot()
    expect(s.snapshots).toHaveLength(1)
    expect(s.snapshots).toBe(before)
    expect(s.status).toBe('saved')
    expect(s.dirty).toBe(false)
  })

  it('間隔内の連続 save は版を維持し、間隔超過で版が増える', async () => {
    let t = 0
    const s = makeStore({ now: () => t, snapshotMinIntervalMs: 100 })
    await s.createWork('作')
    await s.createEpisode('話')

    t = 1000
    s.setDraft('一回目')
    await s.save()
    expect(s.getSnapshot().snapshots).toHaveLength(1)

    // 間隔内（+50）で別内容を保存 → 版は増えず初回の本文を維持
    t = 1050
    s.setDraft('二回目')
    await s.save()
    expect(s.getSnapshot().snapshots).toHaveLength(1)

    // 間隔超過（+250）→ 新しい版が増える
    t = 1300
    s.setDraft('三回目')
    await s.save()
    expect(s.getSnapshot().snapshots).toHaveLength(2)
  })

  it('restoreSnapshot は当時の本文を現在話の draft へ戻す（dirty=true・非破壊）', async () => {
    await store.createWork('作')
    await store.createEpisode('話')
    store.setDraft('最初の版')
    await store.save()
    const firstSnapId = store.getSnapshot().snapshots[0]?.id as string
    store.setDraft('書き換えた版')
    await store.save()

    store.restoreSnapshot(firstSnapId)
    const s = store.getSnapshot()
    expect(s.draft).toBe('最初の版')
    expect(s.dirty).toBe(true)
    // 永続化済みの最新本文は復元しただけでは変わらない（保存はユーザー操作）
    expect(s.work?.episodes[0]?.blocks).toBeDefined()
  })

  it('復元直後の保存は間隔内でも集約せず、復元前の版を履歴に残す', async () => {
    let t = 0
    const s = makeStore({ now: () => t, snapshotMinIntervalMs: 100 })
    await s.createWork('作')
    await s.createEpisode('話')

    t = 1000
    s.setDraft('最初の版')
    await s.save()
    const firstSnapId = s.getSnapshot().snapshots[0]?.id as string

    t = 2000
    s.setDraft('書き換えた版')
    await s.save()
    expect(s.getSnapshot().snapshots).toHaveLength(2)

    // 間隔内（+50）に復元→自動保存。集約なら「書き換えた版」が潰れるが、
    // 復元後の保存は必ず新しい版として積むので 3 版とも残る。
    t = 2050
    s.restoreSnapshot(firstSnapId)
    await s.save()
    const snaps = s.getSnapshot().snapshots
    expect(snaps).toHaveLength(3)
    expect(snaps.some((sn) => JSON.stringify(sn.work).includes('書き換えた版'))).toBe(true)
  })

  it('openWork は保存済みスナップショットを読み込む', async () => {
    await store.createWork('作')
    await store.createEpisode('話')
    store.setDraft('本文')
    await store.save()
    const id = store.getSnapshot().work?.id as string
    store.restoreSnapshot('nonexistent') // 何も起きない
    await store.openWork(id)
    expect(store.getSnapshot().snapshots.length).toBeGreaterThan(0)
  })

  it('trashWork は active からゴミ箱へ移し、開いていれば状態をリセットする（履歴は保持）', async () => {
    await store.createWork('消す作')
    await store.createEpisode('話')
    store.setDraft('本文')
    await store.save()
    const id = store.getSnapshot().work?.id as string
    expect(store.getSnapshot().snapshots.length).toBeGreaterThan(0)

    await store.trashWork(id)
    const s = store.getSnapshot()
    expect(s.workList.find((w) => w.id === id)).toBeUndefined()
    expect(s.trashList.map((t) => t.id)).toContain(id)
    expect(s.work).toBeNull()
    expect(s.currentEpisodeId).toBeNull()
    expect(s.draft).toBe('')
    expect(s.snapshots).toEqual([])
    // active としては開けない（ゴミ箱に居る）
    await store.openWork(id)
    expect(store.getSnapshot().work).toBeNull()
  })

  it('restoreWork はゴミ箱から active へ戻し、履歴も復元される', async () => {
    await store.createWork('戻す作')
    await store.createEpisode('話')
    store.setDraft('本文')
    await store.save()
    const id = store.getSnapshot().work?.id as string

    await store.trashWork(id)
    await store.restoreWork(id)
    const s = store.getSnapshot()
    expect(s.workList.find((w) => w.id === id)?.title).toBe('戻す作')
    expect(s.trashList).toEqual([])
    // 履歴は捨てる時に消していないので、開き直すと残っている
    await store.openWork(id)
    expect(store.getSnapshot().snapshots.length).toBeGreaterThan(0)
  })

  it('purgeWork はゴミ箱の1件と履歴を完全削除する', async () => {
    await store.createWork('完全削除作')
    await store.createEpisode('話')
    store.setDraft('本文')
    await store.save()
    const id = store.getSnapshot().work?.id as string

    await store.trashWork(id)
    await store.purgeWork(id)
    const s = store.getSnapshot()
    expect(s.trashList).toEqual([])
    // 復元しようとしても戻らない
    await store.restoreWork(id)
    expect(store.getSnapshot().workList.find((w) => w.id === id)).toBeUndefined()
  })

  it('作品の完全削除で、その作品の構造レイヤー・プロットも一緒に消える', async () => {
    // 見えない孤児レコードが端末に溜まり同期にも載り続けるのを防ぐ（purge/emptyTrash/TTL 共通）。
    const removedStructures: string[] = []
    const removedPlots: string[] = []
    const kv = new MemoryStore()
    const s = createEditorStore({
      repo: new WorkRepository(kv),
      snapshotRepo: new SnapshotRepository(kv),
      profileRepo: new ProfileRepository(kv),
      activityRepo: new ActivityRepository(kv),
      structureRepo: {
        removeByWork: async (workId) => {
          removedStructures.push(workId)
        },
      },
      plotRepo: {
        removeByWork: async (workId) => {
          removedPlots.push(workId)
        },
      },
      genId: () => `x${removedPlots.length}-${Math.random()}`,
      now: () => 1,
      snapshotMinIntervalMs: 0,
      trashTtlMs: 1000,
    })
    await s.createWork('消される作品')
    const id = s.getSnapshot().work?.id as string
    await s.trashWork(id)
    await s.purgeWork(id)
    expect(removedStructures).toEqual([id])
    expect(removedPlots).toEqual([id])

    // emptyTrash 経由でも消える
    await s.createWork('もう一つ')
    const id2 = s.getSnapshot().work?.id as string
    await s.trashWork(id2)
    await s.emptyTrash()
    expect(removedStructures).toEqual([id, id2])
    expect(removedPlots).toEqual([id, id2])
  })

  it('作品の完全削除で推敲の判断も消え、ゴミ箱へ移すだけなら残る（purge・emptyTrash・期限切れ）', async () => {
    const kv = new MemoryStore()
    const proofreads = new ProofreadRepository(kv)
    const removed: string[] = []
    let t = 0
    const s = createEditorStore({
      repo: new WorkRepository(kv),
      snapshotRepo: new SnapshotRepository(kv),
      profileRepo: new ProfileRepository(kv),
      activityRepo: new ActivityRepository(kv),
      proofreadRepo: {
        removeByWork: async (workId) => {
          removed.push(workId)
          await proofreads.removeByWork(workId)
        },
      },
      genId: () => `x${Math.random()}`,
      now: () => t,
      snapshotMinIntervalMs: 0,
      trashTtlMs: 1000,
    })
    const record = (workId: string) => ({
      workId,
      episodeId: 'e1',
      decisions: [
        {
          blockId: 'b1',
          code: 'variant',
          text: '出来る',
          nth: 0,
          anchor: 'contains',
          verdict: 'fix',
          decidedAt: 1,
        },
      ],
      updatedAt: 1,
    })

    await s.createWork('消される作品')
    const id = s.getSnapshot().work?.id as string
    await s.createWork('残る作品')
    const keep = s.getSnapshot().work?.id as string
    await proofreads.save(record(id))
    await proofreads.save(record(keep))

    // ゴミ箱へ移すだけなら判断は残る
    await s.trashWork(id)
    expect(await proofreads.get(id, 'e1')).toBeDefined()
    expect(removed).toEqual([])

    // 完全削除で、その作品の判断だけが消える
    await s.purgeWork(id)
    expect(removed).toEqual([id])
    expect(await proofreads.get(id, 'e1')).toBeUndefined()
    expect(await proofreads.get(keep, 'e1')).toBeDefined()

    // emptyTrash 経由でも消える
    await s.createWork('もう一つ')
    const id2 = s.getSnapshot().work?.id as string
    await proofreads.save(record(id2))
    await s.trashWork(id2)
    await s.emptyTrash()
    expect(removed).toEqual([id, id2])
    expect(await proofreads.get(id2, 'e1')).toBeUndefined()

    // 期限切れ（30日・ここでは trashTtlMs）の自動 purge でも消える
    await s.createWork('期限切れ')
    const id3 = s.getSnapshot().work?.id as string
    await proofreads.save(record(id3))
    await s.trashWork(id3)
    t = 5000
    await s.init()
    expect(removed).toEqual([id, id2, id3])
    expect(await proofreads.get(id3, 'e1')).toBeUndefined()
    expect(await proofreads.get(keep, 'e1')).toBeDefined()
  })

  it('作品の完全削除で推敲で外した語も消え、ゴミ箱へ移すだけなら残る（purge・emptyTrash・期限切れ）', async () => {
    const kv = new MemoryStore()
    const names = new NameDismissalRepository(kv)
    const removed: string[] = []
    let t = 0
    const s = createEditorStore({
      repo: new WorkRepository(kv),
      snapshotRepo: new SnapshotRepository(kv),
      profileRepo: new ProfileRepository(kv),
      activityRepo: new ActivityRepository(kv),
      nameDismissalRepo: {
        removeByWork: async (workId) => {
          removed.push(workId)
          await names.removeByWork(workId)
        },
      },
      genId: () => `x${Math.random()}`,
      now: () => t,
      snapshotMinIntervalMs: 0,
      trashTtlMs: 1000,
    })
    const record = (workId: string) => ({
      workId,
      words: [{ text: 'アカリ', at: 1 }],
      updatedAt: 1,
    })

    await s.createWork('消される作品')
    const id = s.getSnapshot().work?.id as string
    await s.createWork('残る作品')
    const keep = s.getSnapshot().work?.id as string
    await names.save(record(id))
    await names.save(record(keep))

    // ゴミ箱へ移すだけなら外した語は残る
    await s.trashWork(id)
    expect(await names.get(id)).toBeDefined()
    expect(removed).toEqual([])

    // 完全削除で、その作品の記録だけが消える
    await s.purgeWork(id)
    expect(removed).toEqual([id])
    expect(await names.get(id)).toBeUndefined()
    expect(await names.get(keep)).toBeDefined()

    // emptyTrash 経由でも消える
    await s.createWork('もう一つ')
    const id2 = s.getSnapshot().work?.id as string
    await names.save(record(id2))
    await s.trashWork(id2)
    await s.emptyTrash()
    expect(removed).toEqual([id, id2])
    expect(await names.get(id2)).toBeUndefined()

    // 期限切れ（30日・ここでは trashTtlMs）の自動 purge でも消える
    await s.createWork('期限切れ')
    const id3 = s.getSnapshot().work?.id as string
    await names.save(record(id3))
    await s.trashWork(id3)
    t = 5000
    await s.init()
    expect(removed).toEqual([id, id2, id3])
    expect(await names.get(id3)).toBeUndefined()
    expect(await names.get(keep)).toBeDefined()
  })

  it('作品の完全削除で推敲の作品の決まりも消え、ゴミ箱へ移すだけなら残る（purge・emptyTrash・期限切れ）', async () => {
    const kv = new MemoryStore()
    const rules = new ProofreadRulesRepository(kv)
    const removed: string[] = []
    let t = 0
    const s = createEditorStore({
      repo: new WorkRepository(kv),
      snapshotRepo: new SnapshotRepository(kv),
      profileRepo: new ProfileRepository(kv),
      activityRepo: new ActivityRepository(kv),
      proofreadRulesRepo: {
        removeByWork: async (workId) => {
          removed.push(workId)
          await rules.removeByWork(workId)
        },
      },
      genId: () => `x${Math.random()}`,
      now: () => t,
      snapshotMinIntervalMs: 0,
      trashTtlMs: 1000,
    })
    const record = (workId: string) => ({
      workId,
      exceptions: [{ key: 'ra-nuki:見れる', label: '見れる', at: 1 }],
      preferences: [],
      declined: [],
      updatedAt: 1,
    })

    await s.createWork('消される作品')
    const id = s.getSnapshot().work?.id as string
    await s.createWork('残る作品')
    const keep = s.getSnapshot().work?.id as string
    await rules.save(record(id))
    await rules.save(record(keep))

    // ゴミ箱へ移すだけなら決まりは残る
    await s.trashWork(id)
    expect(await rules.get(id)).toBeDefined()
    expect(removed).toEqual([])

    // 完全削除で、その作品の記録だけが消える
    await s.purgeWork(id)
    expect(removed).toEqual([id])
    expect(await rules.get(id)).toBeUndefined()
    expect(await rules.get(keep)).toBeDefined()

    // emptyTrash 経由でも消える
    await s.createWork('もう一つ')
    const id2 = s.getSnapshot().work?.id as string
    await rules.save(record(id2))
    await s.trashWork(id2)
    await s.emptyTrash()
    expect(removed).toEqual([id, id2])
    expect(await rules.get(id2)).toBeUndefined()

    // 期限切れ（30日・ここでは trashTtlMs）の自動 purge でも消える
    await s.createWork('期限切れ')
    const id3 = s.getSnapshot().work?.id as string
    await rules.save(record(id3))
    await s.trashWork(id3)
    t = 5000
    await s.init()
    expect(removed).toEqual([id, id2, id3])
    expect(await rules.get(id3)).toBeUndefined()
    expect(await rules.get(keep)).toBeDefined()
  })

  it('emptyTrash はゴミ箱を全件空にする', async () => {
    await store.createWork('A')
    const a = store.getSnapshot().work?.id as string
    await store.createWork('B')
    const b = store.getSnapshot().work?.id as string
    await store.trashWork(a)
    await store.trashWork(b)
    expect(store.getSnapshot().trashList).toHaveLength(2)
    await store.emptyTrash()
    expect(store.getSnapshot().trashList).toEqual([])
  })

  it('init は保持期間を過ぎたゴミ箱項目を自動 purge する', async () => {
    let t = 0
    const s = makeStore({ now: () => t, trashTtlMs: 100 })
    await s.createWork('古い作')
    const id = s.getSnapshot().work?.id as string
    t = 10
    await s.trashWork(id) // trashedAt=10
    expect(s.getSnapshot().trashList.map((x) => x.id)).toEqual([id])
    t = 200 // 10+100 <= 200 → 期限切れ
    await s.init()
    expect(s.getSnapshot().trashList).toEqual([])
  })

  it('trashWork は開いていない作品ならゴミ箱へ移すだけで現在の編集を保つ', async () => {
    await store.createWork('残す作')
    const keepId = store.getSnapshot().work?.id as string
    await store.createWork('消す作') // これが開いている
    await store.trashWork(keepId)
    const s = store.getSnapshot()
    expect(s.workList.find((w) => w.id === keepId)).toBeUndefined()
    expect(s.trashList.map((t) => t.id)).toContain(keepId)
    expect(s.work?.title).toBe('消す作')
  })

  it('deleteEpisode は話を削除し、現在話なら別の話へ切り替える', async () => {
    await store.createWork('作')
    await store.createEpisode('第一話')
    const first = store.getSnapshot().work?.episodes[0]?.id as string
    await store.createEpisode('第二話')
    const second = store.getSnapshot().currentEpisodeId as string
    await store.deleteEpisode(second)
    const s = store.getSnapshot()
    expect(s.work?.episodes).toHaveLength(1)
    expect(s.work?.episodes[0]?.id).toBe(first)
    expect(s.currentEpisodeId).toBe(first)
  })

  it('deleteEpisode は最後の話を消すと現在話なし・draft 空にする', async () => {
    await store.createWork('作')
    await store.createEpisode('唯一の話')
    const only = store.getSnapshot().currentEpisodeId as string
    await store.deleteEpisode(only)
    const s = store.getSnapshot()
    expect(s.work?.episodes).toHaveLength(0)
    expect(s.currentEpisodeId).toBeNull()
    expect(s.draft).toBe('')
  })

  it('deleteEpisode は現在話でない話を消しても現在の編集を保つ', async () => {
    await store.createWork('作')
    await store.createEpisode('第一話')
    const first = store.getSnapshot().work?.episodes[0]?.id as string
    await store.createEpisode('第二話')
    store.setDraft('第二話の下書き')
    await store.deleteEpisode(first)
    const s = store.getSnapshot()
    expect(s.work?.episodes).toHaveLength(1)
    expect(s.currentEpisodeId).toBe('id3')
    expect(s.draft).toBe('第二話の下書き')
  })

  it('renameEpisode は話タイトルを変更して永続化する（本文は不変）', async () => {
    await store.createWork('作')
    await store.createEpisode('旧タイトル')
    const id = store.getSnapshot().currentEpisodeId as string
    store.setDraft('本文はそのまま')
    await store.save()
    await store.renameEpisode(id, '新タイトル')
    const s = store.getSnapshot()
    expect(s.work?.episodes[0]?.title).toBe('新タイトル')
    // 本文・現在話・下書きは保たれる
    expect(s.currentEpisodeId).toBe(id)
    expect(s.draft).toBe('本文はそのまま')
    // 永続化されている（再読込で残る）
    const workId = s.work?.id as string
    await store.openWork(workId)
    expect(store.getSnapshot().work?.episodes[0]?.title).toBe('新タイトル')
  })

  it('createEpisode・renameEpisode は話タイトルを50文字で切り詰める', async () => {
    await store.createWork('作')
    await store.createEpisode('あ'.repeat(60))
    const id = store.getSnapshot().currentEpisodeId as string
    expect(store.getSnapshot().work?.episodes[0]?.title).toBe('あ'.repeat(50))
    await store.renameEpisode(id, `  ${'い'.repeat(70)}  `)
    expect(store.getSnapshot().work?.episodes[0]?.title).toBe('い'.repeat(50))
  })

  it('renameEpisode は前後の空白を除去する', async () => {
    await store.createWork('作')
    await store.createEpisode('話')
    const id = store.getSnapshot().currentEpisodeId as string
    await store.renameEpisode(id, '  整形済み  ')
    expect(store.getSnapshot().work?.episodes[0]?.title).toBe('整形済み')
  })

  it('renameEpisode は空文字を無視する（タイトルを保つ）', async () => {
    await store.createWork('作')
    await store.createEpisode('元の話')
    const id = store.getSnapshot().currentEpisodeId as string
    await store.renameEpisode(id, '   ')
    expect(store.getSnapshot().work?.episodes[0]?.title).toBe('元の話')
  })

  it('renameEpisode は現在話でない話の改名でも現在の編集を保つ', async () => {
    await store.createWork('作')
    await store.createEpisode('第一話')
    const first = store.getSnapshot().work?.episodes[0]?.id as string
    await store.createEpisode('第二話')
    store.setDraft('第二話の下書き')
    await store.renameEpisode(first, '第一話・改')
    const s = store.getSnapshot()
    expect(s.work?.episodes.find((e) => e.id === first)?.title).toBe('第一話・改')
    expect(s.draft).toBe('第二話の下書き')
    expect(s.dirty).toBe(true)
  })

  it('reorderEpisodes は指定 id 順に並べ替えて永続化する（双方向同期）', async () => {
    await store.createWork('作')
    await store.createEpisode('A')
    const a = store.getSnapshot().work?.episodes[0]?.id as string
    await store.createEpisode('B')
    const b = store.getSnapshot().work?.episodes[1]?.id as string
    await store.createEpisode('C')
    const c = store.getSnapshot().work?.episodes[2]?.id as string

    await store.reorderEpisodes([c, a, b])
    expect(store.getSnapshot().work?.episodes.map((e) => e.title)).toEqual(['C', 'A', 'B'])
    // 永続化されている
    const workId = store.getSnapshot().work?.id as string
    await store.openWork(workId)
    expect(store.getSnapshot().work?.episodes.map((e) => e.title)).toEqual(['C', 'A', 'B'])
  })

  it('reorderEpisodes は指定漏れの話を元の相対順で末尾に補完する', async () => {
    await store.createWork('作')
    await store.createEpisode('A')
    const a = store.getSnapshot().work?.episodes[0]?.id as string
    await store.createEpisode('B')
    await store.createEpisode('C')
    // b/c を渡さない → 末尾に元順で残る
    await store.reorderEpisodes([a])
    expect(store.getSnapshot().work?.episodes.map((e) => e.title)).toEqual(['A', 'B', 'C'])
  })

  it('updateWorkMeta は著者・あらすじ・タイトルを更新して永続化する', async () => {
    await store.createWork('旧題')
    const id = store.getSnapshot().work?.id as string
    await store.updateWorkMeta(id, { title: '新題', author: '著者名', description: 'あらすじ' })
    const s = store.getSnapshot()
    expect(s.work?.title).toBe('新題')
    expect(s.work?.author).toBe('著者名')
    expect(s.work?.description).toBe('あらすじ')
    expect(s.workList.find((w) => w.id === id)?.title).toBe('新題')
    expect(s.workList.find((w) => w.id === id)?.author).toBe('著者名')
    // 永続化されている（再読込で残る）
    await store.openWork(id)
    expect(store.getSnapshot().work?.author).toBe('著者名')
  })

  it('updateWorkMeta は開いていない作品も更新できる', async () => {
    await store.createWork('A')
    const aId = store.getSnapshot().work?.id as string
    await store.createWork('B') // 開いているのは B
    await store.updateWorkMeta(aId, { author: 'Aの著者' })
    expect(store.getSnapshot().work?.title).toBe('B')
    expect(store.getSnapshot().workList.find((w) => w.id === aId)?.author).toBe('Aの著者')
  })

  it('updateWorkMeta は表紙(coverImage)を設定・空文字で削除する', async () => {
    await store.createWork('作')
    const id = store.getSnapshot().work?.id as string
    await store.updateWorkMeta(id, { coverImage: 'data:image/jpeg;base64,SGk=' })
    expect(store.getSnapshot().work?.coverImage).toBe('data:image/jpeg;base64,SGk=')
    expect(store.getSnapshot().workList.find((w) => w.id === id)?.coverImage).toBe(
      'data:image/jpeg;base64,SGk=',
    )
    // 空文字で削除（キーが落ちる）。
    await store.updateWorkMeta(id, { coverImage: '' })
    expect(store.getSnapshot().work?.coverImage).toBeUndefined()
    // 永続化（再読込で残る）。
    await store.openWork(id)
    expect(store.getSnapshot().work?.coverImage).toBeUndefined()
  })

  it('updateWorkMeta は coverImage 未指定なら既存の表紙を据え置く', async () => {
    await store.createWork('作')
    const id = store.getSnapshot().work?.id as string
    await store.updateWorkMeta(id, { coverImage: 'data:image/jpeg;base64,SGk=' })
    await store.updateWorkMeta(id, { title: '改題' })
    expect(store.getSnapshot().work?.coverImage).toBe('data:image/jpeg;base64,SGk=')
  })

  describe('辞書 CRUD（glossary を Work へ相乗り）', () => {
    // 現在話の本文から最初の ref inline の name を取り出す（rewriteBody / 未解決化の検証用）
    const firstRefName = (s: EditorStore, epIdx = 0): string | undefined => {
      const ep = s.getSnapshot().work?.episodes[epIdx]
      for (const b of ep?.blocks ?? []) {
        if (b.type !== 'paragraph') continue
        for (const i of b.inlines) if (i.type === 'ref') return i.name
      }
      return undefined
    }

    it('addGlossaryEntry は entry を作成して返し、work.glossary へ積む', async () => {
      await store.createWork('作')
      const entry = await store.addGlossaryEntry({ name: 'アリス' })
      expect(entry.id).toBe('id2') // id1=work
      expect(entry.createdAt).toEqual(expect.any(Number))
      expect(entry.updatedAt).toEqual(expect.any(Number))
      const s = store.getSnapshot()
      expect(s.work?.glossary).toHaveLength(1)
      expect(s.work?.glossary?.[0]?.name).toBe('アリス')
    })

    it('作成と更新が同時に走っても、後から始まった保存が先の変更を消さない（直列化）', async () => {
      await store.createWork('作')
      const akari = await store.addGlossaryEntry({ name: 'アカリ' })
      // サジェストの「カイを新規作成」（保存の await 中）に、blur の確定が割り込む形。
      // 直列化が無いと、update が「カイ追加前の work」を読んで丸ごと保存し、カイが消える。
      const p1 = store.addGlossaryEntry({ name: 'カイ' })
      const p2 = store.updateGlossaryEntry(akari.id, { summary: '灯台守の見習い。' })
      await Promise.all([p1, p2])
      const glossary = store.getSnapshot().work?.glossary ?? []
      expect(glossary.map((g) => g.name).sort()).toEqual(['アカリ', 'カイ'])
      expect(glossary.find((g) => g.id === akari.id)?.summary).toBe('灯台守の見習い。')
    })

    it('addGlossaryEntry は別名・カテゴリ・読み・概要・本文を保持し、永続化される', async () => {
      await store.createWork('作')
      const id = store.getSnapshot().work?.id as string
      await store.addGlossaryEntry({
        name: 'アリス',
        aliases: ['Alice'],
        category: '人物',
        reading: 'ありす',
        summary: '主人公',
        body: '詳細メモ',
      })
      await store.openWork(id) // 再読込で残る
      const g = store.getSnapshot().work?.glossary?.[0]
      expect(g?.aliases).toEqual(['Alice'])
      expect(g?.category).toBe('人物')
      expect(g?.reading).toBe('ありす')
      expect(g?.summary).toBe('主人公')
      expect(g?.body).toBe('詳細メモ')
    })

    it('addGlossaryEntry は work.updatedAt を更新する', async () => {
      const s = makeStore({
        now: (() => {
          let t = 10
          return () => ++t
        })(),
      })
      await s.createWork('作')
      const before = s.getSnapshot().work?.updatedAt as number
      await s.addGlossaryEntry({ name: 'アリス' })
      expect(s.getSnapshot().work?.updatedAt).toBeGreaterThan(before)
    })

    it('addGlossaryEntry は既存 name と完全一致する name を拒否（D-GLOS-UNIQUE）', async () => {
      await store.createWork('作')
      await store.addGlossaryEntry({ name: 'アリス' })
      await expect(store.addGlossaryEntry({ name: 'アリス' })).rejects.toThrow()
      expect(store.getSnapshot().work?.glossary).toHaveLength(1)
    })

    it('addGlossaryEntry は既存の別名と完全一致する name を拒否', async () => {
      await store.createWork('作')
      await store.addGlossaryEntry({ name: 'アリス', aliases: ['アリサ'] })
      await expect(store.addGlossaryEntry({ name: 'アリサ' })).rejects.toThrow()
    })

    it('addGlossaryEntry は作品が開かれていなければ throw', async () => {
      await expect(store.addGlossaryEntry({ name: 'アリス' })).rejects.toThrow()
    })

    it('updateGlossaryEntry は name 以外を更新して永続化（name は不変）', async () => {
      await store.createWork('作')
      const id = store.getSnapshot().work?.id as string
      const entry = await store.addGlossaryEntry({ name: 'アリス' })
      await store.updateGlossaryEntry(entry.id, { summary: '主人公', category: '人物' })
      await store.openWork(id)
      const g = store.getSnapshot().work?.glossary?.[0]
      expect(g?.name).toBe('アリス')
      expect(g?.summary).toBe('主人公')
      expect(g?.category).toBe('人物')
    })

    it('updateGlossaryEntry の dialogPatch は鍵ごとに重ね、null で消し、空になれば record ごと落とす', async () => {
      await store.createWork('作')
      const e = await store.addGlossaryEntry({ name: 'アリス', category: '人物' })
      await store.updateGlossaryEntry(e.id, {
        dialogPatch: { title: { text: '灯台守', public: true }, flaw: { text: '忘れっぽい' } },
        dialogVersion: 1,
      })
      // 別の鍵だけのパッチは他の鍵を巻き込まない（同期や MCP で増えた鍵も残る）
      await store.updateGlossaryEntry(e.id, { dialogPatch: { secret: { text: '正体' } } })
      let g = store.getSnapshot().work?.glossary?.[0]
      expect(g?.dialog).toEqual({
        title: { text: '灯台守', public: true },
        flaw: { text: '忘れっぽい' },
        secret: { text: '正体' },
      })
      expect(g?.dialogVersion).toBe(1)
      await store.updateGlossaryEntry(e.id, {
        dialogPatch: { title: null, flaw: null, secret: null },
      })
      g = store.getSnapshot().work?.glossary?.[0]
      expect(g?.dialog).toBeUndefined()
      expect(g?.dialogVersion).toBeUndefined()
    })

    it('updateGlossaryEntry は summary を書いたら旧・詳細（body）を畳む（D-GLOS-PUBLIC-ONE）', async () => {
      await store.createWork('作')
      const e = await store.addGlossaryEntry({ name: 'アリス', summary: '概要', body: '旧' })
      await store.updateGlossaryEntry(e.id, { reading: 'ありす' })
      expect(store.getSnapshot().work?.glossary?.[0]?.body).toBe('旧') // 触らなければ残る
      await store.updateGlossaryEntry(e.id, { summary: '概要\n\n旧' })
      const g = store.getSnapshot().work?.glossary?.[0]
      expect(g?.summary).toBe('概要\n\n旧')
      expect(g?.body).toBeUndefined()
    })

    it('addGlossaryEntry は空の名前を拒否する', async () => {
      await store.createWork('作')
      await expect(store.addGlossaryEntry({ name: '  ' })).rejects.toThrow(/名前/)
    })

    it('updateGlossaryEntry は別名変更時に他 entry との衝突を拒否', async () => {
      await store.createWork('作')
      await store.addGlossaryEntry({ name: 'アリス' })
      const bob = await store.addGlossaryEntry({ name: 'ボブ' })
      await expect(store.updateGlossaryEntry(bob.id, { aliases: ['アリス'] })).rejects.toThrow()
    })

    it('updateGlossaryEntry は存在しない id では何もしない', async () => {
      await store.createWork('作')
      await store.addGlossaryEntry({ name: 'アリス' })
      await store.updateGlossaryEntry('nope', { summary: 'x' })
      expect(store.getSnapshot().work?.glossary).toHaveLength(1)
    })

    it('サムネ(thumbnail) を作成時に保持し、更新で差し替え・空文字で削除する', async () => {
      await store.createWork('作')
      const entry = await store.addGlossaryEntry({
        name: 'アリス',
        thumbnail: 'data:image/jpeg;base64,SGk=',
      })
      const read = () => store.getSnapshot().work?.glossary?.find((e) => e.id === entry.id)
      expect(read()?.thumbnail).toBe('data:image/jpeg;base64,SGk=')
      await store.updateGlossaryEntry(entry.id, { thumbnail: 'data:image/jpeg;base64,Qm8=' })
      expect(read()?.thumbnail).toBe('data:image/jpeg;base64,Qm8=')
      // 空文字で削除（キーが落ちる）。
      await store.updateGlossaryEntry(entry.id, { thumbnail: '' })
      expect(read()?.thumbnail).toBeUndefined()
    })

    it('addGlossaryEntry は空文字サムネを付与しない（クイック作成・未設定経路）', async () => {
      await store.createWork('作')
      const entry = await store.addGlossaryEntry({ name: 'アリス', thumbnail: '' })
      expect(entry.thumbnail).toBeUndefined()
      expect('thumbnail' in entry).toBe(false)
    })

    it('renameGlossaryEntry は name を変更し旧名を別名へ退避（自動エイリアス）', async () => {
      await store.createWork('作')
      const entry = await store.addGlossaryEntry({ name: 'アリス' })
      await store.renameGlossaryEntry(entry.id, 'アリサ')
      const g = store.getSnapshot().work?.glossary?.find((e) => e.id === entry.id)
      expect(g?.name).toBe('アリサ')
      expect(g?.aliases).toContain('アリス')
    })

    it('renameGlossaryEntry(rewriteBody) は本文 ref と現在話 draft を新名へ同期する', async () => {
      await store.createWork('作')
      await store.createEpisode('話')
      store.setDraft('[[アリス]]が笑う')
      await store.save()
      const entry = await store.addGlossaryEntry({ name: 'アリス' })
      await store.renameGlossaryEntry(entry.id, 'アリサ', { rewriteBody: true })
      // 本文 blocks の ref が新名へ
      expect(firstRefName(store)).toBe('アリサ')
      // draft も同期され、次の save で巻き戻らない
      expect(store.getSnapshot().draft).toBe('[[アリサ]]が笑う')
    })

    it('renameGlossaryEntry は衝突する新名を拒否する', async () => {
      await store.createWork('作')
      await store.addGlossaryEntry({ name: 'ボブ' })
      const alice = await store.addGlossaryEntry({ name: 'アリス' })
      await expect(store.renameGlossaryEntry(alice.id, 'ボブ')).rejects.toThrow()
    })

    it('renameGlossaryEntry は同名（no-op）では別名を増やさない', async () => {
      await store.createWork('作')
      const entry = await store.addGlossaryEntry({ name: 'アリス' })
      await store.renameGlossaryEntry(entry.id, 'アリス')
      const g = store.getSnapshot().work?.glossary?.find((e) => e.id === entry.id)
      expect(g?.aliases).toEqual([])
    })

    it('deleteGlossaryEntry は entry を消すが本文 ref は残す（未解決化）', async () => {
      await store.createWork('作')
      await store.createEpisode('話')
      store.setDraft('[[アリス]]が笑う')
      await store.save()
      const entry = await store.addGlossaryEntry({ name: 'アリス' })
      await store.deleteGlossaryEntry(entry.id)
      const s = store.getSnapshot()
      expect(s.work?.glossary ?? []).toHaveLength(0)
      expect(firstRefName(store)).toBe('アリス') // ref はそのまま残る
    })

    it('deleteGlossaryEntry は存在しない id では何もしない', async () => {
      await store.createWork('作')
      await store.addGlossaryEntry({ name: 'アリス' })
      await store.deleteGlossaryEntry('nope')
      expect(store.getSnapshot().work?.glossary).toHaveLength(1)
    })
  })
})

describe('refreshOpenWork（同期の pull をエディタへ追随させる）', () => {
  const makeShared = () => {
    const kv = new MemoryStore()
    let n = 0
    const store = createEditorStore({
      repo: new WorkRepository(kv),
      snapshotRepo: new SnapshotRepository(kv),
      profileRepo: new ProfileRepository(kv),
      activityRepo: new ActivityRepository(kv),
      genId: () => `id${++n}`,
      now: () => 1000,
      snapshotMinIntervalMs: 0,
      trashTtlMs: Number.MAX_SAFE_INTEGER,
    })
    // 同期サービスは別インスタンスの Repository で同じ KV を書く（pull の再現）。
    return { store, external: new WorkRepository(kv) }
  }

  it('IndexedDB 側の変化（pull 相当）を開いている作品と下書きへ反映する', async () => {
    const { store, external } = makeShared()
    await store.createWork('W')
    const id = store.getSnapshot().work?.id
    if (!id) throw new Error('createWork 失敗')

    await external.saveWork({
      id,
      title: 'W',
      episodes: [
        {
          id: 'e1',
          title: '一話',
          blocks: [
            { id: 'b1', type: 'paragraph', inlines: [{ type: 'text', text: '別端末の本文' }] },
          ],
        },
      ],
      glossary: [{ id: 'g1', name: 'アリス', aliases: [], createdAt: 1, updatedAt: 1 }],
      updatedAt: 9_999,
    })
    await store.refreshOpenWork()

    const s = store.getSnapshot()
    expect(s.work?.glossary?.[0]?.name).toBe('アリス') // 用語集の変更が届く
    expect(s.currentEpisodeId).toBe('e1')
    expect(s.draft).toContain('別端末の本文') // 本文の下書きも組み直される
    expect(s.dirty).toBe(false)
  })

  it('下書きに未保存の編集がある間は触らない（入力を巻き戻さない）', async () => {
    const { store, external } = makeShared()
    await store.createWork('W')
    const id = store.getSnapshot().work?.id
    if (!id) throw new Error('createWork 失敗')
    await store.createEpisode('一話')
    store.setDraft('書きかけの本文')

    await external.saveWork({ id, title: '別端末の改題', episodes: [], updatedAt: 9_999 })
    await store.refreshOpenWork()

    const s = store.getSnapshot()
    expect(s.draft).toBe('書きかけの本文') // 入力は無事
    expect(s.work?.title).toBe('W') // dirty 中は追随しない（自動保存後の次回 pull に任せる）
  })

  it('内容が変わっていなければ何もしない', async () => {
    const { store } = makeShared()
    await store.createWork('W')
    const before = store.getSnapshot().work
    await store.refreshOpenWork()
    expect(store.getSnapshot().work).toBe(before) // 参照も変わらない＝無駄な再描画なし
  })
})

it('形式変更を保存し、小説に戻すとキーを消す（他欄は据え置き）', async () => {
  const store = makeStore()
  await store.createWork('題')
  const id = store.getSnapshot().work?.id ?? ''
  await store.updateWorkMeta(id, {
    author: '著者',
    description: '概要',
    coverImage: 'data:image/jpeg;base64,AA',
  })
  await store.updateWorkMeta(id, { format: 'script' })
  expect(store.getSnapshot().work).toMatchObject({
    title: '題',
    author: '著者',
    description: '概要',
    coverImage: 'data:image/jpeg;base64,AA',
    format: 'script',
  })
  expect(store.getSnapshot().workList[0]?.format).toBe('script')
  await store.updateWorkMeta(id, { title: '新題' })
  expect(store.getSnapshot().work?.format).toBe('script')
  await store.updateWorkMeta(id, { format: 'novel' })
  expect(store.getSnapshot().work).not.toHaveProperty('format')
  await store.openWork(id)
  expect(store.getSnapshot().work).not.toHaveProperty('format')
  expect(store.getSnapshot().work?.author).toBe('著者')
})

it('subscribePersist は永続化を伴う変更だけで発火し、下書き入力や再読込では発火しない', async () => {
  const store = makeStore()
  const persisted = vi.fn()
  const unsub = store.subscribePersist?.(persisted)

  await store.init()
  expect(persisted).not.toHaveBeenCalled()

  await store.createWork('テスト作品')
  expect(persisted).toHaveBeenCalledTimes(1)
  const id = store.getSnapshot().work?.id ?? ''

  await store.createEpisode('第一話')
  expect(persisted).toHaveBeenCalledTimes(2)
  const epId = store.getSnapshot().currentEpisodeId ?? ''

  // 未保存の下書き入力・画面切替・再読込では発火しない
  persisted.mockClear()
  store.setDraft('入力中の本文')
  await store.openWork(id)
  store.openEpisode(epId)
  await store.init()
  await store.refreshOpenWork()
  expect(persisted).not.toHaveBeenCalled()

  // 本文を変えて save すると発火する
  store.setDraft('保存する本文')
  await store.save()
  expect(persisted).toHaveBeenCalledTimes(1)

  // 内容が変わっていない save は発火しない
  persisted.mockClear()
  await store.save()
  expect(persisted).not.toHaveBeenCalled()

  unsub?.()
})

it('15分の境界で変更を記録し、手動保存・名前・復元前の退避を独立して保持する', async () => {
  let t = 1000
  const store = makeStore({ now: () => t, snapshotMinIntervalMs: 900000 })
  await store.createWork('原稿')
  await store.createEpisode('雨')
  const id = store.getSnapshot().currentEpisodeId as string
  store.setDraft('最初の朝')
  await store.saveVersion(id, '最初の朝')
  const manual = store.getSnapshot().snapshots.find((s) => s.origin === 'manual')
  if (!manual) throw new Error('保存版なし')
  await store.renameVersion(manual.id, '初稿')
  t += 899999
  store.setDraft('次の朝')
  await store.save()
  expect(store.getSnapshot().snapshots).toHaveLength(2)
  t++
  await store.checkpoint()
  expect(store.getSnapshot().snapshots).toHaveLength(3)
  t += 900000
  await store.checkpoint()
  expect(store.getSnapshot().snapshots).toHaveLength(3)
  store.setDraft('まだ保存していない朝')
  await store.restoreWithBackup(manual.id)
  expect(store.getSnapshot().draft).toBe('最初の朝')
  expect(store.getSnapshot().snapshots.find((s) => s.id === manual.id)?.name).toBe('初稿')
  const backup = store.getSnapshot().snapshots.find((s) => s.origin === 'safety')
  expect(JSON.stringify(backup)).toContain('まだ保存していない朝')
})

it('save は他作品を全件再読込せず、開いている作品の workList 要約だけをインメモリ更新する', async () => {
  let n = 0
  let clock = 100
  const kv = new MemoryStore()
  const repo = new WorkRepository(kv)
  const store = createEditorStore({
    repo,
    snapshotRepo: new SnapshotRepository(kv),
    profileRepo: new ProfileRepository(kv),
    activityRepo: new ActivityRepository(kv),
    genId: () => `id${++n}`,
    now: () => ++clock,
    snapshotMinIntervalMs: 900_000,
    trashTtlMs: Number.MAX_SAFE_INTEGER,
  })
  await store.createWork('古い作')
  await store.createWork('新しい作')
  const olderWork = store.getSnapshot().workList[1]
  if (!olderWork) throw new Error('workList に古い作がありません')
  await store.openWork(olderWork.id)
  await store.createEpisode('第一話')

  const listSpy = vi.spyOn(repo, 'listWorks')
  store.setDraft('あいうえお')
  await store.save()

  expect(listSpy).not.toHaveBeenCalled()
  const list = store.getSnapshot().workList
  expect(list[0]?.title).toBe('古い作')
  expect(list[0]?.charCount).toBe(5)
  expect(list[1]?.title).toBe('新しい作')
})
