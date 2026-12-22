import { eventShareOrigin } from './events'
import { escapeHtml } from './render'

/**
 * 掲示板 OGP カード（1200×630）の純粋な SVG 組み立て・共有 URL 生成。
 *
 * 方針：
 * - X（Twitter）の `summary_large_image` はタイムライン上で `og:description` をほぼ出さず、
 *   画像左下に小さいタイトル帯を被せる。そのため重要情報（選択肢・開催日時・抜粋）を
 *   すべて SVG 画像内に収め、下部 76px をセーフゾーンとして空ける。
 * - OS 絵文字はサーバー側フォントに無いため、バッジ等のアイコンはすべて軽量な inline SVG で描く。
 * - `src/core/` の規約に従い React・DOM・Workers 固有 API に依存しない。
 */

export const OG_WIDTH = 1200
export const OG_HEIGHT = 630

export type BoardOgCardInput =
  | {
      kind: 'poll'
      title: string
      options: readonly string[]
      multiple: boolean
      closed: boolean
      closesAtLabel: string
    }
  | {
      kind: 'event'
      title: string
      statusLabel: string
      statusTone: 'active' | 'upcoming' | 'ended' | 'cancelled'
      period: string
      excerpt: string
      hostName: string
      participantCount: number
    }
  | {
      kind: 'room'
      title: string
      guide: string
      replyCount: number
    }
  | {
      kind: 'thread'
      title: string
      excerpt: string
      authorName: string
      replyCount: number
    }

export interface BuiltOgSvg {
  svg: string
  /** Shippori Mincho（見出し・ブランド）で描画する文字集合。Google Fonts の ?text= に渡す。 */
  serifText: string
  /** Noto Sans JP（本文・バッジ・選択肢）で描画する文字集合。Google Fonts の ?text= に渡す。 */
  sansText: string
}

/** 掲示板スレッド／イベントの共有 URL（クローラーに届く非ハッシュ URL）。 */
export function boardShareUrl(threadId: string, origin?: string, isEvent = false): string {
  const base = eventShareOrigin(origin)
  const prefix = isEvent ? '/events/' : '/board/'
  return `${base}${prefix}${encodeURIComponent(threadId)}`
}

/** 掲示板 OGP 画像（1200×630 PNG）の公開 URL（robots.txt 許可領域 `/og/...`）。 */
export function boardOgImageUrl(
  threadId: string,
  origin?: string,
  version?: string | number,
): string {
  const base = eventShareOrigin(origin)
  const path = `${base}/og/board/${encodeURIComponent(threadId)}.png`
  return version !== undefined && version !== ''
    ? `${path}?v=${encodeURIComponent(String(version))}`
    : path
}

/** X 投稿画面（Web Intent）の URL。 */
export function xIntentUrl(text: string, url: string): string {
  const params = new URLSearchParams({ text, url })
  return `https://x.com/intent/tweet?${params.toString()}`
}

// ---------------------------------------------------------------------------
// テキスト整形・日本語折り返し
// ---------------------------------------------------------------------------

/** 制御文字と過剰な空白を 1 スペースに正規化する。 */
export function cleanOgText(raw: string): string {
  let out = ''
  for (const ch of raw) {
    const cp = ch.codePointAt(0) ?? 0
    out += cp < 0x20 || cp === 0x7f ? ' ' : ch
  }
  return out.replace(/\s+/g, ' ').trim()
}

