import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { parseEpisodeBody } from '@/core/parser/parseNotation'
import type { Work } from '@/core/schema'
import { PublishPage } from './publish-page'

/**
 * 公開ページ。ここは**取り消しの効かない行為**の入口なので、
 * 「何が公開されるのか」「いつ反映されるのか」が画面の状態と一致することを固定する。
 */

const publishWorkToPlatform = vi.fn()
const fetchAuthorStatus = vi.fn()
const registerAuthorApi = vi.fn()

vi.mock('@/ui/_api/publish', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/ui/_api/publish')>()),
  publishWorkToPlatform: (...args: unknown[]) => publishWorkToPlatform(...args),
}))

vi.mock('@/ui/_api/game-templates', () => ({
  fetchTemplateManifest: async () => null,
  fetchTemplateBytes: async () => null,
}))
vi.mock('@/ui/_api/author', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/ui/_api/author')>()),
  fetchAuthorStatus: (...args: unknown[]) => fetchAuthorStatus(...args),
  registerAuthor: (...args: unknown[]) => registerAuthorApi(...args),
}))

const getToken = async () => 'jwt'

function makeWork(platform?: Work['platform']): Work {
  return {
    id: 'w1',
    title: '銀河の詩',
    episodes: [
      { id: 'e1', title: '第一話', blocks: parseEpisodeBody('むかしむかし') },
      { id: 'e2', title: '第二話', blocks: parseEpisodeBody('あるところに') },
    ],
    ...(platform ? { platform } : {}),
  }
}

/** 誓約が揃っていて公開できる状態の作品 */
const publishable: Work['platform'] = {
  declaredAllAges: true,
  declaredOriginal: true,
  visibility: 'public',
}

function renderPage(work: Work, onPersist = vi.fn()) {
  render(<PublishPage work={work} getToken={getToken} isSignedIn onPersist={onPersist} />)
  return { onPersist }
}

/**
 * サウンドノベルの切り替えは、演出譜と素材の置き場所を渡したときだけ出る。
 * 演出譜は選択の材料ではない（対象は作者が選んだ話だけ）が、
 * 「選んだ話にまだ演出が無い」ことを知らせるのに使うので渡しておく。
 */
function renderWithGame(work: Work, stagedEpisodeIds: string[] = ['e1'], onPersist = vi.fn()) {
  const stagingRepo = {
    listByWork: vi.fn().mockResolvedValue(
      stagedEpisodeIds.map((episodeId) => ({
        workId: work.id,
        episodeId,
        cues: [{ blockId: 'b1', speaker: '灯' }],
        updatedAt: 1,
      })),
    ),
  }
  const gameAssetRepo = { list: vi.fn().mockResolvedValue([]), save: vi.fn() }
  render(
    <PublishPage
      gameAssetRepo={gameAssetRepo}
      getToken={getToken}
      isSignedIn
      onPersist={onPersist}
      stagingRepo={stagingRepo}
      work={work}
    />,
  )
  return { onPersist, stagingRepo, gameAssetRepo }
}

beforeEach(() => {
  publishWorkToPlatform.mockReset().mockResolvedValue({
    ok: true,
    created: false,
    episodesUpserted: 2,
    episodesRemoved: 0,
    manageUrl: 'https://platform.example/dashboard',
    published: true,
    publishBlocked: null,
  })
  fetchAuthorStatus
    .mockReset()
    .mockResolvedValue({ ok: true, status: { isAuthor: true, suspended: false, penName: '結' } })
  registerAuthorApi.mockReset().mockResolvedValue({ ok: true, penName: '夜半' })
})

