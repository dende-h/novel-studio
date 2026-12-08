import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { parseEpisodeBody } from '@/core/parser/parseNotation'
import type { Work } from '@/core/schema'

// この版は効果音を隠している（features.ts）。音声を載せると v6 を名乗る仕組みはここで検証し続ける
// （フラグが落ちていると音声は参照されず同梱もされない＝v5 以下のまま）
vi.mock('@/core/game/features', () => ({ GAME_FEATURES: { se: true, bgm: true, sprite: true } }))

/**
 * platform への直接投稿クライアント。
 * 失敗時にユーザーへ何を見せるかまで含めて固定する
 * （通信断・未サインイン・作者未登録は、それぞれ出す文言と導線が違う）。
 */

const ORIGIN = 'https://platform.example'
const work: Work = { id: 'w1', title: '作品', episodes: [] }

async function loadModule() {
  vi.stubEnv('VITE_PLATFORM_ORIGIN', ORIGIN)
  vi.resetModules()
  return import('./publish')
}

beforeEach(() => {
  vi.restoreAllMocks()
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('publishWorkToPlatform', () => {
  it('Clerk の JWT を Bearer で載せ、schemaVersion 付きで送る', async () => {
    const { publishWorkToPlatform } = await loadModule()
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({ ok: true, created: true, manageUrl: '/dashboard/works/x/episodes' }),
        {
          status: 201,
        },
      ),
    )
    vi.stubGlobal('fetch', fetchMock)

    const result = await publishWorkToPlatform(async () => 'jwt-token', work)

    expect(fetchMock).toHaveBeenCalledOnce()
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe(`${ORIGIN}/api/import/kotonoha`)
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer jwt-token')
    expect(JSON.parse(init.body as string)).toEqual({
      schemaVersion: 9,
      work: { ...work, platform: { visibility: 'draft' } },
    })
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.created).toBe(true)
      // 確認先は platform の絶対URLにして、そのまま開けるようにする
      expect(result.manageUrl).toBe(`${ORIGIN}/dashboard/works/x/episodes`)
    }
  })

  it('未サインインなら fetch せずに案内を返す', async () => {
    const { publishWorkToPlatform } = await loadModule()
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    const result = await publishWorkToPlatform(async () => null, work)

    expect(fetchMock).not.toHaveBeenCalled()
    expect(result).toEqual({ ok: false, message: '公開するにはサインインが必要です' })
  })

  it('作者未登録なら登録先の絶対URLを添えて返す', async () => {
    const { publishWorkToPlatform } = await loadModule()
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            error: 'not-author',
            message: '作者登録が必要です',
            registerUrl: '/dashboard',
          }),
          {
            status: 403,
          },
        ),
      ),
    )

    const result = await publishWorkToPlatform(async () => 'jwt', work)

    expect(result.ok).toBe(false)
    if (!result.ok && !result.conflict) {
      expect(result.message).toBe('作者登録が必要です')
      expect(result.registerUrl).toBe(`${ORIGIN}/dashboard`)
      // 公開ページはこの印で、先方へ飛ばさずその場に登録フォームを出す
      expect(result.needsAuthor).toBe(true)
    }
  })

  it('通信に失敗したら接続エラーの文言を返す', async () => {
    const { publishWorkToPlatform } = await loadModule()
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network down')))

    const result = await publishWorkToPlatform(async () => 'jwt', work)

    expect(result).toEqual({
      ok: false,
      message: '公開先に接続できませんでした。通信環境を確認してください',
    })
  })

  it('本文が読めないエラー応答でもステータスから文言を決める', async () => {
    const { publishWorkToPlatform } = await loadModule()
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('not json', { status: 413 })))

    const result = await publishWorkToPlatform(async () => 'jwt', work)

    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.message).toBe('作品が大きすぎます。話を分けて送ってください')
    }
  })

  it('公開先が未設定なら投稿を試みない', async () => {
    vi.stubEnv('VITE_PLATFORM_ORIGIN', '')
    vi.resetModules()
    const { publishWorkToPlatform, isPublishAvailable } = await import('./publish')
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    expect(isPublishAvailable).toBe(false)
    const result = await publishWorkToPlatform(async () => 'jwt', work)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(result).toEqual({ ok: false, message: '公開先が設定されていません' })
  })
})

