import { z } from 'zod'

/**
 * コトノハ-grove- の表紙デザイン・モチーフ・帯・キャッチコピー・作品の雰囲気の定義。
 *
 * 先方（novel-platform）の以下と ID・表示名・説明・配色・座標軸を完全に揃える：
 * - apps/novel/src/domain/work-binding.ts
 * - apps/novel/src/domain/work.ts
 * - apps/novel/src/app/(main)/search/_utils/mood-pad.ts
 * - apps/novel/src/shared/components/work-cover/binding-templates.ts
 */

export const BINDING_IDS = [
  'moss',
  'washi',
  'indigo',
  'burgundy',
  'celadon',
  'umber',
  'ivorygold',
  'slate',
] as const

export type BindingId = (typeof BINDING_IDS)[number]

export const MOTIF_IDS = [
  'lighthouse',
  'clock',
  'botanical',
  'stars',
  'letter',
  'hourglass',
  'train',
  'musicbox',
] as const

export type MotifId = (typeof MOTIF_IDS)[number]

/** コトノハ-grove- の表紙デザイン（全8種）の名前と説明。 */
export const BINDING_LABELS: Record<BindingId, { name: string; description: string }> = {
  moss: { name: 'フォレスト', description: '深いグリーンにゴールドの箔押し' },
  washi: { name: 'リネン', description: '温かみのあるアイボリーと深緑の背表紙' },
  indigo: { name: 'ミッドナイト', description: '落ち着いたネイビーに淡いゴールドの箔押し' },
  burgundy: { name: 'バーガンディ', description: '深みのあるワインレッドにアンティークゴールド' },
  celadon: { name: 'セージ', description: 'やわらかなスモーキーグリーンと深緑の背表紙' },
  umber: { name: 'アンバー', description: '落ち着いたブラウンにゴールドのアクセント' },
  ivorygold: { name: 'アイボリー', description: 'クラシカルなゴールド枠をあしらった白地' },
  slate: { name: 'スレート', description: '都会的なチャコールグレーにシルバーの箔押し' },
}

/** コトノハ-grove- の表紙モチーフ（全8種）の名前。 */
export const MOTIF_LABELS: Record<MotifId, string> = {
  lighthouse: '灯台',
  clock: '懐中時計',
  botanical: '植物',
  stars: '星座',
  letter: '手紙',
  hourglass: '砂時計',
  train: '列車',
  musicbox: 'オルゴール',
}

export interface BindingStyle {
  clothBg: string
  spineBg: string
  foil: string
  subText: string
  slipBg: string
  slipInk: string
  slipBorder: string
  seal: string
  obiBg: string
  obiInk: string
  obiBorder: string
}

