import { memo, useMemo, useRef } from 'react'
import { collapseUnchanged, type DiffLine, diffCharacters, diffLines } from '@/core/diff'
import type { Snapshot } from '@/core/snapshot'
import { useVerticalWheel } from '@/ui/hooks/use-vertical-wheel'

function compare(before: string, after: string) {
  const lines = collapseUnchanged(diffLines(before, after))
  const rows: DiffLine[][] = []
  let added = 0,
    removed = 0
  for (let i = 0; i < lines.length; i++) {
    const row = lines[i]
    if (!row) continue
    const next = lines[i + 1]
    let parts: DiffLine[]
    if (row.kind === 'skip') parts = [{ kind: 'same', text: `⋯ ${row.count} 行省略 ⋯` }]
    else if (
      row.kind === 'del' &&
      next?.kind === 'add' &&
      row.text &&
      next.text &&
      lines[i - 1]?.kind !== 'del' &&
      lines[i + 2]?.kind !== 'add'
    ) {
      parts = diffCharacters(row.text, next.text)
      i++
    } else parts = [row]
    for (const part of parts) {
      if (part.kind === 'add') added += Array.from(part.text).length
      if (part.kind === 'del') removed += Array.from(part.text).length
    }
    rows.push(parts)
  }
  return { rows, added, removed }
}

export const LiveDiff = memo(function LiveDiff({
  vertical,
  versions,
  selected,
  initial,
  text,
  onSelect,
}: {
  vertical: boolean
  versions: Snapshot[]
  selected?: Snapshot
  initial: string
  text: string
  onSelect: (id: string) => void
}) {
  const ref = useRef<HTMLElement>(null)
  useVerticalWheel(ref, vertical)
  const before = selected?.text ?? initial
  const { rows, added, removed } = useMemo(() => compare(before, text), [before, text])
  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-wrap items-center gap-2 border-outline-variant/30 border-b px-3 py-2 text-xs">
        <label className="flex min-w-0 flex-1 items-center gap-1 whitespace-nowrap">
          比較元
          <select
            className="min-w-0 max-w-full rounded border border-outline-variant bg-surface p-1"
            value={selected?.id ?? ''}
            onChange={(e) => onSelect(e.target.value)}
          >
            {versions.map((v) => (
              <option key={v.id} value={v.id}>
                {v.name || '保存版'} ・ {new Date(v.at).toLocaleString('ja-JP')}
              </option>
            ))}
            <option value="">話を開いた時点</option>
          </select>
        </label>
        <span className="text-primary">追加 {added}字</span>
        <span className="text-error">削除 {removed}字</span>
      </div>
      <section
        ref={ref}
        aria-label="本文の差分"
        style={{ writingMode: vertical ? 'vertical-rl' : 'horizontal-tb' }}
        className="isolate min-h-0 min-w-0 flex-1 overflow-auto overscroll-contain whitespace-pre-wrap bg-surface-container-lowest p-5 font-serif leading-loose [contain:layout_paint] [overflow-wrap:anywhere] [will-change:scroll-position]"
      >
        {before === text ? (
          <p className="text-center font-sans text-on-surface-variant text-sm">
            比較元からの変更はありません。
          </p>
        ) : (
          rows.map((parts, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: 読み取り専用の差分
            <p key={i}>
              {parts.map((part, j) =>
                part.kind === 'del' ? (
                  // biome-ignore lint/suspicious/noArrayIndexKey: 読み取り専用の差分
                  <del key={j} className="bg-error-container text-on-error-container no-underline">
                    {part.text || '↵'}
                  </del>
                ) : part.kind === 'add' ? (
                  <ins
                    // biome-ignore lint/suspicious/noArrayIndexKey: 読み取り専用の差分
                    key={j}
                    className="bg-primary-container text-on-primary-container underline-offset-4"
                  >
                    {part.text || '↵'}
                  </ins>
                ) : (
                  part.text || '　'
                ),
              )}
            </p>
          ))
        )}
      </section>
    </div>
  )
})
