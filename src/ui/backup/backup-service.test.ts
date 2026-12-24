import 'fake-indexeddb/auto'
import { describe, expect, it, vi } from 'vitest'
import { type BackupState, deserializeBackup, serializeBackup } from '@/core/backup'
import type { ProofreadRecord } from '@/core/proofread/decisions'
import type { NameDismissals } from '@/core/proofread/name-dismissals'
import type { ProofreadRules } from '@/core/proofread/work-rules'
import type { Work } from '@/core/schema'
import { IdbStore } from '@/core/storage/idbStore'
import { NameDismissalRepository } from '@/core/storage/nameDismissalRepository'
import { ProofreadRepository } from '@/core/storage/proofreadRepository'
import { ProofreadRulesRepository } from '@/core/storage/proofreadRulesRepository'
import { isSyncSuspended, syncEpoch, withSyncSuspended } from '@/ui/sync/sync-gate'
import {
  type BackupDeps,
  createBackupService,
  createLocalBackupIO,
  createLocalBackupService,
} from './backup-service'

const work = (id: string): Work => ({ id, title: id, episodes: [], updatedAt: 1 })

const proofread = (workId: string, episodeId: string, updatedAt: number): ProofreadRecord => ({
  workId,
  episodeId,
  decisions: [
    {
      blockId: 'b1',
      code: 'variant',
      text: '出来る',
      nth: 0,
      occurrence: 0,
      anchor: 'contains',
      verdict: 'fix',
      decidedAt: updatedAt,
    },
  ],
  updatedAt,
})

const names = (workId: string, updatedAt: number, text = 'アカリ'): NameDismissals => ({
  workId,
  words: [{ text, at: updatedAt }],
  updatedAt,
})

const rules = (workId: string, updatedAt: number, label = '見れる'): ProofreadRules => ({
  workId,
  exceptions: [{ key: `ra-nuki:${label}`, label, at: updatedAt }],
  preferences: [],
  declined: [],
  updatedAt,
})

function makeDeps(over: Partial<BackupDeps> = {}) {
  const state = {
    works: [work('a')],
    trash: [],
    profile: { penName: 'p' },
    activity: [],
    ideas: [],
    structures: [],
    plots: [],
    stagings: [],
    proofreads: [],
    nameDismissals: [],
    proofreadRules: [],
    gameAssets: [],
  }
  const created: string[] = []
  const live: string[] = []
  const replaced: Array<{ works: Work[] }> = []
  const remote = new Map<string, string>()
  const deps: BackupDeps = {
    gather: async () => state,
    replaceAll: async (s) => {
      replaced.push({ works: s.works })
    },
    createRemote: async (plaintext) => {
      created.push(plaintext)
      const id = `${created.length}`
      remote.set(id, plaintext)
      return { id, createdAt: created.length }
    },
    putLiveRemote: async (plaintext) => {
      const json = typeof plaintext === 'string' ? plaintext : await plaintext.text()
      live.push(json)
      remote.set('live', json)
      return 'ok' as const
    },
    getLiveRemote: async () => {
      const plaintext = remote.get('live')
      return plaintext === undefined ? null : { plaintext, etag: '"live-version"' }
    },
    getLiveMeta: async () =>
      remote.has('live') ? { exists: true, aiEditedAt: 1234 } : { exists: false, aiEditedAt: null },
    listRemote: async () =>
      [...remote.keys()].map((id) => ({ id, createdAt: Number(id), size: 0 })),
    getRemote: async (id) => remote.get(id) ?? null,
    deleteRemote: async (id) => remote.delete(id),
    now: () => 100,
    ...over,
  }
  return { deps, created, live, replaced, remote, state }
}