describe('toPlatformPayload（送信する投稿設定の組み立て）', () => {
  it('契約にあるキーだけを残し、ローカル専用の記録は落とす', async () => {
    const { toPlatformPayload } = await loadModule()

    expect(
      toPlatformPayload({
        genre: 'SF',
        tags: ['宇宙'],
        declaredAllAges: true,
        declaredOriginal: true,
        visibility: 'public',
        isCompleted: false,
        kind: 'serial',
        lastPublishedAt: 123,
        workUrl: 'https://platform.example/works/x',
        manageUrl: 'https://platform.example/dashboard',
      }),
    ).toEqual({
      genre: 'SF',
      tags: ['宇宙'],
      declaredAllAges: true,
      declaredOriginal: true,
      visibility: 'public',
      isCompleted: false,
      kind: 'serial',
    })
  })

  it('契約のキーが1つも無ければ undefined（＝platform ごと省略して v1 相当にする）', async () => {
    const { toPlatformPayload } = await loadModule()
    expect(toPlatformPayload(undefined)).toBeUndefined()
    expect(toPlatformPayload({})).toBeUndefined()
    expect(toPlatformPayload({ lastPublishedAt: 1 })).toBeUndefined()
  })

  it('false や空配列は「指定なし」ではないので残す', async () => {
    const { toPlatformPayload } = await loadModule()
    expect(toPlatformPayload({ declaredAllAges: false, tags: [] })).toEqual({
      declaredAllAges: false,
      tags: [],
    })
  })
})

describe('toBundleWork（送信するバンドルの work）', () => {
  it('ローカル専用キーを落とした platform に差し替える', async () => {
    const { toBundleWork } = await loadModule()
    const bundle = toBundleWork({
      ...work,
      platform: { visibility: 'draft', lastPublishedAt: 999, manageUrl: 'https://x/dashboard' },
    })
    expect(bundle.platform).toEqual({ visibility: 'draft' })
  })

  it('公開話がない作品は投稿設定がなくても下書きにする', async () => {
    const { toBundleWork } = await loadModule()
    const bundle = toBundleWork({ ...work, platform: { lastPublishedAt: 999 } })
    expect(bundle.platform).toEqual({ visibility: 'draft' })
  })

  // 用語集そのものは読者へ送る（先方が段階公開する）。その中の作者メモだけは非公開の器なので、
  // 他の項目を巻き込まずに、ここで確実に落ちることを固定する。
  it('用語集は送るが、作者メモだけは落とす（公開情報は summary へ一本化）', async () => {
    const { toBundleWork } = await loadModule()
    const bundle = toBundleWork({
      ...work,
      glossary: [
        {
          id: 'g1',
          name: 'ミア',
          aliases: ['少女'],
          summary: '旅の同行者',
          body: '本文に出る詳しい説明',
          authorNote: '正体は管理AI。第六編まで伏せる',
          dialog: { secret: { text: '帳の向こう' }, title: { text: '同行者', public: true } },
          dialogVersion: 1,
          createdAt: 1,
          updatedAt: 2,
        },
      ],
    })
    const entry = bundle.glossary?.[0]
    expect(entry).toBeDefined()
    expect('authorNote' in (entry ?? {})).toBe(false)
    // 対話ノートは第 1 段では契約に載せない（「読者に見せる」の答えも含めて落とす）
    expect('dialog' in (entry ?? {})).toBe(false)
    expect('dialogVersion' in (entry ?? {})).toBe(false)
    // 旧形式（summary + body）は summary へ結合して送る＝先方は summary だけで公開情報の全文
    expect('body' in (entry ?? {})).toBe(false)
    expect(entry).toMatchObject({
      id: 'g1',
      name: 'ミア',
      aliases: ['少女'],
      summary: '旅の同行者\n\n本文に出る詳しい説明',
    })
  })

  it('用語集を持たない作品では glossary キーが生えない', async () => {
    const { toBundleWork } = await loadModule()
    expect('glossary' in toBundleWork(work)).toBe(false)
  })

  it('送信本体にもローカル専用キーは載らない', async () => {
    const { publishWorkToPlatform } = await loadModule()
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    await publishWorkToPlatform(async () => 'jwt', {
      ...work,
      platform: { visibility: 'public', lastPublishedAt: 42 },
    })

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(JSON.parse(init.body as string)).toEqual({
      schemaVersion: 9,
      work: { ...work, platform: { visibility: 'draft' } },
    })
  })
})