describe('話ごとの公開', () => {
  it('旧形式の非公開作品からは公開指定を引き継がず、1話ずつ切り替えられる', async () => {
    renderPage(makeWork({ visibility: 'draft', episodeVisibility: { e1: 'public' } }))

    expect(screen.queryByRole('heading', { name: '作品の公開状態' })).toBeNull()
    const first = await screen.findByRole('switch', { name: '「第一話」を公開する' })
    const second = screen.getByRole('switch', { name: '「第二話」を公開する' })
    expect(first).not.toBeChecked()
    expect(second).not.toBeChecked()
    expect(first).toBeEnabled()
    expect(screen.getByRole('status')).toHaveTextContent('作品は非公開（下書き）で保存されます')

    fireEvent.click(first)
    expect(first).toBeChecked()
    expect(second).not.toBeChecked()
    expect(screen.getByRole('status')).toHaveTextContent(
      '公開する話が 1 話あるため、作品は公開されます',
    )
  })

  it('一括操作で全話を公開または下書きに変えられる', async () => {
    renderPage(makeWork())

    const allPublic = await screen.findByRole('button', { name: 'すべて公開' })
    const allDraft = screen.getByRole('button', { name: 'すべて下書き' })
    const first = screen.getByRole('switch', { name: '「第一話」を公開する' })
    const second = screen.getByRole('switch', { name: '「第二話」を公開する' })

    fireEvent.click(allPublic)
    expect(first).toBeChecked()
    expect(second).toBeChecked()
    expect(allPublic).toBeDisabled()
    expect(screen.getByRole('status')).toHaveTextContent(
      '公開する話が 2 話あるため、作品は公開されます',
    )

    fireEvent.click(allDraft)
    expect(first).not.toBeChecked()
    expect(second).not.toBeChecked()
    expect(allDraft).toBeDisabled()
    expect(screen.getByRole('status')).toHaveTextContent('作品は非公開（下書き）で保存されます')
    expect(publishWorkToPlatform).not.toHaveBeenCalled()
  })
})

describe('公開状態の更新', () => {
  it('確認ダイアログで OK するまで送らない', async () => {
    renderPage(makeWork(publishable))

    fireEvent.click(await screen.findByRole('button', { name: /公開状態を更新/ }))
    expect(publishWorkToPlatform).not.toHaveBeenCalled()

    fireEvent.click(await screen.findByRole('button', { name: '公開する' }))
    await waitFor(() => expect(publishWorkToPlatform).toHaveBeenCalledOnce())
  })

  it('伏せた話は非公開のまま送る', async () => {
    const { onPersist } = renderPage(makeWork(publishable))

    // 第二話だけ伏せる
    fireEvent.click(await screen.findByRole('switch', { name: '「第二話」を公開する' }))
    expect(await screen.findByText(/公開する話が 1 話/)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /公開状態を更新/ }))
    fireEvent.click(await screen.findByRole('button', { name: '公開する' }))

    await waitFor(() => expect(publishWorkToPlatform).toHaveBeenCalledOnce())
    const sent = publishWorkToPlatform.mock.calls[0]?.[1] as Work
    expect(sent.platform).toMatchObject({
      visibility: 'public',
      episodeVisibility: { e1: 'public', e2: 'draft' },
      declaredAllAges: true,
      declaredOriginal: true,
    })
    // 反映できた内容は作品にも残す（次に開いたときと再送に引き継ぐ）
    await waitFor(() => expect(onPersist).toHaveBeenCalledOnce())
    const persisted = onPersist.mock.calls[0]?.[1] as { platform: NonNullable<Work['platform']> }
    expect(persisted.platform.episodeVisibility).toEqual({ e1: 'public', e2: 'draft' })
  })

  it('公開話があるときは2つの約束が揃うまで送信できない', async () => {
    renderPage(makeWork())

    fireEvent.click(await screen.findByRole('switch', { name: '「第一話」を公開する' }))
    const submit = screen.getByRole('button', { name: '公開状態を更新' })
    expect(submit).toBeDisabled()
    expect(submit).toHaveAccessibleDescription(/「全年齢」と「一次創作」の両方にチェック/)
    const allAges = screen.getByRole('checkbox', { name: 'この作品は全年齢向けの内容です' })
    const original = screen.getByRole('checkbox', {
      name: 'この作品は自分自身による一次創作です（無断転載ではありません）',
    })
    expect(allAges).not.toBeChecked()
    expect(original).not.toBeChecked()

    fireEvent.click(allAges)
    expect(submit).toBeDisabled()
    fireEvent.click(original)
    expect(submit).toBeEnabled()
    fireEvent.click(allAges)
    expect(submit).toBeDisabled()
    expect(publishWorkToPlatform).not.toHaveBeenCalled()
  })

  it.each([false, true])('全話下書きでも約束の確認値 %s を送信する', async (checked) => {
    publishWorkToPlatform.mockResolvedValue({
      ok: true,
      manageUrl: 'https://platform.example/dashboard',
      published: false,
      publishBlocked: null,
    })
    const { onPersist } = renderPage(makeWork({ visibility: 'public' }))
    fireEvent.click(await screen.findByRole('button', { name: 'すべて下書き' }))
    if (checked) {
      fireEvent.click(screen.getByRole('checkbox', { name: /全年齢向け/ }))
      fireEvent.click(screen.getByRole('checkbox', { name: /一次創作/ }))
    }
    fireEvent.click(screen.getByRole('button', { name: '公開状態を更新' }))
    fireEvent.click(await screen.findByRole('button', { name: '下書きとして保存' }))

    const expected = {
      visibility: 'draft',
      episodeVisibility: { e1: 'draft', e2: 'draft' },
      declaredAllAges: checked,
      declaredOriginal: checked,
    }
    await waitFor(() => expect(onPersist).toHaveBeenCalledOnce())
    const sent = publishWorkToPlatform.mock.calls[0]?.[1] as Work
    expect(sent.platform).toMatchObject(expected)
    expect(onPersist).toHaveBeenCalledWith(
      'w1',
      expect.objectContaining({ platform: expect.objectContaining(expected) }),
    )
  })
})

