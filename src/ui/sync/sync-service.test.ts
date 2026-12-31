// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { blocksToNotation } from '@/core/exporter/blocksToNotation'
import type { Staging } from '@/core/game'
import type { IdeaNote } from '@/core/idea'
import { parseEpisodeBody } from '@/core/parser/parseNotation'
import type { Plot } from '@/core/plot'
import { ProfileRepository } from '@/core/profile'
import type { ProofreadRecord } from '@/core/proofread/decisions'
import type { NameDismissals } from '@/core/proofread/name-dismissals'
import type { ProofreadRules } from '@/core/proofread/work-rules'
import { type Work, WorkSchema } from '@/core/schema'
import { SnapshotRepository } from '@/core/snapshot/snapshotRepository'
import { ActivityRepository } from '@/core/storage/activityRepository'
import { IdeaRepository } from '@/core/storage/ideaRepository'
import { MemoryStore } from '@/core/storage/memoryStore'
import { NameDismissalRepository } from '@/core/storage/nameDismissalRepository'
import { PlotRepository } from '@/core/storage/plotRepository'
import { ProofreadRepository } from '@/core/storage/proofreadRepository'
import { ProofreadRulesRepository } from '@/core/storage/proofreadRulesRepository'
import { StagingRepository } from '@/core/storage/stagingRepository'
import { StructureRepository } from '@/core/storage/structureRepository'
import { withWorkMutationLock } from '@/core/storage/workMutationLock'
import { WorkRepository } from '@/core/storage/workRepository'
import type { Structure } from '@/core/structure'
import type { ActivityDay } from '@/core/sync/activityMerge'
import { canonicalWorkJson, sha256Hex } from '@/core/sync/hash'
import { SyncBaseRepository } from '@/core/sync/syncBaseRepository'
import type { SyncLostEntry } from '@/core/sync/syncLostRepository'
import type { RemoteWorkMeta } from '@/core/sync/types'
import { createSyncService, type ReconcileSummary, type SyncDeps } from './sync-service'

/**
 * reconcile ループの結合テスト。サーバは仕様（CAS・LWW・トゥームストーン）どおりの
 * in-memory フェイクで再現し、「1 端末のローカル状態＋フェイクサーバ」で往復を検証する。
 */

function firstReview(summary: ReconcileSummary | null | undefined) {
  const review = summary?.reviews?.[0]
  if (!review) throw new Error('確認待ちの作品がありません')
  return review
}

const mkWork = (id: string, title: string, updatedAt: number): Work => ({
  id,
  title,
  episodes: [],
  updatedAt,
})

const mkStructure = (id: string, workId: string, updatedAt: number, title = ''): Structure => ({
  id,
  workId,
  kind: 'outline',
  title,
  nodes: [],
  edges: [],
  updatedAt,
})

const mkIdea = (id: string, text: string, updatedAt: number): IdeaNote => ({
  id,
  text,
  createdAt: 1,
  updatedAt,
})

interface RemoteRow {
  workId: string
  updatedAt: number
  trashedAt: number
  deleted: 0 | 1
  docHash: string
  json: string
}

/** 仕様 §A の CAS/LWW を備えた in-memory サーバ。onManifest で「同期中の他端末の書き込み」を差し込める。 */
function makeFakeRemote(hooks: { onManifest?: () => void | Promise<void> } = {}) {
  const rows = new Map<string, RemoteRow>()
  // /api/sync/version 相当：サーバへの書き込みごとに進む世代。
  let version = 0
  const metaOf = (r: RemoteRow): RemoteWorkMeta => ({
    workId: r.workId,
    updatedAt: r.updatedAt,
    trashedAt: r.trashedAt,
    deleted: r.deleted,
    docHash: r.docHash,
    docSize: r.json.length,
    syncedAt: 0,
  })
  const seed = async (work: Work, over: Partial<RemoteRow> = {}) => {
    version++
    const json = canonicalWorkJson(work)
    rows.set(work.id, {
      workId: work.id,
      updatedAt: work.updatedAt ?? 0,
      trashedAt: 0,
      deleted: 0,
      docHash: await sha256Hex(json),
      json,
      ...over,
    })
  }
  // 構造・ネタ帳（プレフィックス付き id）用の汎用シード。json はテスト側で直列化して渡す。
  const seedItem = async (syncId: string, json: string, updatedAt: number) => {
    version++
    rows.set(syncId, {
      workId: syncId,
      updatedAt,
      trashedAt: 0,
      deleted: 0,
      docHash: await sha256Hex(json),
      json,
    })
  }
  const api: Pick<SyncDeps, 'manifest' | 'getWork' | 'putWork' | 'patchWork' | 'deleteWork'> = {
    async manifest() {
      // hook は「manifest を返した後に他端末が書き込んだ」を再現するため、返却内容を確定させてから呼ぶ。
      const result = [...rows.values()].map(metaOf)
      await hooks.onManifest?.()
      return result
    },
    async getWork(workId) {
      const r = rows.get(workId)
      if (!r || r.deleted === 1) return null
      return { json: r.json, updatedAt: r.updatedAt, trashedAt: r.trashedAt, docHash: r.docHash }
    },
    async putWork(workId, plaintext, opts) {
      const row = rows.get(workId)
      if (!row) {
        if (opts.baseHash !== '') {
          const empty: RemoteRow = {
            workId,
            updatedAt: 0,
            trashedAt: 0,
            deleted: 0,
            docHash: '',
            json: '',
          }
          return { ok: false, conflict: metaOf(empty) }
        }
      } else if (row.deleted === 1) {
        if (!(opts.updatedAt > row.updatedAt)) return { ok: false, conflict: metaOf(row) }
      } else if (opts.baseHash !== row.docHash) {
        return { ok: false, conflict: metaOf(row) }
      }
      version++
      const docHash = await sha256Hex(plaintext)
      rows.set(workId, {
        workId,
        updatedAt: opts.updatedAt,
        trashedAt: opts.trashedAt,
        deleted: 0,
        docHash,
        json: plaintext,
      })
      return { ok: true, docHash, syncedAt: 0 }
    },
    async patchWork(workId, body) {
      const row = rows.get(workId)
      if (!row || row.deleted === 1) return null
      if (body.updatedAt < row.updatedAt) return { ok: false, conflict: metaOf(row) }
      version++
      rows.set(workId, { ...row, trashedAt: body.trashedAt, updatedAt: body.updatedAt })
      return { ok: true }
    },
    async deleteWork(workId, at) {
      const row = rows.get(workId)
      if (!row || row.deleted === 1) return true
      if (at < row.updatedAt) return false // 古い purge は 409（編集勝ち）＝クライアントには false
      version++
      rows.set(workId, { ...row, deleted: 1, json: '', updatedAt: at })
      return true
    },
  }
  return { rows, seed, seedItem, api, getVersion: () => version }
}

function makeEnv(
  remote = makeFakeRemote(),
  opts: {
    getOpenWork?: () => { id: string; dirty: boolean } | null
    /** 既定 null（オフライン相当）＝activity 同期はスキップされ、既存テストに影響しない。 */
    postActivity?: (days: ActivityDay[]) => Promise<ActivityDay[] | null>
    /** /api/sync/version の activity 世代（既定 0 固定）。送信スキップ解除の検証用。 */
    getActivityVersion?: () => number
    /** 全置換との排他（sync-gate）の擬似。既定は「世代不変・保留なし」＝従来どおり。 */
    epoch?: () => number
    suspended?: () => boolean
  } = {},
) {
  const store = new MemoryStore()
  const repo = new WorkRepository(store)
  const snapshotRepo = new SnapshotRepository(store)
  const structures = new StructureRepository(store)
  const ideas = new IdeaRepository(store)
  const profile = new ProfileRepository(store)
  const plots = new PlotRepository(store)
  const stagings = new StagingRepository(store)
  const proofreads = new ProofreadRepository(store)
  const proofreadNames = new NameDismissalRepository(store)
  const proofreadRules = new ProofreadRulesRepository(store)
  const activityRepo = new ActivityRepository(store)
  const bases = new SyncBaseRepository(store)
  const lost = new Map<string, SyncLostEntry>()
  let id = 0
  // remote.api は委譲で包む（テストが後から remote.api.* を差し替えられるように）。
  const service = createSyncService({
    repo,
    snapshotRepo,
    structures,
    ideas,
    profile,
    plots,
    stagings,
    proofreads,
    proofreadNames,
    proofreadRules,
    bases,
    saveLost: async (entry) => {
      lost.set(entry.syncId, entry)
    },
    epoch: opts.epoch,
    suspended: opts.suspended,
    postActivity: opts.postActivity ?? (async () => null),
    listActivity: () => activityRepo.list(),
    replaceActivity: (days) => activityRepo.replaceAll(days),
    manifest: () => remote.api.manifest(),
    getWork: (id) => remote.api.getWork(id),
    putWork: (id, body, o) => remote.api.putWork(id, body, o),
    patchWork: (id, body) => remote.api.patchWork(id, body),
    deleteWork: (id, at) => remote.api.deleteWork(id, at),
    getVersion: async () => ({
      works: remote.getVersion(),
      activity: opts.getActivityVersion?.() ?? 0,
    }),
    now: () => 1_000_000,
    genId: () => `snap-${++id}`,
    getOpenWork: opts.getOpenWork,
  })
  return {
    store,
    repo,
    snapshotRepo,
    structures,
    ideas,
    profile,
    plots,
    stagings,
    proofreads,
    proofreadNames,
    proofreadRules,
    activityRepo,
    bases,
    lost,
    remote,
    service,
  }
}