describe('toBundleEpisodes（話ごとの公開状態・契約 v3）', () => {
  const withEpisodes: Work = {
    ...work,
    episodes: [
      { id: 'e1', title: '第一話', blocks: [] },
      { id: 'e2', title: '第二話', blocks: [] },
    ],
  }

  it('記録のない話には旧形式の作品の公開状態を使う', async () => {
    const { toBundleEpisodes } = await loadModule()
    const episodes = toBundleEpisodes({
      ...withEpisodes,
      platform: { visibility: 'public', episodeVisibility: { e2: 'draft' } },
    })

    expect(episodes.map((e) => e.visibility)).toEqual(['public', 'draft'])
  })

  it.each([
    ['draft', 'public', 'public'],
    ['public', 'draft', 'draft'],
  ] as const)('作品の記録が %s でも、話の状態が %s と draft なら作品を %s として送る', async (previousVisibility, firstVisibility, expectedVisibility) => {
    const { publishWorkToPlatform } = await loadModule()
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    await publishWorkToPlatform(async () => 'jwt', {
      ...withEpisodes,
      platform: {
        visibility: previousVisibility,
        episodeVisibility: { e1: firstVisibility, e2: 'draft', removed: 'public' },
        declaredAllAges: true,
        declaredOriginal: true,
      },
    })
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(JSON.parse(init.body as string)).toEqual({
      schemaVersion: 9,
      work: {
        ...withEpisodes,
        platform: {
          visibility: expectedVisibility,
          declaredAllAges: true,
          declaredOriginal: true,
        },
        episodes: withEpisodes.episodes.map((ep, i) => ({
          ...ep,
          visibility: i === 0 ? firstVisibility : 'draft',
        })),
      },
    })
  })

  it('投稿設定がなければ全話を下書きとして送る', async () => {
    const { toBundleWork } = await loadModule()
    const bundle = toBundleWork(withEpisodes)

    expect(bundle.platform).toEqual({ visibility: 'draft' })
    expect(bundle.episodes.map((ep) => ep.visibility)).toEqual(['draft', 'draft'])
  })
})

describe('publishWorkToPlatform（v2 の公開結果）', () => {
  it('公開されたら published と読者ページの絶対URLを返す', async () => {
    const { publishWorkToPlatform } = await loadModule()
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            ok: true,
            created: false,
            episodesUpserted: 3,
            published: true,
            publishBlocked: null,
            manageUrl: '/dashboard/works/x/episodes',
            workUrl: '/works/x',
          }),
          { status: 200 },
        ),
      ),
    )

    const result = await publishWorkToPlatform(async () => 'jwt', work)

    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.published).toBe(true)
      expect(result.publishBlocked).toBeNull()
      expect(result.workUrl).toBe(`${ORIGIN}/works/x`)
      expect(result.episodesUpserted).toBe(3)
    }
  })

  it('誓約が欠けていると、取り込み成功でも published=false と理由を返す', async () => {
    const { publishWorkToPlatform } = await loadModule()
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            ok: true,
            published: false,
            publishBlocked: 'declarations-missing',
            manageUrl: '/dashboard/works/x/episodes',
          }),
          { status: 200 },
        ),
      ),
    )

    const result = await publishWorkToPlatform(async () => 'jwt', work)

    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.published).toBe(false)
      expect(result.publishBlocked).toBe('declarations-missing')
      // 公開されていないので読者ページの導線は出さない
      expect(result.workUrl).toBeUndefined()
    }
  })

  it('知らない理由コードは「阻まれていない」に倒す（先方の追加で壊れない）', async () => {
    const { publishWorkToPlatform } = await loadModule()
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ ok: true, publishBlocked: 'unknown-reason' }), {
          status: 200,
        }),
      ),
    )

    const result = await publishWorkToPlatform(async () => 'jwt', work)
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.publishBlocked).toBeNull()
  })

  it('v1 応答（published / workUrl 無し）でも壊れず未公開として扱う', async () => {
    const { publishWorkToPlatform } = await loadModule()
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ ok: true, created: true, manageUrl: '/dashboard' }), {
          status: 201,
        }),
      ),
    )

    const result = await publishWorkToPlatform(async () => 'jwt', work)
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.published).toBe(false)
      expect(result.publishBlocked).toBeNull()
      expect(result.workUrl).toBeUndefined()
    }
  })
})