/** コトノハ-grove- の表紙テンプレート配色（binding-templates.ts と同一）。 */
export const BINDING_TEMPLATES: Record<BindingId, BindingStyle> = {
  moss: {
    clothBg: 'linear-gradient(155deg, #233b28 0%, #182b1d 65%, #112015 100%)',
    spineBg: '#0f1c13',
    foil: '#dabf88',
    subText: '#e6e0d0',
    slipBg: '#faf5e8',
    slipInk: '#181e18',
    slipBorder: '#b89b67',
    seal: '#8f352c',
    obiBg: 'rgba(246, 240, 226, 0.94)',
    obiInk: '#1d261e',
    obiBorder: '#c4ad82',
  },
  washi: {
    clothBg: 'linear-gradient(155deg, #f1eadb 0%, #e5dbc6 70%, #d9cdb4 100%)',
    spineBg: '#273b2a',
    foil: '#2c402e',
    subText: '#2c2923',
    slipBg: '#fdfbf6',
    slipInk: '#1c1a17',
    slipBorder: '#7c8272',
    seal: '#96382e',
    obiBg: 'rgba(33, 50, 36, 0.93)',
    obiInk: '#f4efe3',
    obiBorder: '#466149',
  },
  indigo: {
    clothBg: 'linear-gradient(155deg, #233142 0%, #182331 65%, #111924 100%)',
    spineBg: '#0e151f',
    foil: '#d8d0be',
    subText: '#e1e4ea',
    slipBg: '#f9f6ee',
    slipInk: '#18202c',
    slipBorder: '#a39a87',
    seal: '#8f332c',
    obiBg: 'rgba(245, 242, 234, 0.94)',
    obiInk: '#192230',
    obiBorder: '#bab29f',
  },
  burgundy: {
    clothBg: 'linear-gradient(155deg, #4f2226 0%, #3b181c 68%, #2a1013 100%)',
    spineBg: '#220c0e',
    foil: '#e0c18a',
    subText: '#ede1d8',
    slipBg: '#faf5ec',
    slipInk: '#261517',
    slipBorder: '#bf9f6b',
    seal: '#852922',
    obiBg: 'rgba(248, 242, 230, 0.94)',
    obiInk: '#2e1619',
    obiBorder: '#c9ae80',
  },
  celadon: {
    clothBg: 'linear-gradient(155deg, #dce3d9 0%, #cad4c7 68%, #bac6b7 100%)',
    spineBg: '#213624',
    foil: '#223826',
    subText: '#222e23',
    slipBg: '#fbfaf6',
    slipInk: '#182119',
    slipBorder: '#6d806e',
    seal: '#92372e',
    obiBg: 'rgba(28, 46, 31, 0.92)',
    obiInk: '#f3efe4',
    obiBorder: '#3b5940',
  },
  umber: {
    clothBg: 'linear-gradient(155deg, #473223 0%, #352418 68%, #261910 100%)',
    spineBg: '#1e130c',
    foil: '#dfc28f',
    subText: '#ebe0d1',
    slipBg: '#faf5eb',
    slipInk: '#241a12',
    slipBorder: '#ba9c6a',
    seal: '#91352c',
    obiBg: 'rgba(247, 241, 229, 0.94)',
    obiInk: '#291d14',
    obiBorder: '#c5ab7e',
  },
  ivorygold: {
    clothBg: 'linear-gradient(155deg, #f5f0e3 0%, #e9e0cc 70%, #ddd2ba 100%)',
    spineBg: '#382e24',
    foil: '#6e562f',
    subText: '#2b261f',
    slipBg: '#fdfcf8',
    slipInk: '#1c1915',
    slipBorder: '#997f51',
    seal: '#96392f',
    obiBg: 'rgba(44, 35, 27, 0.92)',
    obiInk: '#f5f0e4',
    obiBorder: '#69553e',
  },
  slate: {
    clothBg: 'linear-gradient(155deg, #313a3b 0%, #232a2b 68%, #181e1f 100%)',
    spineBg: '#131819',
    foil: '#d7ddd5',
    subText: '#e1e5e0',
    slipBg: '#f9f7f1',
    slipInk: '#1a2021',
    slipBorder: '#949d95',
    seal: '#8f362e',
    obiBg: 'rgba(245, 243, 236, 0.94)',
    obiInk: '#1d2425',
    obiBorder: '#b2b8b1',
  },
}

export const CATCHCOPY_MAX = 120
export const OBI_TEXT_MAX = 25

/** 作品の雰囲気（2Dボード）の4方向の軸ラベル（grove の MOOD_AXIS_LABELS と同一）。 */
export const MOOD_AXIS_LABELS = {
  toneLow: 'しっとり・落ち着いた',
  toneHigh: '明るい・あたたかい',
  paceLow: 'じっくり読む（描写豊か）',
  paceHigh: 'テンポよく進む（会話多め）',
} as const

export interface WorkMood {
  /** 横軸: 0 = しっとり・落ち着いた … 100 = 明るい・あたたかい */
  tone: number
  /** 縦軸: 0 = じっくり読む（描写豊か） … 100 = テンポよく進む（会話多め） */
  pace: number
}

/** 2Dボード上で置ける範囲（端で円が切れないよう 6〜94 に収める。grove の mood-pad.ts と同一）。 */
export const MOOD_PAD_MIN = 6
export const MOOD_PAD_MAX = 94
export const MOOD_PAD_STEP = 4
export const MOOD_PAD_STEP_LARGE = 16
export const MOOD_PAD_CENTER: WorkMood = { tone: 50, pace: 50 }

export function clampMoodAxis(value: number): number {
  return Math.min(MOOD_PAD_MAX, Math.max(MOOD_PAD_MIN, Math.round(value)))
}

