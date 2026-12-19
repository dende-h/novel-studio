import type { Block, Inline, RefChild } from '../schema'

/**
 * なろう/カクヨム互換の記法 → 正本 block 列。
 * - 改行 = 1 block（空行も空paragraphで保持）
 * - ルビ: ｜親文字《よみ》（半角| 可、漢字親文字はパイプ省略可）
 * - 傍点: 《《テキスト》》
 * - @参照: [[名前]]
 *
 * 参照はルビ・傍点と重ねられる（`[[｜言葉《ことば》]]` / `[[《《言葉》》]]`）。
 * 重ねは **ref を外側** に持つ形へ正規化する（`《《[[言葉]]》》` や `｜[[言葉]]《ことば》`
 * と書いても同じ ref+装飾になる）。装飾は ref.children に載り、リンクの解決に使う
 * ref.name は装飾を剥いだプレーン文字列（ルビなら親文字）を入れる。
 * 純関数（テストの主戦場）。
 */

// 自動ルビ（パイプ省略）の親文字に許す漢字レンジ
const KANJI = '\\p{Script=Han}々〆ヵヶ'
const AUTO_RUBY_STICKY_RE = new RegExp(`([${KANJI}]+)《([^《》]+)》`, 'uy')
const ALL_KANJI_RE = new RegExp(`^[${KANJI}]+$`, 'u')
// 記法の開始文字が 1 文字も無い平文行を O(1) で判定する高速パス。
const HAS_NOTATION_RE = /[《｜|[\\]/

/**
 * ルビを書くときに親文字の前へ `｜` が必要か。
 * 親文字が漢字だけなら自動ルビ（`漢字《よみ》`）が効くのでパイプは不要、
 * かな・英数字・記号が混じるなら `｜親文字《よみ》` と明示する必要がある。
 *
 * 記法を組み立てる UI（挿入ボタン）が判定を複製するとパーサとズレて壊れるため、
 * 上の KANJI 定数を共有するかたちでここに置く。
 */
export function needsRubyPipe(base: string): boolean {
  return base === '' || !ALL_KANJI_RE.test(base)
}

export function parseEpisodeBody(text: string): Block[] {
  return text.split('\n').map(
    (line, i): Block => ({
      id: `b${i + 1}`,
      type: 'paragraph',
      inlines: parseInlines(line),
    }),
  )
}

/**
 * ref の解決名・文字数に使うプレーン文字列（ルビは親文字、傍点は本文）。
 * ref.name はこれと一致させる規約なので、集計・解決側は name をそのまま見てよい。
 */
export function refPlainText(children: RefChild[]): string {
  return children.map((c) => (c.type === 'ruby' ? c.base : c.text)).join('')
}

/** ref の中身に置ける装飾（ルビ・傍点）だけを解釈する。ref は解釈しない＝重ねは 1 段まで。 */
function parseRefChildren(inner: string): RefChild[] {
  return scanInlines(inner, false) as RefChild[]
}

/** children から ref inline を組む（name は装飾を剥いだプレーン文字列）。 */
function refOf(children: RefChild[]): Inline {
  return { type: 'ref', name: refPlainText(children).trim(), children }
}

/**
 * `[[名前]]` ちょうど 1 個ならその中身を返す（装飾で ref を囲んだ形の検出）。
 * 囲みが部分的（`《《前[[名前]]後》》`）なら対応が決められないので null＝非解釈に倒す。
 */
function soleRefInner(s: string): string | null {
  if (s.length < 4 || !s.startsWith('[[') || !s.endsWith(']]')) return null
  const inner = s.slice(2, -2)
  return inner.includes('[[') || inner.includes(']]') ? null : inner
}

export function parseInlines(line: string): Inline[] {
  return scanInlines(line, true)
}

/**
 * 走査の途中で、出した inline と、その表示文字が行のどこから始まるかを知らせる口（COT-40）。
 * 表示文字が行の中で 1 文字ずつ連続している inline（地の文字・傍点の中身・ルビの親文字）は開始位置を、
 * 参照（中に装飾が入れ子になりうる）は null を渡す。
 */
type ScanTrace = (inline: Inline, sourceStart: number | null) => void

function scanInlines(line: string, allowRef: boolean, trace?: ScanTrace): Inline[] {
  if (line === '') return []
  // 記法の記号が 1 文字も無い平文行（小説の大半）は文字走査を丸ごと省く。
  if (!HAS_NOTATION_RE.test(line)) {
    const plain: Inline = { type: 'text', text: line }
    trace?.(plain, 0)
    return [plain]
  }
  const hasOpenRuby = line.includes('《')
  const inlines: Inline[] = []
  let bufStart = -1
  const emit = (inline: Inline, sourceStart: number | null) => {
    const previous = inlines.at(-1)
    if (!trace && previous?.type === 'text' && inline.type === 'text') previous.text += inline.text
    else inlines.push(inline)
    trace?.(inline, sourceStart)
  }
  const flush = (end: number) => {
    if (bufStart !== -1 && end > bufStart) {
      emit({ type: 'text', text: line.slice(bufStart, end) }, bufStart)
      bufStart = -1
    }
  }

  let i = 0
  while (i < line.length) {
    // 正本へ取り込んだ地の文の記号を記法として読み替えず、そのまま復元する。
    const ch = line[i]
    if (ch === '\\' && line[i + 1] === '!') {
      const escaped = line[i + 2]
      if (escaped && '\\《｜|['.includes(escaped)) {
        flush(i)
        emit({ type: 'text', text: escaped }, i + 2)
        i += 3
        continue
      }
    }

    // @参照: [[名前]]（P1）。区切りは ]] または行末。前後 trim（半角/全角空白）。
    // 中身の存在に関わらず常に ref（未終端・空も ref 化）。中身はルビ・傍点だけ解釈する。
    if (allowRef && ch === '[' && line[i + 1] === '[') {
      const end = line.indexOf(']]', i + 2)
      const inner = (end === -1 ? line.slice(i + 2) : line.slice(i + 2, end)).trim()
      const children = parseRefChildren(inner)
      flush(i)
      // 装飾が無い ref は children を持たせない（従来データと同形＝差分を作らない）。
      emit(
        children.every((c) => c.type === 'text') ? { type: 'ref', name: inner } : refOf(children),
        null,
      )
      i = end === -1 ? line.length : end + 2
      continue
    }

    // 傍点: 《《 ... 》》
    if (ch === '《' && line[i + 1] === '《') {
      const end = line.indexOf('》》', i + 2)
      if (end !== -1) {
        const inner = line.slice(i + 2, end)
        // 傍点で ref を囲んだ形（《《[[言葉]]》》）は ref を外側へ持ち上げて正規化する。
        const refInner = allowRef ? soleRefInner(inner) : null
        flush(i)
        emit(
          refInner === null
            ? { type: 'emphasisDots', text: inner }
            : refOf([
                { type: 'emphasisDots', text: refPlainText(parseRefChildren(refInner.trim())) },
              ]),
          refInner === null ? i + 2 : null,
        )
        i = end + 2
        continue
      }
    }

    // 明示ルビ: ｜base《reading》 / |base《reading》
    if (ch === '｜' || ch === '|') {
      const open = line.indexOf('《', i + 1)
      const close = open === -1 ? -1 : line.indexOf('》', open + 1)
      const intervening = open > i + 1 ? line.slice(i + 1, open) : ''
      if (open > i + 1 && close > open + 1 && !/\\!|[｜|]/.test(intervening)) {
        const base = intervening
        const reading = line.slice(open + 1, close)
        // ルビで ref を囲んだ形（｜[[言葉]]《ことば》）も ref を外側へ持ち上げる。
        const refInner = allowRef ? soleRefInner(base) : null
        flush(i)
        emit(
          refInner === null
            ? { type: 'ruby', base, reading }
            : refOf([
                { type: 'ruby', base: refPlainText(parseRefChildren(refInner.trim())), reading },
              ]),
          refInner === null ? i + 1 : null,
        )
        i = close + 1
        continue
      }
    }

    // 自動ルビ: <漢字列>《reading》（sticky 正規表現で slice せずに先頭一致を調べる）
    if (hasOpenRuby) {
      AUTO_RUBY_STICKY_RE.lastIndex = i
      const auto = AUTO_RUBY_STICKY_RE.exec(line)
      if (auto) {
        flush(i)
        emit({ type: 'ruby', base: auto[1] as string, reading: auto[2] as string }, i)
        i += auto[0].length
        continue
      }
    }

    if (bufStart === -1) bufStart = i
    i++
  }
  flush(line.length)
  return inlines
}

/** inline の表示文字（core/game の plainTextOfInline と同じ。ルビは親文字だけ）。 */
function inlinePlain(inline: Inline | RefChild): string {
  switch (inline.type) {
    case 'text':
    case 'emphasisDots':
      return inline.text
    case 'ruby':
      return inline.base
    case 'ref':
      return inline.children ? inline.children.map(inlinePlain).join('') : inline.name
  }
}

/**
 * 1 行の表示文字（plainTextOfInlines(parseInlines(line)) と同じ文字列）と、各表示文字の行の中の位置（COT-40）。
 * 地の文字・傍点の中身・ルビの親文字は 1 文字ずつ正確に対応する。ルビの読みと記法の記号は対応先にならない。
 * 参照（[[…]]）の中は装飾が入れ子になりうるので null（位置を移せない）。
 * 推敲の「直す箇所」で、プレーン文字列の位置を記法つきの下書きの位置へ移すのに使う。
 */
export function plainOffsetMap(line: string): { plainText: string; sourceOf: (number | null)[] } {
  let plainText = ''
  const sourceOf: (number | null)[] = []
  scanInlines(line, true, (inline, start) => {
    const plain = inlinePlain(inline)
    plainText += plain
    for (let k = 0; k < plain.length; k++) sourceOf.push(start === null ? null : start + k)
  })
  return { plainText, sourceOf }
}
