import { describe, expect, it } from 'vitest'
import {
  BINDING_IDS,
  BINDING_LABELS,
  CATCHCOPY_MAX,
  describeMoodPoint,
  MOOD_AXIS_LABELS,
  MOTIF_IDS,
  MOTIF_LABELS,
  moodPointFromPosition,
  moveMoodPoint,
  OBI_TEXT_MAX,
  resolveBinding,
  WorkPresentationSchema,
} from './work-presentation'

describe('work-presentation（コトノハ-grove- と揃えた定義）', () => {
  it('表紙デザイン8種とモチーフ8種の名称が コトノハ-grove- と一致する', () => {
    expect(BINDING_IDS.map((id) => BINDING_LABELS[id].name)).toEqual([
      'フォレスト',
      'リネン',
      'ミッドナイト',
      'バーガンディ',
      'セージ',
      'アンバー',
      'アイボリー',
      'スレート',
    ])
    expect(MOTIF_IDS.map((id) => MOTIF_LABELS[id])).toEqual([
      '灯台',
      '懐中時計',
      '植物',
      '星座',
      '手紙',
      '砂時計',
      '列車',
      'オルゴール',
    ])
  })

  it('2Dボードは上=じっくり読む(pace=0)・下=テンポよく進む(pace=100)で6〜94に収まる', () => {
    expect(MOOD_AXIS_LABELS.paceLow).toBe('じっくり読む（描写豊か）')
    expect(MOOD_AXIS_LABELS.paceHigh).toBe('テンポよく進む（会話多め）')
    // 左上クリック → しっとり・じっくり（端は6に丸める）
    expect(moodPointFromPosition(0, 0, 200, 100)).toEqual({ tone: 6, pace: 6 })
    // 右下クリック → 明るい・テンポよく（端は94に丸める）
    expect(moodPointFromPosition(200, 100, 200, 100)).toEqual({ tone: 94, pace: 94 })
    // ArrowUp で pace が減る（上=じっくり方向）、Shift で16動く
    expect(moveMoodPoint({ tone: 50, pace: 50 }, 'ArrowUp')).toEqual({ tone: 50, pace: 46 })
    expect(moveMoodPoint({ tone: 50, pace: 50 }, 'ArrowDown', true)).toEqual({ tone: 50, pace: 66 })
  })

  it('describeMoodPoint が grove と同じ日本語表現を返す', () => {
    expect(describeMoodPoint({ tone: 50, pace: 50 })).toBe('どちらにも寄らない、まんなかの空気感')
    expect(describeMoodPoint({ tone: 20, pace: 20 })).toBe(
      'しっとり・落ち着いた／じっくり読む（描写豊か）',
    )
    expect(describeMoodPoint({ tone: 80, pace: 80 })).toBe(
      '明るい・あたたかい／テンポよく進む（会話多め）',
    )
  })

  it('resolveBinding は同じ workId に対して決定的に既定装丁を返す', () => {
    const a = resolveBinding('work-123')
    const b = resolveBinding('work-123')
    expect(a).toEqual(b)
    expect(resolveBinding('work-123', { binding: 'indigo', motif: 'stars' })).toEqual({
      binding: 'indigo',
      motif: 'stars',
    })
  })

  it('WorkPresentationSchema は有効値と解除(null)を受け、空や不正値だけを落とす', () => {
    expect(WorkPresentationSchema.parse({})).toBeUndefined()
    expect(
      WorkPresentationSchema.parse({
        binding: 'moss',
        motif: null,
        obiText: '静かな夜の物語',
        showObi: false,
        catchcopy: '一文の紹介',
        mood: { tone: 30, pace: 70 },
      }),
    ).toEqual({
      binding: 'moss',
      motif: null,
      obiText: '静かな夜の物語',
      showObi: false,
      catchcopy: '一文の紹介',
      mood: { tone: 30, pace: 70 },
    })
    // 上限超え・未知 ID はその項目だけ落ち、他の有効項目は保たれる
    expect(
      WorkPresentationSchema.parse({
        binding: 'unknown',
        obiText: 'あ'.repeat(OBI_TEXT_MAX + 1),
        catchcopy: 'い'.repeat(CATCHCOPY_MAX + 1),
        showObi: true,
      }),
    ).toEqual({ showObi: true })
  })
})