describe('どの名前で公開されるか', () => {
  it('登録済みの作者名を、押す前に画面へ出す', async () => {
    renderPage(makeWork(publishable))

    expect(await screen.findByRole('heading', { name: '作者名' })).toBeInTheDocument()
    expect(screen.getByText('結')).toBeInTheDocument()
  })

  it('ペンネームとは別の設定であること・変えると公開済みの作品にも及ぶことを言う', async () => {
    // 利用者の不安は 2 つある。「どちらの名前で出るのか」と「片方を変えたらもう片方も
    // 変わるのか」。どちらも画面に書いていなければ確かめようがないので、文言を固定する。
    renderPage(makeWork(publishable))

    expect(
      await screen.findByText(
        /コトノハ-leaf- のペンネームとは別の設定なので、ペンネームを変えてもここは変わりません/,
      ),
    ).toBeInTheDocument()
    expect(
      screen.getByText(/変えると、これまでに公開した作品の作者名も一緒に変わります/),
    ).toBeInTheDocument()
  })

  it('公開の確認ダイアログにも作者名を出す（押す直前の最後の一言）', async () => {
    renderPage(makeWork(publishable))

    fireEvent.click(await screen.findByRole('button', { name: /公開状態を更新/ }))
    expect(await screen.findByText(/作者名「結」で公開します/)).toBeInTheDocument()
  })

  it('作者登録がまだなら作者名は出さない（登録カードが名前の話をしている）', async () => {
    fetchAuthorStatus.mockResolvedValue({
      ok: true,
      status: { isAuthor: false, suspended: false, penName: '結' },
    })
    renderPage(makeWork(publishable))

    await screen.findByRole('button', { name: '作者登録する' })
    expect(screen.queryByRole('heading', { name: '作者名' })).toBeNull()
  })
})

describe('作者登録', () => {
  it('未登録なら、コトノハ-grove- へ飛ばさずこの場で登録できる', async () => {
    fetchAuthorStatus.mockResolvedValue({
      ok: true,
      status: { isAuthor: false, suspended: false, penName: '結' },
    })
    renderPage(makeWork(publishable))

    const penName = await screen.findByLabelText(/作者名/)
    expect(penName).toHaveValue('結')
    fireEvent.change(penName, { target: { value: '夜半' } })

    // 同意しないと登録できない（コトノハ-grove- のモーダルと同じ条件）
    const register = screen.getByRole('button', { name: '作者登録する' })
    expect(register).toBeDisabled()

    fireEvent.click(screen.getByRole('checkbox', { name: /投稿ガイドライン/ }))
    fireEvent.click(register)

    await waitFor(() => expect(registerAuthorApi).toHaveBeenCalledOnce())
    expect(registerAuthorApi.mock.calls[0]?.[1]).toMatchObject({ penName: '夜半' })
    // 登録できたらカードは消え、公開へ進める
    await waitFor(() => expect(screen.queryByRole('button', { name: '作者登録する' })).toBeNull())
  })
})

