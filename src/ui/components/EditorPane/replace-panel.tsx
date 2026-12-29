import { Undo2 } from 'lucide-react'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { planReplacement, type SearchMatch, searchWork } from '@/core/search/workSearch'
import { cn } from '@/lib/utils'
import { Button } from '@/ui/components/ui/button'

export interface ReplacePanelProps {
  /** 置換対象（現在の話の本文）。 */
  embedded?: boolean
  disabled?: boolean
  value: string
  /** 置換後の本文と件数を通知する。個別置換は keepOpen=true でパネルを保持する。 */
  onApply: (next: string, count: number, keepOpen?: boolean) => unknown
  /** 検索結果をクリックしたときに本文の該当箇所へカーソルを移動する（モーダルは閉じない）。 */
  onJump?: (match: SearchMatch) => void
  /** 置換完了時にセッション内の Undo スタックへ積む。 */
  onRecordUndo?: (entry: {
    mode: 'draft' | 'persisted'
    before: string
    after: string
    count: number
  }) => void
  canUndo?: boolean
  onUndo?: () => void
  onClose: () => void
}

const isPromise = <T,>(value: T | Promise<T>): value is Promise<T> =>
  typeof value === 'object' && value !== null && 'then' in value

/**
 * 一括置換（現在の話の本文だけを対象）。検索語・置換語ともリテラル一致で、
 * 結果の選択・カーソル移動・選択中の1件置換・「すべて置換」・Undo を提供する。
 */
