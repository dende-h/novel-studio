import { useMemo, useState } from 'react'
import { collapseUnchanged, diffLines } from '@/core/diff'
import { blocksToNotation } from '@/core/exporter/blocksToNotation'
import type { Work } from '@/core/schema'
import { Button } from '@/ui/components/ui/button'
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/ui/components/ui/dialog'
import type { ReviewChoice, SyncReview, SyncService } from './sync-service'

function manuscript(work: Work) {
  return [
    work.title,
    work.author,
    work.description,
    work.synopsis,
    ...work.episodes.map((ep, i) => `第${i + 1}話　${ep.title}\n${blocksToNotation(ep.blocks)}`),
  ].join('\n')
}

function Comparison({ review }: { review: SyncReview }) {
  const rows = useMemo(
    () => collapseUnchanged(diffLines(manuscript(review.local), manuscript(review.cloud))),
    [review],
  )
  return (
    <div className="max-h-[42dvh] overflow-y-auto text-sm">
      <p className="mb-2 text-on-surface-variant">− この端末　＋ クラウド</p>
      {rows.every((r) => r.kind === 'skip' || r.kind === 'same') ? (
        <p>本文と見出しに違いはありません。作品の設定や用語集などをご確認ください。</p>
      ) : (
        rows.map((row, i) => (
          <div
            // biome-ignore lint/suspicious/noArrayIndexKey: 読み取り専用の比較結果
            key={i}
            className={
              row.kind === 'del'
                ? 'bg-error-container/50'
                : row.kind === 'add'
                  ? 'bg-primary-container/60'
                  : ''
            }
          >
            {row.kind === 'skip' ? (
              <p className="p-2 text-center text-xs">同じ内容の {row.count} 行を省略</p>
            ) : (
              <p className="whitespace-pre-wrap break-words p-1 font-serif">
                {row.kind === 'del' ? '− ' : row.kind === 'add' ? '＋ ' : '　'}
                {row.text}
              </p>
            )}
          </div>
        ))
      )}
    </div>
  )
}

export function SyncNotice({
  service,
  reviews,
  failed,
}: {
  service: SyncService
  reviews: SyncReview[]
  failed: boolean
}) {
  const [open, setOpen] = useState<SyncReview>()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const review = reviews[0]
  if (!review && !failed) return null
  const choose = async (choice: ReviewChoice) => {
    if (!open || busy) return
    setBusy(true)
    try {
      const result = await service.resolveConflict?.(open, choice)
      if (result?.conflicts.some((c) => c.workId === open.local.id)) setOpen(undefined)
      else setMessage('再確認が必要です。閉じてから最新の内容を確認してください。')
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <div
        className="fixed inset-x-0 bottom-4 z-40 mx-auto flex w-fit max-w-[95vw] items-center gap-2 rounded-xl border bg-background px-4 py-2 text-sm shadow"
        role="status"
      >
        {review ? (
          <>
            <span>両方の版を残して、{reviews.length}作品の同期を保留しています。</span>
            <Button
              size="sm"
              onClick={() => {
                setOpen(review)
                setMessage('')
              }}
            >
              違いを確認
            </Button>
          </>
        ) : (
          <>
            同期できていません。接続とログイン状態をご確認ください。
            <Button variant="outline" size="sm" onClick={() => void service.reconcile()}>
              再試行
            </Button>
          </>
        )}
      </div>
      <Dialog
        open={!!open}
        onOpenChange={(v) => {
          if (!v && !busy) setOpen(undefined)
        }}
      >
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>「{open?.local.title}」の版を選ぶ</DialogTitle>
            <DialogDescription>
              選択は表紙や用語集を含む作品全体に適用されます。選ばなかった版はこの端末の「同期で退避した版」に残ります。
            </DialogDescription>
          </DialogHeader>
          <DialogBody>
            {open && <Comparison review={open} />}
            <p className="mt-3 text-sm">
              「両方残す」と、クラウド版を元の作品に使い、この端末の原稿を別作品として保存します。
            </p>
            {message && <p role="alert">{message}</p>}
          </DialogBody>
          <DialogFooter>
            <Button disabled={busy} variant="ghost" onClick={() => setOpen(undefined)}>
              あとで
            </Button>
            <Button disabled={busy} variant="outline" onClick={() => void choose('local')}>
              端末版を使う
            </Button>
            <Button disabled={busy} variant="outline" onClick={() => void choose('cloud')}>
              クラウド版を使う
            </Button>
            <Button disabled={busy} onClick={() => void choose('both')}>
              両方残す
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
