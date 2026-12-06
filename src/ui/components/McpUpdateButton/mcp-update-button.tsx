import { Sparkles } from 'lucide-react'
import { useMcpUpdate } from '@/ui/hooks/use-mcp-update-context'

interface McpUpdateButtonProps {
  /** 明示的に渡された場合は Context より優先する（単体テスト・直接配線用）。 */
  onClick?: () => void
}

/**
 * AI（MCP）からの未取り込み更新があるときだけヘッダーに出す共通通知ボタン。
 * 未取り込みが無い普段は何も描画せず、画面の静けさを邪魔しない。
 */
export function McpUpdateButton({ onClick }: McpUpdateButtonProps = {}) {
  const ctx = useMcpUpdate()
  const handleClick = onClick ?? (ctx?.pending ? ctx.openPull : undefined)
  if (!handleClick) return null

  return (
    <button
      type="button"
      aria-label="MCPの未取り込みの更新を確認"
      title="AI（MCP）の更新を取り込む"
      onClick={handleClick}
      className="relative inline-flex h-8 items-center gap-1.5 rounded-full border border-outline-variant/50 bg-secondary-container px-2.5 font-medium font-sans text-on-secondary-container text-xs transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:px-3"
    >
      <Sparkles className="size-3.5 shrink-0" aria-hidden />
      <span className="max-sm:hidden">AIの更新</span>
      <span
        aria-hidden
        className="-top-0.5 -right-0.5 absolute size-2.5 rounded-full border-2 border-surface-container-lowest bg-destructive"
      />
    </button>
  )
}
