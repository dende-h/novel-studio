import { Undo2 } from 'lucide-react'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import {
  planReplacement,
  type SearchMatch,
  type SearchSource,
  searchWork,
} from '@/core/search/workSearch'
import { cn } from '@/lib/utils'
import { ConfirmDialog } from '@/ui/components/ConfirmDialog/confirm-dialog'
import { ReplacePanel } from '@/ui/components/EditorPane/replace-panel'
import { Button } from '@/ui/components/ui/button'
import { Input } from '@/ui/components/ui/input'
import type { SearchReplacementChange } from '@/ui/store/editorStore'

export interface SearchUndoEntry {
  mode: 'draft' | 'persisted'
  count: number
  changes: SearchReplacementChange[]
}

interface Props {
  sources: readonly SearchSource[]
  episodeId?: string
  value: string
  busy: boolean
  onApply: (next: string, count: number, keepOpen?: boolean) => unknown
  onJump?: (match: SearchMatch) => void
  onNavigate: (sources: readonly SearchSource[], query: string, match: SearchMatch) => Promise<void>
  onReplace: (
    sources: readonly SearchSource[],
    query: string,
    replacement: string,
    target: SearchMatch | 'all',
  ) => Promise<unknown>
  onUndo?: (entry: SearchUndoEntry) => unknown
  onClose: () => void
  className?: string
}