describe('契約 v4（サウンドノベル：episodes[].game）', () => {
  const publicWork = (): Work => ({
    id: 'w1',
    title: '作品',
    episodes: [
      { id: 'e1', title: '第一話', blocks: parseEpisodeBody('「おはよう」') },
      { id: 'e2', title: '第二話', blocks: [] },
    ],
    platform: {
      declaredAllAges: true,
      declaredOriginal: true,
      visibility: 'public',
      episodeVisibility: { e2: 'draft' },
      novelGameEpisodes: { e1: true },
    },
  })
  const novelGame = () => ({
    stagings: [
      { workId: 'w1', episodeId: 'e1', cues: [{ blockId: 'b1', speaker: '灯' }], updatedAt: 1 },
    ],
    gameAssets: [],
  })

  it('novelGame を渡すと公開話にだけ game(html) が付き、schemaVersion 9・gameUpdate: true で送る', async () => {
    const { publishWorkToPlatform } = await loadModule()
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    const work = publicWork()
    await publishWorkToPlatform(
      async () => 'jwt',
      {
        ...work,
        platform: { ...work.platform, visibility: 'draft', episodeVisibility: { e1: 'public' } },
      },
      novelGame(),
    )

    const body = JSON.parse((fetchMock.mock.calls[0] as [string, RequestInit])[1].body as string)
    expect(body.schemaVersion).toBe(9)
    expect(body.gameUpdate).toBe(true)
    expect(body.work.platform.visibility).toBe('public')
    const [e1, e2] = body.work.episodes
    expect(e1.game?.v).toBe(1)
    expect(typeof e1.game?.html).toBe('string')
    // プレイヤーは自己完結（シナリオ・素材内包）で、フォントだけ配信側の契約パスを指す
    expect(e1.game.html).toContain('<!doctype html>')
    expect(e1.game.html).toContain('/game-assets/fonts/shippori-mincho-b1.woff2')
    expect(e1.game.html).toContain('data:image/svg+xml') // テンプレ背景は内包
    expect(e1.game.html).not.toContain('assets/bg/') // ファイル参照は残さない
    // 演出（話者）が反映されている
    expect(e1.game.html).toContain('灯')
    // 下書きの話には作らない（読者に出ない分で太らせない）
    expect(e2.visibility).toBe('draft')
    expect(e2.game).toBeUndefined()
  })

  it('選んでいない話はサウンドノベルにしない（演出を付けてあっても）', async () => {
    // 調整の途中で演出を付けただけの話が、黙って読者に出ないこと（D-GAME-EPISODE-PICK）
    const { publishWorkToPlatform } = await loadModule()
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    // e1 には演出譜あり。ただし話ごとの記録は無い＝作者はまだ選んでいない
    const work: Work = {
      ...publicWork(),
      episodes: [
        { id: 'e1', title: '第一話', blocks: parseEpisodeBody('「おはよう」') },
        { id: 'e3', title: '第三話', blocks: parseEpisodeBody('「こんばんは」') },
      ],
      platform: { declaredAllAges: true, declaredOriginal: true, visibility: 'public' },
    }
    await publishWorkToPlatform(async () => 'jwt', work, novelGame())

    const body = JSON.parse((fetchMock.mock.calls[0] as [string, RequestInit])[1].body as string)
    expect(body.work.episodes.every((ep: { game?: unknown }) => ep.game === undefined)).toBe(true)
    // v9 でも gameUpdate: true で前に載せたぶんを先方が外せる
    expect(body.schemaVersion).toBe(9)
    expect(body.gameUpdate).toBe(true)
  })

  it('演出の無い話でも、選べばサウンドノベルになる', async () => {
    const { publishWorkToPlatform } = await loadModule()
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    // 演出のある e1 を外し、演出の無い e3 を選ぶ（対象は作者の指定だけで決まる）
    const work: Work = {
      ...publicWork(),
      episodes: [
        { id: 'e1', title: '第一話', blocks: parseEpisodeBody('「おはよう」') },
        { id: 'e3', title: '第三話', blocks: parseEpisodeBody('「こんばんは」') },
      ],
      platform: {
        declaredAllAges: true,
        declaredOriginal: true,
        visibility: 'public',
        novelGameEpisodes: { e1: false, e3: true },
      },
    }
    await publishWorkToPlatform(async () => 'jwt', work, novelGame())

    const body = JSON.parse((fetchMock.mock.calls[0] as [string, RequestInit])[1].body as string)
    const [e1, e3] = body.work.episodes
    expect(e1.game).toBeUndefined()
    expect(e3.game?.v).toBe(1)
    expect(body.schemaVersion).toBe(9)
    expect(body.gameUpdate).toBe(true)
    // 話ごとの記録はローカル専用。契約に無いキーは送らない
    expect(body.work.platform).not.toHaveProperty('novelGameEpisodes')
  })

  it('novelGame を渡さなければ game も gameUpdate も付かない', async () => {
    const { publishWorkToPlatform } = await loadModule()
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    await publishWorkToPlatform(async () => 'jwt', publicWork())

    const body = JSON.parse((fetchMock.mock.calls[0] as [string, RequestInit])[1].body as string)
    expect(body.schemaVersion).toBe(9)
    expect(body).not.toHaveProperty('gameUpdate')
    expect(body.work.episodes.every((ep: { game?: unknown }) => ep.game === undefined)).toBe(true)
  })

  it('enabled:false は gameUpdate: true のまま game 無しで送る（前回の同梱を先方に消してもらう宣言）', async () => {
    const { publishWorkToPlatform } = await loadModule()
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    await publishWorkToPlatform(async () => 'jwt', publicWork(), {
      stagings: [],
      gameAssets: [],
      enabled: false,
    })

    const body = JSON.parse((fetchMock.mock.calls[0] as [string, RequestInit])[1].body as string)
    expect(body.schemaVersion).toBe(9)
    expect(body.gameUpdate).toBe(true)
    expect(body.work.episodes.every((ep: { game?: unknown }) => ep.game === undefined)).toBe(true)
  })

  it('enabled:false は作品を下書きへ戻す送信でも gameUpdate: true で届く（OFF が先方に伝わる）', async () => {
    const { publishWorkToPlatform } = await loadModule()
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    const draft: Work = { ...publicWork(), platform: { visibility: 'draft' } }
    await publishWorkToPlatform(async () => 'jwt', draft, {
      stagings: [],
      gameAssets: [],
      enabled: false,
    })

    const body = JSON.parse((fetchMock.mock.calls[0] as [string, RequestInit])[1].body as string)
    expect(body.schemaVersion).toBe(9)
    expect(body.gameUpdate).toBe(true)
    expect(body.work.episodes.every((ep: { game?: unknown }) => ep.game === undefined)).toBe(true)
  })

  it.each([
    {
      name: '下書き切替',
      visibility: 'draft' as const,
      input: undefined,
      updates: false,
      hasPlayer: false,
    },
    {
      name: '公開中の見た目更新',
      visibility: 'public' as const,
      input: undefined,
      updates: false,
      hasPlayer: false,
    },
    {
      name: '下書きへのプレイヤー同梱なし',
      visibility: 'draft' as const,
      input: novelGame(),
      updates: false,
      hasPlayer: false,
    },
    {
      name: 'プレイヤー更新',
      visibility: 'public' as const,
      input: novelGame(),
      updates: true,
      hasPlayer: true,
    },
    {
      name: '下書き化と同時に明示解除',
      visibility: 'draft' as const,
      input: { ...novelGame(), enabled: false },
      updates: true,
      hasPlayer: false,
    },
  ])('v8 の $name でプレイヤーの更新意図を送る', async ({
    visibility,
    input,
    updates,
    hasPlayer,
  }) => {
    const { publishWorkToPlatform } = await loadModule()
    const fetchMock = vi.fn().mockResolvedValue(new Response('{}', { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    const source = publicWork()
    await publishWorkToPlatform(
      async () => 'jwt',
      {
        ...source,
        platform: { ...source.platform, visibility, presentation: { catchcopy: '星の手紙' } },
      },
      input,
    )

    const body = JSON.parse((fetchMock.mock.calls[0] as [string, RequestInit])[1].body as string)
    expect(body.schemaVersion).toBe(9)
    if (updates) expect(body.gameUpdate).toBe(true)
    else expect(body).not.toHaveProperty('gameUpdate')
    expect(Boolean(body.work.episodes[0].game)).toBe(hasPlayer)
    expect(body.work.episodes[1]).not.toHaveProperty('game')
  })

  it('全話下書きなら novelGame を渡しても game も gameUpdate も付かない', async () => {
    const { publishWorkToPlatform } = await loadModule()
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    const work = publicWork()
    const draft: Work = {
      ...work,
      platform: { ...work.platform, episodeVisibility: { e1: 'draft', e2: 'draft' } },
    }
    await publishWorkToPlatform(async () => 'jwt', draft, novelGame())

    const body = JSON.parse((fetchMock.mock.calls[0] as [string, RequestInit])[1].body as string)
    expect(body.schemaVersion).toBe(9)
    expect(body).not.toHaveProperty('gameUpdate')
    expect(body.work.platform.visibility).toBe('draft')
    expect(body.work.episodes.every((ep: { game?: unknown }) => ep.game === undefined)).toBe(true)
  })
})

describe('契約 v5（素材は作品ぶん1回だけ・話は asset:<id> で参照）', () => {
  const dataUrl = 'data:image/webp;base64,SGkh'
  const asset = {
    id: 'a1',
    kind: 'sprite' as const,
    name: '灯（通常）',
    dataUrl,
    tone: ['#111111', '#222222', '#333333'] as [string, string, string],
    character: '灯',
    expression: '通常',
    createdAt: 1,
  }
  const twoEpisodeWork = (): Work => ({
    id: 'w1',
    title: '作品',
    episodes: [
      { id: 'e1', title: '第一話', blocks: parseEpisodeBody('「おはよう」') },
      { id: 'e2', title: '第二話', blocks: parseEpisodeBody('「こんばんは」') },
    ],
    platform: {
      declaredAllAges: true,
      declaredOriginal: true,
      visibility: 'public',
      novelGameEpisodes: { e1: true, e2: true },
    },
  })
  const novelGame = () => ({
    stagings: [
      {
        workId: 'w1',
        episodeId: 'e1',
        cues: [{ blockId: 'b1', speaker: '灯', sprites: [{ character: '灯' }] }],
        updatedAt: 1,
      },
      {
        workId: 'w1',
        episodeId: 'e2',
        cues: [{ blockId: 'b1', speaker: '灯', sprites: [{ character: '灯' }] }],
        updatedAt: 1,
      },
    ],
    gameAssets: [asset],
  })

  it('同じ立ち絵を使う2話でも、実体は1回だけ送る（話は参照だけを持つ）', async () => {
    const { publishWorkToPlatform } = await loadModule()
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    await publishWorkToPlatform(async () => 'jwt', twoEpisodeWork(), novelGame())

    const body = JSON.parse((fetchMock.mock.calls[0] as [string, RequestInit])[1].body as string)
    expect(body.schemaVersion).toBe(9)
    // 実体は作品ぶんに 1 つだけ
    expect(body.work.gameAssets).toEqual([{ id: 'a1', dataUrl }])
    for (const ep of body.work.episodes) {
      expect(ep.game.v).toBe(2)
      expect(ep.game.assets).toEqual(['a1'])
      // 話の HTML は参照だけ＝実体を話数ぶん送り直さない
      expect(ep.game.html).toContain('asset:a1')
      expect(ep.game.html).not.toContain(dataUrl)
    }
  })

  it('効果音の音声（運営テンプレ）を載せるときだけ v6 を名乗る', async () => {
    const { publishWorkToPlatform } = await loadModule()
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    const se = {
      id: 'tpl-se-weather-rain',
      kind: 'se' as const,
      name: '雨（強）',
      dataUrl: 'data:audio/mpeg;base64,SUQz',
      tone: ['#000000', '#000000', '#000000'] as [string, string, string],
      preset: 'preset:se/weather-rain',
      createdAt: 1,
    }
    await publishWorkToPlatform(async () => 'jwt', twoEpisodeWork(), {
      stagings: [
        {
          workId: 'w1',
          episodeId: 'e1',
          cues: [{ blockId: 'b1', se: 'preset:se/weather-rain', seRepeat: 'loop' }],
          updatedAt: 1,
        },
      ],
      gameAssets: [asset, se],
    })

    const body = JSON.parse((fetchMock.mock.calls[0] as [string, RequestInit])[1].body as string)
    expect(body.schemaVersion).toBe(9)
    // 使った素材だけ（立ち絵は話者が無いので載らない）
    expect(body.work.gameAssets).toEqual([{ id: 'tpl-se-weather-rain', dataUrl: se.dataUrl }])
    expect(body.work.episodes[0].game.assets).toEqual(['tpl-se-weather-rain'])
    expect(body.work.episodes[0].game.html).toContain('asset:tpl-se-weather-rain')
  })

  it('先方が v5 までしか知らないときは、効果音を外せば通ると案内する', async () => {
    const { publishWorkToPlatform } = await loadModule()
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ error: 'unsupported-schema-version', supported: 5 }), {
          status: 409,
        }),
      ),
    )
    const res = await publishWorkToPlatform(async () => 'jwt', twoEpisodeWork(), novelGame())
    expect(res.ok).toBe(false)
    if (res.ok) return
    expect(res.message).toContain('効果音')
  })

  it('持ち込み素材を使わない作品は gameAssets を載せず game.v は 1 のまま', async () => {
    const { publishWorkToPlatform } = await loadModule()
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    // 演出はあるが持ち込み素材は 1 枚も使っていない（テンプレだけ）
    await publishWorkToPlatform(async () => 'jwt', twoEpisodeWork(), {
      stagings: novelGame().stagings,
      gameAssets: [],
    })

    const body = JSON.parse((fetchMock.mock.calls[0] as [string, RequestInit])[1].body as string)
    expect(body.schemaVersion).toBe(9)
    expect(body.work).not.toHaveProperty('gameAssets')
    expect(body.work.episodes[0].game.v).toBe(1)
  })

  it('使っていない素材は送らない（手元にあるだけの分で太らせない）', async () => {
    const { publishWorkToPlatform } = await loadModule()
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    const unused = { ...asset, id: 'a2', character: '出番の無い人' }
    await publishWorkToPlatform(async () => 'jwt', twoEpisodeWork(), {
      stagings: novelGame().stagings,
      gameAssets: [asset, unused],
    })

    const body = JSON.parse((fetchMock.mock.calls[0] as [string, RequestInit])[1].body as string)
    expect(body.work.gameAssets).toEqual([{ id: 'a1', dataUrl }])
  })
})

