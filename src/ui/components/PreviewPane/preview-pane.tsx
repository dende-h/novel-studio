import { memo, type Ref, useEffect, useImperativeHandle, useLayoutEffect, useRef } from 'react'
import { cn } from '@/lib/utils'
import { changedRange } from '@/ui/_utils/changedRange'
import { useVerticalWheel } from '@/ui/hooks/use-vertical-wheel'
import { createPreviewLocator } from './preview-position'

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

  // 英数字が初めて現れた時の明朝体の切替で本文全体が再配置されるのを避ける。
  // プレビューを開く時に欧文サブセットだけ先に読み込む。オフライン時は通常の代替字体を使う。
  useEffect(() => {
    void document.fonts?.load('15px "Noto Serif JP Variable"', 'A').catch(() => {})
  }, [])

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

  // 同じ表示位置を通り直すときに Range 計測を繰り返さない。手動スクロールでは
  // キャッシュの破棄だけを行い、次に本文のカーソルが動くまで読み位置を保つ。
  const settledRef = useRef({ chars: new Set<number>(), wholeParagraph: false })
  const canFollow = followActive && Boolean(getPosition)
  useLayoutEffect(() => {
    const scroller = vertical ? articleRef.current : containerRef.current
    if (!scroller || !canFollow) return
    const invalidate = () => {
      settledRef.current.chars.clear()
      settledRef.current.wholeParagraph = false
    }
    const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(invalidate)
    resize?.observe(scroller)
    scroller.addEventListener('scroll', invalidate)
    document.fonts?.addEventListener('loadingdone', invalidate)
    return () => {
      resize?.disconnect()
      scroller.removeEventListener('scroll', invalidate)
      document.fonts?.removeEventListener('loadingdone', invalidate)
    }
  }, [vertical, canFollow])

  // 打鍵・選択通知をフレーム内でまとめる。本文の反映待ちや非表示中は計測しない。
  const scheduleRef = useRef<(() => void) | null>(null)
  useImperativeHandle(ref, () => () => scheduleRef.current?.(), [])
  // biome-ignore lint/correctness/useExhaustiveDependencies: 段落 DOM の差し替え後にも追従する
  useLayoutEffect(() => {
    const article = articleRef.current
    const scroller = vertical ? article : containerRef.current
    if (!article || !scroller || !followActive || !getPosition) return
    const locate = createPreviewLocator()
    const measure = createCharacterMeasurer()
    const settled = settledRef.current
    settled.chars.clear()
    settled.wholeParagraph = false
    let frame: number | null = null
    const schedule = () => {
      if (frame !== null) return
      const current = getPosition()
      if (!current) return
      // 確定済みの表示位置なら、DOM に触れず追従用のフレーム予約自体を省く。
      if (
        locate.contains(current) &&
        (settled.wholeParagraph || settled.chars.has(locate(current).charIndex))
      )
        return
      frame = requestAnimationFrame(() => {
        frame = null
        const position = getPosition()
        if (!position) return
        if (!locate.contains(position)) {
          settled.chars.clear()
          settled.wholeParagraph = false
        }
        const target = locate(position)
        if (settled.wholeParagraph || settled.chars.has(target.charIndex)) return
        const result = followCaret(article, scroller, vertical, target, measure)
        if (result === 'paragraph') {
          settled.wholeParagraph = true
        } else if (result === 'character') {
          // 長時間の編集でも直近の1段落・最大64位置だけを保持する。
          if (settled.chars.size >= 64) settled.chars.clear()
          settled.chars.add(target.charIndex)
        } else {
          settled.chars.clear()
        }
      })
    }
    scheduleRef.current = schedule
    schedule()
    return () => {
      if (frame !== null) cancelAnimationFrame(frame)
      scheduleRef.current = null
    }
  }, [html, htmlParts, interactiveRefs, getPosition, vertical, followActive])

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

// ルビの多い段落では毎文字、先頭からすべてのテキストノードをたどると重い。
// 現在の段落に限り直前のノードから前後に進む。座標そのものは保存しない。
function createCharacterMeasurer() {
  let walker: TreeWalker | undefined
  let node: Node | null = null
  let start = 0
  return (paragraph: Element, index: number) => {
    if (!walker || walker.root !== paragraph || !node) {
      walker = document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT, {
        acceptNode: (item) =>
          item.parentElement?.closest('rt, rp')
            ? NodeFilter.FILTER_REJECT
            : NodeFilter.FILTER_ACCEPT,
      })
      node = walker.nextNode()
      start = 0
    }
    // 境界では従来どおり前のノードの末尾を測る。往復しても同じ文字を選ぶ。
    while (node && index <= start && start > 0) {
      node = walker.previousNode()
      start -= node?.textContent?.length ?? 0
    }
    while (node) {
      const length = node.textContent?.length ?? 0
      if (index <= start + length) {
        const range = document.createRange()
        const offset = Math.max(0, Math.min(index - start, length - 1))
        range.setStart(node, offset)
        range.setEnd(node, Math.min(length, offset + 1))
        return range.getBoundingClientRect()
      }
      start += length
      node = walker.nextNode()
    }
    return paragraph.getBoundingClientRect()
  }
}

// パーサの1行＝1段落。記法の記号・ルビの読みを除いてキャレットの表示位置を探す。
// 追従が不要だと確認できた範囲を返す。スクロールした場合は再計測する。
function followCaret(
  article: HTMLElement,
  scroller: HTMLElement,
  vertical: boolean,
  { blockIndex, charIndex }: { blockIndex: number; charIndex: number },
  measure: ReturnType<typeof createCharacterMeasurer>,
) {
  const paragraph = article.children[blockIndex]
  if (!paragraph) return
  const viewport = scroller.getBoundingClientRect()
  const current = vertical ? scroller.scrollLeft : scroller.scrollTop
  const limit = vertical
    ? scroller.clientWidth - scroller.scrollWidth
    : scroller.scrollHeight - scroller.clientHeight
  // スクロール端で段落全体が中央より外側なら、段落内のどの文字に移動しても
  // 表示位置は変わらない。中央をまたぐ長い段落は従来どおり文字単位で調べる。
  const atStart = Math.abs(current) <= 1
  const atEnd = Math.abs(current - limit) <= 1
  if (atStart || atEnd) {
    const bounds = paragraph.getBoundingClientRect()
    const center = vertical
      ? (viewport.left + viewport.right) / 2
      : (viewport.top + viewport.bottom) / 2
    if (
      (bounds.width || bounds.height) &&
      ((atStart && (vertical ? bounds.left >= center : bounds.bottom <= center)) ||
        (atEnd && (vertical ? bounds.right <= center : bounds.top >= center)))
    )
      return 'paragraph'
  }
  const rect = measure(paragraph, charIndex)
  if (rect.width === 0 && rect.height === 0) return
  const delta = vertical
    ? (rect.left + rect.right - viewport.left - viewport.right) / 2
    : (rect.top + rect.bottom - viewport.top - viewport.bottom) / 2
  if (Math.abs(delta) < 1) return 'character'
  // vertical-rl は右端が 0、左へ進むほど負になる。端を超える書き込みも避ける。
  const next = vertical
    ? Math.max(limit, Math.min(0, current + delta))
    : Math.min(limit, Math.max(0, current + delta))
  // scrollWidth と clientWidth は別々に丸められるため、実際の端と 1px ずれることがある。
  if (Math.abs(current - next) <= 1) return 'character'
  if (vertical) scroller.scrollLeft = next
  else scroller.scrollTop = next
}