describe('sync-service reconcile', () => {
  it('新規ローカル作品を push し base を記録する', async () => {
    const { repo, bases, remote, service } = makeEnv()
    await repo.saveWork(mkWork('w1', '新作', 100))
    const summary = await service.reconcile()
    expect(summary?.pushed).toBe(1)
    expect(remote.rows.get('w1')?.deleted).toBe(0)
    expect((await bases.get('w1'))?.baseHash).toBe(remote.rows.get('w1')?.docHash)
  })

  it('他端末の新規作品を pull してローカルへ反映する', async () => {
    const remote = makeFakeRemote()
    await remote.seed(mkWork('w2', '別端末の作品', 200))
    const { repo, service } = makeEnv(remote)
    const summary = await service.reconcile()
    expect(summary?.pulled).toBe(1)
    expect(summary?.changedLocal).toBe(true)
    expect((await repo.getWork('w2'))?.title).toBe('別端末の作品')
  })

  it('双方 clean なら何もしない（2 回目の reconcile が no-op）', async () => {
    const { repo, service } = makeEnv()
    await repo.saveWork(mkWork('w1', '安定', 100))
    await service.reconcile()
    const second = await service.reconcile()
    expect(second).toEqual({ pushed: 0, pulled: 0, conflicts: [], changedLocal: false })
  })

  it('競合は時刻で上書きせず、選択後に端末版を退避してクラウド版を使う', async () => {
    const { repo, snapshotRepo, remote, service } = makeEnv()
    await repo.saveWork(mkWork('w1', 'v1', 100))
    await service.reconcile() // base 確立
    await repo.saveWork(mkWork('w1', 'ローカル編集', 150))
    await remote.seed(mkWork('w1', 'リモート編集', 300)) // 別端末が先に push した体
    const summary = await service.reconcile()
    expect(summary?.reviews).toHaveLength(1)
    expect((await repo.getWork('w1'))?.title).toBe('ローカル編集')
    const result = await service.resolveConflict?.(firstReview(summary), 'cloud')
    expect(result?.conflicts).toEqual([{ workId: 'w1', winner: 'remote' }])
    expect((await repo.getWork('w1'))?.title).toBe('リモート編集')
    // 敗者（ローカル編集版）が履歴に退避されている
    const snaps = await snapshotRepo.list('w1')
    expect(snaps.some((s) => s.work.title === 'ローカル編集')).toBe(true)
  })

  it('端末版の採用を選ぶまで新しい端末版も送らない', async () => {
    const { repo, remote, service } = makeEnv()
    await repo.saveWork(mkWork('w1', 'v1', 100))
    await service.reconcile()
    await remote.seed(mkWork('w1', 'リモート編集', 200))
    await repo.saveWork(mkWork('w1', 'ローカル編集（新しい）', 300))
    const summary = await service.reconcile()
    expect(remote.rows.get('w1')?.json).toContain('リモート編集')
    const result = await service.resolveConflict?.(firstReview(summary), 'local')
    expect(result?.conflicts).toEqual([{ workId: 'w1', winner: 'local' }])
    expect(remote.rows.get('w1')?.json).toContain('ローカル編集（新しい）')
  })

  it('リモートのゴミ箱状態をローカルへ伝播する（共有ゴミ箱・復活しない）', async () => {
    const { repo, remote, service } = makeEnv()
    await repo.saveWork(mkWork('w1', '捨てられる', 100))
    await service.reconcile()
    // 別端末がゴミ箱へ（updated_at が前進）
    const row = remote.rows.get('w1')
    if (!row) throw new Error('seed 失敗')
    remote.rows.set('w1', { ...row, trashedAt: 500, updatedAt: 500 })
    const summary = await service.reconcile()
    expect(summary?.changedLocal).toBe(true)
    expect(await repo.getWork('w1')).toBeUndefined()
    expect((await repo.listTrash()).map((t) => t.id)).toEqual(['w1'])
  })

  it('ローカルの purge（base 残留・実体なし）をリモートへ伝播しトゥームストーン化する', async () => {
    const { repo, remote, service } = makeEnv()
    await repo.saveWork(mkWork('w1', '完全削除される', 100))
    await service.reconcile()
    await repo.trashWork('w1', 200)
    await repo.purgeTrashedWork('w1')
    await service.reconcile()
    expect(remote.rows.get('w1')?.deleted).toBe(1)
  })

  it('リモートのトゥームストーンでローカルを purge する（退避の一覧へ内容を残してから）', async () => {
    const { repo, lost, remote, service } = makeEnv()
    await repo.saveWork(mkWork('w1', '別端末で完全削除', 100))
    await service.reconcile()
    const row = remote.rows.get('w1')
    if (!row) throw new Error('seed 失敗')
    remote.rows.set('w1', { ...row, deleted: 1, json: '', updatedAt: 900 })
    await service.reconcile()
    expect(await repo.getWork('w1')).toBeUndefined()
    // 作品ごと消えると履歴を開く画面が無くなるので、退避の一覧に内容ごと残す。
    expect(lost.get('w1')?.json).toContain('別端末で完全削除')
  })

  it('purge の伝播に失敗したら base を温存し、消した作品を pull で復活させない', async () => {
    const remote = makeFakeRemote()
    const { repo, bases, service } = makeEnv(remote)
    await repo.saveWork(mkWork('w1', '消される', 100))
    await service.reconcile()
    await repo.trashWork('w1', 200)
    await repo.purgeTrashedWork('w1')

    // DELETE がオフライン等で失敗する状況。base を消してしまうと次の reconcile が
    // 「他端末の新規」と誤認して pull し、消した作品が復活する（旧設計の失敗）。
    const origDelete = remote.api.deleteWork
    remote.api.deleteWork = async () => false
    await service.reconcile()
    expect(await bases.get('w1')).toBeDefined() // base 温存
    expect(await repo.getWork('w1')).toBeUndefined() // 復活していない
    expect(remote.rows.get('w1')?.deleted).toBe(0) // まだ伝播できていない

    // 回復後の reconcile で purge が伝播し、base も掃除される
    remote.api.deleteWork = origDelete
    await service.reconcile()
    expect(remote.rows.get('w1')?.deleted).toBe(1)
    expect(await bases.get('w1')).toBeUndefined()
  })

  it('purge 後にリモートが前進していたら purge せず取り戻す（削除 vs 編集は編集勝ち）', async () => {
    const remote = makeFakeRemote()
    const { repo, service } = makeEnv(remote)
    await repo.saveWork(mkWork('w1', '消される', 100))
    await service.reconcile()
    await repo.trashWork('w1', 200)
    await repo.purgeTrashedWork('w1')
    await remote.seed(mkWork('w1', '別端末が編集継続', 2_000_000)) // その後の編集

    const summary = await service.reconcile()
    expect(summary?.pulled).toBe(1)
    expect((await repo.getWork('w1'))?.title).toBe('別端末が編集継続')
    expect(remote.rows.get('w1')?.deleted).toBe(0)
  })

  it('開いている作品への pull は「下書きが未保存（dirty）」の間だけ見送る', async () => {
    const remote = makeFakeRemote()
    let dirty = true
    const { repo, service } = makeEnv(remote, { getOpenWork: () => ({ id: 'w1', dirty }) })
    await repo.saveWork(mkWork('w1', 'v1', 100))
    await service.reconcile()
    await remote.seed(mkWork('w1', 'リモート編集', 300))

    const during = await service.reconcile() // 入力中（未保存）は上書きしない
    expect(during?.pulled).toBe(0)
    expect((await repo.getWork('w1'))?.title).toBe('v1')

    dirty = false // 自動保存が確定した（開いたままで良い）
    const after = await service.reconcile()
    expect(after?.pulled).toBe(1)
    expect((await repo.getWork('w1'))?.title).toBe('リモート編集') // 用語集・本文が開いたまま届く
  })

  it('pull のネットワーク往復中にローカルが編集されたら上書きせず、再計画で競合として扱う', async () => {
    const remote = makeFakeRemote()
    const { repo, snapshotRepo, service } = makeEnv(remote)
    await repo.saveWork(mkWork('w1', 'v1', 100))
    await service.reconcile()
    await remote.seed(mkWork('w1', 'リモート編集', 2_000_000))

    // getWork（pull のダウンロード）中にユーザーが編集した状況を再現する
    const origGet = remote.api.getWork
    let raced = false
    remote.api.getWork = async (id) => {
      if (!raced) {
        raced = true
        await repo.saveWork(mkWork('w1', '往復中の編集', 1_500_000))
      }
      return origGet(id)
    }

    const summary = await service.reconcile()
    expect(summary?.reviews?.[0]?.local.title).toBe('往復中の編集')
    expect((await repo.getWork('w1'))?.title).toBe('往復中の編集')
    expect(await snapshotRepo.list('w1')).toHaveLength(0)
  })

  it('pull の取得中に未保存編集が始まったら適用しない', async () => {
    const remote = makeFakeRemote()
    let dirty = false
    const { repo, service } = makeEnv(remote, { getOpenWork: () => ({ id: 'w1', dirty }) })
    await repo.saveWork(mkWork('w1', 'v1', 100))
    await service.reconcile()
    await remote.seed(mkWork('w1', 'リモート編集', 300))
    const get = remote.api.getWork
    remote.api.getWork = async (id) => {
      dirty = true
      return get(id)
    }
    const summary = await service.reconcile()
    expect(summary?.pulled).toBe(0)
    expect((await repo.getWork('w1'))?.title).toBe('v1')
  })

  it('置換のロック待ち後に内容を再検証し、古い pull で巻き戻さない', async () => {
    const remote = makeFakeRemote()
    const { repo, service } = makeEnv(remote)
    await repo.saveWork(mkWork('w1', 'v1', 100))
    await service.reconcile()
    await remote.seed(mkWork('w1', 'リモート編集', 2_000_000))
    let release!: () => void
    let entered!: () => void
    let downloaded!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const ready = new Promise<void>((resolve) => {
      entered = resolve
    })
    const fetched = new Promise<void>((resolve) => {
      downloaded = resolve
    })
    const replacing = withWorkMutationLock('w1', async () => {
      entered()
      await gate
      await repo.saveWork(mkWork('w1', '置換後', 3_000_000))
    })
    await ready
    const get = remote.api.getWork
    remote.api.getWork = async (id) => {
      const result = await get(id)
      downloaded()
      return result
    }
    const syncing = service.reconcile()
    await fetched
    release()
    await replacing
    expect((await syncing)?.reviews).toHaveLength(1)
    expect((await repo.getWork('w1'))?.title).toBe('置換後')
    expect(remote.rows.get('w1')?.json).toContain('リモート編集')
  })

  it.each([
    'trash',
    'purge',
  ] as const)('%s はロック内でも開いている作品を再確認する', async (operation) => {
    const remote = makeFakeRemote()
    let checking = false
    let checks = 0
    const { repo, service } = makeEnv(remote, {
      getOpenWork: () => {
        if (!checking) return null
        checks++
        return checks >= 2 ? { id: 'w1', dirty: false } : null
      },
    })
    await repo.saveWork(mkWork('w1', 'v1', 100))
    await service.reconcile()
    await remote.seed(
      mkWork('w1', 'v1', 100),
      operation === 'trash' ? { trashedAt: 300 } : { deleted: 1, updatedAt: 300 },
    )
    checking = true
    const summary = await service.reconcile()
    expect(checks).toBeGreaterThanOrEqual(2)
    expect(summary?.changedLocal).toBe(false)
    expect((await repo.getWork('w1'))?.title).toBe('v1')
  })

  it('subscribeSummary は追走を含む全実行の結果を届ける', async () => {
    const remote = makeFakeRemote()
    await remote.seed(mkWork('w2', '別端末の作品', 200))
    const { service } = makeEnv(remote)
    const seen: number[] = []
    service.subscribeSummary((s) => seen.push(s.pulled))
    await service.reconcile()
    expect(seen).toEqual([1])
  })

  it('CAS 409（同期中に他端末が push）は manifest を取り直して確認を待つ', async () => {
    let raced = false
    const remote = makeFakeRemote({
      onManifest: async () => {
        // manifest 返却直後に別端末の編集が入る＝この端末の push は CAS 不一致で 409 になる
        if (raced) return
        const row = remote.rows.get('w1')
        if (row) {
          raced = true
          await remote.seed(mkWork('w1', '他端末が先に編集', 500))
        }
      },
    })
    const { repo, service } = makeEnv(remote)
    await repo.saveWork(mkWork('w1', 'v1', 100))
    await service.reconcile()
    await repo.saveWork(mkWork('w1', 'この端末の編集', 200))
    const summary = await service.reconcile()
    expect(summary?.reviews?.[0]?.cloud.title).toBe('他端末が先に編集')
    expect((await repo.getWork('w1'))?.title).toBe('この端末の編集')
  })
})

