import { describe, expect, it } from 'vitest'
import type { Work } from '../schema'
import { zipStore } from '../zip'
import { readBackupArchive } from './archive'
import { type BackupState, deserializeBackup, serializeBackup } from './index'

const work = (id: string, title = 'T'): Work => ({ id, title, episodes: [], updatedAt: 100 })

const state: BackupState = {
  works: [work('w1', '作品1'), work('w2', '作品2')],
  trash: [{ work: work('t1', 'ゴミ'), trashedAt: 500 }],
  profile: { penName: '紫式部' },
  activity: [{ date: '2026-07-12', added: 100, removed: 0, net: 100, saves: 1, updatedAt: 1 }],
  ideas: [{ id: 'i1', text: 'ネタ', createdAt: 10, updatedAt: 10 }],
  structures: [{ id: 's1', workId: 'w1', kind: 'outline', nodes: [], edges: [], updatedAt: 20 }],
  plots: [
    {
      id: 'p1',
      workId: 'w1',
      title: '本編プロット',
      sections: [{ id: 'sec1', title: '第一幕', beatIds: [] }],
      beats: [],
      lines: [],
      foreshadows: [],
      secrets: [],
      world: [{ id: 'n1', slot: 'rules', body: '死者は生き返らない', updatedAt: 25 }],
      updatedAt: 30,
    },
  ],
  stagings: [
    { workId: 'w1', episodeId: 'e1', cues: [{ blockId: 'b1', speaker: '光' }], updatedAt: 40 },
  ],
  proofreads: [
    {
      workId: 'w1',
      episodeId: 'e1',
      decisions: [
        {
          blockId: 'b1',
          code: 'variant',
          text: '出来る',
          nth: 0,
          occurrence: 1,
          anchor: 'contains',
          verdict: 'fix',
          message: '「できる」と書く箇所があります',
          decidedAt: 45,
        },
      ],
      updatedAt: 45,
    },
  ],
  nameDismissals: [
    {
      workId: 'w1',
      words: [
        { text: 'アカリ', at: 46 },
        { text: '星見台', at: 47 },
      ],
      updatedAt: 47,
    },
  ],
  proofreadRules: [
    {
      workId: 'w1',
      exceptions: [
        { key: 'ra-nuki:見れる', label: '見れる', at: 48 },
        {
          key: 'variant:dict:kodomo',
          label: '子供・子ども',
          forms: ['子供', '子ども'],
          at: 48,
        },
      ],
      preferences: [
        {
          group: 'dict:numeral:人',
          preferred: '漢数字',
          forms: ['算用', '漢数字'],
          numeral: '人',
          at: 49,
        },
      ],
      declined: [
        { kind: 'exception', key: 'successive-word:言った', label: '言った言った', at: 49 },
      ],
      updatedAt: 49,
    },
  ],
  gameAssets: [
    {
      id: 'ga1',
      kind: 'bg',
      name: '自作の教室',
      dataUrl: 'data:image/webp;base64,SGk=',
      tone: ['#111111', '#222222', '#333333'],
      createdAt: 50,
    },
  ],
}