describe('createLocalBackupService（ローカル・ファイルバックアップ）', () => {
  const io = (state: BackupState, onReplace?: (s: BackupState) => void) => ({
    gather: async () => state,
    replaceAll: async (s: BackupState) => {
      onReplace?.(s)
    },
  })

  it('exportPlaintext は現在の全状態を CloudBackup 形式 JSON にする', async () => {
    const state: BackupState = {
      works: [work('a')],
      trash: [],
      profile: { penName: 'p' },
      activity: [],
      ideas: [{ id: 'i1', text: 'ネタ', createdAt: 1, updatedAt: 1 }],
      structures: [],
      plots: [],
      stagings: [],
      proofreads: [],
      nameDismissals: [],
      proofreadRules: [],
      gameAssets: [],
    }
    const svc = createLocalBackupService(io(state), () => 999)
    const back = deserializeBackup(await svc.exportPlaintext())
    expect(back.createdAt).toBe(999)
    expect(back.works.map((w) => w.id)).toEqual(['a'])
    expect(back.ideas.map((i) => i.id)).toEqual(['i1'])
  })

  it('restorePlaintext は JSON を全状態へ復元し replaceAll に渡す', async () => {
    let restored: BackupState | undefined
    const empty: BackupState = {
      works: [],
      trash: [],
      profile: {},
      activity: [],
      ideas: [],
      structures: [],
      plots: [],
      stagings: [],
      proofreads: [],
      nameDismissals: [],
      proofreadRules: [],
      gameAssets: [],
    }
    const svc = createLocalBackupService(
      io(empty, (s) => {
        restored = s
      }),
    )
    const json = serializeBackup(
      {
        works: [work('r')],
        trash: [],
        profile: {},
        activity: [],
        ideas: [{ id: 'i2', text: 'x', createdAt: 2, updatedAt: 2 }],
        plots: [
          {
            id: 'pl1',
            workId: 'w1',
            title: '本編プロット',
            sections: [{ id: 'sec1', title: '第一幕', beatIds: ['b1'] }],
            beats: [
              {
                id: 'b1',
                title: '出会い',
                castRefs: [],
                placeRefs: [],
                lineRefs: [],
                status: 'idea',
              },
            ],
            lines: [],
            foreshadows: [],
            secrets: [{ id: 's1', title: 'ユキの正体', truth: '管理AI' }],
            world: [{ id: 'n1', slot: 'rules', body: '死者は生き返らない', updatedAt: 4 }],
            updatedAt: 4,
          },
        ],
        structures: [
          { id: 'st1', workId: 'w1', kind: 'chart', nodes: [], edges: [], updatedAt: 3 },
        ],
        stagings: [
          { workId: 'w1', episodeId: 'e1', cues: [{ blockId: 'b1', speaker: '光' }], updatedAt: 4 },
        ],
        proofreads: [proofread('w1', 'e1', 4)],
        nameDismissals: [],
        proofreadRules: [],
        gameAssets: [],
      },
      5,
    )
    await svc.restorePlaintext(json)
    expect(restored?.works.map((w) => w.id)).toEqual(['r'])
    expect(restored?.ideas.map((i) => i.id)).toEqual(['i2'])
    // 構造データ（アウトライン／相関図／マインドマップ）
    expect(restored?.structures.map((s) => s.id)).toEqual(['st1'])
    // 推敲の判断（直す／このまま）
    expect(restored?.proofreads).toEqual([proofread('w1', 'e1', 4)])
    // プロット。ビート・秘密の真相・世界観設定まで、中身ごと戻ること
    expect(restored?.plots[0]).toMatchObject({
      id: 'pl1',
      beats: [{ id: 'b1', title: '出会い' }],
      secrets: [{ id: 's1', truth: '管理AI' }],
      world: [{ slot: 'rules', body: '死者は生き返らない' }],
    })
  })

  it('restorePlaintext は壊れた JSON で throw する', async () => {
    const empty: BackupState = {
      works: [],
      trash: [],
      profile: {},
      activity: [],
      ideas: [],
      structures: [],
      plots: [],
      stagings: [],
      proofreads: [],
      nameDismissals: [],
      proofreadRules: [],
      gameAssets: [],
    }
    await expect(createLocalBackupService(io(empty)).restorePlaintext('not json')).rejects.toThrow()
  })
})