describe('canPublishPublicly / describePublishBlocked（公開可否の判定）', () => {
  it('誓約が2つとも揃ったときだけ公開して投稿できる', async () => {
    const { canPublishPublicly } = await loadModule()
    expect(canPublishPublicly({ declaredAllAges: true, declaredOriginal: true })).toBe(true)
    expect(canPublishPublicly({ declaredAllAges: true, declaredOriginal: false })).toBe(false)
    expect(canPublishPublicly({ declaredOriginal: true })).toBe(false)
    expect(canPublishPublicly({})).toBe(false)
    expect(canPublishPublicly(undefined)).toBe(false)
  })

  it('阻まれた理由を、何をすればよいか分かる日本語にする', async () => {
    const { describePublishBlocked } = await loadModule()
    expect(describePublishBlocked('declarations-missing')).toContain('2つの約束')
    expect(describePublishBlocked('moderated')).toContain('運営')
  })
})

it.each([
  'script',
  'novel',
] as const)('形式 %s は必要なときだけ format を載せて v9 で公開する', async (format) => {
  const { publishWorkToPlatform, toBundleWork } = await loadModule()
  const fetchMock = vi
    .fn()
    .mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }))
  vi.stubGlobal('fetch', fetchMock)
  await publishWorkToPlatform(async () => 'jwt', { ...work, format })
  const request = fetchMock.mock.calls[0] as [string, RequestInit]
  const body = JSON.parse(request[1].body as string)
  expect(body.schemaVersion).toBe(9)
  if (format === 'script') expect(body.work.format).toBe('script')
  else expect(body.work).not.toHaveProperty('format')
  expect(toBundleWork(work)).not.toHaveProperty('format')
})
it('v7未対応の公開先では脚本向けの案内を表示する', async () => {
  const { publishWorkToPlatform } = await loadModule()
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ error: 'unsupported-schema-version', supported: 6 }), {
        status: 409,
      }),
    ),
  )
  expect(await publishWorkToPlatform(async () => 'jwt', { ...work, format: 'script' })).toEqual({
    ok: false,
    message:
      '公開先がまだ脚本の体裁に対応していません。作品情報で形式を小説にしてから、もう一度お試しください。',
  })
})