describe('構造・ネタ帳の同期（D-SYNC2-ITEMS・プレフィックス付き id）', () => {
  it('ローカルの構造・ネタ帳を push し、プレフィックス付き id でリモートに載る', async () => {
    const { structures, ideas, bases, remote, service } = makeEnv()
    await structures.put(mkStructure('s1', 'w1', 100, 'プロット'))
    await ideas.put(mkIdea('n1', '雨の日の出会い', 100))
    const summary = await service.reconcile()
    expect(summary?.pushed).toBe(2)
    expect(remote.rows.get('structure:s1')?.json).toContain('プロット')
    expect(remote.rows.get('idea:n1')?.json).toContain('雨の日の出会い')
    expect(await bases.get('structure:s1')).toBeDefined()
    expect(await bases.get('idea:n1')).toBeDefined()
  })

  it('他端末の構造を pull し、updatedAt を刻印せずそのまま保存する', async () => {
    const remote = makeFakeRemote()
    const incoming = mkStructure('s2', 'w9', 777, '相関図メモ')
    await remote.seedItem('structure:s2', JSON.stringify(incoming), 777)
    const { structures, service } = makeEnv(remote)
    const summary = await service.reconcile()
    expect(summary?.pulled).toBe(1)
    const got = await structures.get('s2')
    expect(got?.title).toBe('相関図メモ')
    expect(got?.updatedAt).toBe(777) // put（素通し）＝時計が進まない
  })

  it('構造の競合はリモートが新しければ synclost へ退避してから採用する', async () => {
    const { structures, lost, remote, service } = makeEnv()
    await structures.put(mkStructure('s1', 'w1', 100, 'v1'))
    await service.reconcile()
    await structures.put(mkStructure('s1', 'w1', 150, 'ローカル編集'))
    await remote.seedItem(
      'structure:s1',
      JSON.stringify(mkStructure('s1', 'w1', 300, 'リモート編集')),
      300,
    )
    const summary = await service.reconcile()
    expect(summary?.conflicts).toEqual([{ workId: 'structure:s1', winner: 'remote' }])
    expect((await structures.get('s1'))?.title).toBe('リモート編集')
    expect(lost.get('structure:s1')?.json).toContain('ローカル編集')
  })

  it('リモートのトゥームストーンで構造・ネタ帳を削除する（synclost へ退避してから）', async () => {
    const { structures, ideas, lost, remote, service } = makeEnv()
    await structures.put(mkStructure('s1', 'w1', 100, '消える構造'))
    await ideas.put(mkIdea('n1', '消えるネタ', 100))
    await service.reconcile()
    for (const id of ['structure:s1', 'idea:n1']) {
      const row = remote.rows.get(id)
      if (!row) throw new Error('seed 失敗')
      remote.rows.set(id, { ...row, deleted: 1, json: '', updatedAt: 900 })
    }
    await service.reconcile()
    expect(await structures.get('s1')).toBeUndefined()
    expect(await ideas.get('n1')).toBeUndefined()
    expect(lost.get('structure:s1')?.json).toContain('消える構造')
    expect(lost.get('idea:n1')?.json).toContain('消えるネタ')
  })

  it('開いている作品に紐づく構造でも pull は適用する（構造ビューは自前 state 表示で衝突しない）', async () => {
    const remote = makeFakeRemote()
    const { structures, service } = makeEnv(remote, {
      getOpenWork: () => ({ id: 'w1', dirty: true }),
    })
    await structures.put(mkStructure('s1', 'w1', 100, 'v1'))
    await service.reconcile()
    await remote.seedItem(
      'structure:s1',
      JSON.stringify(mkStructure('s1', 'w1', 300, 'リモート編集')),
      300,
    )
    const summary = await service.reconcile()
    expect(summary?.pulled).toBe(1)
    expect((await structures.get('s1'))?.title).toBe('リモート編集')
  })

  it('ローカルで削除した構造は purge がリモートへ伝播する', async () => {
    const { structures, remote, service } = makeEnv()
    await structures.put(mkStructure('s1', 'w1', 100))
    await service.reconcile()
    await structures.remove('s1')
    await service.reconcile()
    expect(remote.rows.get('structure:s1')?.deleted).toBe(1)
  })
})

const mkPlot = (id: string, workId: string, updatedAt: number, title = '本編プロット'): Plot => ({
  id,
  workId,
  title,
  sections: [],
  beats: [],
  lines: [],
  foreshadows: [],
  secrets: [],
  world: [],
  updatedAt,
})

describe('プロットの同期（plot:<id>・D-SYNC2-ITEMS の第4種目）', () => {
  it('ローカルのプロットを push し、プレフィックス付き id でリモートに載る', async () => {
    const { plots, bases, remote, service } = makeEnv()
    await plots.put(mkPlot('p1', 'w1', 100))
    const summary = await service.reconcile()
    expect(summary?.pushed).toBe(1)
    expect(remote.rows.get('plot:p1')?.json).toContain('本編プロット')
    expect(await bases.get('plot:p1')).toBeDefined()
  })

  it('他端末のプロットを pull し、updatedAt を刻印せずそのまま保存する', async () => {
    const remote = makeFakeRemote()
    await remote.seedItem('plot:p2', JSON.stringify(mkPlot('p2', 'w9', 777, '改稿第2案')), 777)
    const { plots, service } = makeEnv(remote)
    const summary = await service.reconcile()
    expect(summary?.pulled).toBe(1)
    const got = await plots.get('p2')
    expect(got?.title).toBe('改稿第2案')
    expect(got?.updatedAt).toBe(777) // put（素通し）＝時計が進まない
  })

  it('競合はリモートが新しければ synclost へ退避してから採用する', async () => {
    const { plots, lost, remote, service } = makeEnv()
    await plots.put(mkPlot('p1', 'w1', 100, 'v1'))
    await service.reconcile()
    await plots.put(mkPlot('p1', 'w1', 150, 'ローカル編集'))
    await remote.seedItem('plot:p1', JSON.stringify(mkPlot('p1', 'w1', 300, 'リモート編集')), 300)
    const summary = await service.reconcile()
    expect(summary?.conflicts).toEqual([{ workId: 'plot:p1', winner: 'remote' }])
    expect((await plots.get('p1'))?.title).toBe('リモート編集')
    expect(lost.get('plot:p1')?.json).toContain('ローカル編集')
  })

  it('削除は両方向へ伝播する（リモート tombstone→synclost 退避つき削除／ローカル削除→purge）', async () => {
    const { plots, lost, remote, service } = makeEnv()
    await plots.put(mkPlot('p1', 'w1', 100, '消えるプロット'))
    await plots.put(mkPlot('p2', 'w1', 100))
    await service.reconcile()
    const row = remote.rows.get('plot:p1')
    if (!row) throw new Error('seed 失敗')
    remote.rows.set('plot:p1', { ...row, deleted: 1, json: '', updatedAt: 900 })
    await plots.remove('p2')
    await service.reconcile()
    expect(await plots.get('p1')).toBeUndefined()
    expect(lost.get('plot:p1')?.json).toContain('消えるプロット')
    expect(remote.rows.get('plot:p2')?.deleted).toBe(1)
  })
})

const mkStaging = (
  workId: string,
  episodeId: string,
  updatedAt: number,
  speaker = '灯',
): Staging => ({
  workId,
  episodeId,
  cues: [{ blockId: 'b1', speaker }],
  updatedAt,
})

