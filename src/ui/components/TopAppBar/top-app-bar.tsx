import {
  CloudOff,
  CloudUpload,
  CreditCard,
  Download,
  Ellipsis,
  Headphones,
  History,
  LoaderCircle,
  Menu,
  Sparkles,
  X,
} from 'lucide-react'
import type React from 'react'
import { lazy, Suspense, useId } from 'react'
import { cn } from '@/lib/utils'
import { openBillingPortal } from '@/ui/_api/billing'
import { useAuth } from '@/ui/auth/auth-context'
import { BoardNotificationBell } from '@/ui/components/BoardNotifications/board-notifications'
import { type SaveState, SaveStatus } from '@/ui/components/SaveStatus/save-status'
import { Button } from '@/ui/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/ui/components/ui/dropdown-menu'
import { useLocalFlag } from '@/ui/hooks/use-local-flag'
import { useOpenProfile, usePenName } from '@/ui/hooks/use-pen-name'
import { useSyncStatus } from '@/ui/hooks/use-sync-status'

export type { SaveState } from '@/ui/components/SaveStatus/save-status'

// 会員のアカウント操作（解約／サインアウト）は Clerk の UserButton。@clerk/clerk-react を含むので
// 別チャンク化し、会員描画時だけ lazy import する（ゲストの主バンドルに Clerk を混ぜない）。
const ClerkUserButton = lazy(() => import('@/ui/auth/clerk-user-button'))

interface TopAppBarProps {
  /** ブランド表示。省略時は「コトノハ-leaf-」ロゴを描画する。 */
  brand?: React.ReactNode
  onBrandClick?: () => void
  /** 開いている作品のタイトル（パンくず）。指定時のみブランド横に表示。 */
  workTitle?: string
  /** 執筆中の話タイトル。PC（lg 以上）で作品名の後ろに続けて出す（狭幅はエディタのツールバーが出す）。 */
  episodeTitle?: string
  /** 編集中のみ保存状態を表示 */
  saveStatus?: SaveState
  /** 書き出しダイアログを開く。未指定なら非表示 */
  onNarration?: () => void
  onExport?: () => void
  onPullMcpUpdate?: () => void
  onImportBody?: () => void
  onUndoBodyImport?: () => void
  exportDisabled?: boolean
  /** コトノハ-grove- への投稿ダイアログを開く。未指定なら非表示（投稿先が未設定のビルドなど） */
  onPublish?: () => void
  /** 履歴ドロワーの開閉トグル。未指定なら非表示 */
  onToggleHistory?: () => void
  historyOpen?: boolean
  /** サイドバー（ドロワー）の開閉トグル。狭幅でのみ表示。未指定なら非表示 */
  onToggleNav?: () => void
  navOpen?: boolean
  hideNotifications?: boolean
}

/**
 * ヘッダに出す自分の名前。**ペンネーム**（アカウントのもの）を出す。
 *
 * ここには Clerk のフルネーム／メールが出ていた＝サインアップに入れた本名やメールアドレスが、
 * 名乗るつもりのないまま画面に出ていた。名前はペンネームに一本化してあるので
 *（`src/ui/hooks/use-pen-name.ts`）、それを読む。未設定のときは設定への誘い文句を出す
 *（サイドバーのプロフィール欄と同じ文言）。
 */
function AccountName() {
  const penName = usePenName()
  const openProfile = useOpenProfile()
  return (
    <button
      type="button"
      onClick={openProfile}
      title="ペンネームとアバターを変える"
      className="max-w-[10rem] truncate rounded font-sans text-on-surface-variant text-xs hover:text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
    >
      {penName === '' ? 'ペンネーム未設定' : penName}
    </button>
  )
}

