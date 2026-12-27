import type { GlossaryEntry, Inline, Work } from '../schema'

/**
 * @参照 / オブジェクト辞書のコアロジック（純TS・React 非依存）。
 * 解決（resolveRef）・登場集計（findAppearances）・リネーム（renameEntry）・
 * @ サジェスト発火判定（shouldTriggerSuggest）を提供する。
 */

/**
 * 用語集カテゴリの絞り込み（固定カテゴリ＋旧データの自由入力に緩く一致させる）。
 * 表示（プロット画面のフィルタ）と推論（ノベルゲームの話者候補）で同じ判定を使う。
 */
export const PERSON_CATEGORY = /人物|キャラ/
export const PLACE_CATEGORY = /場所|舞台/

/**
 * ref.name を辞書 entries の name ＋ aliases（前後 trim 後の完全一致）で解決する。
 * - 大小区別あり（alice ≠ Alice）。内部空白は別物（「アリス スミス」≠「アリススミス」）。
 * - name が空（trim 後）は常に未解決。reading は解決対象外（サジェスト/ソート専用）。
 */
export function resolveRef(name: string, entries: GlossaryEntry[]): GlossaryEntry | undefined {
  const key = name.trim()
  if (key === '') return undefined
  return entries.find((e) => e.name.trim() === key || e.aliases.some((a) => a.trim() === key))
}

/**
 * 公開情報（読者に見える説明文）を 1 本のテキストとして返す。
 *
 * 概要（summary）と詳細（body）は「公開情報」1 欄に統合された（D-GLOS-PUBLIC-ONE）。
 * 旧データは 2 欄に分かれて残っているため、読み出す側は必ずこの関数を通して結合する。
 * 保存側（編集画面・MCP の upsert）は summary へ一本化して body を空にする＝
 * 触られた項目から順に旧形式が消えていく。
 */
export function publicTextOf(entry: Pick<GlossaryEntry, 'summary' | 'body'>): string {
  const parts = [entry.summary?.trim(), entry.body?.trim()].filter((s): s is string => !!s)
  return parts.join('\n\n')
}

/** 空文字（空白だけ）は未設定に畳む（任意の欄の書き込みで共用。画面のフォームと MCP が同じ規則）。 */
export function emptyToUndef(s: string | undefined): string | undefined {
  return s === undefined || s.trim() === '' ? undefined : s
}

/**
 * 公開情報を 1 欄で書き込む（D-GLOS-PUBLIC-ONE）。summary へ入れ、旧「詳細」（body）は畳む。
 * 空文字なら summary も持たない。公開情報を書く経路（画面の欄・対話の答え・下書きの反映・
 * store のパッチ）はすべてここを通す＝畳み方が経路ごとにずれない。
 */
export function withPublicText<T extends Pick<GlossaryEntry, 'summary' | 'body'>>(
  entry: T,
  text: string,
): T {
  const { summary: _summary, body: _body, ...rest } = entry
  const t = text.trim()
  return (t === '' ? rest : { ...rest, summary: t }) as T
}

/**
 * 解決済み @参照名の集合を作る（プレビューの blocksToHtml(blocks, set) 用）。
 * 各 entry の name ＋ aliases を trim して非空のものだけ収める（resolveRef と同じ突合キー）。
 * これに含まれる名前を持つ ref が「解決」、含まれないものが「未解決」（点線）になる。
 */
export function resolvedNameSet(entries: GlossaryEntry[]): Set<string> {
  const set = new Set<string>()
  for (const e of entries) {
    for (const key of [e.name, ...e.aliases]) {
      const k = key.trim()
      if (k !== '') set.add(k)
    }
  }
  return set
}

export interface Appearances {
  /** entry が登場する話の id（話順・同話内重複なし）。 */
  episodeIds: string[]
  /** entry を指す ref inline の総数（同話内の複数も加算）。 */
  refCount: number
}

/**
 * Work 全体を走査し、entry（name ＋ aliases で解決される）を指す ref の登場話と総参照数を返す。
 * 解決判定は resolveRef と同一（alias 経由 ref も算入）。
 */
export function findAppearances(work: Work, entry: GlossaryEntry): Appearances {
  const episodeIds: string[] = []
  let refCount = 0
  for (const ep of work.episodes) {
    let appearsHere = false
    for (const block of ep.blocks) {
      if (block.type !== 'paragraph') continue
      for (const inline of block.inlines) {
        if (inline.type === 'ref' && resolveRef(inline.name, [entry])) {
          refCount++
          appearsHere = true
        }
      }
    }
    if (appearsHere) episodeIds.push(ep.id)
  }
  return { episodeIds, refCount }
}

/**
 * 本文の ref(旧名) を新名へ差し替える（一致しない inline はそのまま返す）。
 * 装飾を重ねた ref（[[｜言葉《ことば》]]）は表示側（children）の親文字／本文も同時に差し替える。
 * name だけ変えると記法テキストへ書き戻した瞬間に children 側の旧名で再解釈され、
 * リネームが消えてしまうため。
 * 装飾が複数に割れている ref はどれが名前なのか決められないので手を触れない
 *（旧名は alias へ退避済みなので、参照自体は解決され続ける）。
 */