describe('表紙デザイン・帯・雰囲気（契約 v8/v9）', () => {
  it('未設定や空の設定は送らず、読める項目だけを載せる', async () => {
    const { toBundleWork } = await loadModule()
    expect(toBundleWork({ ...work, platform: { tags: [] } }).platform).not.toHaveProperty(
      'presentation',
    )
    expect(toBundleWork({ ...work, platform: { presentation: {} } }).platform).toEqual({
      visibility: 'draft',
    })
    const presentation = {
      mood: { tone: 20 }, // 片方だけ
      catchcopy: '  星の手紙  ',
      binding: 'unknown',
      motif: 'lighthouse',
      obiText: 'あ'.repeat(26),
      showObi: false,
    } as unknown as NonNullable<Work['platform']>['presentation']

    expect(toBundleWork({ ...work, platform: { presentation } }).platform?.presentation).toEqual({
      catchcopy: '星の手紙',
      motif: 'lighthouse',
      showObi: false,
    })
    expect(
      toBundleWork({
        ...work,
        platform: {
          presentation: { mood: { tone: 101, pace: 0 }, catchcopy: '  ', binding: null },
        },
      }).platform?.presentation,
    ).toEqual({ catchcopy: null, binding: null })
  })

  it('v8 未対応の公開先では表紙デザイン・帯・雰囲気を外す案内を返す', async () => {
    const { publishWorkToPlatform } = await loadModule()
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: 'unsupported-schema-version', supported: 7 }), {
          status: 409,
        }),
      )
      .mockResolvedValueOnce(new Response('{}', { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    const script = { ...work, format: 'script' as const }
    expect(
      await publishWorkToPlatform(async () => 'jwt', {
        ...script,
        platform: { presentation: { mood: null } },
      }),
    ).toEqual({
      ok: false,
      message:
        '公開先がまだ表紙デザイン・帯・雰囲気の設定に対応していません。設定を外してから、もう一度お試しください。',
    })
    await publishWorkToPlatform(async () => 'jwt', { ...script, platform: { presentation: {} } })
    const [first, second] = fetchMock.mock.calls.map(([, request]) => JSON.parse(request.body))
    expect(first.schemaVersion).toBe(9)
    expect(first.work.platform.presentation).toEqual({ mood: null })
    expect(second.schemaVersion).toBe(9)
    expect(second.work.platform).toEqual({ visibility: 'draft' })
  })
})

