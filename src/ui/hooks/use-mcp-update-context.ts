import { createContext, useContext } from 'react'

export interface McpUpdateContextValue {
  pending: boolean
  openPull: () => void
}

/**
 * AI（MCP）からの未取り込み更新をどのページからでも知らせ、その場で取り込みダイアログを開くための Context。
 * 購読・ダイアログ本体は Root が 1 つだけ持ち、TopAppBar / PageLayout / NarrationPage が読む。
 */
export const McpUpdateContext = createContext<McpUpdateContextValue | null>(null)

export function useMcpUpdate(): McpUpdateContextValue | null {
  return useContext(McpUpdateContext)
}