describe('演出譜の同期（staging:<workId>:<episodeId>・D-SYNC2-ITEMS の第5種目）', () => {
  it('ローカルの演出譜を push し、決定的 id でリモートに載る', async () => {
    const { stagings, bases, remote, service } = makeEnv()
    await stagings.put(mkStaging('w1', 'e1', 100))
    const summary = await service.reconcile()
    expect(summary?.pushed).toBe(1)
    expect(remote.rows.get('staging:w1:e1')?.json).toContain('灯')
    expect(await bases.get('staging:w1:e1')).toBeDefined()
  })

  it('他端末の演出譜を pull し、updatedAt を刻印せずそのまま保存する', async () => {
    const remote = makeFakeRemote()
    await remote.seedItem('staging:w9:e2', JSON.stringify(mkStaging('w9', 'e2', 777, '暁')), 777)
    const { stagings, service } = makeEnv(remote)
    const summary = await service.reconcile()
    expect(summary?.pulled).toBe(1)
    const got = await stagings.get('w9', 'e2')
    expect(got?.cues[0]?.speaker).toBe('暁')
    expect(got?.updatedAt).toBe(777) // put（素通し）＝時計が進まない
  })

  it('競合はリモートが新しければ synclost へ退避してから採用する', async () => {
    const { stagings, lost, remote, service } = makeEnv()
    await stagings.put(mkStaging('w1', 'e1', 100, 'v1'))
    await service.reconcile()
    await stagings.put(mkStaging('w1', 'e1', 150, 'ローカル編集'))
    await remote.seedItem(
      'staging:w1:e1',
      JSON.stringify(mkStaging('w1', 'e1', 300, 'リモート編集')),
      300,
    )
    const summary = await service.reconcile()
    expect(summary?.conflicts).toEqual([{ workId: 'staging:w1:e1', winner: 'remote' }])
    expect((await stagings.get('w1', 'e1'))?.cues[0]?.speaker).toBe('リモート編集')
    expect(lost.get('staging:w1:e1')?.json).toContain('ローカル編集')
  })

  it('削除は両方向へ伝播する（リモート tombstone→synclost 退避つき削除／ローカル削除→purge）', async () => {
    const { stagings, lost, remote, service } = makeEnv()
    await stagings.put(mkStaging('w1', 'e1', 100, '消える演出'))
    await stagings.put(mkStaging('w1', 'e2', 100))
    await service.reconcile()
    const row = remote.rows.get('staging:w1:e1')
    if (!row) throw new Error('seed 失敗')
    remote.rows.set('staging:w1:e1', { ...row, deleted: 1, json: '', updatedAt: 900 })
    await stagings.remove('w1', 'e2')
    await service.reconcile()
    expect(await stagings.get('w1', 'e1')).toBeUndefined()
    expect(lost.get('staging:w1:e1')?.json).toContain('消える演出')
    expect(remote.rows.get('staging:w1:e2')?.deleted).toBe(1)
  })
})

const mkProofread = (
  workId: string,
  episodeId: string,
  updatedAt: number,
  text = '出来る',
  verdict = 'fix',
): ProofreadRecord => ({
  workId,
  episodeId,
  decisions: [
    {
      blockId: 'b1',
      code: 'variant',
      text,
      nth: 0,
      occurrence: 0,
      anchor: 'contains',
      verdict,
      decidedAt: updatedAt,
    },
  ],
  updatedAt,
})

describe('推敲の判断の同期（proofread:<workId>:<episodeId>・退避一覧に載せない）', () => {
  it('ローカルの判断を push し、決定的 id でリモートに載る', async () => {
    const { proofreads, bases, remote, service } = makeEnv()
    await proofreads.put(mkProofread('w1', 'e1', 100))
    const summary = await service.reconcile()
    expect(summary?.pushed).toBe(1)
    expect(remote.rows.get('proofread:w1:e1')?.json).toContain('出来る')
    expect(await bases.get('proofread:w1:e1')).toBeDefined()
  })

  it('他端末の判断を pull し、updatedAt を刻印せずそのまま保存する', async () => {
    const remote = makeFakeRemote()
    await remote.seedItem(
      'proofread:w9:e2',
      JSON.stringify(mkProofread('w9', 'e2', 777, '子供', 'keep')),
      777,
    )
    const { proofreads, service } = makeEnv(remote)
    const summary = await service.reconcile()
    expect(summary?.pulled).toBe(1)
    const got = await proofreads.get('w9', 'e2')
    expect(got?.decisions[0]?.text).toBe('子供')
    expect(got?.decisions[0]?.verdict).toBe('keep')
    expect(got?.updatedAt).toBe(777) // put（素通し）＝時計が進まない
  })

  it('壊れたリモートの判断は取り込まず、ローカルを触らない', async () => {
    const remote = makeFakeRemote()
    await remote.seedItem('proofread:w9:e2', JSON.stringify({ workId: 'w9' }), 777)
    const { proofreads, service } = makeEnv(remote)
    const summary = await service.reconcile()
    expect(summary?.pulled).toBe(0)
    expect(await proofreads.get('w9', 'e2')).toBeUndefined()
  })

  it('競合はリモートが新しければリモートを採り、負けた判断を synclost へ退避しない', async () => {
    const { proofreads, lost, remote, service } = makeEnv()
    await proofreads.put(mkProofread('w1', 'e1', 100, 'v1'))
    await service.reconcile()
    await proofreads.put(mkProofread('w1', 'e1', 150, 'ローカルの判断'))
    await remote.seedItem(
      'proofread:w1:e1',
      JSON.stringify(mkProofread('w1', 'e1', 300, 'リモートの判断')),
      300,
    )
    const summary = await service.reconcile()
    expect(summary?.conflicts).toEqual([{ workId: 'proofread:w1:e1', winner: 'remote' }])
    expect((await proofreads.get('w1', 'e1'))?.decisions[0]?.text).toBe('リモートの判断')
    expect(lost.size).toBe(0)
  })

  it('競合はローカルが新しければローカルを push し、synclost へ退避しない', async () => {
    const { proofreads, lost, remote, service } = makeEnv()
    await proofreads.put(mkProofread('w1', 'e1', 100, 'v1'))
    await service.reconcile()
    await proofreads.put(mkProofread('w1', 'e1', 500, 'ローカルの判断'))
    await remote.seedItem(
      'proofread:w1:e1',
      JSON.stringify(mkProofread('w1', 'e1', 300, 'リモートの判断')),
      300,
    )
    await service.reconcile()
    expect((await proofreads.get('w1', 'e1'))?.decisions[0]?.text).toBe('ローカルの判断')
    expect(remote.rows.get('proofread:w1:e1')?.json).toContain('ローカルの判断')
    expect(lost.size).toBe(0)
  })

  it('削除は両方向へ伝播する（リモート tombstone→退避なしで削除／ローカル削除→purge）', async () => {
    const { proofreads, lost, remote, service } = makeEnv()
    await proofreads.put(mkProofread('w1', 'e1', 100, '消える判断'))
    await proofreads.put(mkProofread('w1', 'e2', 100))
    await service.reconcile()
    const row = remote.rows.get('proofread:w1:e1')
    if (!row) throw new Error('seed 失敗')
    remote.rows.set('proofread:w1:e1', { ...row, deleted: 1, json: '', updatedAt: 900 })
    await proofreads.remove('w1', 'e2')
    const summary = await service.reconcile()
    expect(summary?.changedLocal).toBe(true)
    expect(await proofreads.get('w1', 'e1')).toBeUndefined()
    expect(lost.size).toBe(0)
    expect(remote.rows.get('proofread:w1:e2')?.deleted).toBe(1)
  })

  it('未同期の判断がリモートの削除で消えても synclost へ退避しない', async () => {
    const { proofreads, lost, remote, service } = makeEnv()
    await proofreads.put(mkProofread('w1', 'e1', 100))
    await service.reconcile()
    await proofreads.put(mkProofread('w1', 'e1', 200, '未同期の判断'))
    const row = remote.rows.get('proofread:w1:e1')
    if (!row) throw new Error('seed 失敗')
    remote.rows.set('proofread:w1:e1', { ...row, deleted: 1, json: '', updatedAt: 900 })
    await service.reconcile()
    expect(await proofreads.get('w1', 'e1')).toBeUndefined()
    expect(lost.size).toBe(0)
  })
})

const mkNames = (workId: string, updatedAt: number, ...texts: string[]): NameDismissals => ({
  workId,
  words: (texts.length > 0 ? texts : ['アカリ']).map((text) => ({ text, at: updatedAt })),
  updatedAt,
})