describe('話ごとのサウンドノベル', () => {
  const withGame: Work['platform'] = { ...publishable, novelGame: true }

  it('公開する話が1話以上あるときだけ、サウンドノベルのスイッチが出る', async () => {
    renderWithGame(makeWork({ visibility: 'draft' }))
    await waitFor(() => expect(fetchAuthorStatus).toHaveBeenCalled())
    expect(
      screen.queryByRole('switch', { name: '「第一話」をサウンドノベルにする' }),
    ).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('switch', { name: '「第一話」を公開する' }))
    expect(
      await screen.findByRole('switch', { name: '「第一話」をサウンドノベルにする' }),
    ).toBeEnabled()
    expect(screen.getByRole('switch', { name: '「第二話」をサウンドノベルにする' })).toBeDisabled()

    fireEvent.click(screen.getByRole('button', { name: 'すべて下書き' }))
    expect(
      screen.queryByRole('switch', { name: '「第一話」をサウンドノベルにする' }),
    ).not.toBeInTheDocument()
  })

  it('選んでいない話は OFF のまま（演出を付けてあっても勝手に対象にしない）', async () => {
    renderWithGame(makeWork(publishable), ['e1'])
    const first = await screen.findByRole('switch', { name: '「第一話」をサウンドノベルにする' })
    const second = screen.getByRole('switch', { name: '「第二話」をサウンドノベルにする' })
    // 演出譜のある第一話も、作者が選ぶまでは対象にしない（調整中の話を黙って出さない）
    expect(first).not.toBeChecked()
    expect(second).not.toBeChecked()
    expect(
      screen.getByText(
        'いまはどの話も選ばれていません。下の一覧で、サウンドノベルにする話を選んでください。',
      ),
    ).toBeInTheDocument()
  })

  it('話ごとの選択は記録され、作品へ保存される', async () => {
    const { onPersist } = renderWithGame(makeWork(publishable), ['e1'])
    const first = await screen.findByRole('switch', { name: '「第一話」をサウンドノベルにする' })
    fireEvent.click(first)
    expect(first).toBeChecked()

    fireEvent.click(screen.getByRole('button', { name: '公開状態を更新' }))
    fireEvent.click(await screen.findByRole('button', { name: '公開する' }))

    await waitFor(() => expect(onPersist).toHaveBeenCalled())
    const values = onPersist.mock.calls[0]?.[1] as { platform: Work['platform'] }
    expect(values.platform?.novelGameEpisodes).toEqual({ e1: true })
    // 「今回プレイヤーを載せた」の控え。次に1話も選ばれなくなったとき、解除を宣言する目印になる
    expect(values.platform?.novelGame).toBe(true)
    const sentGame = publishWorkToPlatform.mock.calls[0]?.[2] as { enabled?: boolean }
    // 解除の宣言ではなく、ふつうにプレイヤーを載せる送信
    expect(sentGame.enabled).toBeUndefined()
  })

  it('最後の1話を外したら、先方のプレイヤーを消す宣言を送る', async () => {
    // 作品ぜんたいの切り替えが無くなったぶん、解除は「全部の行を切る」で表す
    const { onPersist } = renderWithGame(
      makeWork({ ...withGame, novelGameEpisodes: { e1: true } }),
      ['e1'],
    )
    const first = await screen.findByRole('switch', { name: '「第一話」をサウンドノベルにする' })
    expect(first).toBeChecked()
    fireEvent.click(first)

    fireEvent.click(screen.getByRole('button', { name: '公開状態を更新' }))
    fireEvent.click(await screen.findByRole('button', { name: '公開する' }))

    await waitFor(() => expect(publishWorkToPlatform).toHaveBeenCalledOnce())
    expect(publishWorkToPlatform.mock.calls[0]?.[2]).toEqual({
      stagings: [],
      gameAssets: [],
      enabled: false,
    })
    const values = onPersist.mock.calls[0]?.[1] as { platform: Work['platform'] }
    expect(values.platform?.novelGame).toBeUndefined()
  })

  it.each([true, false])('下書き化では話の選択を尊重する（選択を残す: %s）', async (keepPlayer) => {
    const { onPersist } = renderWithGame(
      makeWork({
        ...withGame,
        novelGameEpisodes: { e1: true },
        presentation: { catchcopy: '星の手紙' },
      }),
    )
    const first = await screen.findByRole('switch', { name: '「第一話」をサウンドノベルにする' })
    if (!keepPlayer) fireEvent.click(first)
    fireEvent.click(screen.getByRole('button', { name: 'すべて下書き' }))
    fireEvent.click(screen.getByRole('button', { name: '公開状態を更新' }))
    fireEvent.click(await screen.findByRole('button', { name: '下書きとして保存' }))

    await waitFor(() => expect(onPersist).toHaveBeenCalledOnce())
    expect(publishWorkToPlatform.mock.calls[0]?.[2]).toEqual(
      keepPlayer ? undefined : { stagings: [], gameAssets: [], enabled: false },
    )
    expect(onPersist.mock.calls[0]?.[1].platform.novelGame).toBe(keepPlayer ? true : undefined)
  })

  it('演出をまだ付けていない話を選んだら、そのことを伝える', async () => {
    renderWithGame(makeWork(publishable), ['e1'])
    const second = await screen.findByRole('switch', { name: '「第二話」をサウンドノベルにする' })
    fireEvent.click(second)

    expect(
      // 効果音を出さない版（GAME_FEATURES.se＝false）の文言
      await screen.findByText(/話には演出（話者・背景・立ち絵・BGM）がまだありません/),
    ).toBeInTheDocument()
  })

  it('伏せた話はサウンドノベルにもできない（読者に出ない話のプレイヤーは作らない）', async () => {
    renderWithGame(makeWork(publishable), ['e1'])
    const gameSwitch = await screen.findByRole('switch', {
      name: '「第一話」をサウンドノベルにする',
    })
    fireEvent.click(gameSwitch)
    expect(gameSwitch).toBeChecked()
    fireEvent.click(screen.getByRole('switch', { name: '「第一話」を公開する' }))

    await waitFor(() => expect(gameSwitch).toBeDisabled())
    expect(gameSwitch).not.toBeChecked()
  })
})

