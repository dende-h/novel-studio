import { CloudDownload, CloudUpload, LoaderCircle } from 'lucide-react'
import { Button } from '@/ui/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/ui/components/ui/dialog'

interface GroveConflictDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** grove から返った競合メッセージ */
  message: string
  /** 取り込み・再送の実行中か */
  busy?: boolean
  /** コトノハ-grove- の最新内容を取り込む（推奨） */
  onPull: () => void
  /** コトノハ-leaf- の内容で コトノハ-grove- を上書きする */
  onForceOverwrite: () => void
}

/**
 * 送信時の同期コンフリクト（409 sync-conflict）解消モーダル。
 * コトノハ-grove- 側の新しい変更が意図せず巻き戻るのを防ぎ、
 * 「最新を取り込む（推奨）」か「手元の内容で上書きする」かを選んでもらう。
 */
export function GroveConflictDialog({
  open,
  onOpenChange,
  message,
  busy = false,
  onPull,
  onForceOverwrite,
}: GroveConflictDialogProps) {
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!busy) onOpenChange(next)
      }}
    >
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="font-serif text-primary">
            コトノハ-grove- に新しい変更があります
          </DialogTitle>
          <DialogDescription className="space-y-2 pt-1 text-on-surface-variant leading-relaxed">
            <span className="block">{message}</span>
            <span className="block text-xs">
              「コトノハ-grove-
              の最新内容を取り込む」を選ぶと、本文・話・用語集・公開設定を最新に揃えます。
              プロット・世界観設定・ビジュアルノベル演出など、コトノハ-leaf-
              独自のデータはそのまま残ります。
            </span>
          </DialogDescription>
        </DialogHeader>
        <DialogFooter className="flex-col gap-2 sm:flex-col">
          <Button type="button" disabled={busy} onClick={onPull} className="w-full gap-2">
            {busy ? (
              <LoaderCircle className="size-4 animate-spin" aria-hidden />
            ) : (
              <CloudDownload className="size-4" aria-hidden />
            )}
            コトノハ-grove- の最新内容を取り込む（推奨）
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={onForceOverwrite}
            className="w-full gap-2 border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive"
          >
            <CloudUpload className="size-4" aria-hidden />
            コトノハ-leaf- の内容で上書きする
          </Button>
          <Button
            type="button"
            variant="ghost"
            disabled={busy}
            onClick={() => onOpenChange(false)}
            className="w-full"
          >
            キャンセル
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