describe('推敲で外した語の同期（proofread-names:<workId>・退避一覧に載せない）', () => {
  it('ローカルの外した語を push し、作品 id の同期 id でリモートに載る', async () => {
    const { proofreadNames, bases, remote, service } = makeEnv()
    await proofreadNames.save(mkNames('w1', 100, 'アカリ', 'ユキ'))
    const summary = await service.reconcile()
    expect(summary?.pushed).toBe(1)
    const json = remote.rows.get('proofread-names:w1')?.json ?? ''
    expect(JSON.parse(json)).toEqual(mkNames('w1', 100, 'アカリ', 'ユキ'))
    expect(await bases.get('proofread-names:w1')).toBeDefined()
    // 推敲の判断・作品として送っていない
    expect(remote.rows.has('proofread:w1')).toBe(false)
    expect(remote.rows.has('w1')).toBe(false)
  })

  it('他端末の外した語を pull し、updatedAt を刻印せずそのまま保存する', async () => {
    const remote = makeFakeRemote()
    await remote.seedItem('proofread-names:w9', JSON.stringify(mkNames('w9', 777, 'ミナト')), 777)
    const { proofreadNames, proofreads, repo, service } = makeEnv(remote)
    const summary = await service.reconcile()
    expect(summary?.pulled).toBe(1)
    expect(await proofreadNames.get('w9')).toEqual(mkNames('w9', 777, 'ミナト'))
    // 作品・推敲の判断として取り込んでいない
    expect(await repo.getWork('proofread-names:w9')).toBeUndefined()
    expect(await proofreads.list()).toEqual([])
  })

  it('壊れたリモートの記録・中身の作品 id が食い違う記録は取り込まず、ローカルを触らない', async () => {
    const remote = makeFakeRemote()
    await remote.seedItem('proofread-names:w9', JSON.stringify({ workId: 'w9' }), 777)
    await remote.seedItem('proofread-names:w8', JSON.stringify(mkNames('w7', 777)), 777)
    const { proofreadNames, service } = makeEnv(remote)
    const summary = await service.reconcile()
    expect(summary?.pulled).toBe(0)
    expect(await proofreadNames.list()).toEqual([])
  })

  it('競合はリモートが新しければリモートを採り、負けた記録を synclost へ退避しない', async () => {
    const { proofreadNames, lost, remote, service } = makeEnv()
    await proofreadNames.save(mkNames('w1', 100, 'v1'))
    await service.reconcile()
    await proofreadNames.save(mkNames('w1', 150, 'ローカル'))
    await remote.seedItem('proofread-names:w1', JSON.stringify(mkNames('w1', 300, 'リモート')), 300)
    const summary = await service.reconcile()
    expect(summary?.conflicts).toEqual([{ workId: 'proofread-names:w1', winner: 'remote' }])
    expect((await proofreadNames.get('w1'))?.words.map((w) => w.text)).toEqual(['リモート'])
    expect(lost.size).toBe(0)
  })

  it('削除は両方向へ伝播する（リモート tombstone→退避なしで削除／ローカル削除→purge）', async () => {
    const { proofreadNames, lost, remote, service } = makeEnv()
    await proofreadNames.save(mkNames('w1', 100, '消える語'))
    await proofreadNames.save(mkNames('w2', 100))
    await service.reconcile()
    const row = remote.rows.get('proofread-names:w1')
    if (!row) throw new Error('seed 失敗')
    remote.rows.set('proofread-names:w1', { ...row, deleted: 1, json: '', updatedAt: 900 })
    await proofreadNames.removeByWork('w2')
    const summary = await service.reconcile()
    expect(summary?.changedLocal).toBe(true)
    expect(await proofreadNames.get('w1')).toBeUndefined()
    expect(lost.size).toBe(0)
    expect(remote.rows.get('proofread-names:w2')?.deleted).toBe(1)
  })

  it('未同期の外した語がリモートの削除で消えても synclost へ退避しない', async () => {
    const { proofreadNames, lost, remote, service } = makeEnv()
    await proofreadNames.save(mkNames('w1', 100))
    await service.reconcile()
    await proofreadNames.save(mkNames('w1', 200, '未同期の語'))
    const row = remote.rows.get('proofread-names:w1')
    if (!row) throw new Error('seed 失敗')
    remote.rows.set('proofread-names:w1', { ...row, deleted: 1, json: '', updatedAt: 900 })
    await service.reconcile()
    expect(await proofreadNames.get('w1')).toBeUndefined()
    expect(lost.size).toBe(0)
  })
})

const mkRules = (workId: string, updatedAt: number, ...labels: string[]): ProofreadRules => ({
  workId,
  exceptions: (labels.length > 0 ? labels : ['見れる']).map((label) => ({
    key: `ra-nuki:${label}`,
    label,
    at: updatedAt,
  })),
  preferences: [],
  declined: [],
  updatedAt,
})

describe('推敲の作品の決まりの同期（proofread-rules:<workId>・退避一覧に載せない）', () => {
  it('ローカルの決まりを push し、作品 id の同期 id でリモートに載る', async () => {
    const { proofreadRules, bases, remote, service } = makeEnv()
    await proofreadRules.save(mkRules('w1', 100, '見れる', '来れる'))
    const summary = await service.reconcile()
    expect(summary?.pushed).toBe(1)
    const json = remote.rows.get('proofread-rules:w1')?.json ?? ''
    expect(JSON.parse(json)).toEqual(mkRules('w1', 100, '見れる', '来れる'))
    expect(await bases.get('proofread-rules:w1')).toBeDefined()
    // 推敲の判断・外した語・作品として送っていない
    expect(remote.rows.has('proofread:w1')).toBe(false)
    expect(remote.rows.has('proofread-names:w1')).toBe(false)
    expect(remote.rows.has('w1')).toBe(false)
  })

  it('他端末の決まりを pull し、updatedAt を刻印せずそのまま保存する', async () => {
    const remote = makeFakeRemote()
    await remote.seedItem('proofread-rules:w9', JSON.stringify(mkRules('w9', 777, '出れる')), 777)
    const { proofreadRules, proofreadNames, proofreads, repo, service } = makeEnv(remote)
    const summary = await service.reconcile()
    expect(summary?.pulled).toBe(1)
    expect(await proofreadRules.get('w9')).toEqual(mkRules('w9', 777, '出れる'))
    // 作品・推敲の判断・外した語として取り込んでいない
    expect(await repo.getWork('proofread-rules:w9')).toBeUndefined()
    expect(await proofreads.list()).toEqual([])
    expect(await proofreadNames.list()).toEqual([])
  })

  it('中の配列を省いたリモートの記録も、空の決まりとして取り込む', async () => {
    const remote = makeFakeRemote()
    await remote.seedItem('proofread-rules:w9', JSON.stringify({ workId: 'w9', updatedAt: 5 }), 5)
    const { proofreadRules, service } = makeEnv(remote)
    const summary = await service.reconcile()
    expect(summary?.pulled).toBe(1)
    expect(await proofreadRules.get('w9')).toEqual({
      workId: 'w9',
      exceptions: [],
      preferences: [],
      declined: [],
      updatedAt: 5,
    })
  })

  it('壊れたリモートの記録・中身の作品 id が食い違う記録は取り込まず、ローカルを触らない', async () => {
    const remote = makeFakeRemote()
    await remote.seedItem('proofread-rules:w9', JSON.stringify({ workId: 'w9' }), 777)
    await remote.seedItem('proofread-rules:w8', JSON.stringify(mkRules('w7', 777)), 777)
    const { proofreadRules, service } = makeEnv(remote)
    const summary = await service.reconcile()
    expect(summary?.pulled).toBe(0)
    expect(await proofreadRules.list()).toEqual([])
  })

  it('競合はリモートが新しければリモートを採り、負けた記録を synclost へ退避しない', async () => {
    const { proofreadRules, lost, remote, service } = makeEnv()
    await proofreadRules.save(mkRules('w1', 100, 'v1'))
    await service.reconcile()
    await proofreadRules.save(mkRules('w1', 150, 'ローカル'))
    await remote.seedItem('proofread-rules:w1', JSON.stringify(mkRules('w1', 300, 'リモート')), 300)
    const summary = await service.reconcile()
    expect(summary?.conflicts).toEqual([{ workId: 'proofread-rules:w1', winner: 'remote' }])
    expect((await proofreadRules.get('w1'))?.exceptions.map((e) => e.label)).toEqual(['リモート'])
    expect(lost.size).toBe(0)
  })

  it('削除は両方向へ伝播する（リモート tombstone→退避なしで削除／ローカル削除→purge）', async () => {
    const { proofreadRules, lost, remote, service } = makeEnv()
    await proofreadRules.save(mkRules('w1', 100, '消える決まり'))
    await proofreadRules.save(mkRules('w2', 100))
    await service.reconcile()
    const row = remote.rows.get('proofread-rules:w1')
    if (!row) throw new Error('seed 失敗')
    remote.rows.set('proofread-rules:w1', { ...row, deleted: 1, json: '', updatedAt: 900 })
    await proofreadRules.removeByWork('w2')
    const summary = await service.reconcile()
    expect(summary?.changedLocal).toBe(true)
    expect(await proofreadRules.get('w1')).toBeUndefined()
    expect(lost.size).toBe(0)
    expect(remote.rows.get('proofread-rules:w2')?.deleted).toBe(1)
  })

  it('未同期の決まりがリモートの削除で消えても synclost へ退避しない', async () => {
    const { proofreadRules, lost, remote, service } = makeEnv()
    await proofreadRules.save(mkRules('w1', 100))
    await service.reconcile()
    await proofreadRules.save(mkRules('w1', 200, '未同期の決まり'))
    const row = remote.rows.get('proofread-rules:w1')
    if (!row) throw new Error('seed 失敗')
    remote.rows.set('proofread-rules:w1', { ...row, deleted: 1, json: '', updatedAt: 900 })
    await service.reconcile()
    expect(await proofreadRules.get('w1')).toBeUndefined()
    expect(lost.size).toBe(0)
  })
})

describe('プロフィールの同期（profile:me・LWW）', () => {
  it('設定済みプロフィール（updatedAt あり）を push し base を記録する', async () => {
    const { profile, bases, remote, service } = makeEnv()
    await profile.save({ penName: '筆名A', updatedAt: 100 })
    const summary = await service.reconcile()
    expect(summary?.pushed).toBe(1)
    expect(remote.rows.get('profile:me')?.json).toContain('筆名A')
    expect(await bases.get('profile:me')).toBeDefined()
  })

  it('未設定（updatedAt なし）のプロフィールは push しない', async () => {
    const { profile, remote, service } = makeEnv()
    // 旧バージョンで保存された updatedAt 無しレコードも「未設定」と同じ扱い（次の編集で載る）
    await profile.save({ penName: '旧形式' })
    await service.reconcile()
    expect(remote.rows.has('profile:me')).toBe(false)
  })

  it('新しい端末はリモートのプロフィールを pull して取り込む', async () => {
    const remote = makeFakeRemote()
    await remote.seedItem(
      'profile:me',
      JSON.stringify({ penName: '別端末の筆名', updatedAt: 777 }),
      777,
    )
    const { profile, service } = makeEnv(remote)
    const summary = await service.reconcile()
    expect(summary?.pulled).toBe(1)
    const got = await profile.get()
    expect(got.penName).toBe('別端末の筆名')
    expect(got.updatedAt).toBe(777) // 素通し保存＝時計が進まない
  })

  it('競合はリモートが新しければ synclost へ退避してから採用する（LWW）', async () => {
    const { profile, lost, remote, service } = makeEnv()
    await profile.save({ penName: 'v1', updatedAt: 100 })
    await service.reconcile()
    await profile.save({ penName: 'ローカル編集', updatedAt: 150 })
    await remote.seedItem(
      'profile:me',
      JSON.stringify({ penName: 'リモート編集', updatedAt: 300 }),
      300,
    )
    const summary = await service.reconcile()
    expect(summary?.conflicts).toEqual([{ workId: 'profile:me', winner: 'remote' }])
    expect((await profile.get()).penName).toBe('リモート編集')
    expect(lost.get('profile:me')?.json).toContain('ローカル編集')
  })

  it('リモートのトゥームストーンでもローカルのプロフィールは消さない（防御）', async () => {
    const { profile, remote, service } = makeEnv()
    await profile.save({ penName: '守られる', updatedAt: 100 })
    await service.reconcile()
    const row = remote.rows.get('profile:me')
    if (!row) throw new Error('push 失敗')
    remote.rows.set('profile:me', { ...row, deleted: 1, json: '', updatedAt: 900 })
    await service.reconcile()
    expect((await profile.get()).penName).toBe('守られる')
  })
})