describe('作品の見た目', () => {
  it('座標を選択して矢印キーで調整でき、同じ点を再度押すと解除される', async () => {
    renderPage(makeWork(publishable))
    await screen.findByText('結')
    const pad = screen.getByRole('button', { name: '気分を選ぶ' })
    vi.spyOn(pad, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 20, 100, 100))
    const point = { detail: 1, clientX: 85, clientY: 40 }
    fireEvent.click(pad, point)
    expect(screen.getByText(/明るさ 75 \/ テンポ 80/)).toBeVisible()
    fireEvent.click(pad, point)
    expect(screen.getByText('公開先の気分を解除')).toBeVisible()
    fireEvent.keyDown(pad, { key: 'ArrowLeft' })
    fireEvent.keyDown(pad, { key: 'ArrowUp', shiftKey: true })
    expect(screen.getByText(/明るさ 49 \/ テンポ 60/)).toBeVisible()
  })

  it('文字数を制限し、作者が設定した項目と明示的な解除だけを送って保存する', async () => {
    const { onPersist } = renderPage(
      makeWork({
        ...publishable,
        presentation: { mood: { tone: 12, pace: 32 }, catchcopy: '以前の紹介' },
      }),
    )
    expect(screen.getByText(/明るさ 12 \/ テンポ 32/)).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: '気分を解除' }))
    const catchcopy = screen.getByLabelText('キャッチコピー')
    expect(catchcopy).toHaveValue('以前の紹介')
    fireEvent.change(catchcopy, { target: { value: '🌿'.repeat(121) } })
    expect(catchcopy).toHaveValue('🌿'.repeat(120))
    expect(screen.getByText('残り0字')).toBeVisible()
    fireEvent.change(catchcopy, { target: { value: '' } })

    const details = screen.getByText('装丁・モチーフ・帯（任意）').closest('details')
    expect(details).not.toHaveAttribute('open')
    details?.setAttribute('open', '')
    fireEvent.change(screen.getByLabelText('装丁'), { target: { value: 'moss' } })
    const obiText = screen.getByLabelText('帯の文言')
    fireEvent.change(obiText, { target: { value: '帯'.repeat(26) } })
    expect(obiText).toHaveValue('帯'.repeat(25))
    fireEvent.click(screen.getByRole('switch', { name: '帯を出す' }))
    fireEvent.click(screen.getByRole('switch', { name: '帯を出す' }))

    fireEvent.click(screen.getByRole('button', { name: '公開状態を更新' }))
    fireEvent.click(await screen.findByRole('button', { name: '公開する' }))
    const presentation = {
      mood: null,
      catchcopy: null,
      binding: 'moss',
      obiText: '帯'.repeat(25),
      showObi: false,
    }
    await waitFor(() => expect(onPersist).toHaveBeenCalled())
    expect(publishWorkToPlatform.mock.calls[0]?.[1].platform.presentation).toEqual(presentation)
    expect(onPersist.mock.calls[0]?.[1].platform.presentation).toEqual(presentation)
  })

  it('送信設定を外して再投稿すると公開先に解除を送らず、leaf の設定からも外れる', async () => {
    const { onPersist } = renderPage(
      makeWork({
        ...publishable,
        presentation: { motif: null, showObi: false },
      }),
    )
    fireEvent.click(screen.getByRole('button', { name: '見た目の送信設定をすべて外す' }))
    fireEvent.click(screen.getByRole('button', { name: '公開状態を更新' }))
    fireEvent.click(await screen.findByRole('button', { name: '公開する' }))
    await waitFor(() => expect(onPersist).toHaveBeenCalled())
    expect(publishWorkToPlatform.mock.calls[0]?.[1].platform).not.toHaveProperty('presentation')
    expect(onPersist.mock.calls[0]?.[1].platform).not.toHaveProperty('presentation')
  })
})