describe('createBackupService', () => {
  it('Worker の Blob を再収集せずそのまま渡し、AI の競合を呼び出し元に伝える', async () => {
    const { deps } = makeDeps()
    const blob = new Blob(['{}'])
    const gather = vi.fn(deps.gather)
    const putLiveRemote = vi.fn(async () => 'ai_edit_pending' as const)
    const svc = createBackupService({
      ...deps,
      gather,
      prepareLive: async () => blob,
      putLiveRemote,
    })
    expect(await svc.pushLive()).toBe('ai_edit_pending')
    expect(gather).not.toHaveBeenCalled()
    expect(putLiveRemote).toHaveBeenCalledExactlyOnceWith(blob)
  })

  it('Worker が使えないときは従来どおり収集して送る', async () => {
    const { deps, live } = makeDeps({ prepareLive: async () => null })
    expect(await createBackupService(deps).pushLive()).toBe('ok')
    expect(deserializeBackup(live[0] ?? '').works[0]?.id).toBe('a')
  })

  it('Worker の準備中に全置換が走った場合は古い状態を送らない', async () => {
    const { deps } = makeDeps()
    const before = syncEpoch()
    const putLiveRemote = vi.fn(deps.putLiveRemote)
    const svc = createBackupService({
      ...deps,
      putLiveRemote,
      prepareLive: () => withSyncSuspended(async () => new Blob(['{}'])),
    })
    expect(await svc.pushLive()).toBe('failed')
    expect(syncEpoch()).toBeGreaterThan(before)
    expect(putLiveRemote).not.toHaveBeenCalled()
  })

  it('pushLive は現在の全状態をライブスナップショットに上書きする（版は作らない）', async () => {
    const { deps, live, created } = makeDeps()
    const svc = createBackupService(deps)
    await svc.pushLive()
    expect(JSON.parse(live[0] ?? '{}').works[0].id).toBe('a')
    expect(created).toHaveLength(0) // 版バックアップは作らない
  })

  it('pushLive は未取り込みの AI 編集があると ai_edit_pending を返す（AI の成果を守る）', async () => {
    const { deps } = makeDeps({ putLiveRemote: async () => 'ai_edit_pending' as const })
    expect(await createBackupService(deps).pushLive()).toBe('ai_edit_pending')
  })

  it('pullLive は取得した版に限って目印を消し、新しい更新との競合時も取り込み自体は成立する', async () => {
    const acknowledged: Array<{ force?: boolean; etag?: string } | undefined> = []
    const { deps, remote } = makeDeps({
      putLiveRemote: async (_plaintext, opts) => {
        acknowledged.push(opts)
        return 'failed' as const
      },
    })
    remote.set(
      'live',
      serializeBackup(
        {
          works: [work('L')],
          trash: [],
          profile: {},
          activity: [],
          ideas: [],
          structures: [],
          plots: [],
          stagings: [],
          proofreads: [],
          nameDismissals: [],
          proofreadRules: [],
          gameAssets: [],
        },
        5,
      ),
    )
    expect(await createBackupService(deps).pullLive()).toBe(true)
    expect(acknowledged).toEqual([{ force: true, etag: '"live-version"' }])
  })

  it('pullLive はライブを取り込み全置換する（無ければ false）', async () => {
    const { deps, replaced, remote } = makeDeps()
    remote.set(
      'live',
      serializeBackup(
        {
          works: [work('L')],
          trash: [],
          profile: {},
          activity: [],
          ideas: [],
          structures: [],
          plots: [],
          stagings: [],
          proofreads: [],
          nameDismissals: [],
          proofreadRules: [],
          gameAssets: [],
        },
        5,
      ),
    )
    const svc = createBackupService(deps)
    expect(await svc.pullLive()).toBe(true)
    expect(replaced[0]?.works.map((w) => w.id)).toEqual(['L'])

    const { deps: empty } = makeDeps()
    expect(await createBackupService(empty).pullLive()).toBe(false)
  })

  it('pullLive({backupCurrent:true}) は取り込み前に現在の状態を退避してから全置換する', async () => {
    const { deps, created, replaced, remote } = makeDeps()
    remote.set(
      'live',
      serializeBackup(
        {
          works: [work('L')],
          trash: [],
          profile: {},
          activity: [],
          ideas: [],
          structures: [],
          plots: [],
          stagings: [],
          proofreads: [],
          nameDismissals: [],
          proofreadRules: [],
          gameAssets: [],
        },
        5,
      ),
    )
    await createBackupService(deps).pullLive({ backupCurrent: true })
    // 置換前に現在（works=[a]）を安全退避している。
    expect(JSON.parse(created[0] ?? '{}').works[0].id).toBe('a')
    expect(replaced[0]?.works.map((w) => w.id)).toEqual(['L'])
  })

  it('liveInfo はライブの有無と AI 最終編集時刻を返す', async () => {
    const { deps, remote } = makeDeps()
    expect(await createBackupService(deps).liveInfo()).toEqual({ exists: false, aiEditedAt: null })
    remote.set('live', '{}')
    expect(await createBackupService(deps).liveInfo()).toEqual({ exists: true, aiEditedAt: 1234 })
  })

  it('backupNow は現在の全状態を直列化して保存する', async () => {
    const { deps, created } = makeDeps()
    const svc = createBackupService(deps)
    const res = await svc.backupNow()
    expect(res?.id).toBe('1')
    expect(JSON.parse(created[0] ?? '{}').works[0].id).toBe('a')
  })

  it('復元は既定では安全退避しない（バックアップを増やさない）', async () => {
    const target = serializeBackup(
      {
        works: [work('restored')],
        trash: [],
        profile: {},
        activity: [],
        ideas: [],
        structures: [],
        plots: [],
        stagings: [],
        proofreads: [],
        nameDismissals: [],
        proofreadRules: [],
        gameAssets: [],
      },
      50,
    )
    const { deps, created, replaced, remote } = makeDeps()
    remote.set('target', target)

    const svc = createBackupService(deps)
    const ok = await svc.restore('target')

    expect(ok).toBe(true)
    expect(created).toHaveLength(0) // 安全退避（作成）は起きない
    expect(replaced[0]?.works.map((w) => w.id)).toEqual(['restored']) // 全置換はする
  })

  it('復元は執筆活動（activity）もローカルへ全置換する', async () => {
    const day = { date: '2026-07-11', added: 40, removed: 0, net: 40, saves: 1, updatedAt: 9 }
    const target = serializeBackup(
      {
        works: [work('r')],
        trash: [],
        profile: {},
        activity: [day],
        ideas: [],
        structures: [],
        plots: [],
        stagings: [],
        proofreads: [],
        nameDismissals: [],
        proofreadRules: [],
        gameAssets: [],
      },
      50,
    )
    let restored: unknown
    const { deps, remote } = makeDeps({
      replaceAll: async (s) => {
        restored = s.activity
      },
    })
    remote.set('target', target)
    await createBackupService(deps).restore('target')
    expect(restored).toEqual([day])
  })

  it('復元はネタ帳（ideas）もローカルへ全置換する', async () => {
    const note = { id: 'i1', text: 'ネタ', createdAt: 5, updatedAt: 5 }
    const target = serializeBackup(
      {
        works: [work('r')],
        trash: [],
        profile: {},
        activity: [],
        ideas: [note],
        structures: [],
        plots: [],
        stagings: [],
        proofreads: [],
        nameDismissals: [],
        proofreadRules: [],
        gameAssets: [],
      },
      50,
    )
    let restored: unknown
    const { deps, remote } = makeDeps({
      replaceAll: async (s) => {
        restored = s.ideas
      },
    })
    remote.set('target', target)
    await createBackupService(deps).restore('target')
    expect(restored).toEqual([note])
  })

  it('復元は推敲の判断（proofreads）もローカルへ全置換する', async () => {
    const target = serializeBackup(
      {
        works: [work('r')],
        trash: [],
        profile: {},
        activity: [],
        ideas: [],
        structures: [],
        plots: [],
        stagings: [],
        proofreads: [proofread('w1', 'e1', 7)],
        nameDismissals: [],
        proofreadRules: [],
        gameAssets: [],
      },
      50,
    )
    let restored: unknown
    const { deps, remote } = makeDeps({
      replaceAll: async (s) => {
        restored = s.proofreads
      },
    })
    remote.set('target', target)
    await createBackupService(deps).restore('target')
    expect(restored).toEqual([proofread('w1', 'e1', 7)])
  })

  it('proofreads の無い旧バックアップの復元は、推敲の判断を空として渡す', async () => {
    const old = JSON.stringify({
      version: 1,
      createdAt: 1,
      works: [work('r')],
      trash: [],
      profile: {},
    })
    let restored: unknown
    const { deps, remote } = makeDeps({
      replaceAll: async (s) => {
        restored = s.proofreads
      },
    })
    remote.set('old', old)
    expect(await createBackupService(deps).restore('old')).toBe(true)
    expect(restored).toEqual([])
  })

  it('pullLive は推敲の判断（proofreads）も取り込む', async () => {
    let restored: unknown
    const { deps, remote } = makeDeps({
      replaceAll: async (s) => {
        restored = s.proofreads
      },
    })
    remote.set(
      'live',
      serializeBackup(
        {
          works: [work('L')],
          trash: [],
          profile: {},
          activity: [],
          ideas: [],
          structures: [],
          plots: [],
          stagings: [],
          proofreads: [proofread('w1', 'e2', 8)],
          nameDismissals: [],
          proofreadRules: [],
          gameAssets: [],
        },
        5,
      ),
    )
    await createBackupService(deps).pullLive()
    expect(restored).toEqual([proofread('w1', 'e2', 8)])
  })

  it('backupNow は推敲の判断（proofreads）も直列化する', async () => {
    const { deps, created, state } = makeDeps()
    const withProofread = { ...state, proofreads: [proofread('w1', 'e1', 3)] }
    const svc = createBackupService({ ...deps, gather: async () => withProofread })
    await svc.backupNow()
    expect(deserializeBackup(created[0] ?? '{}').proofreads).toEqual([proofread('w1', 'e1', 3)])
  })

  it('復元・ライブ取り込みは推敲で外した語も全置換に渡し、backupNow は直列化する', async () => {
    const withNames = (n: NameDismissals[]) =>
      serializeBackup(
        {
          works: [work('r')],
          trash: [],
          profile: {},
          activity: [],
          ideas: [],
          structures: [],
          plots: [],
          stagings: [],
          proofreads: [],
          nameDismissals: n,
          proofreadRules: [],
          gameAssets: [],
        },
        50,
      )
    const restored: unknown[] = []
    const { deps, remote, created, state } = makeDeps({
      replaceAll: async (s) => {
        restored.push(s.nameDismissals)
      },
    })
    remote.set('target', withNames([names('w1', 7)]))
    remote.set('live', withNames([names('w2', 8, 'ユキ')]))
    // 欄の無い旧バックアップは、外した語を空として渡す
    remote.set(
      'old',
      JSON.stringify({ version: 1, createdAt: 1, works: [work('r')], trash: [], profile: {} }),
    )
    const svc = createBackupService(deps)
    await svc.restore('target')
    await svc.pullLive()
    expect(await svc.restore('old')).toBe(true)
    expect(restored).toEqual([[names('w1', 7)], [names('w2', 8, 'ユキ')], []])

    const gathered = { ...state, nameDismissals: [names('w3', 3)] }
    await createBackupService({ ...deps, gather: async () => gathered }).backupNow()
    expect(deserializeBackup(created.at(-1) ?? '{}').nameDismissals).toEqual([names('w3', 3)])
  })

  it('復元・ライブ取り込みは推敲の作品の決まりも全置換に渡し、backupNow は直列化する', async () => {
    const withRules = (r: ProofreadRules[]) =>
      serializeBackup(
        {
          works: [work('r')],
          trash: [],
          profile: {},
          activity: [],
          ideas: [],
          structures: [],
          plots: [],
          stagings: [],
          proofreads: [],
          nameDismissals: [],
          proofreadRules: r,
          gameAssets: [],
        },
        50,
      )
    const restored: unknown[] = []
    const { deps, remote, created, state } = makeDeps({
      replaceAll: async (s) => {
        restored.push(s.proofreadRules)
      },
    })
    remote.set('target', withRules([rules('w1', 7)]))
    remote.set('live', withRules([rules('w2', 8, '来れる')]))
    // 欄の無い旧バックアップは、決まりを空として渡す
    remote.set(
      'old',
      JSON.stringify({ version: 1, createdAt: 1, works: [work('r')], trash: [], profile: {} }),
    )
    const svc = createBackupService(deps)
    await svc.restore('target')
    await svc.pullLive()
    expect(await svc.restore('old')).toBe(true)
    expect(restored).toEqual([[rules('w1', 7)], [rules('w2', 8, '来れる')], []])

    const gathered = { ...state, proofreadRules: [rules('w3', 3)] }
    await createBackupService({ ...deps, gather: async () => gathered }).backupNow()
    expect(deserializeBackup(created.at(-1) ?? '{}').proofreadRules).toEqual([rules('w3', 3)])
  })

  it('backupCurrent:true のときだけ、置換前に現在を安全退避してから全置換する', async () => {
    const target = serializeBackup(
      {
        works: [work('restored')],
        trash: [],
        profile: {},
        activity: [],
        ideas: [],
        structures: [],
        plots: [],
        stagings: [],
        proofreads: [],
        nameDismissals: [],
        proofreadRules: [],
        gameAssets: [],
      },
      50,
    )
    const { deps, created, replaced, remote } = makeDeps()
    remote.set('target', target)

    const svc = createBackupService(deps)
    await svc.restore('target', { backupCurrent: true })

    // 置換前に現在（works=[a]）を安全退避している。
    expect(JSON.parse(created[0] ?? '{}').works[0].id).toBe('a')
    expect(replaced[0]?.works.map((w) => w.id)).toEqual(['restored'])
  })

  it('壊れたバックアップは検証で弾き、全置換しない（データ保護）', async () => {
    const { deps, replaced, remote } = makeDeps()
    remote.set('broken', '{"version":999}') // スキーマ不正
    const svc = createBackupService(deps)
    await expect(svc.restore('broken')).rejects.toThrow()
    expect(replaced).toHaveLength(0) // 置換は起きていない
  })

  it('取得できない（null）なら false・全置換しない', async () => {
    const { deps, replaced } = makeDeps({ getRemote: async () => null })
    const svc = createBackupService(deps)
    expect(await svc.restore('missing')).toBe(false)
    expect(replaced).toHaveLength(0)
  })

  it('list / remove を委譲する', async () => {
    const del = vi.fn(async () => true)
    const { deps, remote } = makeDeps({ deleteRemote: del })
    remote.set('x', '{}')
    const svc = createBackupService(deps)
    expect((await svc.list()).map((b) => b.id)).toContain('x')
    await svc.remove('x')
    expect(del).toHaveBeenCalledWith('x')
  })
})

