import {
  useCallback,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { PERSON_CATEGORY, resolveRef, suggestRefs } from '@/core/glossary'
import { needsRubyPipe, parseEpisodeBody } from '@/core/parser/parseNotation'
import type { GlossaryEntry } from '@/core/schema'
import { proofreadScript } from '@/core/script/proofread'
import { cn } from '@/lib/utils'
import { createCaretMeasurer, getCaretCoordinates } from '@/ui/_utils/caretCoordinates'
import { useKeyboardInset } from '@/ui/hooks/use-keyboard-inset'
import { useIsNarrow } from '@/ui/hooks/use-narrow'
import { useTypewriterScroll } from '@/ui/hooks/use-typewriter-scroll'
import { useVerticalWheel } from '@/ui/hooks/use-vertical-wheel'
import { type NotationKind, notationForKey, notationItems } from './notation'
import { NotationBar } from './notation-bar'
import { ProofreadPanel } from './proofread-panel'
import { type RefInput, referenceAt, typedReference } from './ref-input'
import { RefSuggest } from './ref-suggest'
import { RefSuggestBar } from './ref-suggest-bar'

export type { NotationKind } from './notation'

/** 外（ツールバー）から記法挿入を呼ぶためのハンドル。 */
export interface EditorPaneHandle {
  focus: () => void
  applyNotation: (kind: NotationKind) => void
  selectRange: (start: number, end: number) => void
}

interface EditorPaneProps {
  vertical?: boolean
  focusMode?: boolean
  typewriter?: boolean
  readOnly?: boolean
  scriptMode?: boolean
  value: string
  onChange: (value: string) => void
  onCaretChange?: (value: string, offset: number) => void
  /** @ サジェストの候補となる辞書。省略時はサジェスト無効。 */
  glossary?: GlossaryEntry[]
  /** クイック作成（name のみで即作成→挿入）。省略時は作成行を出さない。 */
  onCreateEntry?: (name: string) => Promise<GlossaryEntry> | GlossaryEntry
}

interface SuggestState extends RefInput {
  caret: number
  search: boolean
  top?: number
  bottom?: number
  left: number
}

/** 本文エディタ（素の textarea＋自前パーサ方式 A1）。WYSIWYG は IME 問題ゆえ不採用。 */
export function EditorPane({
  ref,
  vertical = false,
  focusMode = false,
  typewriter = false,
  value,
  onChange,
  onCaretChange,
  glossary = [],
  scriptMode = false,
  readOnly = false,
  onCreateEntry,
}: EditorPaneProps & { ref?: React.Ref<EditorPaneHandle> }) {
  const taRef = useRef<HTMLTextAreaElement>(null)
  // 登場人物表（用語集の「人物」）に無い話者も知らせる。名前と別名のどちらでも通す。
  const cast = useMemo(
    () =>
      glossary
        .filter((e) => PERSON_CATEGORY.test(e.category ?? ''))
        .flatMap((e) => [e.name, ...e.aliases]),
    [glossary],
  )
  // 脚本の書式チェックだけを本文の下に出す。小説の推敲は推敲画面へ移した（COT-40）。
  const notices = useMemo(
    () => (scriptMode ? proofreadScript(parseEpisodeBody(value), { cast }) : []),
    [scriptMode, value, cast],
  )
  // 候補を押すと該当行を選択する。本文は書き換えない。
  const jumpToBlock = useCallback(
    (blockIndex: number) => {
      const lines = value.split('\n')
      const start = lines.slice(0, blockIndex).reduce((sum, line) => sum + line.length + 1, 0)
      const el = taRef.current
      el?.focus()
      el?.setSelectionRange(start, start + (lines[blockIndex]?.length ?? 0))
    },
    [value],
  )
  // IME 変換中はサジェストを抑止する（純関数は判定できないので UI 層で握る）。
  const composingRef = useRef(false)
  // 同一打鍵で onChange / onSelect / ネイティブ select が連続発火したときの重複通知を抑える。
  const lastCaretRef = useRef<{ value: string; offset: number } | null>(null)
  // 挿入後に復元したいキャレット位置（useLayoutEffect で適用）。
  const pendingCaretRef = useRef<number | null>(null)
  // 脚本では Tab を字下げに使うため、Esc の直後の Tab だけ標準のフォーカス移動に返す。
  const escapeTabRef = useRef(false)
  const [suggest, setSuggest] = useState<SuggestState | null>(null)
  // -1 は候補を見せるだけ。Tab を押すまで本文の矢印・改行を奪わない。
  const [activeIndex, setActiveIndex] = useState(-1)
  const beforeComposition = useRef('')
  const searchRef = useRef<HTMLInputElement>(null)
  const pendingSuggest = useRef(false)
  // 記法バー（狭幅）は書いている間だけ出す。閉じている時に画面下端へ残ると
  // 本文の末尾やプレビューを隠すため、フォーカスを持っているかで出し分ける。
  const [focused, setFocused] = useState(false)
  // 狭幅ではキャレット追従ポップアップではなくキーボード直上のバーを使う（D-EDIT-5）。
  // 表示位置だけでなく Enter の意味も変わる（改行に返す）ため、CSS ではなく JS で分岐する。
  const narrow = useIsNarrow()
  // バーを画面下端に固定するため、iOS のキーボード高を CSS 変数へ実測して流す。
  useKeyboardInset()

  const uid = useId()
  const listId = `${uid}-ref-list`
  const optionId = useCallback((i: number) => `${uid}-ref-opt-${i}`, [uid])

  const candidates = useMemo(
    () => (suggest ? suggestRefs(suggest.query, glossary) : []),
    [suggest, glossary],
  )
  const showCreate = useMemo(() => {
    if (!suggest || !onCreateEntry) return false
    const q = suggest.query.trim()
    if (q === '' || q.includes('[') || q.includes(']')) return false
    // 既存 entry と完全一致するクエリは作成不要（候補側に出る）。
    return resolveRef(q, glossary) === undefined
  }, [suggest, glossary, onCreateEntry])
  const total = candidates.length + (showCreate ? 1 : 0)
  const emptyHint = Boolean(suggest && onCreateEntry && !suggest.query && !glossary.length)
  const open = suggest !== null && (total > 0 || emptyHint || suggest.search)
  const selecting = activeIndex >= 0 && activeIndex < total
  const searching = suggest?.search ?? false
  useLayoutEffect(() => {
    if (!searching) return
    searchRef.current?.focus({ preventScroll: true })
    searchRef.current?.select()
  }, [searching])

  // 補完を続ける間だけ、位置計測に使う段落を再利用する。
  const mirror = useRef<ReturnType<typeof createCaretMeasurer> | null>(null)
  const releaseTimer = useRef<number | undefined>(undefined)
  const releaseMirror = useCallback(() => {
    window.clearTimeout(releaseTimer.current)
    mirror.current?.dispose()
    mirror.current = null
  }, [])
  // biome-ignore lint/correctness/useExhaustiveDependencies: 組み方向や表示方式が変わるとミラーを作り直す
  useLayoutEffect(() => releaseMirror, [narrow, vertical, releaseMirror])

  const position = useCallback(
    (el: HTMLTextAreaElement, at: number) => {
      if (narrow) return { left: 0 }
      mirror.current ??= createCaretMeasurer(el)
      const c = mirror.current.measure(at)
      window.clearTimeout(releaseTimer.current)
      releaseTimer.current = window.setTimeout(releaseMirror, 2000)
      // 縦書きでは入力中の列を避ける。下端に近ければ上へ開く。
      const popupSize = 264 // 幅 16rem と余白、または検索欄・候補・操作案内の高さ
      const x = vertical
        ? c.left >= popupSize
          ? c.left - popupSize
          : c.left + (c.width ?? 0) + 8
        : c.left
      const left = el.offsetLeft + Math.max(0, Math.min(x, el.clientWidth - popupSize))
      const below = el.offsetTop + c.top + c.height
      return below + popupSize > el.clientHeight && c.top > popupSize
        ? { left, bottom: el.clientHeight - c.top + 4, top: undefined }
        : { left, top: below, bottom: undefined }
    },
    [narrow, vertical, releaseMirror],
  )

  const showSuggestions = useCallback(
    (el: HTMLTextAreaElement, input: RefInput, search = false) => {
      const caret = el.selectionStart
      setActiveIndex(-1)
      setSuggest({ ...input, search, caret, ...position(el, caret) })
    },
    [position],
  )

  const updateSuggestions = (el: HTMLTextAreaElement, text: string, before: string) => {
    if (composingRef.current || readOnly || (!glossary.length && !onCreateEntry)) return
    const input = typedReference(text, el.selectionStart, before, suggest?.start)
    if (input) showSuggestions(el, input)
    else if (suggest) setSuggest(null)
  }

  const insertRef = ({ start, end }: RefInput, name: string) => {
    const inserted = `[[${name}]]`
    pendingCaretRef.current = start + inserted.length
    onChange(value.slice(0, start) + inserted + value.slice(end))
    setSuggest(null)
  }

  /**
   * 記法（ルビ・傍点・用語集参照）をキャレット位置に挿入する。
   * 選択があればそれを囲み、無ければ空の型だけ置いて中にキャレットを移す。
   * 置換とキャレット復元は insertRef と同じ仕組み（pendingCaretRef ＋ useLayoutEffect）。
   */
  const applyNotation = useCallback(
    (kind: NotationKind) => {
      const el = taRef.current
      if (!el || readOnly) return
      let start = el.selectionStart ?? 0
      const end = el.selectionEnd ?? start
      const selected = value.slice(start, end)
      if (kind === 'ref' && !selected && !narrow && (glossary.length || onCreateEntry)) {
        const existing = referenceAt(value, start)
        if (existing) {
          showSuggestions(el, existing, true)
          return
        }
      }

      let inserted: string
      let caret: number
      if (kind === 'direction' || kind === 'undirection') {
        // 現在行（選択中なら各行）の行頭空白を全角3つに揃える／外す。
        const lineStart = start === 0 ? 0 : value.lastIndexOf('\n', start - 1) + 1
        // 選択が次行の先頭で終わる場合、その次行は対象に含めない。
        const last = end > start && value[end - 1] === '\n' ? end - 1 : end
        const newline = value.indexOf('\n', last)
        const lineEnd = newline < 0 ? value.length : newline
        const source = value.slice(lineStart, lineEnd)
        const indent = kind === 'direction' ? '　　　' : ''
        const indented = source
          .split('\n')
          .map((line) => `${indent}${line.replace(/^[^\S\n]+/u, '')}`)
          .join('\n')
        const oldIndent = source.match(/^[^\S\n]*/u)?.[0].length ?? 0
        pendingCaretRef.current =
          start === end
            ? Math.max(lineStart + indent.length, start + indent.length - oldIndent)
            : lineStart + indented.length
        onChange(value.slice(0, lineStart) + indented + value.slice(lineEnd))
        setSuggest(null)
        return
      } else if (kind === 'transition') {
        // 本文を消さず、現在行の手前に独立した場面転換行を置く。
        const lineStart = start === 0 ? 0 : value.lastIndexOf('\n', start - 1) + 1
        const marker = '***\n'
        pendingCaretRef.current = lineStart + marker.length
        onChange(value.slice(0, lineStart) + marker + value.slice(lineStart))
        setSuggest(null)
        return
      } else if (kind === 'slug') {
        if (selected === '') start = start === 0 ? 0 : value.lastIndexOf('\n', start - 1) + 1
        inserted = `○${selected}`
        caret = start + inserted.length
        if (selected === '') {
          pendingCaretRef.current = caret
          onChange(value.slice(0, start) + inserted + value.slice(start))
          setSuggest(null)
          return
        }
      } else if (kind === 'dialogue') {
        inserted = `「${selected}」`
        caret = selected === '' ? start + 1 : start + inserted.length
      } else if (kind === 'ellipsis' || kind === 'dash') {
        // 囲む型ではなく記号そのもの。選択があれば置き換え、キャレットは記号の後ろへ。
        inserted = kind === 'ellipsis' ? '……' : '――'
        caret = start + inserted.length
      } else if (kind === 'ruby') {
        // 親文字が漢字だけなら自動ルビが効くのでパイプは付けない（判定は core と共有）。
        const head = needsRubyPipe(selected) ? '｜' : ''
        inserted = `${head}${selected}《》`
        // 選択があれば読みを打ちたいので 《》 の中へ、無ければ親文字の位置へ。
        caret = selected === '' ? start + head.length : start + inserted.length - 1
      } else if (kind === 'dots') {
        inserted = `《《${selected}》》`
        caret = selected === '' ? start + 2 : start + inserted.length
      } else {
        inserted = `[[${selected}]]`
        pendingSuggest.current = selected === '' && Boolean(glossary.length || onCreateEntry)
        caret = selected === '' ? start + 2 : start + inserted.length
      }

      pendingCaretRef.current = caret
      onChange(value.slice(0, start) + inserted + value.slice(end))
      setSuggest(null)
    },
    [value, onChange, readOnly, narrow, glossary.length, onCreateEntry, showSuggestions],
  )

  const commit = (index: number) => {
    if (!suggest || readOnly) return
    if (showCreate && index === candidates.length) {
      const name = suggest.query.trim()
      if (name === '') return
      // 作成は非同期でも構わない（name は確定済みなので即挿入できる）。
      // 失敗時は ref が未解決リンクになるだけなので握りつぶす。
      void Promise.resolve(onCreateEntry?.(name)).catch(() => {})
      insertRef(suggest, name)
      return
    }
    const item = candidates[index]
    if (item) insertRef(suggest, item.name)
  }

  // ツールバー（PC）から記法挿入を呼べるようにする。textarea の ref と選択範囲は
  // このコンポーネントが持つので、値の書き換えではなく操作そのものを公開する。
  useImperativeHandle(
    ref,
    () => ({
      focus: () => taRef.current?.focus({ preventScroll: true }),
      applyNotation,
      selectRange: (start, end) => {
        const el = taRef.current
        if (!el) return
        setSuggest(null)
        el.focus({ preventScroll: true })
        el.setSelectionRange(start, end)
        const coordinates = getCaretCoordinates(el, start)
        if (vertical)
          el.scrollLeft = Math.min(0, el.scrollLeft + coordinates.left - el.clientWidth / 2)
        else el.scrollTop = Math.max(0, el.scrollTop + coordinates.top - el.clientHeight / 3)
      },
    }),
    [applyNotation, vertical],
  )

  // 選択だけの変化では textarea から原稿全体を読み直さない。入力・IME 確定・
  // 外部からの書き込み時に、DOM に反映済みの本文だけを更新する。
  const inputText = useRef(value)
  const notifyCaret = useCallback(
    (el: HTMLTextAreaElement, force = false) => {
      if (composingRef.current) return
      const text = inputText.current
      const offset = el.selectionStart
      const prev = lastCaretRef.current
      if (!force && prev?.value === text && prev.offset === offset) return
      lastCaretRef.current = { value: text, offset }
      if (!focusMode) onCaretChange?.(text, offset)
    },
    [onCaretChange, focusMode],
  )

  // React の onSelect は keydown / keyup の両方で選択の両端を読む。
  // 横書きの単発の左右移動だけはブラウザに任せ、離した時に始点だけを通知する。
  const plainNavigation = !vertical && !readOnly && !scriptMode && !suggest
  useLayoutEffect(() => {
    const el = taRef.current
    if (!el || !plainNavigation) return
    let pending: string | undefined
    const reset = () => {
      pending = undefined
    }
    const handleArrow = (event: KeyboardEvent) => {
      const paired = event.key === pending
      reset()
      if (
        (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') ||
        event.repeat ||
        event.shiftKey ||
        event.ctrlKey ||
        event.altKey ||
        event.metaKey ||
        event.defaultPrevented ||
        composingRef.current ||
        event.isComposing ||
        event.keyCode === 229
      )
        return
      if (event.type === 'keydown') {
        pending = event.key
      } else {
        // 長押し・修飾キー・フォーカス移動を挟んだ場合は通常の onSelect に任せる。
        if (!paired) return
        if (!focusMode && onCaretChange) notifyCaret(el)
      }
      event.stopPropagation()
    }
    el.addEventListener('keydown', handleArrow)
    el.addEventListener('keyup', handleArrow)
    el.addEventListener('blur', reset)
    el.addEventListener('compositionstart', reset)
    return () => {
      el.removeEventListener('keydown', handleArrow)
      el.removeEventListener('keyup', handleArrow)
      el.removeEventListener('blur', reset)
      el.removeEventListener('compositionstart', reset)
    }
  }, [plainNavigation, focusMode, onCaretChange, notifyCaret])

  // setSelectionRange（記法挿入・検索からの移動）も拾う。React の onSelect は
  // ネイティブ select イベントだけでは発火しないため、同じ textarea で購読する。
  useLayoutEffect(() => {
    const el = taRef.current
    if (focusMode || !el || !onCaretChange) return
    const notify = () => notifyCaret(el)
    el.addEventListener('select', notify)
    return () => el.removeEventListener('select', notify)
  }, [onCaretChange, focusMode, notifyCaret])

  // ブラウザ自身の編集は反映済み。話の切替・復元・記法挿入など外からの変更だけ
  // 選択位置の復元より前に書き込む。毎打鍵で defaultValue に原稿全体を複製しない。
  useLayoutEffect(() => {
    const el = taRef.current
    if (!el) return
    inputText.current = value
    if (el.value !== value) {
      el.value = value
      setSuggest(null)
    }
  }, [value])

  // 挿入後にキャレットを [[名前]] の直後へ戻す。
  useLayoutEffect(() => {
    const pos = pendingCaretRef.current
    if (pos == null) return
    pendingCaretRef.current = null
    const el = taRef.current
    if (el) {
      el.focus()
      el.setSelectionRange(pos, pos)
      if (pendingSuggest.current) {
        pendingSuggest.current = false
        showSuggestions(el, { start: pos - 2, end: pos + 2, query: '' })
      }
    }
  })

  // 集中解除時だけ、上の選択復元を終えた位置にプレビューを合わせる。
  const previousFocus = useRef(focusMode)
  useLayoutEffect(() => {
    const leaving = previousFocus.current && !focusMode
    previousFocus.current = focusMode
    const el = taRef.current
    if (!leaving || !el || composingRef.current || !onCaretChange) return
    notifyCaret(el, true)
  }, [focusMode, onCaretChange, notifyCaret])

  useTypewriterScroll(taRef, {
    enabled: typewriter,
    vertical,
    readOnly,
    value,
    layout: `${focusMode}:${narrow}:${open}:${vertical}`,
    onScroll: (el) => {
      if (open && suggest && !searching && !composingRef.current) {
        setSuggest({ ...suggest, ...position(el, suggest.caret) })
      }
    },
  })

  useVerticalWheel(taRef, vertical)

  // 入力欄と Ctrl+K の検索欄で共通。true のときだけキーを消費する。
  const handleSuggestionKey = (e: React.KeyboardEvent) => {
    if (!open) return false
    const plain = !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey
    if (e.key === 'Escape') {
      setSuggest(null)
      if (searching) taRef.current?.focus({ preventScroll: true })
    } else if (!narrow && plain && e.key === 'Tab' && total) {
      setActiveIndex(selecting ? (activeIndex + 1) % total : 0)
    } else if (!narrow && plain && selecting && ['ArrowUp', 'ArrowDown'].includes(e.key)) {
      setActiveIndex((activeIndex + (e.key === 'ArrowDown' ? 1 : -1) + total) % total)
    } else if (!narrow && plain && selecting && e.key === 'Enter') {
      commit(activeIndex)
    } else {
      if (e.key.startsWith('Arrow') || ['Home', 'End', 'PageUp', 'PageDown'].includes(e.key)) {
        if (searching) setActiveIndex(-1)
        else setSuggest(null)
      }
      return false
    }
    e.preventDefault()
    return true
  }

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (readOnly) return
    const composing =
      composingRef.current || e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229
    const escapedTab = escapeTabRef.current
    escapeTabRef.current = false
    // 記法のショートカットはサジェストの開閉に関係なく効かせたいので、下の早期 return より前で見る。
    // IME 変換中は変換操作を奪わないよう素通しする。
    if (!composing && (e.metaKey || e.ctrlKey)) {
      const kind = notationForKey(e, scriptMode)
      if (kind) {
        e.preventDefault()
        const el = e.currentTarget
        if (
          kind === 'ref' &&
          !narrow &&
          el.selectionStart === el.selectionEnd &&
          (glossary.length || onCreateEntry)
        ) {
          const caret = el.selectionStart
          const input = suggest ??
            referenceAt(value, caret) ?? { start: caret, end: caret, query: '' }
          showSuggestions(el, input, true)
        } else {
          applyNotation(kind)
        }
        return
      }
    }
    if (!composing && handleSuggestionKey(e)) return
    // 脚本のト書き：Tab で3字下げ、Shift+Tab で解除、字下げした行の Enter は次の行も字下げる。
    // 字下げ行の Enter は空白だけの行でも継続する（Tab 直後に Enter しても字下げが消えない）。
    // ト書きが脚本の大半を占めるので、行ごとにボタンやショートカットを押さずに済ませる。
    if (scriptMode && !composing && !e.ctrlKey && !e.metaKey && !e.altKey) {
      if (e.key === 'Escape' && !open) {
        // Tab を字下げに取るとキーボードだけでエディタから出られないので、Esc→Tab を逃げ道にする。
        escapeTabRef.current = true
      } else if (e.key === 'Tab') {
        if (escapedTab) return
        e.preventDefault()
        applyNotation(e.shiftKey ? 'undirection' : 'direction')
        return
      } else if (e.key === 'Enter' && !e.shiftKey) {
        const el = e.currentTarget
        const start = el.selectionStart ?? 0
        const end = el.selectionEnd ?? start
        const lineStart = start === 0 ? 0 : value.lastIndexOf('\n', start - 1) + 1
        const newline = value.indexOf('\n', start)
        const lineEnd = newline < 0 ? value.length : newline
        const line = value.slice(lineStart, lineEnd)
        const indent = line.match(/^[^\S\n]*/u)?.[0] ?? ''
        // 字下げを抜けるのは Shift+Tab。空白だけの行でも継続する（Tab 直後の Enter で字下げが消えないように）。
        if (indent !== '') {
          e.preventDefault()
          const inserted = `\n${indent}`
          pendingCaretRef.current = start + inserted.length
          onChange(value.slice(0, start) + inserted + value.slice(end))
          setSuggest(null)
          return
        }
      }
    }
  }

  return (
    <div
      className={cn(
        'relative flex h-full min-h-0 w-full flex-col bg-surface-container-lowest',
        focusMode && 'writing-focus-editor',
        vertical && 'writing-vertical-editor',
      )}
    >
      {/* 本文（行数・文字数はエディタ画面下部のステータスバーが表示する） */}
      <textarea
        ref={taRef}
        aria-label="本文"
        aria-controls={open && !searching ? listId : undefined}
        // 狭幅のバーはハイライトの概念を持たない（確定はタップのみ）ので付けない。
        aria-activedescendant={
          open && !narrow && !searching && selecting ? optionId(activeIndex) : undefined
        }
        className="editor min-h-0 min-w-0 w-full flex-1 resize-none border-none bg-surface-container-lowest px-9 py-7 text-on-surface leading-[2.1] outline-none placeholder:text-on-surface-variant/40"
        readOnly={readOnly}
        onChange={(e) => {
          const text = e.currentTarget.value
          inputText.current = text
          updateSuggestions(e.currentTarget, text, value)
          onChange(text)
          notifyCaret(e.currentTarget)
        }}
        onPointerDown={() => {
          if (suggest) setSuggest(null)
        }}
        // 左右移動の直前と同じ位置を再クリックすると React が onSelect を省く場合がある。
        onClick={plainNavigation && !focusMode ? (e) => notifyCaret(e.currentTarget) : undefined}
        onSelect={
          focusMode && !suggest
            ? undefined
            : (e) => {
                const el = e.currentTarget
                if (
                  suggest &&
                  !searching &&
                  !composingRef.current &&
                  (el.selectionStart !== suggest.caret || el.selectionEnd !== suggest.caret)
                )
                  setSuggest(null)
                if (!focusMode) notifyCaret(el)
              }
        }
        onKeyDown={handleKeyDown}
        onFocus={() => {
          if (narrow) setFocused(true)
        }}
        onBlur={(e) => {
          if (focused) setFocused(false)
          if (suggest && (!e.relatedTarget || e.relatedTarget !== searchRef.current))
            setSuggest(null)
        }}
        onCompositionStart={() => {
          beforeComposition.current = value
          composingRef.current = true
        }}
        onCompositionEnd={(e) => {
          composingRef.current = false
          inputText.current = e.currentTarget.value
          updateSuggestions(e.currentTarget, inputText.current, beforeComposition.current)
          beforeComposition.current = ''
          notifyCaret(e.currentTarget, true)
        }}
        placeholder={
          scriptMode
            ? '○場所（時間）で柱、名前「セリフ」でセリフ。それ以外の行はト書きとして、プレビューと書き出しで自動的に3字下がります。'
            : 'ここから書き始めましょう。[[用語]] で用語集にリンク、@ で用語集から呼び出せます。'
        }
        spellCheck={false}
      />

      {scriptMode ? (
        <div hidden={focusMode} className={focusMode ? 'hidden' : 'contents'}>
          <ProofreadPanel
            title="脚本の書式チェック"
            intro="ト書きの字下げ、柱の前の余白、！？の後ろの1マスは表示・書き出し時に自動で揃います。意図した表現なら、そのまま使えます。"
            notices={notices}
            onJump={jumpToBlock}
          />
        </div>
      ) : null}

      {open && suggest ? (
        narrow && !searching ? (
          <RefSuggestBar
            candidates={candidates}
            query={suggest.query}
            showCreate={showCreate}
            listId={listId}
            optionId={optionId}
            onCommit={commit}
          />
        ) : (
          <RefSuggest
            candidates={candidates}
            query={suggest.query}
            showCreate={showCreate}
            activeIndex={activeIndex}
            header={
              searching ? (
                <input
                  ref={searchRef}
                  aria-label="用語を検索"
                  aria-controls={listId}
                  aria-activedescendant={selecting ? optionId(activeIndex) : undefined}
                  className="w-full border-outline-variant/30 border-b px-3 py-2 text-sm outline-none"
                  placeholder="名前・読み・別名で検索"
                  value={suggest.query}
                  onChange={(e) => {
                    setActiveIndex(-1)
                    setSuggest({ ...suggest, query: e.target.value })
                  }}
                  onBlur={() => setSuggest(null)}
                  onKeyDown={(e) => {
                    if (!e.nativeEvent.isComposing && e.nativeEvent.keyCode !== 229)
                      handleSuggestionKey(e)
                  }}
                />
              ) : null
            }
            hint={
              emptyHint
                ? '用語名を入力すると新規作成できます'
                : !total
                  ? '該当する用語がありません'
                  : selecting
                    ? '↑↓ で選択　Enter で確定　Esc で閉じる'
                    : 'Tab で候補を選択　Esc で閉じる'
            }
            top={suggest.top}
            bottom={suggest.bottom}
            left={suggest.left}
            listId={listId}
            optionId={optionId}
            onCommit={commit}
            onHover={(i) => {
              if (selecting) setActiveIndex(i)
            }}
          />
        )
      ) : narrow && focused && !focusMode ? (
        // サジェストと同じ位置に出るので、候補が出ていない間だけ記法バーを見せる。
        <NotationBar onApply={applyNotation} items={notationItems(scriptMode, 'mobile')} />
      ) : null}
    </div>
  )
}