export function ReplacePanel({
  value,
  onApply,
  onJump,
  onRecordUndo,
  canUndo = false,
  onUndo,
  onClose,
  embedded = false,
  disabled = false,
}: ReplacePanelProps) {
  const [findQ, setFindQ] = useState('')
  const [replQ, setReplQ] = useState('')
  const [composing, setComposing] = useState(false)
  const [visible, setVisible] = useState(100)
  const [selectedIndex, setSelectedIndex] = useState(0)
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([])
  const pendingFocusRef = useRef<number | null>(null)
  const titleId = useId()
  const sources = useMemo(() => [{ episodeId: 'current', title: '', text: value }], [value])
  const matches = useMemo(() => searchWork(sources, findQ), [sources, findQ])
  const count = matches.filter((match) => !match.isReference).length
  const protectedCount = matches.length - count
  const activeIndex = matches.length === 0 ? -1 : Math.min(selectedIndex, matches.length - 1)
  const selectedMatch = activeIndex >= 0 ? (matches[activeIndex] ?? null) : null

  useEffect(() => {
    const index = pendingFocusRef.current
    if (index === null || index >= visible) return
    pendingFocusRef.current = null
    const el = itemRefs.current[index]
    el?.focus()
    if (typeof el?.scrollIntoView === 'function') el.scrollIntoView({ block: 'nearest' })
  }, [visible])

  const focusMatch = (index: number) => {
    setSelectedIndex(index)
    if (index >= visible) {
      pendingFocusRef.current = index
      setVisible((n) => Math.max(n + 100, index + 1))
      return
    }
    const el = itemRefs.current[index]
    el?.focus()
    if (typeof el?.scrollIntoView === 'function') el.scrollIntoView({ block: 'nearest' })
  }

  const canReplace =
    !disabled && findQ !== '' && count > 0 && findQ !== replQ && !/[\r\n]/.test(replQ)
  const canReplaceSelected = canReplace && selectedMatch !== null && !selectedMatch.isReference

  const apply = (target: SearchMatch | 'all') => {
    if (disabled || findQ === '' || count === 0) return
    const plan = planReplacement(sources, findQ, replQ, target)[0]
    if (!plan) return
    const record = (ok: unknown) => {
      if (ok === false) return
      onRecordUndo?.({
        mode: target === 'all' ? 'persisted' : 'draft',
        before: plan.before,
        after: plan.after,
        count: plan.count,
      })
    }
    const result =
      target === 'all' ? onApply(plan.after, plan.count) : onApply(plan.after, plan.count, true)
    if (isPromise(result)) void result.then(record, () => undefined)
    else record(result)
  }

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' && !composing && !e.nativeEvent.isComposing && matches.length > 0) {
      e.preventDefault()
      focusMatch(Math.max(0, activeIndex))
    }
  }

  return (
    <section
      aria-labelledby={titleId}
      // 狭幅は固定幅の浮きカードだと本文をほぼ覆うため、上端の全幅シートにする。
      className={
        embedded
          ? 'flex min-h-0 flex-1 flex-col gap-2.5'
          : 'absolute top-2.5 right-3.5 z-20 flex max-h-[min(85dvh,calc(100%_-_20px))] w-[360px] flex-col gap-2.5 rounded-lg border border-outline-variant/30 bg-surface-container-lowest p-3.5 font-sans shadow-lg max-lg:inset-x-2 max-lg:w-auto'
      }
    >
      <h3 id={titleId} className="font-medium text-[13px] text-on-surface">
        この話の検索・置換
      </h3>
      <input
        type="text"
        aria-label="検索する語"
        placeholder="検索する語"
        value={findQ}
        disabled={disabled}
        onChange={(e) => {
          setFindQ(e.target.value)
          setVisible(100)
          setSelectedIndex(0)
        }}
        onCompositionStart={() => setComposing(true)}
        onCompositionEnd={() => setComposing(false)}
        onKeyDown={handleInputKeyDown}
        className="h-11 shrink-0 rounded-md border border-outline-variant/40 bg-surface-container-lowest px-3 text-base text-on-surface outline-none transition-colors placeholder:text-on-surface-variant/50 focus:border-primary md:h-[34px] md:text-[13px]"
      />
      <input
        type="text"
        aria-label="置換後の語"
        placeholder="置換後の語"
        value={replQ}
        disabled={disabled}
        onChange={(e) => setReplQ(e.target.value)}
        onCompositionStart={() => setComposing(true)}
        onCompositionEnd={() => setComposing(false)}
        onKeyDown={handleInputKeyDown}
        className="h-11 shrink-0 rounded-md border border-outline-variant/40 bg-surface-container-lowest px-3 text-base text-on-surface outline-none transition-colors placeholder:text-on-surface-variant/50 focus:border-primary md:h-[34px] md:text-[13px]"
      />
      <p className="text-[11px] text-on-surface-variant">
        {findQ !== '' ? `${count}件を置換できます` : 'この話の本文だけを対象に置換します'}
      </p>
      <p className="text-[11px] text-on-surface-variant">
        用語集の参照は置換しません
        {protectedCount > 0 ? `（${protectedCount}件を除外）` : ''}
      </p>
      <p className="text-xs text-on-surface-variant">空行も1段落として数えます</p>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {matches.slice(0, visible).map((match, index) => {
          const selected = index === activeIndex
          return (
            <div key={match.start} className="border-outline-variant/30 border-b py-1">
              <button
                ref={(el) => {
                  itemRefs.current[index] = el
                }}
                type="button"
                disabled={disabled}
                aria-current={selected ? 'true' : undefined}
                data-search-match=""
                data-selected={selected ? 'true' : undefined}
                className={cn(
                  'w-full rounded-md px-2 py-1.5 text-left text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 disabled:opacity-50',
                  selected
                    ? 'bg-primary/10 ring-1 ring-primary/40 ring-inset'
                    : 'hover:bg-surface-container-low',
                )}
                onFocus={() => setSelectedIndex(index)}
                onClick={() => {
                  setSelectedIndex(index)
                  onJump?.(match)
                }}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowDown') {
                    e.preventDefault()
                    if (index < matches.length - 1) focusMatch(index + 1)
                  } else if (e.key === 'ArrowUp') {
                    e.preventDefault()
                    if (index > 0) focusMatch(index - 1)
                  }
                }}
              >
                <span className="block font-medium">{match.line}段落目</span>
                <span className="block break-all">
                  {match.excerpt.slice(0, match.excerptMatchStart)}
                  <mark>{match.excerpt.slice(match.excerptMatchStart, match.excerptMatchEnd)}</mark>
                  {match.excerpt.slice(match.excerptMatchEnd)}
                </span>
                {match.isReference ? (
                  <span className="mt-0.5 block text-xs text-on-surface-variant">
                    用語集の参照・置換対象外
                  </span>
                ) : null}
              </button>
            </div>
          )
        })}
        {matches.length > visible ? (
          <Button variant="ghost" size="sm" onClick={() => setVisible((n) => n + 100)}>
            さらに表示
          </Button>
        ) : null}
      </div>
      <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
        {canUndo ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="mr-auto gap-1"
            disabled={disabled}
            onClick={onUndo}
          >
            <Undo2 className="size-3.5" aria-hidden="true" />
            元に戻す
          </Button>
        ) : null}
        {embedded ? null : (
          <Button type="button" variant="outline" size="sm" onClick={onClose}>
            閉じる
          </Button>
        )}
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={!canReplaceSelected}
          onClick={() => {
            if (selectedMatch) apply(selectedMatch)
          }}
        >
          この1件を置換
        </Button>
        <Button type="button" size="sm" onClick={() => apply('all')} disabled={!canReplace}>
          すべて置換
        </Button>
      </div>
    </section>
  )
}