export function WorkSearchPanel({
  sources,
  episodeId = 'current',
  value,
  busy,
  onApply,
  onJump,
  onNavigate,
  onReplace,
  onUndo,
  onClose,
  className,
}: Props) {
  const titleId = useId()
  const [scope, setScope] = useState<'episode' | 'work'>('episode')
  const [query, setQuery] = useState('')
  const [replacement, setReplacement] = useState('')
  const [composing, setComposing] = useState(false)
  const [result, setResult] = useState<{
    sources: readonly SearchSource[]
    query: string
    matches: SearchMatch[]
  } | null>(null)
  const [visible, setVisible] = useState(100)
  const [selectedIndex, setSelectedIndex] = useState(0)
  const [undoStack, setUndoStack] = useState<SearchUndoEntry[]>([])
  const [error, setError] = useState('')
  const [confirmation, setConfirmation] = useState<typeof result>(null)
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([])
  const pendingFocusRef = useRef<number | null>(null)
  const sourceKey = JSON.stringify(sources)
  const currentKey = result ? JSON.stringify(result.sources) : null
  const stale = !result || result.query !== query || sourceKey !== currentKey || composing
  const matches = result?.matches ?? []
  const replaceable = matches.filter((match) => !match.isReference)
  const activeIndex = matches.length === 0 ? -1 : Math.min(selectedIndex, matches.length - 1)
  const selectedMatch = activeIndex >= 0 ? (matches[activeIndex] ?? null) : null
  const titles = useMemo(() => new Map(sources.map((s) => [s.episodeId, s.title])), [sources])
  const canReplace =
    !busy &&
    !stale &&
    replaceable.length > 0 &&
    query !== replacement &&
    !/[\r\n]/.test(query + replacement)
  const canReplaceSelected = canReplace && selectedMatch !== null && !selectedMatch.isReference

  useEffect(() => {
    if (composing) return
    const timer = setTimeout(() => {
      setResult({ sources, query, matches: searchWork(sources, query) })
      setVisible(100)
    }, 150)
    return () => clearTimeout(timer)
  }, [sources, query, composing])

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

  const perform = async (
    operation: () => Promise<void>,
    mode: 'replace' | 'navigate' | 'undo' = 'replace',
  ) => {
    setError('')
    try {
      await operation()
    } catch (e) {
      const message = e instanceof Error ? e.message : ''
      setError(
        message === '本文が変わりました。検索し直してください' ||
          message === '本文が変わったため元に戻せませんでした'
          ? message
          : mode === 'navigate'
            ? '保存できませんでした。本文を確認して、もう一度お試しください'
            : mode === 'undo'
              ? '元に戻せませんでした。本文を確認して、もう一度お試しください'
              : '置換できませんでした。本文は変更していません。もう一度お試しください',
      )
    }
  }

  const runWorkReplace = (
    targetResult: NonNullable<typeof result>,
    target: SearchMatch | 'all',
  ) => {
    void perform(async () => {
      const plans = planReplacement(targetResult.sources, targetResult.query, replacement, target)
      const ok = await onReplace(targetResult.sources, targetResult.query, replacement, target)
      if (ok === false || plans.length === 0) return
      setUndoStack((prev) => [
        ...prev,
        {
          mode: 'persisted',
          count: plans.reduce((n, p) => n + p.count, 0),
          changes: plans.map((p) => ({
            episodeId: p.episodeId,
            before: p.before,
            after: p.after,
          })),
        },
      ])
    }, 'replace')
  }

  const handleUndo = () => {
    const entry = undoStack.at(-1)
    if (!entry || busy) return
    void perform(async () => {
      if (onUndo) {
        const ok = await onUndo(entry)
        if (ok === false) return
      } else if (entry.mode === 'draft' && entry.changes.length === 1 && entry.changes[0]) {
        const ok = await onApply(entry.changes[0].before, entry.count, true)
        if (ok === false) return
      }
      setUndoStack((prev) => prev.slice(0, -1))
    }, 'undo')
  }

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (
      e.key === 'ArrowDown' &&
      !composing &&
      !e.nativeEvent.isComposing &&
      !stale &&
      matches.length > 0
    ) {
      e.preventDefault()
      focusMatch(Math.max(0, activeIndex))
    }
  }

  return (
    <section
      data-work-search-panel
      aria-labelledby={titleId}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !composing && !e.nativeEvent.isComposing) {
          e.stopPropagation()
          onClose()
        }
      }}
      className={cn(
        'absolute top-full right-4 z-30 mt-1.5 flex max-h-[min(75dvh,calc(100dvh_-_132px))] w-[360px] flex-col gap-2.5 rounded-lg border border-outline-variant/30 bg-surface-container-lowest p-3.5 font-sans shadow-lg max-lg:inset-x-2 max-lg:max-h-[min(75dvh,calc(100dvh_-_196px))] max-lg:w-auto',
        className,
      )}
    >
      <div className="flex items-center justify-between">
        <h3 id={titleId} className="font-medium text-[13px]">
          検索・置換
        </h3>
        <Button variant="ghost" size="sm" onClick={onClose}>
          閉じる
        </Button>
      </div>
      <fieldset aria-label="検索する範囲" className="flex gap-2">
        <Button
          variant={scope === 'episode' ? 'default' : 'outline'}
          size="sm"
          aria-pressed={scope === 'episode'}
          onClick={() => setScope('episode')}
        >
          この話
        </Button>
        <Button
          variant={scope === 'work' ? 'default' : 'outline'}
          size="sm"
          aria-pressed={scope === 'work'}
          onClick={() => setScope('work')}
        >
          作品全体
        </Button>
      </fieldset>
      {error ? (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}
      {scope === 'episode' ? (
        <ReplacePanel
          embedded
          value={value}
          onApply={onApply}
          onJump={onJump}
          onRecordUndo={(entry) => {
            setError('')
            setUndoStack((prev) => [
              ...prev,
              {
                mode: entry.mode,
                count: entry.count,
                changes: [{ episodeId, before: entry.before, after: entry.after }],
              },
            ])
          }}
          canUndo={undoStack.length > 0}
          onUndo={handleUndo}
          onClose={onClose}
          disabled={busy}
        />
      ) : (
        <>
          <Input
            aria-label="検索する語"
            placeholder="検索する語"
            value={query}
            disabled={busy}
            className="min-h-11"
            onChange={(e) => {
              setQuery(e.target.value)
              setSelectedIndex(0)
            }}
            onCompositionStart={() => setComposing(true)}
            onCompositionEnd={() => setComposing(false)}
            onKeyDown={handleInputKeyDown}
          />
          <Input
            aria-label="置換後の語"
            placeholder="置換後の語"
            value={replacement}
            disabled={busy}
            className="min-h-11"
            onChange={(e) => setReplacement(e.target.value)}
            onCompositionStart={() => setComposing(true)}
            onCompositionEnd={() => setComposing(false)}
            onKeyDown={handleInputKeyDown}
          />
          <p className="text-xs text-on-surface-variant">ルビや参照の記法も検索します</p>
          <p className="text-xs text-on-surface-variant">用語集の参照は置換しません</p>
          <p aria-live="polite" className="text-xs text-on-surface-variant">
            {busy
              ? '処理しています'
              : sources.length === 0
                ? '話を追加すると検索できます'
                : query === ''
                  ? '検索する語を入力してください'
                  : stale
                    ? '検索しています'
                    : matches.length === 0
                      ? '見つかりませんでした'
                      : `${matches.length}件・${new Set(matches.map((m) => m.episodeId)).size}話`}
          </p>
          {!stale && matches.some((match) => match.isReference) ? (
            <p className="text-xs text-on-surface-variant">{replaceable.length}件を置換できます</p>
          ) : null}
          <p className="text-xs text-on-surface-variant">空行も1段落として数えます</p>
          <div className="min-h-0 flex-1 overflow-y-auto">
            {matches.slice(0, visible).map((match, index) => {
              const selected = index === activeIndex
              return (
                <div
                  key={`${match.episodeId}-${match.start}`}
                  className="border-outline-variant/30 border-b py-1"
                >
                  <button
                    ref={(el) => {
                      itemRefs.current[index] = el
                    }}
                    type="button"
                    disabled={busy || stale}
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
                      if (result)
                        void perform(
                          () => onNavigate(result.sources, result.query, match),
                          'navigate',
                        )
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
                    <span className="block font-medium">
                      {titles.get(match.episodeId)}・{match.line}段落目
                    </span>
                    <span className="block break-all">
                      {match.excerpt.slice(0, match.excerptMatchStart)}
                      <mark>
                        {match.excerpt.slice(match.excerptMatchStart, match.excerptMatchEnd)}
                      </mark>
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
            {undoStack.length > 0 ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="mr-auto gap-1"
                disabled={busy}
                onClick={handleUndo}
              >
                <Undo2 className="size-3.5" aria-hidden="true" />
                元に戻す
              </Button>
            ) : null}
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!canReplaceSelected}
              onClick={() => {
                if (result && selectedMatch) runWorkReplace(result, selectedMatch)
              }}
            >
              この1件を置換
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={!canReplace}
              onClick={() => setConfirmation(result)}
            >
              すべて置換
            </Button>
          </div>
        </>
      )}
      <ConfirmDialog
        open={confirmation !== null}
        onOpenChange={(open) => {
          if (!open) setConfirmation(null)
        }}
        title={`${confirmation?.matches.filter((match) => !match.isReference).length ?? 0}件を置換しますか？`}
        confirmLabel="置換"
        destructive={false}
        description={
          <>
            {
              new Set(confirmation?.matches.filter((m) => !m.isReference).map((m) => m.episodeId))
                .size
            }
            話の本文を変更します。置換前の本文は履歴に残ります
            {replacement === '' ? `。「${confirmation?.query}」を削除します` : ''}
          </>
        }
        onConfirm={() => {
          if (confirmation) runWorkReplace(confirmation, 'all')
        }}
      />
    </section>
  )
}