describe('全置換（復元・AI の変更の取り込み）は自動同期と排他で走る', () => {
  it('createLocalBackupIO の replaceAll は sync-gate の中で実行される', async () => {
    const io = createLocalBackupIO()
    const before = syncEpoch()
    const running = io.replaceAll({
      works: [],
      trash: [],
      profile: {},
      activity: [],
      ideas: [],
      structures: [],
      plots: [],
      stagings: [],
      proofreads: [],
      nameDismissals: [],
      proofreadRules: [],
      gameAssets: [],
    })
    // 置換の最中は保留＝走っている reconcile が base を書き戻さない（誤 purge の防止）。
    expect(isSyncSuspended()).toBe(true)
    await running
    expect(isSyncSuspended()).toBe(false)
    expect(syncEpoch()).toBe(before + 2) // 開始と終了で世代が進む＝実行中の同期は stale になる
  })
})

describe('createLocalBackupIO（IndexedDB 上の全状態）', () => {
  const emptyState = (): BackupState => ({
    works: [],
    trash: [],
    profile: {},
    activity: [],
    ideas: [],
    structures: [],
    plots: [],
    stagings: [],
    proofreads: [],
    nameDismissals: [],
    proofreadRules: [],
    gameAssets: [],
  })

  it('gather は推敲の判断を集め、replaceAll は推敲の判断を全置換する', async () => {
    const io = createLocalBackupIO()
    const repo = new ProofreadRepository(new IdbStore('novel-studio'))
    await io.replaceAll(emptyState())
    await repo.save(proofread('w1', 'e1', 1))
    await repo.save(proofread('w1', 'e2', 2))

    const gathered = await io.gather()
    expect(gathered.proofreads.map((r) => r.episodeId).sort()).toEqual(['e1', 'e2'])

    // 復元：バックアップに無い判断は消え、バックアップの判断だけが残る
    await io.replaceAll({ ...emptyState(), proofreads: [proofread('w2', 'e9', 5)] })
    expect(await repo.list()).toEqual([proofread('w2', 'e9', 5)])
    expect((await io.gather()).proofreads).toEqual([proofread('w2', 'e9', 5)])
  })

  it('gather は推敲で外した語を集め、replaceAll は外した語だけを全置換する', async () => {
    const io = createLocalBackupIO()
    const kv = new IdbStore('novel-studio')
    const repo = new NameDismissalRepository(kv)
    const proofreads = new ProofreadRepository(kv)
    await io.replaceAll(emptyState())
    await repo.save(names('w1', 1))
    await repo.save(names('w2', 2))
    await proofreads.save(proofread('w1', 'e1', 1))

    const gathered = await io.gather()
    expect(gathered.nameDismissals.map((r) => r.workId).sort()).toEqual(['w1', 'w2'])
    // 推敲の判断（proofread:）の一覧に外した語（proofread-names:）が混ざらない
    expect(gathered.proofreads).toEqual([proofread('w1', 'e1', 1)])

    // 復元：バックアップに無い記録は消え、バックアップの記録だけが残る
    await io.replaceAll({
      ...emptyState(),
      proofreads: [proofread('w1', 'e1', 1)],
      nameDismissals: [names('w9', 5, 'ミナト')],
    })
    expect(await repo.list()).toEqual([names('w9', 5, 'ミナト')])
    expect((await io.gather()).nameDismissals).toEqual([names('w9', 5, 'ミナト')])
    expect(await proofreads.list()).toEqual([proofread('w1', 'e1', 1)])
  })

  it('gather は推敲の作品の決まりを集め、replaceAll は決まりだけを全置換する（COT-62）', async () => {
    const io = createLocalBackupIO()
    const kv = new IdbStore('novel-studio')
    const repo = new ProofreadRulesRepository(kv)
    const proofreads = new ProofreadRepository(kv)
    const nameRepo = new NameDismissalRepository(kv)
    await io.replaceAll(emptyState())
    await repo.save(rules('w1', 1))
    await repo.save(rules('w2', 2))
    await proofreads.save(proofread('w1', 'e1', 1))
    await nameRepo.save(names('w1', 1))

    const gathered = await io.gather()
    expect(gathered.proofreadRules.map((r) => r.workId).sort()).toEqual(['w1', 'w2'])
    // 推敲の判断（proofread:）・外した語（proofread-names:）の一覧に決まり（proofread-rules:）が混ざらない
    expect(gathered.proofreads).toEqual([proofread('w1', 'e1', 1)])
    expect(gathered.nameDismissals).toEqual([names('w1', 1)])

    // 復元：バックアップに無い記録は消え、バックアップの記録だけが残る
    await io.replaceAll({
      ...emptyState(),
      proofreads: [proofread('w1', 'e1', 1)],
      nameDismissals: [names('w1', 1)],
      proofreadRules: [rules('w9', 5, '出れる')],
    })
    expect(await repo.list()).toEqual([rules('w9', 5, '出れる')])
    expect((await io.gather()).proofreadRules).toEqual([rules('w9', 5, '出れる')])
    expect(await proofreads.list()).toEqual([proofread('w1', 'e1', 1)])
    expect(await nameRepo.list()).toEqual([names('w1', 1)])
  })
})