describe('執筆の記録の同期（D-SYNC2-ACTIVITY-DB・max マージ）', () => {
  const day = (date: string, added: number, saves = 1): ActivityDay => ({
    date,
    added,
    removed: 0,
    saves,
    updatedAt: 100,
  })

  it('サーバ応答を日付ごと max マージしてローカルへ反映する（net は再計算）', async () => {
    const sent: ActivityDay[][] = []
    const { activityRepo, service } = makeEnv(makeFakeRemote(), {
      postActivity: async (days) => {
        sent.push(days)
        // サーバには別端末の分（8/01 が大きい・8/02 は新規）が入っている体
        return [day('2026-08-01', 500, 5), day('2026-08-02', 300, 2)]
      },
    })
    await activityRepo.record(200, Date.parse('2026-08-01T12:00:00Z'))
    await service.reconcile()
    const merged = await activityRepo.list()
    expect(sent[0]?.length).toBe(1) // ローカル全日分を送っている
    const d1 = merged.find((d) => d.date === '2026-08-01')
    const d2 = merged.find((d) => d.date === '2026-08-02')
    expect(d1?.added).toBe(500) // max 側が残る
    expect(d1?.net).toBe(500) // net は added - removed から導出
    expect(d2?.added).toBe(300) // 別端末の日が取り込まれる
  })

  it('サーバ応答が小さくてもローカルの値は巻き戻らない（往復中の増分も守る）', async () => {
    const { activityRepo, service } = makeEnv(makeFakeRemote(), {
      postActivity: async () => [day('2026-08-01', 10)],
    })
    await activityRepo.record(999, Date.parse('2026-08-01T12:00:00Z'))
    await service.reconcile()
    const d = (await activityRepo.list()).find((x) => x.date === '2026-08-01')
    expect(d?.added).toBe(999)
  })

  it('postActivity が失敗（オフライン）してもローカルは無傷で reconcile は成功する', async () => {
    const { activityRepo, service } = makeEnv() // 既定 postActivity = null
    await activityRepo.record(100, Date.parse('2026-08-01T12:00:00Z'))
    const summary = await service.reconcile()
    expect(summary).not.toBeNull()
    expect((await activityRepo.list()).length).toBe(1)
  })

  it('ローカル不変かつリモート世代も不動なら送信をスキップする（レート制限の節約）', async () => {
    let posts = 0
    const { activityRepo, service } = makeEnv(makeFakeRemote(), {
      postActivity: async (days) => {
        posts++
        return days // サーバに新情報なし（エコー）
      },
    })
    await activityRepo.record(100, Date.parse('2026-08-01T12:00:00Z'))
    await service.reconcile()
    expect(posts).toBe(1)
    await service.reconcile() // 何も変わっていない 2 回目
    expect(posts).toBe(1) // スキップされる
    await activityRepo.record(50, Date.parse('2026-08-01T13:00:00Z')) // ローカルが進んだ
    await service.reconcile()
    expect(posts).toBe(2)
  })

  it('送信失敗（オフライン）の回はスキップ印を残さず、次の reconcile で再送する', async () => {
    let posts = 0
    let online = false
    const { activityRepo, service } = makeEnv(makeFakeRemote(), {
      postActivity: async (days) => {
        posts++
        return online ? days : null
      },
    })
    await activityRepo.record(100, Date.parse('2026-08-01T12:00:00Z'))
    await service.reconcile() // 失敗（null）
    expect(posts).toBe(1)
    online = true
    await service.reconcile() // ローカル不変でも成功していないので再送される
    expect(posts).toBe(2)
  })

  it('poll がリモートの activity 世代の前進を見たら、ローカル不変でも次の同期で送受信する', async () => {
    let posts = 0
    let activityVersion = 1
    const { activityRepo, service } = makeEnv(makeFakeRemote(), {
      postActivity: async (days) => {
        posts++
        return days
      },
      getActivityVersion: () => activityVersion,
    })
    await activityRepo.record(100, Date.parse('2026-08-01T12:00:00Z'))
    await service.poll() // 初回＝本同期（送信 1 回目）・世代を記録
    expect(posts).toBe(1)
    await service.poll() // 世代不動 → no-op
    expect(posts).toBe(1)
    activityVersion = 2 // 別端末が執筆の記録を進めた
    await service.poll()
    expect(posts).toBe(2) // ローカル不変でも取り込みのため送受信する
  })
})

describe('poll の世代記録は成功時のみ', () => {
  it('reconcile が失敗（オフライン）した回の世代は記録せず、回復後の poll で取り込める', async () => {
    const remote = makeFakeRemote()
    await remote.seed(mkWork('w1', '別端末の作品', 200)) // 世代が進んだ状態
    const { repo, service } = makeEnv(remote)

    // manifest だけ落ちている（オフライン相当）→ reconcile は null
    const origManifest = remote.api.manifest
    remote.api.manifest = async () => null
    expect(await service.poll()).toBeNull()

    // 回復後の poll：先ほどの世代を「見た」ことにしていなければ本同期が走り pull される
    remote.api.manifest = origManifest
    const after = await service.poll()
    expect(after?.pulled).toBe(1)
    expect((await repo.getWork('w1'))?.title).toBe('別端末の作品')
  })
})

describe('壊れたローカルレコードの隔離（masked）', () => {
  it('直列化できないレコードが 1 件あっても他の同期は続行し、誤 purge もしない', async () => {
    const { store, repo, remote, bases, service } = makeEnv()
    await repo.saveWork(mkWork('w1', '正常な作品', 100))
    // スキーマを満たさない壊れたネタ帳レコード（旧バージョンの残骸などを想定）
    await store.set('idea:broken', { garbage: true })
    // 壊れた id に base とリモート行が残っている状況（＝欠落と誤認すると purgeRemote が走る）
    await bases.set({ workId: 'idea:broken', baseHash: 'h-old', remoteUpdatedAt: 1, syncedAt: 1 })
    await remote.seedItem('idea:broken', '{"whatever":1}', 50)

    const summary = await service.reconcile()
    expect(summary?.pushed).toBe(1) // 正常な作品は同期される
    expect(remote.rows.get('w1')).toBeDefined()
    expect(remote.rows.get('idea:broken')?.deleted).toBe(0) // 誤ってトゥームストーン化されない
    expect(await bases.get('idea:broken')).toBeDefined() // base も温存
  })

  it('読めない推敲の判断も masked に回し、リモートの判断を消さない（COT-40）', async () => {
    const { store, remote, bases, service } = makeEnv()
    // Zod で読めない判断（list() なら黙って外れる）。base とリモート行が残っている
    await store.set('proofread:w1:e1', { workId: 'w1', decisions: 'broken' })
    await bases.set({
      workId: 'proofread:w1:e1',
      baseHash: 'h-old',
      remoteUpdatedAt: 1,
      syncedAt: 1,
    })
    await remote.seedItem('proofread:w1:e1', '{"whatever":1}', 50)

    await service.reconcile()
    expect(remote.rows.get('proofread:w1:e1')?.deleted).toBe(0)
    expect(await bases.get('proofread:w1:e1')).toBeDefined()
    expect(await store.get('proofread:w1:e1')).toEqual({ workId: 'w1', decisions: 'broken' })
  })

  it('読めない外した語の記録も masked に回し、リモートの記録を消さない（COT-59）', async () => {
    const { store, remote, bases, service } = makeEnv()
    await store.set('proofread-names:w1', { workId: 'w1', words: 'broken' })
    // 中身の作品 id がキーと食い違う記録も読めないものとして扱う
    await store.set('proofread-names:w2', mkNames('w3', 10))
    for (const id of ['proofread-names:w1', 'proofread-names:w2']) {
      await bases.set({ workId: id, baseHash: 'h-old', remoteUpdatedAt: 1, syncedAt: 1 })
      await remote.seedItem(id, JSON.stringify(mkNames('w1', 50, 'リモートの語')), 50)
    }

    await service.reconcile()
    for (const id of ['proofread-names:w1', 'proofread-names:w2']) {
      expect(remote.rows.get(id)?.deleted).toBe(0)
      expect(remote.rows.get(id)?.json).toContain('リモートの語')
      expect(await bases.get(id)).toBeDefined()
    }
    expect(await store.get('proofread-names:w1')).toEqual({ workId: 'w1', words: 'broken' })
    expect(await store.get('proofread-names:w2')).toEqual(mkNames('w3', 10))
  })

  it('読めない作品の決まりの記録も masked に回し、リモートの記録を消さない（COT-62）', async () => {
    const { store, remote, bases, service } = makeEnv()
    await store.set('proofread-rules:w1', { workId: 'w1', exceptions: 'broken', updatedAt: 1 })
    // 中身の作品 id がキーと食い違う記録も読めないものとして扱う
    await store.set('proofread-rules:w2', mkRules('w3', 10))
    for (const id of ['proofread-rules:w1', 'proofread-rules:w2']) {
      await bases.set({ workId: id, baseHash: 'h-old', remoteUpdatedAt: 1, syncedAt: 1 })
      await remote.seedItem(id, JSON.stringify(mkRules('w1', 50, 'リモートの決まり')), 50)
    }

    await service.reconcile()
    for (const id of ['proofread-rules:w1', 'proofread-rules:w2']) {
      expect(remote.rows.get(id)?.deleted).toBe(0)
      expect(remote.rows.get(id)?.json).toContain('リモートの決まり')
      expect(await bases.get(id)).toBeDefined()
    }
    expect(await store.get('proofread-rules:w1')).toEqual({
      workId: 'w1',
      exceptions: 'broken',
      updatedAt: 1,
    })
    expect(await store.get('proofread-rules:w2')).toEqual(mkRules('w3', 10))
  })
})