function renameRefInline(inline: Inline, trimmedOld: string, newName: string): Inline {
  if (inline.type !== 'ref' || inline.name.trim() !== trimmedOld) return inline
  const children = inline.children
  if (!children) return { ...inline, name: newName }
  const only = children.length === 1 ? children[0] : undefined
  if (!only) return inline
  return {
    ...inline,
    name: newName,
    children: [only.type === 'ruby' ? { ...only, base: newName } : { ...only, text: newName }],
  }
}

export interface RenameOptions {
  /** true なら本文中の ref(旧名) を新名へ一括書換（プレーン同名 text は不変）。 */
  rewriteBody?: boolean
}

/**
 * 辞書 entry をリネームする。新しい Work を返す（不変・純関数）。
 *   ① 旧名を aliases に退避し、既存 ref が解決され続けるようにする（自動エイリアス）。
 *   ② rewriteBody=true なら本文の ref(旧名) のみ新名へ書換（別名 ref・プレーン text は不変）。
 * - newName が現在名と同値（trim 後）は no-op。
 * - newName が現 aliases にあれば昇格（旧 aliases から除き name と同値の alias を残さない）。
 * - newName が他 entry の name/alias と完全一致（衝突）する場合は拒否（throw）= D-GLOS-UNIQUE。
 */
export function renameEntry(
  work: Work,
  entryId: string,
  newName: string,
  opts: RenameOptions = {},
): Work {
  const entries = work.glossary ?? []
  const target = entries.find((e) => e.id === entryId)
  if (!target) throw new Error(`glossary entry が見つかりません: ${entryId}`)

  const oldName = target.name
  const trimmedNew = newName.trim()
  const trimmedOld = oldName.trim()

  // no-op: 新旧が同値（無駄な alias を増やさない）
  if (trimmedNew === trimmedOld) return work

  // D-GLOS-UNIQUE: 他 entry の name/alias との完全一致は拒否
  const collides = entries.some(
    (e) =>
      e.id !== entryId &&
      (e.name.trim() === trimmedNew || e.aliases.some((a) => a.trim() === trimmedNew)),
  )
  if (collides) throw new Error(`「${newName}」は既存の項目と重複しています`)

  const glossary = entries.map((e) => {
    if (e.id !== entryId) return e
    // newName が現 aliases にあれば昇格（重複を除く）
    const withoutNew = e.aliases.filter((a) => a.trim() !== trimmedNew)
    // 旧名を alias に退避（既存でなければ追加）
    const hasOld = withoutNew.some((a) => a.trim() === trimmedOld)
    const aliases = hasOld ? withoutNew : [...withoutNew, oldName]
    return { ...e, name: newName, aliases }
  })

  let episodes = work.episodes
  if (opts.rewriteBody) {
    episodes = work.episodes.map((ep) => ({
      ...ep,
      blocks: ep.blocks.map((block) => {
        if (block.type !== 'paragraph') return block
        return {
          ...block,
          inlines: block.inlines.map((inline) => renameRefInline(inline, trimmedOld, newName)),
        }
      }),
    }))
  }

  return { ...work, glossary, episodes }
}

/** @ サジェストのトリガ文字。半角 @ と全角 ＠(U+FF20) の双方（D-GLOS-SUGGEST-TRIGGER）。 */
const TRIGGER_CHARS = new Set(['@', '＠'])
/** 日本語の地の文に続けて呼び出せるよう、メール等の英数字直後だけ抑制する。 */
export function shouldTriggerSuggest(textBeforeCaret: string): boolean {
  const last = textBeforeCaret.at(-1) ?? ''
  return (
    TRIGGER_CHARS.has(last) && !/[a-zA-Zａ-ｚＡ-Ｚ0-9０-９]/u.test(textBeforeCaret.at(-2) ?? '')
  )
}

/**
 * 五十音ソート用の比較キー。reading があればそれ、無ければ name（D-GLOS-SORT=name 文字コードフォールバック）。
 */
function sortKey(e: GlossaryEntry): string {
  const r = e.reading?.trim()
  return r && r.length > 0 ? r : e.name
}

/**
 * 辞書一覧の五十音ソート（純関数・元配列を変更しない）。
 * reading を持つ entry は読み順、欠落 entry は name の文字コードでフォールバック配置（D-GLOS-SORT）。
 * 比較は UTF-16 コードポイント順（かなは概ね五十音順に並ぶ）で決定的。
 */
export function sortEntries(entries: GlossaryEntry[]): GlossaryEntry[] {
  return [...entries].sort((a, b) => {
    const ka = sortKey(a)
    const kb = sortKey(b)
    if (ka < kb) return -1
    if (ka > kb) return 1
    // キー同値は name → id で安定化
    if (a.name !== b.name) return a.name < b.name ? -1 : 1
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
  })
}

