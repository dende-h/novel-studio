import { describe, expect, it } from 'vitest'
import {
  BlockSchema,
  clampEpisodeTitle,
  EPISODE_TITLE_MAX,
  EpisodeSchema,
  GlossaryEntrySchema,
  InlineSchema,
  PLATFORM_GENRES,
  WorkPlatformSchema,
  WorkSchema,
} from './index'

describe('InlineSchema（ref 追加・P1）', () => {
  it('GSC1: ref を受理する', () => {
    expect(InlineSchema.safeParse({ type: 'ref', name: 'アリス' }).success).toBe(true)
  })

  it('GSC2: ref の name 欠落を拒否する', () => {
    expect(InlineSchema.safeParse({ type: 'ref' }).success).toBe(false)
  })

  it('既存 inline（text/ruby/傍点）は引き続き受理（回帰）', () => {
    expect(InlineSchema.safeParse({ type: 'text', text: 'x' }).success).toBe(true)
    expect(InlineSchema.safeParse({ type: 'ruby', base: '漢', reading: 'かん' }).success).toBe(true)
    expect(InlineSchema.safeParse({ type: 'emphasisDots', text: '強' }).success).toBe(true)
  })
})

describe('WorkSchema（glossary 相乗り・P1）', () => {
  const base = { id: 'w1', title: '作', episodes: [] }

  it('GSC3: glossary 省略の旧 Work を許容（後方互換）', () => {
    expect(WorkSchema.safeParse(base).success).toBe(true)
  })

  it('glossary 配列を持つ Work を受理', () => {
    const entry = {
      id: 'g1',
      name: 'アリス',
      aliases: [],
      createdAt: 1,
      updatedAt: 1,
    }
    expect(WorkSchema.safeParse({ ...base, glossary: [entry] }).success).toBe(true)
  })
})

describe('BlockSchema（sceneBreak 廃止・後方互換）', () => {
  it('paragraph を受理する', () => {
    expect(
      BlockSchema.safeParse({ id: 'b1', type: 'paragraph', inlines: [{ type: 'text', text: 'x' }] })
        .success,
    ).toBe(true)
  })

  it('旧 sceneBreak ブロックは空段落へ正規化される（読込互換）', () => {
    expect(BlockSchema.parse({ id: 'b2', type: 'sceneBreak' })).toEqual({
      id: 'b2',
      type: 'paragraph',
      inlines: [],
    })
  })

  it('sceneBreak を含む旧 Work も弾かず読み込める', () => {
    const res = WorkSchema.safeParse({
      id: 'w1',
      title: '作',
      episodes: [{ id: 'e1', title: '一', blocks: [{ id: 'b1', type: 'sceneBreak' }] }],
    })
    expect(res.success).toBe(true)
    if (res.success) {
      expect(res.data.episodes[0]?.blocks[0]).toEqual({ id: 'b1', type: 'paragraph', inlines: [] })
    }
  })
})

describe('GlossaryEntrySchema（P1）', () => {
  const valid = { id: 'g1', name: 'アリス', aliases: ['アリサ'], createdAt: 1, updatedAt: 2 }

  it('GSC4: 必須項目を満たす entry を受理', () => {
    expect(GlossaryEntrySchema.safeParse(valid).success).toBe(true)
  })

  it('任意項目（category/reading/summary/body）も受理', () => {
    expect(
      GlossaryEntrySchema.safeParse({
        ...valid,
        category: '人物',
        reading: 'ありす',
        summary: '主人公',
        body: '詳細',
      }).success,
    ).toBe(true)
  })

  it('GSC5: name 欠落を拒否', () => {
    const { name, ...noName } = valid
    expect(GlossaryEntrySchema.safeParse(noName).success).toBe(false)
  })
})

describe('WorkPlatformSchema（コトノハ-grove- への投稿設定）', () => {
  const base = { id: 'w1', title: '作', episodes: [] }

  it('platform 省略の旧 Work を許容（後方互換）', () => {
    expect(WorkSchema.safeParse(base).success).toBe(true)
  })

  it('すべて任意なので空オブジェクトも受理する', () => {
    expect(WorkPlatformSchema.safeParse({}).success).toBe(true)
  })

  it('契約どおりの設定一式を受理する', () => {
    const res = WorkPlatformSchema.safeParse({
      genre: 'ファンタジー',
      tags: ['異世界', '長編'],
      declaredAllAges: true,
      declaredOriginal: true,
      visibility: 'public',
      isCompleted: false,
      kind: 'serial',
    })
    expect(res.success).toBe(true)
  })

  it('visibility / kind は決められた値以外を拒否する', () => {
    expect(WorkPlatformSchema.safeParse({ visibility: 'private' }).success).toBe(false)
    expect(WorkPlatformSchema.safeParse({ kind: 'novel' }).success).toBe(false)
  })

  it('ジャンルは固定6種の外でも保存はできる（採否は コトノハ-grove- 側の判断）', () => {
    expect(WorkPlatformSchema.safeParse({ genre: 'ホラー' }).success).toBe(true)
  })

  it('ローカル専用の投稿記録（lastPublishedAt / URL）も保持できる', () => {
    const res = WorkSchema.safeParse({
      ...base,
      platform: {
        visibility: 'public',
        lastPublishedAt: 1_700_000_000_000,
        workUrl: 'https://platform.example/works/x',
        manageUrl: 'https://platform.example/dashboard/works/x/episodes',
      },
    })
    expect(res.success).toBe(true)
    if (res.success) expect(res.data.platform?.lastPublishedAt).toBe(1_700_000_000_000)
  })

  it('grove 同期メタ情報（groveWorkId / groveSyncedAt）を任意で保持できる', () => {
    const without = WorkSchema.safeParse(base)
    expect(without.success).toBe(true)
    const withMeta = WorkSchema.safeParse({
      ...base,
      groveWorkId: 'grove-uuid-1',
      groveSyncedAt: '2026-12-05T03:00:00.000Z',
    })
    expect(withMeta.success).toBe(true)
    if (withMeta.success) {
      expect(withMeta.data.groveWorkId).toBe('grove-uuid-1')
      expect(withMeta.data.groveSyncedAt).toBe('2026-12-05T03:00:00.000Z')
    }
  })

  it('固定ジャンルは コトノハ-grove- （grove）の GENRES と同一・同順', () => {
    expect(PLATFORM_GENRES).toEqual([
      'ファンタジー',
      'ミステリー',
      'SF',
      '歴史',
      '恋愛',
      'ホラー',
      '社会',
      '児童',
      'サスペンス',
      '冒険',
      'その他',
    ])
  })
})

describe('話タイトルの上限', () => {
  it('50文字までは変えず、超えた分を文字単位で切り詰める', () => {
    expect(EPISODE_TITLE_MAX).toBe(50)
    expect(clampEpisodeTitle('第1話')).toBe('第1話')
    expect(clampEpisodeTitle('あ'.repeat(50))).toBe('あ'.repeat(50))
    expect(clampEpisodeTitle('あ'.repeat(51))).toBe('あ'.repeat(50))
    // サロゲートペア（𠮷）を割らない
    expect(clampEpisodeTitle('𠮷'.repeat(60))).toBe('𠮷'.repeat(50))
  })

  it('上限を入れる前に保存した長いタイトルも、スキーマでは弾かない', () => {
    const long = 'あ'.repeat(120)
    expect(EpisodeSchema.parse({ id: 'e1', title: long, blocks: [] }).title).toBe(long)
  })
})
