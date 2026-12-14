import { useEffect, useLayoutEffect, useRef } from 'react'
import { plainOffsetMap } from '@/core/parser/parseNotation'
import { cn } from '@/lib/utils'
import { useVerticalWheel } from '@/ui/hooks/use-vertical-wheel'

export type PreviewOrientation = 'horizontal' | 'vertical'

export interface PreviewPosition {
  value: string
  offset: number
}

interface PreviewPaneProps {
  position?: PreviewPosition | null
  followActive?: boolean
  html: string
  /** @参照（.ref[data-ref-name]）のクリック／Enter・Space 押下で名前を通知する。 */
  onRefClick?: (name: string) => void
  /** 組み方向（切替 UI はエディタ画面のツールバーが持つ）。既定は日本語小説の標準＝縦書き。 */
  orientation?: PreviewOrientation
}

/**
 * ライブプレビューの DOM を段落単位で差分更新する。
 *
 * `dangerouslySetInnerHTML` は 1 文字打つたびに `<article>` 内の全 `<p>` を破棄・再構築するため、
 * 縦書きスクロールコンテナ（`writing-mode: vertical-rl`）で再レイアウトと GPU タイル再描画を
 * 毎回引き起こしていた。変更のあった段落ノードだけを差し替えることで、未変更の段落を保つ。
 */
function patchArticleHtml(article: HTMLElement, html: string, interactiveRefs: boolean) {
  const tpl = article.ownerDocument.createElement('template')
  tpl.innerHTML = html
  if (interactiveRefs) {
    for (const ref of tpl.content.querySelectorAll<HTMLElement>('.ref[data-ref-name]')) {
      ref.setAttribute('role', 'link')
      ref.tabIndex = 0
    }
  }
  const nextNodes = Array.from(tpl.content.childNodes)
  for (let i = 0; i < nextNodes.length; i++) {
    const next = nextNodes[i]
    if (!next) continue
    const current = article.childNodes[i]
    if (!current) {
      article.appendChild(next)
      continue
    }
    if (
      current.nodeType === next.nodeType &&
      ((current instanceof Element &&
        next instanceof Element &&
        current.outerHTML === next.outerHTML) ||
        (current.nodeType === Node.TEXT_NODE && current.nodeValue === next.nodeValue))
    ) {
      continue
    }
    article.replaceChild(next, current)
  }
  while (article.childNodes.length > nextNodes.length) {
    article.lastChild?.remove()
  }
}

/**
 * ライブプレビュー。core/exporter/toHtml が生成した安全な HTML を紙色（paper）面に描画する。
 * （HTML は core 側で全エスケープ済み。ユーザー入力は属性ではなくテキストとして閉じている）
 *
 * @参照リンクの相互作用（クリック/キーボード/フォーカス）は本コンポーネントが担う：
 * core が吐くのは class＋data-ref-name までで、role/tabindex 付与と委譲は UI 層の責務とする。
 */
export function PreviewPane({
  html,
  onRefClick,
  orientation = 'vertical',
  position,
  followActive = true,
}: PreviewPaneProps) {
  const vertical = orientation === 'vertical'
  const interactiveRefs = Boolean(onRefClick)
  const articleRef = useRef<HTMLElement>(null)
  const containerRef = useRef<HTMLDivElement>(null)

  useVerticalWheel(articleRef, vertical)

  // HTML の反映は段落単位の差分更新で行い、スクロール追従の計測より先に完了させる。
  useLayoutEffect(() => {
    const article = articleRef.current
    if (!article) return
    patchArticleHtml(article, html, interactiveRefs)
  }, [html, interactiveRefs])

  // パーサの1行＝1段落。記法の記号・ルビの読みを除いてキャレットの表示位置を探す。
  // 手動スクロールは監視せず、本文の操作・組み方向の変更・再表示だけで追従する。
  // biome-ignore lint/correctness/useExhaustiveDependencies: html の更新後に DOM の位置を測る
  useLayoutEffect(() => {
    if (!position || !followActive) return
    const article = articleRef.current
    const scroller = vertical ? article : containerRef.current
    if (!article || !scroller) return
    const prefix = position.value.slice(0, position.offset)
    const blockIndex = prefix.split('\n').length - 1
    const line = position.value.split('\n')[blockIndex] ?? ''
    const rawOffset = prefix.length - prefix.lastIndexOf('\n') - 1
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
    let rect = paragraph.getBoundingClientRect()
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
    if (rect.width === 0 && rect.height === 0) return
    const viewport = scroller.getBoundingClientRect()
    const delta = vertical
      ? (rect.left + rect.right - viewport.left - viewport.right) / 2
      : (rect.top + rect.bottom - viewport.top - viewport.bottom) / 2
    if (Math.abs(delta) < 1) return
    if (vertical) scroller.scrollLeft += delta
    else scroller.scrollTop += delta
  }, [html, position, vertical, followActive])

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
            ? 'isolate h-full w-full overflow-auto bg-surface-variant leading-[2.3] tracking-[0.05em] [contain:layout_paint] [will-change:scroll-position] [writing-mode:vertical-rl]'
            : 'mx-auto w-full max-w-[640px] leading-[2.2] tracking-[0.03em]',
        )}
      />
    </div>
  )
}