describe('poll（世代チェック付きの軽量同期）', () => {
  it('世代が動いていなければ本同期を省略し、動いたときだけ reconcile する', async () => {
    const remote = makeFakeRemote()
    const { repo, service } = makeEnv(remote)
    await repo.saveWork(mkWork('w1', 'v1', 100))
    await service.reconcile() // 初回同期（push で世代が進む）

    // 自分の push 分は poll 内で世代を取り直して記録するため、直後の poll は no-op
    const idle = await service.poll()
    expect(idle).toEqual({ pushed: 0, pulled: 0, conflicts: [], changedLocal: false })

    // 別端末の書き込みで世代が進む → poll が本同期を走らせ pull される
    await remote.seed(mkWork('w2', '別端末の新作', 200))
    const active = await service.poll()
    expect(active?.pulled).toBe(1)
    expect((await repo.getWork('w2'))?.title).toBe('別端末の新作')
  })
})

describe('全置換（復元・AI の変更の取り込み）との排他', () => {
  it('全置換の最中（suspended）は同期を走らせない', async () => {
    const { repo, remote, service } = makeEnv(makeFakeRemote(), { suspended: () => true })
    await repo.saveWork(mkWork('w1', '取り込み中の編集', 100))
    expect(await service.reconcile()).toBeNull()
    expect(remote.rows.get('w1')).toBeUndefined() // 取り込み前の内容を push しない
  })

  it('実行中に全置換が走ったら base を書き戻さない（次の同期での誤 purge を防ぐ）', async () => {
    // 事故の再現：AI の変更を取り込むと base は全消しされるが、取り込み前から走っていた
    // reconcile が後から base を書き戻すと、次の同期が「base はあるのにローカルに無い」と
    // 誤認して purgeRemote を出し、全端末から作品が消える。
    const remote = makeFakeRemote()
    await remote.seed(mkWork('w1', '別端末の作品', 200))
    let epoch = 0
    const { repo, bases, service } = makeEnv(remote, { epoch: () => epoch })
    // manifest を取った直後（ネットワーク往復中）に全置換が始まった体で世代を進める。
    const original = remote.api.getWork
    remote.api.getWork = async (id: string) => {
      epoch++
      return original(id)
    }

    const summary = await service.reconcile()

    expect(summary).toBeNull() // 追い越された実行の結果は使わない（画面も書き換えない）
    expect(await repo.getWork('w1')).toBeUndefined() // 取り込み後のローカルを古い内容で上書きしない
    expect(await bases.get('w1')).toBeUndefined() // base を書き戻さない＝誤 purge の芽を残さない
  })
})

describe('競合の通知（決着したものだけ報告する）', () => {
  it('pull できずに解決できなかった競合は報告しない（何も起きていないのに通知しない）', async () => {
    const remote = makeFakeRemote()
    const { repo, service } = makeEnv(remote)
    await repo.saveWork(mkWork('w1', 'v1', 100))
    await service.reconcile() // base 確立
    await repo.saveWork(mkWork('w1', 'ローカル編集', 150))
    await remote.seed(mkWork('w1', 'リモート編集', 300))
    remote.api.getWork = async () => null // オフライン相当（本文が取れない）

    const summary = await service.reconcile()
    expect(summary?.conflicts).toEqual([]) // 退避も置換も起きていないので通知もしない
    expect((await repo.getWork('w1'))?.title).toBe('ローカル編集')
  })

  it('決着した競合は退避の一覧にも記録する（退避先を後から辿れる）', async () => {
    const { repo, lost, remote, service } = makeEnv()
    await repo.saveWork(mkWork('w1', 'v1', 100))
    await service.reconcile()
    await repo.saveWork(mkWork('w1', 'ローカル編集', 150))
    await remote.seed(mkWork('w1', 'リモート編集', 300))

    const result = await service.reconcile()
    await service.resolveConflict?.(firstReview(result), 'cloud')
    expect(lost.get('w1')).toMatchObject({
      kind: 'work',
      reason: 'conflict',
      title: 'ローカル編集',
    })
    expect(lost.get('w1')?.json).toContain('ローカル編集')
  })

  it('競合で退避した版は履歴で「同期で退避」と分かる', async () => {
    const { repo, snapshotRepo, remote, service } = makeEnv()
    await repo.saveWork(mkWork('w1', 'v1', 100))
    await service.reconcile()
    await repo.saveWork(mkWork('w1', 'ローカル編集', 150))
    await remote.seed(mkWork('w1', 'リモート編集', 300))

    const result = await service.reconcile()
    await service.resolveConflict?.(firstReview(result), 'cloud')
    const snaps = await snapshotRepo.list('w1')
    expect(snaps.find((s) => s.work.title === 'ローカル編集')?.origin).toBe('sync')
  })
})

describe('同期中の表示（subscribeRunning）', () => {
  it('reconcile の開始と終了で running を流す', async () => {
    const { repo, service } = makeEnv()
    const seen: boolean[] = []
    service.subscribeRunning((r) => seen.push(r))
    await repo.saveWork(mkWork('w1', 'v1', 100))
    await service.reconcile()
    expect(seen).toEqual([true, false])
  })
})

describe('他端末の削除が届いたときの退避（端末に見えない履歴を残さない）', () => {
  it('作品は退避の一覧へ内容ごと残し、開けなくなる履歴は消す', async () => {
    const { repo, snapshotRepo, lost, remote, service } = makeEnv()
    await repo.saveWork(mkWork('w1', '消える作品', 100))
    await service.reconcile()
    await snapshotRepo.append(mkWork('w1', '消える作品', 100), 90, 'snap-old') // 執筆中の履歴
    const row = remote.rows.get('w1')
    if (!row) throw new Error('seed 失敗')
    remote.rows.set('w1', { ...row, deleted: 1, json: '', updatedAt: 900 })

    await service.reconcile()

    expect(await repo.getWork('w1')).toBeUndefined()
    // 退避の一覧に内容ごと残る＝ファイルへ書き出して取り戻せる
    expect(lost.get('w1')).toMatchObject({ kind: 'work', reason: 'remoteDelete' })
    expect(lost.get('w1')?.json).toContain('消える作品')
    // 作品が無くなり開く画面も無い履歴は端末に溜めない
    expect(await snapshotRepo.list('w1')).toEqual([])
  })
})

describe('廃止済み朗読レコード（narration:*）の後方互換', () => {
  it('リモートの narration:* レコードや旧 base が残っていても pull・getWork・purgeRemote しない', async () => {
    const remote = makeFakeRemote()
    await remote.seedItem(
      'narration:w',
      JSON.stringify({ record: { settings: { workId: 'w' } } }),
      100,
    )
    const env = makeEnv(remote)
    await env.bases.set({
      workId: 'narration:w',
      baseHash: 'old-hash',
      remoteUpdatedAt: 100,
      syncedAt: 100,
    })
    const getSpy = vi.spyOn(remote.api, 'getWork')
    const delSpy = vi.spyOn(remote.api, 'deleteWork')

    const res = await env.service.reconcile()
    expect(res?.pulled).toBe(0)
    expect(res?.pushed).toBe(0)
    expect(await env.repo.listWorksFull()).toEqual([])
    expect(getSpy).not.toHaveBeenCalled()
    expect(delSpy).not.toHaveBeenCalled()
    expect(remote.rows.get('narration:w')?.deleted).toBe(0)
  })
})

describe('同期の軽量化・無駄な再実行防止', () => {
  it('reconcile 完了後に世代を記録するため、直後の poll は manifest を再取得しない', async () => {
    const remote = makeFakeRemote()
    const { repo, service } = makeEnv(remote)
    const manifestSpy = vi.spyOn(remote.api, 'manifest')
    await repo.saveWork(mkWork('w1', 'v1', 100))

    await service.reconcile()
    expect(manifestSpy).toHaveBeenCalledTimes(1)

    const idle = await service.poll()
    expect(idle).toEqual({ pushed: 0, pulled: 0, conflicts: [], changedLocal: false })
    expect(manifestSpy).toHaveBeenCalledTimes(1)
  })

  it('reconcile 実行中の poll は余分な追走（rerun）を積まない', async () => {
    const remote = makeFakeRemote()
    const { repo, service } = makeEnv(remote)
    await repo.saveWork(mkWork('w1', 'v1', 100))

    let releaseManifest!: () => void
    const origManifest = remote.api.manifest
    let calls = 0
    remote.api.manifest = async () => {
      calls++
      if (calls === 1) {
        await new Promise<void>((resolve) => {
          releaseManifest = resolve
        })
      }
      return origManifest()
    }

    const running = service.reconcile()
    expect(await service.poll()).toBeNull()
    releaseManifest()
    await running
    // poll が rerunRequested を立てていないので manifest は 1 回で終わる
    expect(calls).toBe(1)
  })

  it('未変更の作品はハッシュキャッシュを再利用し、オフライン復帰時も遅延直列化で push できる', async () => {
    const remote = makeFakeRemote()
    const { repo, service } = makeEnv(remote)
    await repo.saveWork(mkWork('w1', '作品1', 100))
    await repo.saveWork(mkWork('w2', '作品2', 100))

    const origPut = remote.api.putWork
    remote.api.putWork = async () => null // 1 回目はオフラインで push 失敗（キャッシュだけ温まる）
    expect((await service.reconcile())?.pushed).toBe(0)

    const parseSpy = vi.spyOn(WorkSchema, 'parse')
    remote.api.putWork = origPut
    // 2 回目：キャッシュヒットしつつ lazyCanon で両作品を正常に push できる
    const res = await service.reconcile()
    expect(res?.pushed).toBe(2)
    expect(remote.rows.get('w1')?.json).toContain('作品1')
    expect(remote.rows.get('w2')?.json).toContain('作品2')

    // 3 回目：変更なし・push 不要なので WorkSchema.parse は 0 回
    parseSpy.mockClear()
    const clean = await service.reconcile()
    expect(clean?.pushed).toBe(0)
    expect(parseSpy).not.toHaveBeenCalled()
  })

  it('429（rateLimited）を受けたら同一パスの残り書き込みを止めて次回へ持ち越す', async () => {
    const remote = makeFakeRemote()
    const { repo, service } = makeEnv(remote)
    for (let i = 1; i <= 10; i++) {
      await repo.saveWork(mkWork(`w${i}`, `作品${i}`, 100 + i))
    }

    const origPut = remote.api.putWork
    let attempts = 0
    remote.api.putWork = async (id, body, opts) => {
      attempts++
      if (attempts === 1) return { ok: false, rateLimited: true }
      return origPut(id, body, opts)
    }

    const first = await service.reconcile()
    expect(first?.pushed).toBeLessThan(10)
    // 429 検知後は残り全件へ無駄に送信しない（最大でも並列数 4 程度）
    expect(attempts).toBeLessThanOrEqual(4)

    // 次回の同期で残りがすべて完了する
    remote.api.putWork = origPut
    const second = await service.reconcile()
    expect((first?.pushed ?? 0) + (second?.pushed ?? 0)).toBe(10)
  })
})