/** アカウント（クラウドバックアップ・認証）。Clerk 構成時（publishable key あり）のみ表示。 */
function AccountControl() {
  const auth = useAuth()
  if (!auth.available) return null
  if (auth.status === 'member') {
    // 「プラン」で Stripe Customer Portal（解約・支払い方法・請求履歴）へ、Clerk UserButton で
    // プロフィール／サインアウトへ。チャンク読み込み中は表示名だけ出してレイアウトの揺れを防ぐ。
    return (
      <div className="flex items-center gap-1.5">
        <Button
          variant="ghost"
          size="sm"
          onClick={() => void openBillingPortal(auth.getToken)}
          className="gap-1.5 text-on-surface-variant hover:text-primary"
          title="プランの管理・解約"
        >
          <CreditCard className="size-4" aria-hidden />
          <span className="hidden sm:inline">プラン</span>
        </Button>
        <AccountName />
        <Suspense fallback={null}>
          <ClerkUserButton />
        </Suspense>
      </div>
    )
  }
  if (auth.status === 'free') {
    // サインイン済み・未課金。書く・公開するはこのまま使える正当な状態なので、
    // 追い出さずに控えめなアップグレード導線とアカウントメニューだけ出す。
    return (
      <div className="flex items-center gap-1.5">
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            window.location.hash = '/plan'
          }}
          className="gap-1.5 text-on-surface-variant hover:text-primary"
          title="クラウド同期・版の履歴（有料）"
        >
          <CloudOff className="size-4" aria-hidden />
          <span className="hidden sm:inline">同期は未設定</span>
        </Button>
        <AccountName />
        <Suspense fallback={null}>
          <ClerkUserButton />
        </Suspense>
      </div>
    )
  }
  if (auth.status === 'guest') {
    // 未サインイン。クリックでサインイン → 公開先への投稿とクラウドバックアップが使えるようになる。
    return (
      <Button
        variant="ghost"
        size="sm"
        onClick={auth.openSignIn}
        // 表示は狭幅で短くするが、読み上げ名は文言を切らずに固定する。
        aria-label="ログインでクラウドバックアップ"
        className="min-w-0 gap-2 text-on-surface-variant hover:text-primary"
      >
        <CloudOff className="size-4 shrink-0" aria-hidden />
        {/* スマホでは全文がロゴに被る幅しかない。効能（バックアップ）はサインイン後の
            導線と設定画面が説明するので、ここは行為だけを出す。 */}
        <span className="max-sm:hidden">ログインでクラウドバックアップ</span>
        <span aria-hidden className="sm:hidden">
          ログイン
        </span>
      </Button>
    )
  }
  // 'loading'：判定中はちらつき防止で何も出さない。
  return null
}

/**
 * 同期の進行表示。走っている間だけ小さく「同期中…」を出し、それ以外は何も出さない。
 *
 * 同期は編集のたび・数秒おきに走るので、結果をトーストで知らせると通知が鳴り続けて
 * 「何か起きているのでは」と不安にさせる。ここは SaveStateIndicator と同じ作法で、
 * 点滅・赤・警告アイコンを使わず、淡々と状態だけを置く。
 */
function SyncIndicator() {
  const { enabled, syncing } = useSyncStatus()
  if (!enabled || !syncing) return null
  return (
    <span
      role="status"
      className="flex items-center gap-1.5 font-sans text-on-surface-variant/80 text-xs"
    >
      <LoaderCircle className="size-3.5 animate-spin" aria-hidden />
      <span className="max-sm:sr-only">同期中…</span>
    </span>
  )
}

function NarrationEntry({ open }: { open: () => void }) {
  const [seen, dismiss] = useLocalFlag('ns-narration-entry-seen')
  const hintId = useId()
  return (
    <div className="relative">
      <Button
        variant="outline"
        size="sm"
        onClick={() => {
          dismiss()
          open()
        }}
        aria-label="朗読制作"
        aria-describedby={seen ? undefined : hintId}
        className="gap-2"
      >
        <Headphones className="size-4" aria-hidden />
        <span className="max-sm:hidden">朗読制作</span>
      </Button>
      {!seen && (
        <div className="pointer-events-none fixed top-14 right-3 z-30 flex w-52 items-start gap-2 rounded-xl border border-outline-variant/50 bg-surface-container-lowest p-3 text-on-surface shadow-lg sm:absolute sm:top-full sm:right-0 sm:mt-2">
          <p id={hintId} className="text-xs leading-relaxed">
            <strong className="block text-sm">原稿から朗読を作る</strong>
            「朗読制作」で声を選び、話ごとにMP3で保存できます。
          </p>
          <button
            type="button"
            aria-label="朗読制作の案内を閉じる"
            className="pointer-events-auto inline-flex size-7 shrink-0 items-center justify-center rounded-full text-on-surface-variant hover:bg-surface-container"
            onClick={dismiss}
          >
            <X size={16} aria-hidden />
          </button>
        </div>
      )}
    </div>
  )
}

