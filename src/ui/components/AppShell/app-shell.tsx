import { type ReactNode, useState } from 'react'
import { cn } from '@/lib/utils'
import { type SaveState, TopAppBar } from '@/ui/components/TopAppBar/top-app-bar'

interface AppShellProps {
  focusMode?: boolean
  focusControls?: ReactNode
  onBrandClick?: () => void
  /** ヘッダーのパンくずに出す作品タイトル（任意） */
  workTitle?: string
  episodeTitle?: string
  saveStatus?: SaveState
  onNarration?: () => void
  onNarrationMenuItem?: () => void
  onExport?: () => void
  onPullMcpUpdate?: () => void
  onImportBody?: () => void
  onUndoBodyImport?: () => void
  exportDisabled?: boolean
  /** コトノハ-grove- への投稿ダイアログを開く（任意） */
  onPublish?: () => void
  /** 履歴ドロワーの開閉トグル（任意） */
  onToggleHistory?: () => void
  historyOpen?: boolean
  /** 左サイドバー（SideNav） */
  sidebar: ReactNode
  /** メイン領域 */
  children: ReactNode
  /** 右ペイン（履歴など・任意） */
  aside?: ReactNode
  /** オーバーレイ時の背景（スクリム）クリックで右ペインを閉じる（任意） */
  onCloseAside?: () => void
}

/** トップバー＋サイドバー＋メイン（＋任意の右ペイン）の共通レイアウト。 */
export function AppShell({
  focusMode = false,
  focusControls,
  onBrandClick,
  workTitle,
  episodeTitle,
  saveStatus,
  onNarration,
  onNarrationMenuItem,
  onExport,
  onPullMcpUpdate,
  onImportBody,
  onUndoBodyImport,
  exportDisabled,
  onPublish,
  onToggleHistory,
  historyOpen,
  sidebar,
  children,
  aside,
  onCloseAside,
}: AppShellProps) {
  // 狭幅（lg 未満）でサイドバーをドロワーにするための開閉。ルート遷移では Root が
  // 別コンポーネントを返して AppShell ごと unmount されるため、閉じ直しは state 初期化で足りる。
  const [navOpen, setNavOpen] = useState(false)
  return (
    <div
      className={cn(
        'flex h-dvh flex-col bg-background text-foreground',
        focusMode && 'writing-focus-shell',
      )}
    >
      <div hidden={focusMode} className="shrink-0">
        <TopAppBar
          onBrandClick={onBrandClick}
          workTitle={workTitle}
          episodeTitle={episodeTitle}
          saveStatus={saveStatus}
          onNarration={onNarration}
          onNarrationMenuItem={onNarrationMenuItem}
          onExport={onExport}
          onPullMcpUpdate={onPullMcpUpdate}
          onImportBody={onImportBody}
          onUndoBodyImport={onUndoBodyImport}
          exportDisabled={exportDisabled}
          onPublish={onPublish}
          onToggleHistory={onToggleHistory}
          historyOpen={historyOpen}
          onToggleNav={() => setNavOpen((v) => !v)}
          navOpen={navOpen}
          hideNotifications={focusMode}
        />
      </div>
      {focusMode ? focusControls : null}
      <div className="relative flex min-h-0 flex-1">
        {/* 左サイドバー。lg 以上は行内の列、lg 未満は 248px を本文から奪わないようドロワー表示。 */}
        {navOpen && !focusMode ? (
          <button
            type="button"
            aria-label="メニューを閉じる"
            onClick={() => setNavOpen(false)}
            className="absolute inset-0 z-30 bg-black/30 lg:hidden"
          />
        ) : null}
        {/* 閉状態は hidden（display:none）にする。transform で退避しないのは、
            translate が position:fixed の包含ブロックを作り、内部の固定要素の位置を壊すため。 */}
        {/* biome-ignore lint/a11y/noStaticElementInteractions: この div 自体は操作対象ではなく、内部の button/a のクリックを拾うだけの委譲 */}
        {/* biome-ignore lint/a11y/useKeyWithClickEvents: 委譲先が button/a なのでキーボードの Enter/Space でも click が発火・bubbling する。キーハンドラを足すと二重発火になる */}
        <div
          className={cn(
            'absolute inset-y-0 left-0 z-40 flex shrink-0 shadow-2xl lg:static lg:z-auto lg:shadow-none',
            !navOpen && 'max-lg:hidden',
            focusMode && 'hidden!',
          )}
          // ナビ内の操作＝行き先が決まったとみなして閉じる。同一 AppShell 内の画面切替
          // （activeScreen）は unmount されないため、SideNav 側に prop を足さずここで拾う。
          onClick={(e) => {
            const action = (e.target as HTMLElement).closest('button, a')
            if (action && !action.hasAttribute('data-keep-nav-open')) setNavOpen(false)
          }}
        >
          {sidebar}
        </div>
        <main className="flex min-h-0 min-w-0 flex-1">{children}</main>
        {/* 右ペイン（履歴）。xl 以上は行内の列、xl 未満（対応下限〜）は本文を狭めないようオーバーレイ表示。 */}
        {aside ? (
          <>
            {onCloseAside && !focusMode ? (
              <button
                type="button"
                aria-label="履歴ドロワーを閉じる"
                onClick={onCloseAside}
                className="absolute inset-0 z-30 bg-black/30 xl:hidden"
              />
            ) : null}
            <div
              className={cn(
                'absolute inset-y-0 right-0 z-40 flex shrink-0 shadow-2xl xl:static xl:z-auto xl:shadow-none',
                focusMode && 'hidden!',
              )}
            >
              {aside}
            </div>
          </>
        ) : null}
      </div>
    </div>
  )
}
