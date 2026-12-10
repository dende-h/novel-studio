import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { GAME_FEATURES } from '@/core/game/features'
import { parseEpisodeBody } from '@/core/parser/parseNotation'
import type { Work } from '@/core/schema'
import type { StagingRepository } from '@/core/storage/stagingRepository'
import StagingView from './staging-view'

vi.mock('@/ui/_api/game-templates', () => ({
  fetchTemplateManifest: async () => null,
  fetchTemplateBytes: async () => null,
}))

// b1=地の文 / b2=セリフ
const work: Work = {
  id: 'w1',
  title: '夜の物語',
  episodes: [
    { id: 'e1', title: '第一話', blocks: parseEpisodeBody('　雨が降りはじめた。\n「——行こうか」') },
  ],
}

/**
 * 効果音を出さない版（features.ts の GAME_FEATURES.se＝false）の演出エディタ。
 * 欄・レーン・行の印を出さない。保存済みの se は消さない（書き出しが読み飛ばす）。
 * 効果音の欄そのものの検証は staging-view.test.tsx（フラグを立てて動かす）。
 */
describe('演出エディタ — ビジュアルノベル版（se / bgm / sprite ＝ false）', () => {
  it('この版のフラグは落ちている', () => {
    expect(GAME_FEATURES.se).toBe(false)
    expect(GAME_FEATURES.bgm).toBe(false)
    expect(GAME_FEATURES.sprite).toBe(false)
  })

  it('効果音・BGM・立ち絵の欄とレーンが出ず、背景と話者クイック選択が使える', async () => {
    const save = vi.fn(async () => {})
    const repo = {
      get: async () => ({
        workId: 'w1',
        episodeId: 'e1',
        cues: [
          {
            blockId: 'b1',
            se: 'preset:se/rain',
            seRepeat: 'loop' as const,
            bgm: 'preset:bgm/bgm-calm-morning',
            sprites: [{ pos: 'c' as const, character: '灯' }],
          },
        ],
        updatedAt: 1,
      }),
      save,
      listByWork: async () => [],
    } as unknown as StagingRepository
    render(
      <StagingView
        repo={repo}
        work={{
          ...work,
          glossary: [
            { id: 'g1', name: '灯', aliases: [], category: '人物', createdAt: 0, updatedAt: 0 },
          ],
        }}
        currentEpisodeId="e1"
      />,
    )
    fireEvent.click(await screen.findByText('雨が降りはじめた。'))
    expect(await screen.findByLabelText('背景')).toBeInTheDocument()
    expect(screen.queryByLabelText('効果音')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('BGM')).not.toBeInTheDocument()
    expect(screen.queryByText('立ち絵')).not.toBeInTheDocument()
    expect(screen.queryByText('環境音')).not.toBeInTheDocument()
    expect(screen.queryByText(/効果音 雨/)).not.toBeInTheDocument()

    // 未設定のセリフへ移動 → 話者クイック選択でワンクリック設定できる
    fireEvent.click(screen.getByRole('button', { name: /未設定のセリフへ移動（1）/ }))
    fireEvent.click(await screen.findByRole('button', { name: '灯' }))
    expect(save).toHaveBeenCalled()
  })
})