/** 全画面共通のトップバー（ブランド・作品パンくず・保存状態・同期・履歴・書き出し・投稿）。 */
export function TopAppBar({
  brand,
  onBrandClick,
  workTitle,
  episodeTitle,
  saveStatus,
  onNarration,
  onExport,
  onPullMcpUpdate,
  onImportBody,
  onUndoBodyImport,
  exportDisabled,
  onPublish,
  onToggleHistory,
  historyOpen,
  onToggleNav,
  navOpen,
  hideNotifications,
}: TopAppBarProps) {
  return (
    <header className="flex h-14 shrink-0 items-center justify-between gap-3 border-outline-variant/30 border-b bg-surface-container-lowest px-3 max-lg:h-12 sm:px-5">
      <div className="flex min-w-0 flex-1 items-center gap-3.5 pl-0 sm:pl-3">
        {/* 狭幅ではサイドバーがドロワーになるので、その開閉口をここに置く。 */}
        {onToggleNav ? (
          <button
            type="button"
            onClick={onToggleNav}
            aria-label="メニュー"
            aria-expanded={navOpen}
            className="-ml-1 flex size-9 shrink-0 items-center justify-center rounded-full text-on-surface-variant transition-colors hover:bg-surface-container-low hover:text-on-surface lg:hidden"
          >
            <Menu className="size-5" aria-hidden />
          </button>
        ) : null}
        <button
          type="button"
          onClick={onBrandClick}
          disabled={!onBrandClick}
          // min-w-0 が無いと、幅が足りないときロゴ画像が親の外へはみ出して右のボタンに重なる
          // （object-contain なので、縮む場合は切れずに小さくなる）。
          className="flex min-w-0 items-center gap-2 transition-opacity hover:opacity-80 disabled:cursor-default disabled:hover:opacity-100"
        >
          {brand ?? (
            <>
              <img
                src="/logo-clean.png"
                alt=""
                aria-hidden
                className="h-8 w-auto min-w-0 object-contain sm:h-10"
              />
              {/* タイトルロゴは濃紺の文字画像。暗背景では消えるのでダーク時のみ反転して明色にする。 */}
              <img
                src="/app_title_text-clean.png"
                alt="コトノハ-leaf-"
                className="h-8 w-auto min-w-0 object-contain sm:h-10 dark:opacity-90 dark:brightness-0 dark:invert"
              />
            </>
          )}
        </button>
        {workTitle ? (
          // 狭幅では作品名を出さない（ドロワー内の作品カードで分かるため、横幅を本文に譲る）。
          // 話タイトルが続くときは 16rem までに抑え、さらに狭ければ作品名も … で省く（重ねない）。
          <span
            className={cn(
              'flex min-w-0 items-center gap-2 text-on-surface-variant text-xs max-sm:hidden',
              episodeTitle && 'max-w-[16rem]',
            )}
          >
            <span aria-hidden="true" className="text-outline-variant">
              ／
            </span>
            <span className="truncate">{workTitle}</span>
          </span>
        ) : null}
        {episodeTitle ? (
          // 話タイトルは残りの幅だけを使い（basis 0）、作品名より先に … で省く。全文は title で読める。
          // 書体と色は作品名にそろえる。
          <span
            title={episodeTitle}
            className="flex min-w-0 flex-1 basis-0 items-center gap-2 text-on-surface-variant text-xs max-lg:hidden"
          >
            <span aria-hidden="true" className="text-outline-variant">
              ／
            </span>
            <span className="truncate">{episodeTitle}</span>
          </span>
        ) : null}
      </div>
      {/* 右側（状態表示とアカウント）は縮めない。左のロゴ側に幅を譲らせる。 */}
      <div className="flex shrink-0 items-center gap-3">
        {saveStatus ? <SaveStatus {...saveStatus} /> : null}
        <SyncIndicator />
        {onPullMcpUpdate && (
          <button
            type="button"
            aria-label="MCPの未取り込みの更新を確認"
            title="MCPの更新を取り込む"
            onClick={onPullMcpUpdate}
            className="relative flex size-8 items-center justify-center rounded-full border border-outline-variant/40 text-on-surface-variant hover:bg-surface-container-low hover:text-on-surface"
          >
            <Sparkles className="size-4" aria-hidden />
            <span
              aria-hidden
              className="absolute top-0 right-0 size-2 rounded-full bg-destructive"
            />
          </button>
        )}
        {onToggleHistory ? (
          <button
            type="button"
            onClick={onToggleHistory}
            aria-label="履歴"
            aria-pressed={historyOpen}
            title="ローカル・セーフティネット（版履歴）"
            className={cn(
              'flex size-8 items-center justify-center rounded-full border border-outline-variant/40 text-on-surface-variant transition-colors hover:bg-surface-container-low hover:text-on-surface',
              historyOpen && 'border-primary/40 bg-primary/10 text-primary',
            )}
          >
            <History className="size-4" aria-hidden />
          </button>
        ) : null}
        {onNarration && <NarrationEntry open={onNarration} />}
        {onImportBody && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="icon-sm" aria-label="話のメニュー">
                <Ellipsis className="size-4" aria-hidden />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={onImportBody}>本文を取り込む</DropdownMenuItem>
              {onUndoBodyImport && (
                <DropdownMenuItem onSelect={onUndoBodyImport}>
                  本文の取り込みを取り消す
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        {onExport ? (
          <Button
            variant="outline"
            size="sm"
            onClick={onExport}
            aria-label="書き出し"
            disabled={exportDisabled}
            className="gap-2"
          >
            <Download className="size-4" aria-hidden />
            <span className="max-sm:hidden">書き出し</span>
          </Button>
        ) : null}
        {onPublish ? (
          <Button
            variant="outline"
            size="sm"
            onClick={onPublish}
            title="コトノハ-grove- へ投稿"
            className="gap-2"
          >
            <CloudUpload className="size-4" aria-hidden />
            <span className="max-sm:hidden">投稿</span>
          </Button>
        ) : null}
        {!hideNotifications && <BoardNotificationBell />}
        <AccountControl />
      </div>
    </header>
  )
}