/** 2Dボードのクリック位置（左上からの px）→ 座標（tone=横, pace=縦・上が0）。 */
export function moodPointFromPosition(
  x: number,
  y: number,
  width: number,
  height: number,
): WorkMood {
  if (width <= 0 || height <= 0) return MOOD_PAD_CENTER
  return {
    tone: clampMoodAxis((x / width) * 100),
    pace: clampMoodAxis((y / height) * 100),
  }
}

/** キーボード操作で座標を動かす（grove の moveMoodPoint と同一）。 */
export function moveMoodPoint(
  point: WorkMood | null | undefined,
  key: string,
  large = false,
): WorkMood | null {
  const step = large ? MOOD_PAD_STEP_LARGE : MOOD_PAD_STEP
  const base = point ?? MOOD_PAD_CENTER
  switch (key) {
    case 'ArrowLeft':
      return point ? { ...base, tone: clampMoodAxis(base.tone - step) } : base
    case 'ArrowRight':
      return point ? { ...base, tone: clampMoodAxis(base.tone + step) } : base
    case 'ArrowUp':
      return point ? { ...base, pace: clampMoodAxis(base.pace - step) } : base
    case 'ArrowDown':
      return point ? { ...base, pace: clampMoodAxis(base.pace + step) } : base
    case 'Home':
      return MOOD_PAD_CENTER
    default:
      return null
  }
}

function axisWord(value: number, low: string, high: string): string {
  if (value < 40) return low
  if (value > 60) return high
  return 'その間'
}

/** 選んだ座標を自然な日本語にする（grove の describeMoodPoint と同一）。 */
export function describeMoodPoint(point: WorkMood): string {
  const tone = axisWord(point.tone, MOOD_AXIS_LABELS.toneLow, MOOD_AXIS_LABELS.toneHigh)
  const pace = axisWord(point.pace, MOOD_AXIS_LABELS.paceLow, MOOD_AXIS_LABELS.paceHigh)
  if (tone === 'その間' && pace === 'その間') {
    return 'どちらにも寄らない、まんなかの空気感'
  }
  if (tone === 'その間') return pace
  if (pace === 'その間') return tone
  return `${tone}／${pace}`
}

/** FNV-1a ハッシュ（grove の resolveBinding と同一の決定的既定値）。 */
function hashString(value: string): number {
  let hash = 0x811c9dc5
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return hash >>> 0
}

/** 未選択時の表紙デザインとモチーフを作品 ID から決定的に決める（grove と同一）。 */
export function resolveBinding(
  workId: string,
  saved?: { binding?: BindingId | null; motif?: MotifId | null } | null,
): { binding: BindingId; motif: MotifId } {
  const hash = hashString(workId)
  return {
    binding: saved?.binding ?? BINDING_IDS[hash % BINDING_IDS.length] ?? 'moss',
    motif: saved?.motif ?? MOTIF_IDS[(hash >>> 8) % MOTIF_IDS.length] ?? 'lighthouse',
  }
}

const moodAxisSchema = z.number().int().min(0).max(100)

function presentationText(max: number) {
  return z
    .string()
    .trim()
    .refine((value) => [...value].length <= max)
    .transform((value) => value || null)
    .nullable()
    .optional()
    .catch(undefined)
}

/**
 * コトノハ-grove- の表紙デザイン・帯・キャッチコピー・作品の雰囲気（契約 v8/v9）。
 * - キーの欠落（undefined）＝公開先の設定を維持
 * - null ＝公開先の設定を未設定／自動に戻す
 * - 値あり ＝その値で上書き
 */
export const WorkPresentationSchema = z
  .object({
    mood: z
      .object({ tone: moodAxisSchema, pace: moodAxisSchema })
      .nullable()
      .optional()
      .catch(undefined),
    catchcopy: presentationText(CATCHCOPY_MAX),
    binding: z.enum(BINDING_IDS).nullable().optional().catch(undefined),
    motif: z.enum(MOTIF_IDS).nullable().optional().catch(undefined),
    obiText: presentationText(OBI_TEXT_MAX),
    showObi: z.boolean().optional().catch(undefined),
  })
  .catch({})
  .transform((value) => {
    const entries = Object.entries(value).filter(([, field]) => field !== undefined)
    return entries.length > 0 ? (Object.fromEntries(entries) as typeof value) : undefined
  })
  .optional()

export type WorkPresentation = NonNullable<z.infer<typeof WorkPresentationSchema>>