describe('再ログイン時の原稿保全', () => {
  const book = (first: string, second: string, at: number) => ({
    ...mkWork('book', '物語', at),
    episodes: [first, second].map((text, i) => ({
      id: String(i),
      title: `話${i}`,
      blocks: parseEpisodeBody(text),
    })),
  })
  const texts = (work: Work | undefined) => work?.episodes.map((ep) => blocksToNotation(ep.blocks))
  it.each([
    ['端末\n二', '一\n二', '別の話', ['端末\n二', '別の話']],
    ['端末\n二', '一\nクラウド', '三', ['端末\nクラウド', '三']],
  ] as const)('時計が遅れた端末と別端末を共通版から統合する %s %s', async (local, cloud, second, expected) => {
    const a = makeEnv()
    const b = makeEnv(a.remote)
    await a.repo.saveWork(book('一\n二', '三', 100))
    await a.service.reconcile()
    await b.service.reconcile()
    await a.repo.saveWork(book(local, '三', 50))
    await b.repo.saveWork(book(cloud, second, 300))
    await b.service.reconcile()
    const result = await a.service.reconcile()
    expect(result?.reviews).toBeUndefined()
    expect(texts(await a.repo.getWork('book'))).toEqual(expected)
    await b.service.reconcile()
    expect(texts(await b.repo.getWork('book'))).toEqual(expected)
    expect((await a.service.reconcile())?.pushed).toBe(0)
  })
  it('同じ段落は保留し、古い確認は無効化し、両方残すと独立した作品になる', async () => {
    const { repo, service, remote } = makeEnv()
    await repo.saveWork(book('元', '三', 10))
    await service.reconcile()
    await repo.saveWork(book('手元', '三', 400))
    await remote.seed(book('別端末', '三', 100))
    const first = await service.reconcile()
    expect(first?.reviews).toHaveLength(1)
    await remote.seed(book('別端末の続き', '三', 200))
    const second = await service.resolveConflict?.(firstReview(first), 'local')
    expect(second?.reviews).toHaveLength(1)
    expect(remote.rows.get('book')?.json).toContain('別端末の続き')
    await service.resolveConflict?.(firstReview(second), 'both')
    expect(texts(await repo.getWork('book'))).toEqual(['別端末の続き', '三'])
    expect((await repo.listWorksFull()).map((w) => texts(w)?.[0]).sort()).toEqual(
      ['別端末の続き', '手元'].sort(),
    )
    expect(remote.rows.size).toBe(2)
  })
  it('旧ハッシュのみでは分岐を推測しない。一致後にだけ共通本文を補う', async () => {
    const { repo, service, remote, bases } = makeEnv()
    const base = book('一', '二', 100)
    const baseHash = await sha256Hex(canonicalWorkJson(base))
    await bases.set({ workId: 'book', baseHash, remoteUpdatedAt: 100, syncedAt: 100 })
    await repo.saveWork(book('手元', '二', 300))
    await remote.seed(book('一', '遠隔', 200))
    expect((await service.reconcile())?.reviews).toHaveLength(1)
    await repo.saveWork(base)
    await remote.seed(base)
    await service.reconcile()
    expect(await bases.ancestor('book', baseHash)).toEqual(base)
  })
  it('移行中に端末から消えた作品を削除と推測せずクラウドから戻す', async () => {
    const { repo, service, remote } = makeEnv()
    await repo.saveWork(book('一', '二', 10))
    await service.reconcile()
    await repo.deleteWork('book')
    await service.reconcile()
    expect(remote.rows.get('book')?.deleted).toBe(0)
    expect(texts(await repo.getWork('book'))).toEqual(['一', '二'])
  })
  it('通信失敗は同期済みにせず、サーバーの世代が同じでも再送する', async () => {
    const { repo, service, remote } = makeEnv()
    await repo.saveWork(book('一', '二', 10))
    await service.reconcile()
    const put = remote.api.putWork
    remote.api.putWork = async () => null
    await repo.saveWork(book('未送信', '二', 20))
    expect((await service.reconcile())?.incomplete).toBe(true)
    remote.api.putWork = put
    expect((await service.poll())?.pushed).toBe(1)
    expect(remote.rows.get('book')?.json).toContain('未送信')
  })
  it('クラウドのハッシュ不一致で原稿を上書きしない', async () => {
    const { repo, service, remote } = makeEnv()
    await repo.saveWork(book('元', '二', 10))
    await service.reconcile()
    await remote.seed(book('別', '二', 20), { docHash: 'broken' })
    expect((await service.reconcile())?.incomplete).toBe(true)
    expect(texts(await repo.getWork('book'))).toEqual(['元', '二'])
  })
})

describe('旧形式・退避・削除の境界', () => {
  it('旧クライアントのキー順や空白が違っても読める。未知欄を落とす同期は行わない', async () => {
    const { repo, service, remote } = makeEnv()
    const raw = { title: '旧形式', episodes: [], id: 'w1' }
    await remote.seedItem('w1', JSON.stringify(raw, null, 2), 200)
    await service.reconcile()
    expect(await repo.getWork('w1')).toEqual(raw)
    const future = JSON.stringify({ ...raw, title: '将来版', newField: '未対応' })
    await remote.seedItem('w1', future, 300)
    expect((await service.reconcile())?.incomplete).toBe(true)
    expect(await repo.getWork('w1')).toEqual(raw)
    expect(remote.rows.get('w1')?.json).toBe(future)
  })

  it('未送信の編集を含むゴミ箱は自動期限切れで消さない', async () => {
    const { repo, service } = makeEnv()
    await repo.saveWork(mkWork('w1', '初稿', 100))
    await service.reconcile()
    await repo.saveWork(mkWork('w1', '未送信', 200))
    await repo.trashWork('w1', 300)
    expect(await repo.purgeExpiredTrash(9999, 500)).toEqual([])
    expect((await repo.listTrash())[0]?.title).toBe('未送信')
  })

  it('他端末の完全削除と未送信の変更が重なっても画像を含めて別作品に残る', async () => {
    const { repo, service, remote } = makeEnv()
    const initial = mkWork('w1', '初稿', 100)
    await repo.saveWork(initial)
    await service.reconcile()
    await repo.saveWork({ ...initial, title: '未送信', coverImage: 'data:image/png;base64,YQ==' })
    await remote.api.deleteWork('w1', 300)
    await service.reconcile()
    const list = await repo.listWorksFull()
    expect(list).toHaveLength(1)
    expect(list[0]?.id).not.toBe('w1')
    expect(list[0]?.title).toContain('未送信')
    expect(list[0]?.coverImage).toBe('data:image/png;base64,YQ==')
  })

  it('退避先が満杯なら決定を適用せずに二版を維持する', async () => {
    const { repo, service, remote, snapshotRepo } = makeEnv()
    await repo.saveWork(mkWork('w1', '端末', 100))
    await remote.seed(mkWork('w1', 'クラウド', 200))
    const first = await service.reconcile()
    vi.spyOn(snapshotRepo, 'append').mockRejectedValueOnce(new Error('quota'))
    const result = await service.resolveConflict?.(firstReview(first), 'cloud')
    expect(result?.incomplete).toBe(true)
    expect((await repo.getWork('w1'))?.title).toBe('端末')
    expect(remote.rows.get('w1')?.json).toContain('クラウド')
    expect((await service.reconcile())?.reviews).toHaveLength(1)
  })
})

it('削除計画の直後に原稿を復元したときはクラウドの完全削除を見送る', async () => {
  const { repo, service, remote } = makeEnv()
  const initial = mkWork('w1', '初稿', 100)
  await repo.saveWork(initial)
  await service.reconcile()
  await repo.trashWork('w1', 200)
  await repo.purgeTrashedWork('w1')
  const read = repo.purgeIntents.bind(repo)
  vi.spyOn(repo, 'purgeIntents').mockImplementationOnce(async () => {
    const ids = await read()
    await repo.saveWork(initial)
    return ids
  })
  await service.reconcile()
  expect(remote.rows.get('w1')?.deleted).toBe(0)
  expect(await repo.getWork('w1')).toEqual(initial)
})

it('移行時に同じ ID が通常とゴミ箱の両方にあるときはどちらも送信・削除しない', async () => {
  const { repo, remote, service, store } = makeEnv()
  await repo.saveWork(mkWork('w1', '編集中', 200))
  await store.set('trash:w1', { work: mkWork('w1', '別の原稿', 100), trashedAt: 150 })
  expect((await service.reconcile())?.incomplete).toBe(true)
  expect(remote.rows.has('w1')).toBe(false)
  expect(await repo.purgeExpiredTrash(9999, 100)).toEqual([])
  expect((await repo.getWork('w1'))?.title).toBe('編集中')
  expect((await repo.listTrash())[0]?.title).toBe('別の原稿')
})
