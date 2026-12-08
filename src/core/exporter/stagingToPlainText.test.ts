import { describe, expect, it, vi } from 'vitest'
import type { Staging } from '../game'
import type { UserGameAsset } from '../game/assets'
import { EMPTY_TEMPLATE_MANIFEST, type TemplateManifest } from '../game/templates'
import { parseEpisodeBody } from '../parser/parseNotation'
import type { Episode, Work } from '../schema'
import { stagingToPlainText } from './stagingToPlainText'

// フル機能の演出譜出力ロジックをここで検証し続ける（オフ版は features.test で検証）
vi.mock('../game/features', () => ({ GAME_FEATURES: { se: false, bgm: true, sprite: true } }))

// b1=地の文（[[灯]] 参照つき）/ b2=セリフ / b3,b4=空行 / b5=地の文
const episode = (): Episode => ({
  id: 'e1',
  title: '第一話',
  blocks: parseEpisodeBody('　[[灯]]が振り返った。\n「まだ書いてるんだね」\n\n\n　場面が変わる。'),
})

const work = (): Work => ({
  id: 'w1',
  title: '夜の物語',
  episodes: [episode()],
  glossary: [{ id: 'g1', name: '灯', aliases: [], category: '人物', createdAt: 0, updatedAt: 0 }],
})

