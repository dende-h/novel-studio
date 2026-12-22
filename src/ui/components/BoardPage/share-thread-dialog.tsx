import { ExternalLink, Share2 } from 'lucide-react'
import { useId, useState } from 'react'
import { boardShareUrl, xIntentUrl } from '@/core/board/og-card'
import { copyText } from '@/ui/_utils/clipboard'
import { useToast } from '@/ui/components/Toast/toast'
import { Button } from '@/ui/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/ui/components/ui/dialog'
import { Input } from '@/ui/components/ui/input'
import { Label } from '@/ui/components/ui/label'

export interface ShareThreadButtonProps {
  threadId: string
  title: string
  /** 表示ラベルと X 投稿文の出し分け（アンケート・常設の板・通常スレッド）。 */
  variant: 'poll' | 'room' | 'thread'
  /** アンケート質問など補足文（任意）。 */
  subtitle?: string
}

const DIALOG_TITLE: Record<ShareThreadButtonProps['variant'], string> = {
  poll: 'アンケートを共有',
  room: '常設の板を共有',
  thread: 'スレッドを共有',
}

function buildXText(
  variant: ShareThreadButtonProps['variant'],
  title: string,
  subtitle?: string,
): string {
  if (variant === 'poll') {
    return `【アンケート】${subtitle || title}\n#コトノハleaf`
  }
  if (variant === 'room') {
    return `コトノハ-leaf- 掲示板「${title}」\n#コトノハleaf`
  }
  return `${title} | コトノハ-leaf- 掲示板\n#コトノハleaf`
}

export function ShareThreadButton({ threadId, title, variant, subtitle }: ShareThreadButtonProps) {
  const toast = useToast()
  const url = boardShareUrl(threadId, window.location.origin, false)
  const postText = buildXText(variant, title, subtitle)
  const xUrl = xIntentUrl(postText, url)
  const inputId = useId()
  const [manualCopy, setManualCopy] = useState(false)
  const [shareError, setShareError] = useState('')

  return (
    <Dialog
      onOpenChange={() => {
        setManualCopy(false)
        setShareError('')
      }}
    >
      <DialogTrigger asChild>
        <Button type="button" variant="outline" size="sm" className="shrink-0 gap-1.5">
          <Share2 aria-hidden="true" className="size-3.5" />
          共有
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{DIALOG_TITLE[variant]}</DialogTitle>
          <DialogDescription>
            X などの SNS に共有すると、内容がわかる専用カードで表示されます。
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={async () => {
              if (await copyText(url)) toast.show('共有リンクをコピーしました')
              else setManualCopy(true)
            }}
          >
            リンクをコピー
          </Button>
          <Button type="button" variant="outline" asChild>
            <a href={xUrl} target="_blank" rel="noopener noreferrer">
              <ExternalLink aria-hidden="true" className="size-3.5" />X にポスト
            </a>
          </Button>
          {typeof navigator.share === 'function' && (
            <Button
              type="button"
              variant="outline"
              onClick={async () => {
                try {
                  await navigator.share({ title, text: subtitle ?? title, url })
                } catch (error) {
                  if (!(error instanceof Error && error.name === 'AbortError')) {
                    setShareError('共有できませんでした。リンクをコピーして共有できます。')
                  }
                }
              }}
            >
              端末の共有メニュー
            </Button>
          )}
        </div>
        {shareError && (
          <p role="alert" className="text-error text-sm">
            {shareError}
          </p>
        )}
        {manualCopy && (
          <div className="grid gap-1.5">
            <Label htmlFor={inputId}>共有 URL</Label>
            <Input id={inputId} readOnly value={url} onFocus={(event) => event.target.select()} />
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