describe('契約 v9（双方向同期・巻き戻り防止）', () => {
  it('groveWorkId と groveSyncedAt をトップレベルに載せ、work 本体からは外す', async () => {
    const { publishWorkToPlatform } = await loadModule()
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          ok: true,
          created: false,
          episodesUpserted: 1,
          manageUrl: '/dashboard/works/g-uuid/episodes',
          workId: 'g-uuid',
          serverUpdatedAt: '2026-12-05T04:00:00.000Z',
          pullUrl: '/api/kotonoha/works/g-uuid',
        }),
        { status: 200 },
      ),
    )
    vi.stubGlobal('fetch', fetchMock)

    const syncedWork: Work = {
      ...work,
      groveWorkId: 'g-uuid',
      groveSyncedAt: '2026-12-05T03:00:00.000Z',
    }
    const result = await publishWorkToPlatform(async () => 'jwt', syncedWork)

    const body = JSON.parse((fetchMock.mock.calls[0] as [string, RequestInit])[1].body as string)
    expect(body.schemaVersion).toBe(9)
    expect(body.groveWorkId).toBe('g-uuid')
    expect(body.baseUpdatedAt).toBe('2026-12-05T03:00:00.000Z')
    expect(body.forceOverwrite).toBeUndefined()
    expect(body.work).not.toHaveProperty('groveWorkId')
    expect(body.work).not.toHaveProperty('groveSyncedAt')

    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.workId).toBe('g-uuid')
      expect(result.serverUpdatedAt).toBe('2026-12-05T04:00:00.000Z')
      expect(result.pullUrl).toBe('/api/kotonoha/works/g-uuid')
    }
  })

  it('HTTP 409 sync-conflict を受け取ったら conflict: true で返す', async () => {
    const { publishWorkToPlatform } = await loadModule()
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            error: 'sync-conflict',
            message: 'grove 側で新しい変更が行われています。',
            workId: 'g-uuid',
            serverUpdatedAt: '2026-12-05T03:10:00.000Z',
            pullUrl: '/api/kotonoha/works/g-uuid',
          }),
          { status: 409 },
        ),
      ),
    )

    const result = await publishWorkToPlatform(async () => 'jwt', {
      ...work,
      groveWorkId: 'g-uuid',
      groveSyncedAt: '2026-12-05T03:00:00.000Z',
    })

    expect(result).toEqual({
      ok: false,
      conflict: true,
      message: 'grove 側で新しい変更が行われています。',
      workId: 'g-uuid',
      serverUpdatedAt: '2026-12-05T03:10:00.000Z',
      pullUrl: '/api/kotonoha/works/g-uuid',
    })
  })

  it('forceOverwrite: true を指定したときだけボディに forceOverwrite: true を載せる', async () => {
    const { publishWorkToPlatform } = await loadModule()
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          ok: true,
          workId: 'g-uuid',
          serverUpdatedAt: '2026-12-05T04:30:00.000Z',
        }),
        { status: 200 },
      ),
    )
    vi.stubGlobal('fetch', fetchMock)

    await publishWorkToPlatform(
      async () => 'jwt',
      {
        ...work,
        groveWorkId: 'g-uuid',
        groveSyncedAt: '2026-12-05T03:00:00.000Z',
      },
      undefined,
      { forceOverwrite: true },
    )

    const body = JSON.parse((fetchMock.mock.calls[0] as [string, RequestInit])[1].body as string)
    expect(body.schemaVersion).toBe(9)
    expect(body.forceOverwrite).toBe(true)
    expect(body.groveWorkId).toBe('g-uuid')
    expect(body.baseUpdatedAt).toBe('2026-12-05T03:00:00.000Z')
  })
})
