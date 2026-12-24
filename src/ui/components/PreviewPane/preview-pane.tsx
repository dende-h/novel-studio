import { memo, type Ref, useEffect, useImperativeHandle, useLayoutEffect, useRef } from 'react'
import { plainOffsetMap } from '@/core/parser/parseNotation'
import { cn } from '@/lib/utils'
import { changedRange } from '@/ui/_utils/changedRange'
import { useVerticalWheel } from '@/ui/hooks/use-vertical-wheel'

export type PreviewOrientation = 'horizontal' | 'vertical'

export interface PreviewPosition {
  value: string
  offset: number
}

interface PreviewPaneProps {
  ref?: Ref<() => void>
  getPosition?: () => PreviewPosition | null
  followActive?: boolean
  /** 単一 HTML 文字列（既存呼び出し・テスト互換）。`htmlParts` 指定時はそちらを優先する。 */
  html?: string
  /** 段落ごとの HTML 文字列配列。前後一致の差分更新で未変更段落の DOM を保持する。 */
  htmlParts?: readonly string[]
  /** @参照（.ref[data-ref-name]）のクリック／Enter・Space 押下で名前を通知する。 */
  onRefClick?: (name: string) => void
  /** 組み方向（切替 UI はエディタ画面のツールバーが持つ）。既定は日本語小説の標準＝縦書き。 */
  orientation?: PreviewOrientation
}

function decorateRefs(root: ParentNode) {
  for (const ref of root.querySelectorAll<HTMLElement>('.ref[data-ref-name]')) {
    ref.setAttribute('role', 'link')
    ref.tabIndex = 0
  }
}

type AppliedPreview =
  | { mode: 'parts'; parts: readonly string[]; interactive: boolean }
  | { mode: 'html'; html: string; interactive: boolean }

/**
 * ライブプレビュー。core/exporter/toHtml が生成した安全な HTML を紙色（paper）面に描画する。
 * （HTML は core 側で全エスケープ済み。ユーザー入力は属性ではなくテキストとして閉じている）
 *
 * @参照リンクの相互作用（クリック/キーボード/フォーカス）は本コンポーネントが担う：
 * core が吐くのは class＋data-ref-name までで、role/tabindex 付与と委譲は UI 層の責務とする。
 */