describe('stagingToPlainText（MCP 向け演出譜テキスト）', () => {
  it('行ごとに block_id・種別・本文が並び、空行は畳まれる', () => {
    const text = stagingToPlainText(work(), episode(), undefined, [])
    expect(text).toContain('「第一話」の演出譜（付いている演出 0 件）')
    expect(text).toContain('[block_id: b1] 地の文: 　灯が振り返った。')
    expect(text).toContain('[block_id: b2] セリフ: 「まだ書いてるんだね」')
    expect(text).toContain('（空行 2）')
    expect(text).toContain('[block_id: b5] 地の文: 　場面が変わる。')
  })

  it('保存済みの演出は【…】、提案は〔提案: …〕で区別される', () => {
    const staging: Staging = {
      workId: 'w1',
      episodeId: 'e1',
      cues: [{ blockId: 'b2', speaker: '？？？', bg: 'preset:bg/room-night', transition: 'fade' }],
      updatedAt: 1,
    }
    const text = stagingToPlainText(work(), episode(), staging, [])
    expect(text).toContain('【話者=？？？／背景=preset:bg/room-night／切り替え=fade】')
    // b2 は話者確定済みなので候補は出ない。b5 に場面の切れ目の提案が出る
    expect(text).not.toContain('話者候補')
    expect(text).toMatch(/\[block_id: b5\][^\n]*〔提案: 場面の切れ目？〕/)
  })

  it('話者未設定のセリフには直前の地の文からの候補が提案される', () => {
    const text = stagingToPlainText(work(), episode(), undefined, [])
    expect(text).toMatch(/\[block_id: b2\][^\n]*〔提案: 話者候補=灯[^\n]*〕/)
  })

  it('行き先を失った演出が列挙される', () => {
    const staging: Staging = {
      workId: 'w1',
      episodeId: 'e1',
      cues: [{ blockId: 'b99', speaker: '灯', sceneBreak: true }],
      updatedAt: 1,
    }
    const text = stagingToPlainText(work(), episode(), staging, [])
    expect(text).toContain('行き先を失った演出')
    expect(text).toContain('- [block_id: b99] 話者=灯／場面の切れ目')
  })

  it('使える背景キーの一覧（テンプレ18種と持ち込み）が載る', () => {
    const asset: UserGameAsset = {
      id: 'abc',
      kind: 'bg',
      name: '海辺の夕暮れ',
      dataUrl: 'data:image/webp;base64,SGk=',
      tone: ['#111111', '#222222', '#333333'],
      createdAt: 0,
    }
    const text = stagingToPlainText(work(), episode(), undefined, [asset])
    expect(text).toContain('使える背景（bg）キー:')
    expect(text).toContain('- preset:bg/room-day … 室内（昼）')
    expect(text).toContain('- preset:bg/sky-night … 空（夜）')
    expect(text).not.toContain('preset:bg/abstract-night')
    expect(text).toContain('- user:abc … 海辺の夕暮れ（持ち込み画像）')
    // 持ち込みが無いときは案内だけ
    expect(stagingToPlainText(work(), episode(), undefined, [])).toContain(
      '持ち込み画像はまだありません',
    )
  })

  it('立ち絵の一覧（人物ごとの表情）が載り、cue の表情も要約に出る', () => {
    const sprite = (id: string, expression: string, createdAt: number): UserGameAsset => ({
      id,
      kind: 'sprite',
      name: `灯（${expression}）`,
      dataUrl: 'data:image/webp;base64,SGk=',
      tone: ['#111111', '#222222', '#333333'],
      character: '灯',
      expression,
      createdAt,
    })
    const staging: Staging = {
      workId: 'w1',
      episodeId: 'e1',
      cues: [
        {
          blockId: 'b2',
          speaker: '灯',
          sprites: [{ pos: 'l', character: '灯', expression: '笑顔' }],
        },
        { blockId: 'b5', sprites: [{ pos: 'l' }, { character: '灯' }] },
      ],
      updatedAt: 1,
    }
    const text = stagingToPlainText(work(), episode(), staging, [
      sprite('sp1', '通常', 1),
      sprite('sp2', '笑顔', 2),
    ])
    expect(text).toContain('【話者=灯／立ち絵=左:灯（笑顔）】')
    expect(text).toContain('【立ち絵=左:なし・自動:灯】')
    expect(text).toContain('立ち絵（話者とは独立。sprites に席ごとの指示を渡す')
    expect(text).toContain('- 灯 … 表情: 通常／笑顔')
    // 立ち絵は背景キーの一覧には混ざらない
    expect(text).not.toContain('- user:sp1')
    // 立ち絵が無いときは案内だけ
    expect(stagingToPlainText(work(), episode(), undefined, [])).toContain('立ち絵はまだありません')
  })

  it('話者を付けても立ち絵は出ない・席は 3 つ、と案内する', () => {
    expect(stagingToPlainText(work(), episode(), undefined, [])).toContain(
      '話者を付けても立ち絵は出ない。話者が舞台に立っていればその人だけ明るくなる',
    )
  })

  it('使える BGM キーの一覧が載り、cue の BGM も要約に出る（目録が無ければ案内だけ）', () => {
    const staging: Staging = {
      workId: 'w1',
      episodeId: 'e1',
      cues: [{ blockId: 'b2', bgm: 'preset:bgm/bgm-calm-morning' }],
      updatedAt: 1,
    }
    const templates: TemplateManifest = {
      ...EMPTY_TEMPLATE_MANIFEST,
      entries: [
        {
          kind: 'bgm',
          slug: 'bgm-calm-morning',
          label: '朝',
          category: 'calm',
          tone: ['#000000', '#000000', '#000000'],
          mime: 'audio/mpeg',
          bytes: 1,
          hash: 'h',
          updatedAt: 1,
        },
      ],
    }
    const text = stagingToPlainText(work(), episode(), staging, [], templates)
    expect(text).toContain('使える BGM（bgm）キー')
    expect(text).toContain('- preset:bgm/bgm-calm-morning … 朝')
    expect(text).toContain('- stop … 鳴っている BGM をここで止める')
    expect(text).toContain('【BGM=preset:bgm/bgm-calm-morning】')
    // 目録が無くても組み込みの枠 24 曲は「準備中」で並ぶ（選べるが鳴らない、と AI にも伝える）
    const bare = stagingToPlainText(work(), episode(), undefined, [])
    expect(bare).not.toContain('使える曲はまだありません')
    expect(bare).toContain('- preset:bgm/bgm-calm-bright … 日常・明るい（')
    expect(bare).toContain('【準備中】')
    expect(text).toContain('- preset:bgm/bgm-calm-bright … 日常・明るい（')
    expect(text).not.toContain('朝【準備中】')
  })

  it('効果音を出さない版では、効果音の一覧も cue の効果音も出ない', () => {
    const staging: Staging = {
      workId: 'w1',
      episodeId: 'e1',
      cues: [{ blockId: 'b2', speaker: '灯', se: 'preset:se/rain', seRepeat: 'loop' }],
      updatedAt: 1,
    }
    const text = stagingToPlainText(work(), episode(), staging, [])
    expect(text).not.toContain('使える効果音')
    expect(text).not.toContain('効果音=')
    expect(text).not.toContain('鳴らし方=')
    expect(text).toContain('話者=灯')
  })
})