describe('serializeBackup / deserializeBackup（全体バックアップの直列化）', () => {
  it('全状態（作品・ゴミ箱・プロフィール・時刻）を往復できる', () => {
    const json = serializeBackup(state, 1234)
    const back = deserializeBackup(json)
    expect(back.version).toBe(1)
    expect(back.createdAt).toBe(1234)
    expect(back.works.map((w) => w.id)).toEqual(['w1', 'w2'])
    expect(back.trash).toEqual([{ work: work('t1', 'ゴミ'), trashedAt: 500 }])
    expect(back.profile).toEqual({ penName: '紫式部' })
    expect(back.activity.map((a) => a.date)).toEqual(['2026-07-12'])
    expect(back.ideas.map((i) => i.id)).toEqual(['i1'])
    expect(back.structures.map((s) => s.id)).toEqual(['s1'])
  })

  it('activity 欠落の旧バックアップ（version 1）も既定 [] で復元できる（後方互換）', () => {
    const old = JSON.stringify({ version: 1, createdAt: 1, works: [], trash: [], profile: {} })
    expect(deserializeBackup(old).activity).toEqual([])
  })

  it('ideas 欠落の旧バックアップ（version 1）も既定 [] で復元できる（後方互換）', () => {
    const old = JSON.stringify({
      version: 1,
      createdAt: 1,
      works: [],
      trash: [],
      profile: {},
      activity: [],
    })
    expect(deserializeBackup(old).ideas).toEqual([])
  })

  it('structures 欠落の旧バックアップも既定 [] で復元できる（後方互換）', () => {
    const old = JSON.stringify({
      version: 1,
      createdAt: 1,
      works: [],
      trash: [],
      profile: {},
      activity: [],
      ideas: [],
    })
    expect(deserializeBackup(old).structures).toEqual([])
  })

  it('proofreads 欠落の旧バックアップも既定 [] で読め、ほかの項目は残る（後方互換）', () => {
    const old = JSON.stringify({
      version: 1,
      createdAt: 1,
      works: [work('w1')],
      trash: [],
      profile: {},
      activity: [],
      ideas: [],
      structures: [],
      plots: [],
      stagings: [{ workId: 'w1', episodeId: 'e1', cues: [], updatedAt: 1 }],
      gameAssets: [],
    })
    const back = deserializeBackup(old)
    expect(back.proofreads).toEqual([])
    expect(back.works.map((w) => w.id)).toEqual(['w1'])
    expect(back.stagings).toHaveLength(1)
  })

  it('推敲の判断を往復できる（未知の verdict・code も落とさない）', () => {
    const withUnknown: BackupState = {
      ...state,
      proofreads: [
        ...state.proofreads,
        {
          workId: 'w2',
          episodeId: 'e9',
          decisions: [
            {
              blockId: 'b2',
              code: 'future-rule',
              text: '何か',
              nth: 2,
              anchor: 'lineStart',
              verdict: 'later',
              decidedAt: 60,
            },
          ],
          updatedAt: 60,
        },
      ],
    }
    const back = deserializeBackup(serializeBackup(withUnknown, 0))
    expect(back.proofreads).toEqual(withUnknown.proofreads)
  })

  it('推敲で外した語を往復できる', () => {
    const back = deserializeBackup(serializeBackup(state, 0))
    expect(back.nameDismissals).toEqual(state.nameDismissals)
  })

  it('nameDismissals 欠落の旧バックアップも既定 [] で読め、ほかの項目は残る（後方互換）', () => {
    const old = JSON.stringify({
      version: 1,
      createdAt: 1,
      works: [work('w1')],
      trash: [],
      profile: {},
      proofreads: state.proofreads,
    })
    const back = deserializeBackup(old)
    expect(back.nameDismissals).toEqual([])
    expect(back.works.map((w) => w.id)).toEqual(['w1'])
    expect(back.proofreads).toEqual(state.proofreads)
  })

  it('外した語の壊れた要素だけを捨て、ほかの要素とバックアップ全体は復元できる', () => {
    const ok = { workId: 'w2', words: [{ text: 'ユキ', at: 5 }], updatedAt: 5 }
    // words を持たない旧い形は既定 [] で読める（壊れた扱いにしない）
    const noWords = { workId: 'w3', updatedAt: 6 }
    const json = JSON.stringify({
      ...JSON.parse(serializeBackup(state, 9)),
      nameDismissals: [
        ok,
        { workId: 'w4', words: 'broken', updatedAt: 7 },
        null,
        'garbage',
        { words: [], updatedAt: 8 },
        noWords,
      ],
    })
    const back = deserializeBackup(json)
    expect(back.nameDismissals).toEqual([ok, { workId: 'w3', words: [], updatedAt: 6 }])
    expect(back.works.map((w) => w.id)).toEqual(['w1', 'w2'])
    expect(back.proofreads).toEqual(state.proofreads)
    expect(back.createdAt).toBe(9)
  })

  it('推敲の作品の決まりを往復できる（COT-62）', () => {
    const back = deserializeBackup(serializeBackup(state, 0))
    expect(back.proofreadRules).toEqual(state.proofreadRules)
  })

  it('proofreadRules 欠落の旧バックアップも既定 [] で読め、ほかの項目は残る（後方互換）', () => {
    const old = JSON.stringify({
      version: 1,
      createdAt: 1,
      works: [work('w1')],
      trash: [],
      profile: {},
      proofreads: state.proofreads,
      nameDismissals: state.nameDismissals,
    })
    const back = deserializeBackup(old)
    expect(back.proofreadRules).toEqual([])
    expect(back.works.map((w) => w.id)).toEqual(['w1'])
    expect(back.proofreads).toEqual(state.proofreads)
    expect(back.nameDismissals).toEqual(state.nameDismissals)
  })

  it('作品の決まりの壊れた要素だけを捨て、ほかの要素とバックアップ全体は復元できる', () => {
    const ok = {
      workId: 'w2',
      exceptions: [{ key: 'ra-nuki:来れる', label: '来れる', at: 5 }],
      preferences: [],
      declined: [],
      updatedAt: 5,
    }
    // 中の配列を持たない形は既定 [] で読める（壊れた扱いにしない）
    const bare = { workId: 'w3', updatedAt: 6 }
    const json = JSON.stringify({
      ...JSON.parse(serializeBackup(state, 9)),
      proofreadRules: [
        ok,
        { workId: 'w4', exceptions: 'broken', updatedAt: 7 },
        null,
        'garbage',
        { exceptions: [], updatedAt: 8 },
        { workId: 'w5' },
        bare,
      ],
    })
    const back = deserializeBackup(json)
    expect(back.proofreadRules).toEqual([
      ok,
      { workId: 'w3', exceptions: [], preferences: [], declined: [], updatedAt: 6 },
    ])
    expect(back.works.map((w) => w.id)).toEqual(['w1', 'w2'])
    expect(back.nameDismissals).toEqual(state.nameDismissals)
    expect(back.createdAt).toBe(9)
  })

  it('version 不正は弾く（壊れた/将来形のバックアップを復元しない）', () => {
    const bad = JSON.stringify({ version: 999, createdAt: 1, works: [], trash: [], profile: {} })
    expect(() => deserializeBackup(bad)).toThrow()
  })

  it('スキーマ不正（works が配列でない）は弾く', () => {
    const bad = JSON.stringify({ version: 1, createdAt: 1, works: {}, trash: [], profile: {} })
    expect(() => deserializeBackup(bad)).toThrow()
  })

  it('空状態も往復できる', () => {
    const json = serializeBackup(
      {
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
      },
      0,
    )
    const back = deserializeBackup(json)
    expect(back.works).toEqual([])
    expect(back.trash).toEqual([])
    expect(back.nameDismissals).toEqual([])
    expect(back.proofreadRules).toEqual([])
  })
})