export const PreviewPane = memo(function PreviewPane({
  html,
  htmlParts,
  onRefClick,
  orientation = 'vertical',
  ref,
  getPosition,
  followActive = true,
}: PreviewPaneProps) {
  const vertical = orientation === 'vertical'
  const interactiveRefs = Boolean(onRefClick)
  const articleRef = useRef<HTMLElement>(null)
  const containerRef = useRef<HTMLDivElement>(null)
  const appliedRef = useRef<AppliedPreview | null>(null)

  useVerticalWheel(articleRef, vertical)

  // 段落配列が渡されたときは前後一致の差分だけを差し替え、未変更の段落 DOM を保つ
  // （outerHTML シリアライズを使わない純 JS 文字列比較なので、改行挿入・削除でも 1〜2 段落のみ更新）。
  useLayoutEffect(() => {
    const article = articleRef.current
    if (!article) return
    const applied = appliedRef.current

    if (htmlParts !== undefined) {
      if (
        applied?.mode === 'parts' &&
        applied.interactive === interactiveRefs &&
        article.childNodes.length === applied.parts.length
      ) {
        const { start, end, nextEnd } = changedRange(applied.parts, htmlParts)
        for (let i = end - 1; i >= start; i--) {
          article.childNodes[i]?.remove()
        }
        if (start < nextEnd) {
          const sliceHtml = htmlParts.slice(start, nextEnd).join('')
          const tpl = article.ownerDocument.createElement('template')
          tpl.innerHTML = sliceHtml
          if (interactiveRefs && sliceHtml.includes('data-ref-name')) {
            decorateRefs(tpl.content)
          }
          article.insertBefore(tpl.content, article.childNodes[start] ?? null)
        }
      } else {
        const fullHtml = htmlParts.join('')
        article.innerHTML = fullHtml
        if (interactiveRefs && fullHtml.includes('data-ref-name')) {
          decorateRefs(article)
        }
      }
      appliedRef.current = { mode: 'parts', parts: htmlParts, interactive: interactiveRefs }
      return
    }

    const fullHtml = html ?? ''
    if (
      applied?.mode === 'html' &&
      applied.html === fullHtml &&
      applied.interactive === interactiveRefs
    ) {
      return
    }
    article.innerHTML = fullHtml
    if (interactiveRefs && fullHtml.includes('data-ref-name')) {
      decorateRefs(article)
    }
    appliedRef.current = { mode: 'html', html: fullHtml, interactive: interactiveRefs }
  }, [html, htmlParts, interactiveRefs])

  // 打鍵・選択通知をフレーム内でまとめる。本文の反映待ちや非表示中は計測しない。
  const scheduleRef = useRef<(() => void) | null>(null)
  useImperativeHandle(ref, () => () => scheduleRef.current?.(), [])
  // biome-ignore lint/correctness/useExhaustiveDependencies: 段落 DOM の差し替え後にも追従する
  useLayoutEffect(() => {
    const article = articleRef.current
    const scroller = vertical ? article : containerRef.current
    if (!article || !scroller || !followActive || !getPosition) return
    let frame: number | null = null
    const schedule = () => {
      if (frame !== null || !getPosition()) return
      frame = requestAnimationFrame(() => {
        frame = null
        const position = getPosition()
        if (position) followCaret(article, scroller, vertical, position)
      })
    }
    scheduleRef.current = schedule
    schedule()
    return () => {
      if (frame !== null) cancelAnimationFrame(frame)
      scheduleRef.current = null
    }
  }, [html, htmlParts, getPosition, vertical, followActive])

  // .ref のクリック／Enter・Space を name 付きで onRefClick へ委譲する（委譲先は article 固定）。
  useEffect(() => {
    const el = articleRef.current
    if (!el || !onRefClick) return
    const handle = (e: Event) => {
      const target = (e.target as HTMLElement | null)?.closest<HTMLElement>('[data-ref-name]')
      if (!target) return
      if (e.type === 'keydown') {
        const key = (e as KeyboardEvent).key
        if (key !== 'Enter' && key !== ' ') return
        e.preventDefault()
      }
      onRefClick(target.getAttribute('data-ref-name') ?? '')
    }
    el.addEventListener('click', handle)
    el.addEventListener('keydown', handle)
    return () => {
      el.removeEventListener('click', handle)
      el.removeEventListener('keydown', handle)
    }
  }, [onRefClick])

  return (
    <div
      ref={containerRef}
      className={cn(
        // 縦書きは py が行長（1列に入る文字数）を直接削るので、狭い画面では余白を詰める。
        // 左右の余白はスマホのエッジスワイプ（ブラウザの「戻る」）のデッドゾーンも兼ねる。
        'h-full min-h-0 overscroll-contain bg-surface-variant px-4 py-5 sm:px-8 sm:py-9',
        vertical ? 'overflow-hidden' : 'overflow-y-auto',
      )}
    >
      <article
        ref={articleRef}
        className={cn(
          'preview font-serif text-on-surface',
          vertical
            ? 'h-full w-full overflow-auto bg-surface-variant leading-[2.3] tracking-[0.05em] [writing-mode:vertical-rl]'
            : 'mx-auto w-full max-w-[640px] leading-[2.2] tracking-[0.03em]',
        )}
      />
    </div>
  )
})

// パーサの1行＝1段落。記法の記号・ルビの読みを除いてキャレットの表示位置を探す。
function followCaret(
  article: HTMLElement,
  scroller: HTMLElement,
  vertical: boolean,
  position: PreviewPosition,
) {
  let blockIndex = 0
  let lineStart = 0
  for (
    let idx = position.value.indexOf('\n');
    idx !== -1 && idx < position.offset;
    idx = position.value.indexOf('\n', idx + 1)
  ) {
    blockIndex++
    lineStart = idx + 1
  }
  const nextNewline = position.value.indexOf('\n', lineStart)
  const line =
    nextNewline === -1
      ? position.value.slice(lineStart)
      : position.value.slice(lineStart, nextNewline)
  const rawOffset = position.offset - lineStart
  const { sourceOf } = plainOffsetMap(line)
  const next = sourceOf.findIndex((offset) => offset !== null && offset >= rawOffset)
  let remaining = next < 0 ? sourceOf.length : next
  const paragraph = article.children[blockIndex]
  if (!paragraph) return
  const walker = document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT, {
    acceptNode: (node) =>
      node.parentElement?.closest('rt, rp') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
  })
  let node = walker.nextNode()
  let rect: DOMRect | undefined
  while (node) {
    const length = node.textContent?.length ?? 0
    if (remaining <= length) {
      const range = document.createRange()
      // 末尾でも直前の文字を測り、折返し・縦書きで空の Range に依存しない。
      const start = Math.max(0, Math.min(remaining, length - 1))
      range.setStart(node, start)
      range.setEnd(node, Math.min(length, start + 1))
      rect = range.getBoundingClientRect()
      break
    }
    remaining -= length
    node = walker.nextNode()
  }
  rect ??= paragraph.getBoundingClientRect()
  if (rect.width === 0 && rect.height === 0) return
  const viewport = scroller.getBoundingClientRect()
  const delta = vertical
    ? (rect.left + rect.right - viewport.left - viewport.right) / 2
    : (rect.top + rect.bottom - viewport.top - viewport.bottom) / 2
  if (Math.abs(delta) < 1) return
  if (vertical) scroller.scrollLeft += delta
  else scroller.scrollTop += delta
}