/** 1 コードポイントの視覚幅（全角＝1.0 基準の近似）。 */
function charUnits(ch: string): number {
  const cp = ch.codePointAt(0) ?? 0
  if (ch === ' ') return 0.35
  // ASCII（英数字・記号）
  if (cp >= 0x21 && cp <= 0x7e) {
    if (/[ilI1.,:;!|']/.test(ch)) return 0.36
    if (/[MWmw@#%&]/.test(ch)) return 0.78
    return 0.56
  }
  // 半角カナ
  if (cp >= 0xff61 && cp <= 0xff9f) return 0.55
  // 全角句読点・括弧は少し狭い
  if ('、。・「」『』（）【】！？〜ー…'.includes(ch)) return 0.85
  return 1.0
}

/**
 * テキストを指定幅（全角文字数単位）と最大行数に折り返す。
 * サロゲートペアを割らず、収まり切らない末尾には `…` を付ける。
 */
export function wrapOgLines(raw: string, maxUnits: number, maxLines: number): string[] {
  const text = cleanOgText(raw)
  if (!text || maxLines <= 0 || maxUnits <= 0) return []
  const chars = [...text]
  const lines: string[] = []
  let idx = 0

  while (idx < chars.length && lines.length < maxLines) {
    const isLast = lines.length === maxLines - 1
    const budget = isLast ? maxUnits : maxUnits
    let line = ''
    let units = 0
    const start = idx

    while (idx < chars.length) {
      const ch = chars[idx] ?? ''
      const u = charUnits(ch)
      if (line.length > 0 && units + u > budget) break
      line += ch
      units += u
      idx += 1
    }

    // 最終行でまだ残りがある場合は末尾を削って … を収める
    if (isLast && idx < chars.length) {
      const lineChars = [...line]
      while (lineChars.length > 1 && units + 0.9 > maxUnits) {
        const dropped = lineChars.pop() ?? ''
        units -= charUnits(dropped)
      }
      line = `${lineChars.join('').trimEnd()}…`
    } else if (idx === start) {
      // 1 文字も入らない極端な幅でも無限ループしない
      line = chars[idx] ?? ''
      idx += 1
    }

    lines.push(line.trim())
    // 行頭の空白を読み飛ばす
    while (idx < chars.length && chars[idx] === ' ') idx += 1
  }

  return lines
}

/** 単一行を指定幅に丸める（選択肢・バッジ用）。 */
export function truncateOgText(raw: string, maxUnits: number): string {
  return wrapOgLines(raw, maxUnits, 1)[0] ?? ''
}

/** バッジ幅を文字幅から見積もる（px）。 */
function estimatePillWidth(text: string, fontSize: number, padX: number, hasIcon = false): number {
  let units = 0
  for (const ch of [...text]) units += charUnits(ch)
  const iconSpace = hasIcon ? fontSize + 10 : 0
  return Math.ceil(units * fontSize + padX * 2 + iconSpace)
}

// ---------------------------------------------------------------------------
// 共通パーツ（SVG）
// ---------------------------------------------------------------------------

const COLORS = {
  bg: '#f7f6ef',
  gridLine: 'rgba(36, 88, 61, 0.055)',
  accent: '#24583d',
  accentText: '#ffffff',
  softBg: '#e4efe7',
  softBorder: '#b8d6c2',
  softText: '#1f5438',
  amberBg: '#fef3dc',
  amberBorder: '#eed29a',
  amberText: '#8a5600',
  mutedBg: '#eceee9',
  mutedBorder: '#cfd5cc',
  mutedText: '#4c5c52',
  dangerBg: '#fbe9e7',
  dangerBorder: '#e8b7b1',
  dangerText: '#8c2d23',
  title: '#16241b',
  body: '#46574d',
  meta: '#5a6d61',
  cardBg: '#ffffff',
  cardBorder: '#d5ded4',
  guideBg: '#edf2ea',
  divider: '#dde4da',
} as const

/** 背景（和紙調 + 縦書き原稿用紙をイメージした薄い縦罫線 + 上部深緑ライン）。 */
function backgroundLayer(): string {
  const lines: string[] = []
  for (let x = 48; x < OG_WIDTH; x += 48) {
    lines.push(
      `<line x1="${x}" y1="12" x2="${x}" y2="${OG_HEIGHT}" stroke="${COLORS.gridLine}" stroke-width="1"/>`,
    )
  }
  return [
    `<rect width="${OG_WIDTH}" height="${OG_HEIGHT}" fill="${COLORS.bg}"/>`,
    ...lines,
    `<rect width="${OG_WIDTH}" height="12" fill="${COLORS.accent}"/>`,
  ].join('')
}

/** 右上のブランド表記（葉アイコン + コトノハ -leaf-）。 */
function brandHeader(): { svg: string; serif: string; sans: string } {
  // シンプルな葉シルエット SVG（30x30）
  const leaf = `<g transform="translate(916, 44)" fill="none" stroke="${COLORS.accent}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
    <path d="M5 24C5 13 13 5 25 5c0 12-8 20-20 19Z" fill="#e4efe7"/>
    <path d="M5 24c4-5 10-10 17-14"/>
  </g>`
  const svg = [
    leaf,
    `<text x="954" y="68" font-family="Shippori Mincho, serif" font-weight="700" font-size="27" fill="${COLORS.accent}">コトノハ</text>`,
    `<text x="1072" y="67" font-family="Noto Sans JP, sans-serif" font-weight="500" font-size="20" fill="${COLORS.meta}">-leaf-</text>`,
  ].join('')
  return { svg, serif: 'コトノハ', sans: '-leaf-' }
}

/** バッジ内の小型ベクターアイコン（20x20 基準）。 */
function badgeIcon(
  kind: 'poll' | 'event' | 'room' | 'thread',
  x: number,
  y: number,
  color: string,
): string {
  if (kind === 'poll') {
    return `<g transform="translate(${x}, ${y})" fill="${color}">
      <rect x="2" y="11" width="4" height="8" rx="1"/>
      <rect x="8.5" y="4" width="4" height="15" rx="1"/>
      <rect x="15" y="8" width="4" height="11" rx="1"/>
    </g>`
  }
  if (kind === 'event') {
    return `<g transform="translate(${x}, ${y})" fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <rect x="2" y="4" width="16" height="15" rx="2.5"/>
      <line x1="6" y1="2" x2="6" y2="6"/>
      <line x1="14" y1="2" x2="14" y2="6"/>
      <line x1="2" y1="9" x2="18" y2="9"/>
    </g>`
  }
  if (kind === 'room') {
    return `<g transform="translate(${x}, ${y})" fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <path d="M3 6.5A2.5 2.5 0 0 1 5.5 4H10v14H5.5A2.5 2.5 0 0 0 3 20Z"/>
      <path d="M17 6.5A2.5 2.5 0 0 0 14.5 4H10v14h4.5a2.5 2.5 0 0 1 2.5 2Z"/>
    </g>`
  }
  return `<g transform="translate(${x}, ${y})" fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
    <path d="M17 12.5a2 2 0 0 1-2 2H7l-4 3.5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2Z"/>
  </g>`
}

interface PillStyle {
  bg: string
  text: string
  border?: string
}

function renderPill(
  x: number,
  y: number,
  label: string,
  style: PillStyle,
  icon?: 'poll' | 'event' | 'room' | 'thread',
): { svg: string; width: number } {
  const fontSize = 22
  const height = 44
  const padX = 20
  const width = estimatePillWidth(label, fontSize, padX, Boolean(icon))
  const stroke = style.border ? ` stroke="${style.border}" stroke-width="2"` : ''
  const textX = x + padX + (icon ? 28 : 0)
  const parts = [
    `<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="22" fill="${style.bg}"${stroke}/>`,
  ]
  if (icon) parts.push(badgeIcon(icon, x + padX - 2, y + 12, style.text))
  parts.push(
    `<text x="${textX}" y="${y + 30}" font-family="Noto Sans JP, sans-serif" font-weight="700" font-size="${fontSize}" fill="${style.text}">${escapeHtml(label)}</text>`,
  )
  return { svg: parts.join(''), width }
}

/**
 * 下部フッター（セーフゾーン確保：y=486〜548 に配置し、X の左下黒帯（y=565〜620）と重ならない）。
 */
function renderFooter(leftMeta: string, ctaLabel: string): { svg: string; sans: string } {
  const metaText = truncateOgText(leftMeta, 30)
  const ctaWidth = estimatePillWidth(ctaLabel, 21, 24)
  const ctaX = OG_WIDTH - 56 - ctaWidth
  const svg = [
    `<line x1="56" y1="478" x2="${OG_WIDTH - 56}" y2="478" stroke="${COLORS.divider}" stroke-width="2"/>`,
    `<text x="56" y="528" font-family="Noto Sans JP, sans-serif" font-weight="500" font-size="22" fill="${COLORS.meta}">${escapeHtml(metaText)}</text>`,
    `<rect x="${ctaX}" y="497" width="${ctaWidth}" height="46" rx="23" fill="${COLORS.accent}"/>`,
    `<text x="${ctaX + 24}" y="528" font-family="Noto Sans JP, sans-serif" font-weight="700" font-size="21" fill="${COLORS.accentText}">${escapeHtml(ctaLabel)}</text>`,
  ].join('')
  return { svg, sans: metaText + ctaLabel }
}

// ---------------------------------------------------------------------------
// 4 パターン本体
// ---------------------------------------------------------------------------

function buildPollBody(card: Extract<BoardOgCardInput, { kind: 'poll' }>): {
  svg: string
  serif: string
  sans: string
} {
  const primaryPill = renderPill(
    56,
    40,
    'アンケート',
    { bg: COLORS.accent, text: COLORS.accentText },
    'poll',
  )
  const statusText = card.closed ? '受付終了' : `受付中 ・ ${card.closesAtLabel}`
  const statusStyle: PillStyle = card.closed
    ? { bg: COLORS.mutedBg, border: COLORS.mutedBorder, text: COLORS.mutedText }
    : { bg: COLORS.softBg, border: COLORS.softBorder, text: COLORS.softText }
  const statusPill = renderPill(56 + primaryPill.width + 14, 40, statusText, statusStyle)

  const titleLines = wrapOgLines(card.title, 22, 2)
  const titleStartY = titleLines.length === 1 ? 168 : 148
  const titleSvg = titleLines
    .map(
      (line, i) =>
        `<text x="56" y="${titleStartY + i * 58}" font-family="Shippori Mincho, serif" font-weight="700" font-size="44" fill="${COLORS.title}">${escapeHtml(line)}</text>`,
    )
    .join('')

  // 選択肢を 2 列×最大 2 段（4件）で表示。5件以上なら右下カードに「ほか N 件」を添える
  const visible = card.options.slice(0, 4)
  const extraCount = Math.max(0, card.options.length - 4)
  const gridTop = titleLines.length === 1 ? 228 : 244
  const colW = 534
  const rowH = 74
  const gapX = 20
  const gapY = 16
  let optionSans = ''
  const optionSvgs = visible.map((raw, i) => {
    const col = i % 2
    const row = Math.floor(i / 2)
    const x = 56 + col * (colW + gapX)
    const y = gridTop + row * (rowH + gapY)
    const num = String(i + 1)
    const label = truncateOgText(raw, 17)
    optionSans += num + label
    return [
      `<rect x="${x}" y="${y}" width="${colW}" height="${rowH}" rx="16" fill="${COLORS.cardBg}" stroke="${COLORS.cardBorder}" stroke-width="2"/>`,
      `<circle cx="${x + 36}" cy="${y + 37}" r="16" fill="${COLORS.softBg}" stroke="${COLORS.accent}" stroke-width="2"/>`,
      `<text x="${x + 36}" y="${y + 43}" text-anchor="middle" font-family="Noto Sans JP, sans-serif" font-weight="700" font-size="18" fill="${COLORS.accent}">${num}</text>`,
      `<text x="${x + 68}" y="${y + 46}" font-family="Noto Sans JP, sans-serif" font-weight="500" font-size="25" fill="${COLORS.title}">${escapeHtml(label)}</text>`,
    ].join('')
  })

  const extraNote =
    extraCount > 0
      ? `<text x="${OG_WIDTH - 56}" y="${gridTop + 2 * (rowH + gapY) + 8}" text-anchor="end" font-family="Noto Sans JP, sans-serif" font-weight="500" font-size="20" fill="${COLORS.meta}">ほか ${extraCount} 件の選択肢</text>`
      : ''
  const extraSans = extraCount > 0 ? `ほか ${extraCount} 件の選択肢` : ''

  const modeLabel = card.multiple ? '複数選択' : '単一選択'
  const footerMeta = card.closed
    ? `${modeLabel} ・ 結果が公開されています`
    : `${modeLabel} ・ 投票すると結果が見られます`
  const cta = card.closed ? '結果を見る →' : '投票に参加する →'
  const footer = renderFooter(footerMeta, cta)

  return {
    svg: [primaryPill.svg, statusPill.svg, titleSvg, ...optionSvgs, extraNote, footer.svg].join(''),
    serif: titleLines.join(''),
    sans: `アンケート${statusText}${optionSans}${extraSans}${footer.sans}`,
  }
}

function buildEventBody(card: Extract<BoardOgCardInput, { kind: 'event' }>): {
  svg: string
  serif: string
  sans: string
} {
  const primaryPill = renderPill(
    56,
    40,
    'イベント',
    { bg: COLORS.accent, text: COLORS.accentText },
    'event',
  )
  const statusStyles: Record<typeof card.statusTone, PillStyle> = {
    active: { bg: COLORS.softBg, border: COLORS.softBorder, text: COLORS.softText },
    upcoming: { bg: COLORS.amberBg, border: COLORS.amberBorder, text: COLORS.amberText },
    ended: { bg: COLORS.mutedBg, border: COLORS.mutedBorder, text: COLORS.mutedText },
    cancelled: { bg: COLORS.dangerBg, border: COLORS.dangerBorder, text: COLORS.dangerText },
  }
  const statusPill = renderPill(
    56 + primaryPill.width + 14,
    40,
    card.statusLabel,
    statusStyles[card.statusTone],
  )

  const titleLines = wrapOgLines(card.title, 22, 2)
  const titleY = titleLines.length === 1 ? 168 : 150
  const titleSvg = titleLines
    .map(
      (line, i) =>
        `<text x="56" y="${titleY + i * 58}" font-family="Shippori Mincho, serif" font-weight="700" font-size="44" fill="${COLORS.title}">${escapeHtml(line)}</text>`,
    )
    .join('')

  const periodText = truncateOgText(card.period, 42)
  const periodY = titleLines.length === 1 ? 216 : 244
  const periodW = Math.min(OG_WIDTH - 112, estimatePillWidth(periodText, 25, 24, true))
  const clockIcon = `<g transform="translate(76, ${periodY + 19})" fill="none" stroke="${COLORS.accent}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
    <circle cx="11" cy="11" r="9"/>
    <path d="M11 6v5l3.5 2"/>
  </g>`
  const periodSvg = [
    `<rect x="56" y="${periodY}" width="${periodW}" height="60" rx="14" fill="${COLORS.cardBg}" stroke="${COLORS.softBorder}" stroke-width="2"/>`,
    clockIcon,
    `<text x="110" y="${periodY + 39}" font-family="Noto Sans JP, sans-serif" font-weight="700" font-size="25" fill="${COLORS.softText}">${escapeHtml(periodText)}</text>`,
  ].join('')

  const excerptLines = wrapOgLines(card.excerpt, 38, 2)
  const excerptY = periodY + 104
  const excerptSvg = excerptLines
    .map(
      (line, i) =>
        `<text x="56" y="${excerptY + i * 40}" font-family="Noto Sans JP, sans-serif" font-weight="500" font-size="25" fill="${COLORS.body}">${escapeHtml(line)}</text>`,
    )
    .join('')

  const metaParts = [`主催：${card.hostName}`]
  if (card.participantCount > 0) metaParts.push(`参加 ${card.participantCount}名`)
  const footer = renderFooter(metaParts.join(' ・ '), 'イベントを見る →')

  return {
    svg: [primaryPill.svg, statusPill.svg, titleSvg, periodSvg, excerptSvg, footer.svg].join(''),
    serif: titleLines.join(''),
    sans: `イベント${card.statusLabel}${periodText}${excerptLines.join('')}${footer.sans}`,
  }
}

function buildRoomBody(card: Extract<BoardOgCardInput, { kind: 'room' }>): {
  svg: string
  serif: string
  sans: string
} {
  const primaryPill = renderPill(
    56,
    40,
    '常設の板',
    { bg: COLORS.accent, text: COLORS.accentText },
    'room',
  )
  const subLabel = 'スレ立て不要で書き込めます'
  const subPill = renderPill(56 + primaryPill.width + 14, 40, subLabel, {
    bg: COLORS.amberBg,
    border: COLORS.amberBorder,
    text: COLORS.amberText,
  })

  const titleLines = wrapOgLines(card.title, 18, 2)
  const titleY = titleLines.length === 1 ? 186 : 162
  const titleSvg = titleLines
    .map(
      (line, i) =>
        `<text x="56" y="${titleY + i * 64}" font-family="Shippori Mincho, serif" font-weight="700" font-size="52" fill="${COLORS.title}">${escapeHtml(line)}</text>`,
    )
    .join('')

  const guideLines = wrapOgLines(card.guide, 36, 3)
  const boxY = titleLines.length === 1 ? 240 : 264
  const boxH = Math.max(92, guideLines.length * 40 + 42)
  const guideSvg = [
    `<rect x="56" y="${boxY}" width="${OG_WIDTH - 112}" height="${boxH}" rx="14" fill="${COLORS.guideBg}"/>`,
    `<rect x="56" y="${boxY}" width="7" height="${boxH}" rx="3.5" fill="${COLORS.accent}"/>`,
    ...guideLines.map(
      (line, i) =>
        `<text x="86" y="${boxY + 46 + i * 40}" font-family="Noto Sans JP, sans-serif" font-weight="500" font-size="25" fill="${COLORS.body}">${escapeHtml(line)}</text>`,
    ),
  ].join('')

  const countText =
    card.replyCount > 0 ? `書き込み ${card.replyCount}件` : '最初の一言を待っています'
  const footer = renderFooter(`コトノハ-leaf- 掲示板 ・ ${countText}`, '板を見に行く →')

  return {
    svg: [primaryPill.svg, subPill.svg, titleSvg, guideSvg, footer.svg].join(''),
    serif: titleLines.join(''),
    sans: `常設の板${subLabel}${guideLines.join('')}${footer.sans}`,
  }
}

function buildThreadBody(card: Extract<BoardOgCardInput, { kind: 'thread' }>): {
  svg: string
  serif: string
  sans: string
} {
  const pill = renderPill(
    56,
    40,
    '掲示板スレッド',
    { bg: COLORS.softBg, border: COLORS.softBorder, text: COLORS.softText },
    'thread',
  )

  const titleLines = wrapOgLines(card.title, 20, 2)
  const titleY = titleLines.length === 1 ? 186 : 162
  const titleSvg = titleLines
    .map(
      (line, i) =>
        `<text x="56" y="${titleY + i * 64}" font-family="Shippori Mincho, serif" font-weight="700" font-size="48" fill="${COLORS.title}">${escapeHtml(line)}</text>`,
    )
    .join('')

  const excerptLines = wrapOgLines(card.excerpt, 38, 3)
  const excerptY = titleLines.length === 1 ? 268 : 292
  const excerptSvg = excerptLines
    .map(
      (line, i) =>
        `<text x="56" y="${excerptY + i * 42}" font-family="Noto Sans JP, sans-serif" font-weight="500" font-size="26" fill="${COLORS.body}">${escapeHtml(line)}</text>`,
    )
    .join('')

  const countText = card.replyCount > 0 ? `返信 ${card.replyCount}件` : 'コトノハ-leaf- 掲示板'
  const footer = renderFooter(`${card.authorName} ・ ${countText}`, 'スレッドを読む →')

  return {
    svg: [pill.svg, titleSvg, excerptSvg, footer.svg].join(''),
    serif: titleLines.join(''),
    sans: `掲示板スレッド${excerptLines.join('')}${footer.sans}`,
  }
}

/**
 * 1200×630 の掲示板 OGP カード SVG と、使用フォント別の文字集合を組み立てる。
 */
export function buildBoardOgSvg(card: BoardOgCardInput): BuiltOgSvg {
  const brand = brandHeader()
  const body =
    card.kind === 'poll'
      ? buildPollBody(card)
      : card.kind === 'event'
        ? buildEventBody(card)
        : card.kind === 'room'
          ? buildRoomBody(card)
          : buildThreadBody(card)

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${OG_WIDTH}" height="${OG_HEIGHT}" viewBox="0 0 ${OG_WIDTH} ${OG_HEIGHT}">${backgroundLayer()}${brand.svg}${body.svg}</svg>`
  return {
    svg,
    serifText: brand.serif + body.serif,
    sansText: brand.sans + body.sans,
  }
}