describe('世界観設定の保全', () => {
  // world は Plot の一部なので、バックアップ・復元・クラウド同期の器へ自動的に相乗りする。
  // ただし「相乗りしているつもり」で落ちるのが一番怖いので、往復で残ることを明示的に固定する。
  it('書き出し → 読み込みの往復で世界観設定が残る', () => {
    const round = deserializeBackup(serializeBackup(state, 0))
    expect(round.plots[0]?.world).toEqual([
      { id: 'n1', slot: 'rules', body: '死者は生き返らない', updatedAt: 25 },
    ])
  })
})

describe('廃止機能（朗読バックアップ）の後方互換', () => {
  it('narrations フィールドを含む旧 JSON バックアップを取り込んでも壊れずに復元できる', () => {
    const legacy = JSON.stringify({
      ...JSON.parse(serializeBackup(state, 1234)),
      narrations: [{ record: { settings: { workId: 'w1' } }, audio: { s1: '0'.repeat(64) } }],
    })
    const back = deserializeBackup(legacy)
    expect(back.works.map((w) => w.id)).toEqual(['w1', 'w2'])
    expect('narrations' in back).toBe(false)
  })

  it('旧 ZIP バックアップ（backup.json + mp3）から backup.json を取り出せる', () => {
    const json = serializeBackup(state, 1234)
    const fakeHash = 'a'.repeat(64)
    const zip = zipStore([
      { path: 'backup.json', data: json },
      { path: `${fakeHash}.mp3`, data: new Uint8Array([1, 2, 3]) },
    ])
    const extracted = readBackupArchive(zip)
    expect(deserializeBackup(extracted.json).works.map((w) => w.id)).toEqual(['w1', 'w2'])
  })
})