/**
 * @ サジェスト・辞書検索のフィルタ判定。name ＋ aliases ＋ reading の部分一致（大文字小文字無視）。
 * body・category・summary は対象外（F-GLOS-INS-002 / F-GLOS-FIND）。空 query は常に true。
 */
export function matchesQuery(entry: GlossaryEntry, query: string): boolean {
  const q = query.trim().toLowerCase()
  if (q === '') return true
  const fields = [entry.name, ...entry.aliases, entry.reading ?? '']
  return fields.some((f) => f.toLowerCase().includes(q))
}

/** @ サジェストの 1 候補（本文へ挿入する表記付き）。正式名と、query に一致する別名は別候補になる。 */
export interface RefSuggestion {
  /** 紐づく辞書 entry（表示コンテキスト用）。 */
  entry: GlossaryEntry
  /** 本文へ挿入する表記（正式名 or 別名そのもの）。別名候補を選ぶと本文はこの別名表記で入る。 */
  name: string
  /** この候補が別名か（正式名なら false）。 */
  isAlias: boolean
}

/**
 * @ サジェスト候補（D-GLOS-SUGGEST-ORDER=一致度順・前方一致優先）。正式名だけでなく、
 * 別名も **それぞれ独立した候補** として出す。別名候補を選ぶと本文にはその別名表記が
 * 入る（例: 別名「世界樹」を選ぶと `[[世界樹]]` が入り、resolveRef が別名解決するので用語集に正しく紐づく）。
 * - 空 query: 五十音順の各項目の直下に、その項目の別名を並べる。
 * - 非空 query: 直接一致（前方一致 → 部分一致）を先に出し、正式名や読みが一致した項目の別名も
 *   続けて候補に含める。同ランクは五十音（別名は表記、正式名は reading→name）でタイブレーク。
 *
 * 既定では件数を絞らない（一致する用語集項目はすべて返す）。8 件で打ち切っていた頃は
 * 「9 件目以降が選べない・空 query で用語集全体を辿れない」状態だった。長い一覧は
 * UI 側がスクロールで見せる（RefSuggest の max-height＋キーボード追従）。
 */
export function suggestRefs(
  query: string,
  entries: GlossaryEntry[],
  limit = Number.POSITIVE_INFINITY,
): RefSuggestion[] {
  const q = query.trim().toLowerCase()
  if (q === '') {
    const items: RefSuggestion[] = []
    for (const entry of sortEntries(entries)) {
      const seen = new Set<string>()
      const main = entry.name.trim()
      if (main !== '') seen.add(main)
      items.push({ entry, name: entry.name, isAlias: false })
      for (const alias of entry.aliases) {
        const trimmed = alias.trim()
        if (trimmed === '' || seen.has(trimmed)) continue
        seen.add(trimmed)
        items.push({ entry, name: alias, isAlias: true })
      }
    }
    return items.slice(0, limit)
  }

  const items: { it: RefSuggestion; rank: number; i: number }[] = []
  let seq = 0
  for (const entry of entries) {
    const nameLower = entry.name.toLowerCase()
    const readingLower = (entry.reading ?? '').toLowerCase()
    const entryMatched = nameLower.includes(q) || readingLower.includes(q)
    const seen = new Set<string>()
    const main = entry.name.trim()
    if (main !== '') seen.add(main)

    // 正式名 or 読みが一致 → 正式名の候補。
    if (entryMatched) {
      const starts = nameLower.startsWith(q) || readingLower.startsWith(q)
      items.push({
        it: { entry, name: entry.name, isAlias: false },
        rank: starts ? 0 : 1,
        i: seq++,
      })
    }
    // 一致する別名、および正式名／読みが一致した項目の別名も独立候補に（本文はこの別名表記で入る）。
    for (const alias of entry.aliases) {
      const trimmed = alias.trim()
      if (trimmed === '' || seen.has(trimmed)) continue
      const aliasLower = alias.toLowerCase()
      const aliasMatched = aliasLower.includes(q)
      if (!aliasMatched && !entryMatched) continue
      seen.add(trimmed)
      const rank = aliasLower.startsWith(q) ? 0 : aliasMatched ? 1 : 2
      items.push({
        it: { entry, name: alias, isAlias: true },
        rank,
        i: seq++,
      })
    }
  }

  // 五十音キー：別名は表記、正式名は reading→name（sortKey と同じ規則）。
  const key = (it: RefSuggestion) =>
    it.isAlias ? it.name : it.entry.reading?.trim() || it.entry.name

  return items
    .sort((a, b) => {
      if (a.rank !== b.rank) return a.rank - b.rank
      const ka = key(a.it)
      const kb = key(b.it)
      if (ka !== kb) return ka < kb ? -1 : 1
      return a.i - b.i // 安定タイブレーク
    })
    .map(({ it }) => it)
    .slice(0, limit)
}

/** 辞書のカテゴリ絞り込み用に、出現するカテゴリの一覧を重複なく返す（出現順）。 */
export function categoriesOf(entries: GlossaryEntry[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const e of entries) {
    const c = e.category?.trim()
    if (c && !seen.has(c)) {
      seen.add(c)
      out.push(c)
    }
  }
  return out
}
