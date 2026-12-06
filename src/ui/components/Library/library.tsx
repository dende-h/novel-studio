import {
  Bot,
  CloudUpload,
  Database,
  Download,
  FileText,
  LayoutGrid,
  List,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Undo2,
  Upload,
} from 'lucide-react'
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { localDateKey, summarize } from '@/core/activity'
import { type GroveWorkListItem, planGroveListSync } from '@/core/grove'
import { decideBackupNudge, type NudgeDecision } from '@/core/nudge/backup-nudge'
import type { WorkFormat } from '@/core/schema'
import type { ActivityRepository } from '@/core/storage/activityRepository'
import type { WorkSummary } from '@/core/storage/workRepository'
import { cn } from '@/lib/utils'
import { fetchGroveWork, fetchGroveWorks } from '@/ui/_api/grove'
import { isPublishAvailable, PLATFORM_ORIGIN } from '@/ui/_api/publish'
import { triggerDownload } from '@/ui/_utils/download'
import type { LocalBackupService } from '@/ui/backup/backup-service'
import { AppShell } from '@/ui/components/AppShell/app-shell'
import { BackupDialog } from '@/ui/components/BackupDialog/backup-dialog'
import { BackupNudgeDialog } from '@/ui/components/BackupNudgeDialog/backup-nudge-dialog'
import { ConfirmDialog } from '@/ui/components/ConfirmDialog/confirm-dialog'
import { SaveStateIndicator } from '@/ui/components/SaveStateIndicator/save-state-indicator'
import { SideNav } from '@/ui/components/SideNav/side-nav'
import { TitlePromptDialog } from '@/ui/components/TitlePromptDialog/title-prompt-dialog'
import { useToast } from '@/ui/components/Toast/toast'
import { TrashDialog } from '@/ui/components/TrashDialog/trash-dialog'
import { Button } from '@/ui/components/ui/button'
import { WorkMetaDialog } from '@/ui/components/WorkMetaDialog/work-meta-dialog'
import { markLocalBackup, readBackupMarks } from '@/ui/hooks/use-backup-marks'
import { acknowledgeNudge, readNudgeAck } from '@/ui/hooks/use-backup-nudge'
import { useEditorStore } from '@/ui/hooks/use-editor-store'
import { useOpenProfile } from '@/ui/hooks/use-pen-name'
import { TRASH_TTL_MS } from '@/ui/store/createDefaultStore'
import type { EditorStore } from '@/ui/store/editorStore'
import { ProjectCard } from './project-card'
import { ProjectRow } from './project-row'

/** カード／リストの表示切替を localStorage に記憶するキー。 */
const VIEW_STORAGE_KEY = 'library-view'
const SORT_STORAGE_KEY = 'library-sort'
type LibraryView = 'card' | 'list'
type LibraryFilter = 'all' | 'novel' | 'script' | 'public'
type LibrarySort = 'updated' | 'title' | 'chars'

const FILTER_OPTIONS: { key: LibraryFilter; label: string }[] = [
  { key: 'all', label: 'すべて' },
  { key: 'novel', label: '小説' },
  { key: 'script', label: '脚本' },
  { key: 'public', label: '公開中' },
]

interface LibraryProps {
  store: EditorStore
  /** エディタ（/write）へ遷移 */
  onEnterEditor: () => void
  onEnterExport?: (workId?: string) => void
  /** 取り込みページ（/import）へ遷移。原稿の取り込み・バックアップ復元を一本化する。 */
  onEnterImport?: (options?: { tab?: 'manuscript' | 'backup'; format?: WorkFormat }) => void
  /** 公開ページ（/publish）へ遷移。投稿はダイアログでなく一枚のページで扱う。 */
  onEnterPublish: () => void
  /** クラウドバックアップ管理を開く（会員のみ・未指定なら非表示）。 */
  onOpenCloudBackup?: () => void
  /** AI の変更取り込みを開く（会員のみ・未指定なら非表示）。 */
  onOpenAiPull?: () => void
  /** AI が書いた未取り込みの変更があるか（データ管理ボタンと項目に印を出す）。 */
  aiEditPending?: boolean
  /** AI・MCP 接続の管理を開く（会員のみ・未指定なら非表示）。 */
  onOpenMcp?: () => void
  /** 「同期で退避した版」の一覧を開く（会員のみ・未指定なら非表示）。 */
  onOpenSyncLost?: () => void
  /** 退避されている版の件数（0 なら項目に件数を出さない）。 */
  syncLostCount?: number
  /** 執筆活動（草・ストリーク）ページを開く。 */
  onOpenActivity?: () => void
  /** ネタ帳ページを開く。 */
  onOpenIdeas?: () => void
  /**
   * 掲示板ページを開く。渡されたときだけサイドバーに行が出る。
   * ここだけ onOpen* ではなく onNavigateBoard なのは、掲示板の導線を持つ5画面で
   * props 名を揃え、SideNav へそのまま素通しできるようにするため。
   */
  onNavigateBoard?: () => void
  /** 設定ページを開く。 */
  onOpenSettings?: () => void
  /** ヘルプページを開く。 */
  onOpenHelp?: () => void
  /** ローカル（ファイル）バックアップ：全状態の書き出し／全置換復元（課金非依存）。 */
  localBackup: LocalBackupService
  /** クラウド会員か（案内モーダルは無料の人だけに出す）。 */
  isMember: boolean
  /** 初回説明（タスク2）を見終えたか。終える前は案内モーダルを出さない（順番を守る）。 */
  onboarded: boolean
  /** 執筆日数の集計に使う（案内モーダルの節目判定）。 */
  activityRepo: ActivityRepository
  /** 案内モーダルの「クラウドバックアップを利用する場合はこちら」導線（無料の人向け・未指定なら非表示）。 */
  onOpenCloudPlan?: () => void
  /** 見出しの下に出す案内（解約後の復元猶予など）。無ければ何も出さない。 */
  notice?: React.ReactNode
  /** Clerk にサインイン済みか（コトノハ-grove- との自動同期・一覧取り込みに使う）。 */
  isSignedIn?: boolean
  /** Clerk セッション JWT を取得する関数（コトノハ-grove- 同期用）。 */
  getToken?: () => Promise<string | null>
  /** 一時通知（トースト）を表示するコールバック。未指定時は useToast() を使う。 */
  onNotify?: (message: string) => void
}

/** データ管理メニューの 1 項目。 */
function DataMenuItem({
  icon,
  label,
  onClick,
  disabled,
  badge,
}: {
  icon: React.ReactNode
  label: string
  onClick: () => void
  disabled?: boolean
  /** 右端の小さな印（「AIの変更が届いています」等の未処理サイン）。 */
  badge?: string
}) {
  return (
    <button
      type="button"
      role="menuitem"
      onClick={onClick}
      disabled={disabled}
      className="flex items-center gap-2.5 rounded-md px-3 py-2 text-left text-[13px] text-on-surface transition-colors hover:bg-surface-container-low disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent"
    >
      {icon}
      <span className="flex-1">{label}</span>
      {badge ? (
        <span className="rounded-full bg-secondary-container px-1.5 py-0.5 font-medium text-[10px] text-on-secondary-container">
          {badge}
        </span>
      ) : null}
    </button>
  )
}

/** 入口＝マイライブラリ（作品グリッド）。 */
export function Library({
  store,
  onEnterEditor,
  onEnterExport,
  onEnterImport,
  onEnterPublish,
  onOpenCloudBackup,
  onOpenAiPull,
  aiEditPending,
  onOpenMcp,
  onOpenSyncLost,
  syncLostCount = 0,
  onOpenActivity,
  onOpenIdeas,
  onNavigateBoard,
  onOpenSettings,
  onOpenHelp,
  localBackup,
  isMember,
  onboarded,
  activityRepo,
  onOpenCloudPlan,
  notice,
  isSignedIn = false,
  getToken,
  onNotify,
}: LibraryProps) {
  const state = useEditorStore(store)
  // プロフィールの編集はアプリに 1 つ（Root が持つ）。ここは開く口を叩くだけ。
  const openProfile = useOpenProfile()
  const { show } = useToast()
  const [newOpen, setNewOpen] = useState(false)
  const [newFormat, setNewFormat] = useState<WorkFormat>('novel')
  const openNewWork = () => {
    setNewFormat('novel')
    setNewOpen(true)
  }
  const [backupOpen, setBackupOpen] = useState(false)
  const [trashOpen, setTrashOpen] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState<WorkSummary | null>(null)
  const [metaTarget, setMetaTarget] = useState<WorkSummary | null>(null)
  const [view, setView] = useState<LibraryView>(() => {
    try {
      return localStorage.getItem(VIEW_STORAGE_KEY) === 'list' ? 'list' : 'card'
    } catch {
      return 'card'
    }
  })
  // 作品名の絞り込み（タイトル部分一致・大文字小文字無視）。
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<LibraryFilter>('all')
  const [sort, setSort] = useState<LibrarySort>(() => {
    try {
      const saved = localStorage.getItem(SORT_STORAGE_KEY)
      return saved === 'title' || saved === 'chars' ? saved : 'updated'
    } catch {
      return 'updated'
    }
  })
  const [dataMenuOpen, setDataMenuOpen] = useState(false)
  const dataMenuId = useId()
  const now = Date.now()
  const notify = onNotify ?? show

  // コトノハ-grove- 双方向同期（契約 v9）：ログイン済みかつ公開先構成済みのときのみ有効。
  const groveSyncEnabled = Boolean(isPublishAvailable && isSignedIn && getToken)
  const [groveSyncing, setGroveSyncing] = useState(false)
  const [groveUpdates, setGroveUpdates] = useState<Record<string, GroveWorkListItem>>({})
  const [pullingWorkId, setPullingWorkId] = useState<string | null>(null)
  const groveSyncInFlightRef = useRef(false)
  const mountedRef = useRef(true)
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const syncWithGrove = useCallback(
    async (manual: boolean) => {
      if (!groveSyncEnabled || !getToken || groveSyncInFlightRef.current) return
      groveSyncInFlightRef.current = true
      if (mountedRef.current) setGroveSyncing(true)
      try {
        const listRes = await fetchGroveWorks(getToken)
        if (!listRes.ok) {
          if (manual) notify(listRes.message)
          return
        }
        const [localWorks, trashedIds] = await Promise.all([
          store.getAllWorks(),
          store.getTrashedWorkIds(),
        ])
        const plan = planGroveListSync(listRes.works, localWorks, trashedIds)
        let importedCount = 0
        for (const item of plan.toAutoImport) {
          const pulled = await fetchGroveWork(getToken, item.workId)
          if (pulled.ok) {
            await store.applyGrovePull(pulled.data, { platformOrigin: PLATFORM_ORIGIN })
            importedCount++
          }
        }
        if (!mountedRef.current) return
        setGroveUpdates(plan.remoteUpdates)
        const updateCount = Object.keys(plan.remoteUpdates).length
        if (manual) {
          if (importedCount > 0 && updateCount > 0) {
            notify(
              `コトノハ-grove- から${importedCount}件を取り込みました（更新あり${updateCount}件）`,
            )
          } else if (importedCount > 0) {
            notify(`コトノハ-grove- から${importedCount}件を取り込みました`)
          } else if (updateCount > 0) {
            notify(`コトノハ-grove- に新しい変更が${updateCount}件あります`)
          } else {
            notify('コトノハ-grove- と最新の状態です')
          }
        } else if (importedCount > 0) {
          notify(`コトノハ-grove- から${importedCount}件を取り込みました`)
        }
      } finally {
        groveSyncInFlightRef.current = false
        if (mountedRef.current) setGroveSyncing(false)
      }
    },
    [groveSyncEnabled, getToken, store, notify],
  )

  // ログイン済みの状態でライブラリを開いたときに一度だけ grove 一覧を確認する。
  const autoSyncedRef = useRef(false)
  useEffect(() => {
    if (!groveSyncEnabled) {
      autoSyncedRef.current = false
      setGroveUpdates({})
      return
    }
    if (autoSyncedRef.current) return
    autoSyncedRef.current = true
    void syncWithGrove(false)
  }, [groveSyncEnabled, syncWithGrove])

  const handlePullFromGrove = async (summary: WorkSummary) => {
    const targetGroveId = groveUpdates[summary.id]?.workId ?? summary.groveWorkId
    if (!getToken || !targetGroveId || pullingWorkId !== null) return
    setPullingWorkId(summary.id)
    try {
      const pulled = await fetchGroveWork(getToken, targetGroveId)
      if (!pulled.ok) {
        notify(pulled.message)
        return
      }
      await store.applyGrovePull(pulled.data, { platformOrigin: PLATFORM_ORIGIN })
      if (!mountedRef.current) return
      setGroveUpdates((prev) => {
        const next = { ...prev }
        delete next[summary.id]
        return next
      })
      notify('コトノハ-grove- から取り込みました')
    } finally {
      if (mountedRef.current) setPullingWorkId(null)
    }
  }

  const visibleWorks = useMemo(() => {
    const q = query.trim().toLowerCase()
    const filtered = state.workList.filter((w) => {
      if (q !== '' && !w.title.toLowerCase().includes(q)) return false
      if (filter === 'novel') return w.format !== 'script'
      if (filter === 'script') return w.format === 'script'
      if (filter === 'public') return w.platform?.visibility === 'public'
      return true
    })
    if (sort === 'title') {
      return [...filtered].sort((a, b) => a.title.localeCompare(b.title, 'ja'))
    }
    if (sort === 'chars') {
      return [...filtered].sort((a, b) => b.charCount - a.charCount)
    }
    return filtered
  }, [state.workList, query, filter, sort])

  const totalChars = useMemo(
    () => state.workList.reduce((n, w) => n + w.charCount, 0),
    [state.workList],
  )

  // バックアップ案内（タスク4）：マイライブラリを開き、データが揃った“そのとき”に一度だけ判定する。
  // 会員には出さない。初回説明（タスク2）を終える前も出さない（順番を守る）。
  const [nudge, setNudge] = useState<Extract<NudgeDecision, { show: true }> | null>(null)
  const nudgeShownRef = useRef(false)
  useEffect(() => {
    if (nudgeShownRef.current || !onboarded || isMember) return
    let cancelled = false
    void (async () => {
      const days = await activityRepo.list()
      if (cancelled || nudgeShownRef.current) return
      const activeDays = summarize(days, localDateKey(Date.now())).activeDays
      const decision = decideBackupNudge({
        totalChars,
        activeDays,
        marks: readBackupMarks(),
        ack: readNudgeAck(),
        now: Date.now(),
      })
      if (!cancelled && decision.show) {
        nudgeShownRef.current = true // 1 マウントにつき一度だけ開く
        setNudge(decision)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [onboarded, isMember, activityRepo, totalChars])

  // 解散（実行・×・背景クリック）：現在レベルを承認済みに繰り上げ、30 日のクールダウンを開始する。
  const dismissNudge = () => {
    if (nudge) acknowledgeNudge(nudge.charLevel, nudge.dayLevel, Date.now())
    setNudge(null)
  }

  const changeView = (next: LibraryView) => {
    setView(next)
    try {
      localStorage.setItem(VIEW_STORAGE_KEY, next)
    } catch {
      // localStorage 不可（プライベートモード等）でも表示切替自体は機能させる
    }
  }

  const changeSort = (next: LibrarySort) => {
    setSort(next)
    try {
      localStorage.setItem(SORT_STORAGE_KEY, next)
    } catch {
      // localStorage 不可でも並び替え自体は機能させる
    }
  }

  const handleWrite = async (id: string) => {
    await store.openWork(id)
    onEnterEditor()
  }
  const handlePublish = async (id: string) => {
    await store.openWork(id)
    onEnterPublish()
  }
  // 作成しても自動では遷移しない（一覧の先頭に出る）。執筆は「執筆」ボタンから。
  const handleCreate = (title: string) => void store.createWork(title, newFormat)

  // カード／リストで共有する作品ごとのハンドラ束。
  const itemProps = (w: WorkSummary) => {
    const hasGroveUpdate = Boolean(groveUpdates[w.id])
    const canPull = groveSyncEnabled && (hasGroveUpdate || Boolean(w.groveWorkId))
    return {
      summary: w,
      now,
      onWrite: () => void handleWrite(w.id),
      onExport: onEnterExport ? () => onEnterExport(w.id) : undefined,
      onEditMeta: () => setMetaTarget(w),
      onDelete: () => setDeleteTarget(w),
      // 投稿先が未設定（VITE_PLATFORM_ORIGIN なし）のビルドでは投稿の導線ごと出さない。
      onPublish: isPublishAvailable ? () => void handlePublish(w.id) : undefined,
      hasGroveUpdate,
      pullingFromGrove: pullingWorkId === w.id,
      onPullFromGrove: canPull ? () => void handlePullFromGrove(w) : undefined,
    }
  }

  return (
    <AppShell
      sidebar={
        <SideNav
          active="collection"
          onNavigateImport={onEnterImport ? () => onEnterImport() : undefined}
          onNavigateExport={onEnterExport ? () => onEnterExport() : undefined}
          showNotationConverter
          onNavigateCollection={() => {}}
          onNavigateActivity={onOpenActivity}
          onNavigateIdeas={onOpenIdeas}
          onNavigateBoard={onNavigateBoard}
          onNavigateTrash={state.trashList.length > 0 ? () => setTrashOpen(true) : undefined}
          onNavigateSettings={onOpenSettings}
          onNavigateHelp={onOpenHelp}
          cta={{ label: '新しい作品', onClick: openNewWork }}
          profile={state.profile}
          onEditProfile={openProfile}
        />
      }
    >
      <div className="min-h-0 flex-1 overflow-y-auto px-8 py-9 md:px-10">
        <div className="mx-auto max-w-[1120px] pb-16">
          <header className="mb-8 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
              <div>
                <h1 className="font-semibold font-serif text-[26px] text-on-surface">
                  マイライブラリ
                </h1>
                <p className="mt-1 text-[13px] text-on-surface-variant">執筆中の原稿と下書き</p>
              </div>
              <div className="ml-auto">
                {/* 保存状態インジケータ（全データがスコープ）。ツールバーの上・右寄せで小さく常設。 */}
                <SaveStateIndicator
                  lastUpdatedAt={
                    state.workList.reduce(
                      (m, w) => (w.updatedAt && w.updatedAt > m ? w.updatedAt : m),
                      0,
                    ) || null
                  }
                  onOpenFileBackup={() => setBackupOpen(true)}
                  onOpenCloudBackup={onOpenCloudBackup}
                />
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
              <div className="flex min-w-0 flex-[1_1_18rem] flex-wrap items-center gap-2">
                {state.workList.length > 0 && (
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      aria-label="カード表示"
                      aria-pressed={view === 'card'}
                      onClick={() => changeView('card')}
                      className={cn(
                        'flex h-[26px] items-center gap-1 rounded-md px-2.5 font-sans text-xs transition-colors',
                        view === 'card'
                          ? 'bg-primary text-white'
                          : 'text-on-surface-variant hover:bg-surface-container-high',
                      )}
                    >
                      <LayoutGrid className="size-3.5" />
                      カード
                    </button>
                    <button
                      type="button"
                      aria-label="リスト表示"
                      aria-pressed={view === 'list'}
                      onClick={() => changeView('list')}
                      className={cn(
                        'flex h-[26px] items-center gap-1 rounded-md px-2.5 font-sans text-xs transition-colors',
                        view === 'list'
                          ? 'bg-primary text-white'
                          : 'text-on-surface-variant hover:bg-surface-container-high',
                      )}
                    >
                      <List className="size-3.5" />
                      リスト
                    </button>
                  </div>
                )}
                {/* 作品名で検索（タイトル部分一致） */}
                <div className="relative min-w-32 max-w-[200px] flex-1">
                  <Search className="-translate-y-1/2 absolute top-1/2 left-2.5 size-3.5 text-on-surface-variant/60" />
                  <input
                    type="search"
                    aria-label="作品名で検索"
                    placeholder="作品名で検索"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    className="h-[34px] w-full rounded-md border border-outline-variant/40 bg-surface-container-lowest pr-3 pl-8 font-sans text-base text-on-surface outline-none transition-colors placeholder:text-on-surface-variant/50 focus:border-primary md:text-[13px]"
                  />
                </div>
                {state.workList.length > 0 && (
                  <>
                    <fieldset
                      aria-label="作品の絞り込み"
                      className="m-0 inline-flex shrink-0 items-center gap-0.5 rounded-md border border-outline-variant/30 bg-surface-container-low p-0.5"
                    >
                      {FILTER_OPTIONS.map(({ key, label }) => (
                        <button
                          key={key}
                          type="button"
                          aria-pressed={filter === key}
                          onClick={() => setFilter(key)}
                          className={cn(
                            'rounded px-2.5 py-1 font-sans text-xs transition-colors',
                            filter === key
                              ? 'bg-primary font-medium text-white'
                              : 'text-on-surface-variant hover:text-on-surface',
                          )}
                        >
                          {label}
                        </button>
                      ))}
                    </fieldset>
                    <select
                      aria-label="作品の並び替え"
                      value={sort}
                      onChange={(e) => changeSort(e.target.value as LibrarySort)}
                      className="h-[34px] shrink-0 rounded-md border border-outline-variant/40 bg-surface-container-lowest px-2.5 font-sans text-base text-on-surface outline-none transition-colors focus:border-primary md:text-xs"
                    >
                      <option value="updated">更新が新しい順</option>
                      <option value="title">タイトル順</option>
                      <option value="chars">文字数が多い順</option>
                    </select>
                  </>
                )}
              </div>
              <div className="ml-auto flex max-w-full flex-wrap items-center justify-end gap-2">
                {groveSyncEnabled ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={groveSyncing}
                    onClick={() => void syncWithGrove(true)}
                    className="gap-1.5"
                  >
                    <RefreshCw
                      className={cn('size-3.5', groveSyncing && 'animate-spin')}
                      aria-hidden
                    />
                    コトノハ-grove- と同期
                  </Button>
                ) : null}
                {onEnterImport ? (
                  <Button variant="outline" size="sm" onClick={() => onEnterImport()}>
                    <Upload className="size-4" aria-hidden />
                    原稿を取り込む
                  </Button>
                ) : null}
                {/* データ管理（バックアップ・取り込み・クラウド・AI 接続をまとめる） */}
                <div className="relative">
                  <Button
                    variant="outline"
                    size="sm"
                    aria-haspopup="menu"
                    aria-description={aiEditPending ? 'MCPの未取り込みの更新があります' : undefined}
                    aria-expanded={dataMenuOpen}
                    aria-controls={dataMenuOpen ? dataMenuId : undefined}
                    onClick={() => setDataMenuOpen((v) => !v)}
                    className="gap-2"
                  >
                    <Database className="size-4" />
                    データ管理
                    {aiEditPending ? (
                      // 点は装飾（読み上げはメニュー内の「未取り込み」バッジが担う）。
                      <span aria-hidden className="size-1.5 rounded-full bg-destructive" />
                    ) : null}
                  </Button>
                  {dataMenuOpen ? (
                    <>
                      <button
                        type="button"
                        aria-label="メニューを閉じる"
                        tabIndex={-1}
                        onClick={() => setDataMenuOpen(false)}
                        className="fixed inset-0 z-40 cursor-default"
                      />
                      <div
                        role="menu"
                        id={dataMenuId}
                        className="absolute right-0 top-10 z-50 flex w-[236px] flex-col rounded-lg border border-outline-variant/30 bg-surface-container-lowest p-1.5 font-sans shadow-lg"
                      >
                        <div className="px-3 py-1 font-medium text-[11px] text-on-surface-variant/70">
                          バックアップ
                        </div>
                        <DataMenuItem
                          icon={<Download className="size-[15px]" />}
                          label="バックアップを書き出し"
                          disabled={state.workList.length === 0}
                          onClick={() => {
                            setDataMenuOpen(false)
                            setBackupOpen(true)
                          }}
                        />
                        {onEnterImport ? (
                          <DataMenuItem
                            icon={<Upload className="size-[15px]" />}
                            label="バックアップを取り込み"
                            onClick={() => {
                              setDataMenuOpen(false)
                              onEnterImport({ tab: 'backup' })
                            }}
                          />
                        ) : null}
                        {onOpenCloudBackup ? (
                          <DataMenuItem
                            icon={<CloudUpload className="size-[15px]" />}
                            label="クラウドバックアップ"
                            onClick={() => {
                              setDataMenuOpen(false)
                              onOpenCloudBackup()
                            }}
                          />
                        ) : null}
                        {onOpenAiPull || onOpenMcp || onOpenSyncLost ? (
                          <>
                            <div className="my-1 border-outline-variant/30 border-t" />
                            <div className="px-3 py-1 font-medium text-[11px] text-on-surface-variant/70">
                              外部連携・同期
                            </div>
                          </>
                        ) : null}
                        {onOpenAiPull ? (
                          <DataMenuItem
                            icon={<Sparkles className="size-[15px]" />}
                            label="AIの変更を取り込む"
                            badge={aiEditPending ? '未取り込み' : undefined}
                            onClick={() => {
                              setDataMenuOpen(false)
                              onOpenAiPull()
                            }}
                          />
                        ) : null}
                        {onOpenMcp ? (
                          <DataMenuItem
                            icon={<Bot className="size-[15px]" />}
                            label="AI に接続（MCP）"
                            onClick={() => {
                              setDataMenuOpen(false)
                              onOpenMcp()
                            }}
                          />
                        ) : null}
                        {/* 同期が採用しなかった版の置き場所。競合のたびに通知を出す代わりに、
                            「どこに退避したのか」をいつでも辿れる入口をここに常設する。 */}
                        {onOpenSyncLost ? (
                          <DataMenuItem
                            icon={<Undo2 className="size-[15px]" />}
                            label="同期で退避した版"
                            badge={syncLostCount > 0 ? String(syncLostCount) : undefined}
                            onClick={() => {
                              setDataMenuOpen(false)
                              onOpenSyncLost()
                            }}
                          />
                        ) : null}
                      </div>
                    </>
                  ) : null}
                </div>
              </div>
            </div>
          </header>

          {notice}

          {query.trim() !== '' && visibleWorks.length === 0 ? (
            <p className="py-16 text-center text-[13px] text-on-surface-variant">
              「{query.trim()}」に一致する作品がありません。
            </p>
          ) : filter !== 'all' && visibleWorks.length === 0 ? (
            <div className="space-y-3 py-16 text-center">
              <p className="text-[13px] text-on-surface-variant">
                条件に一致する作品がありません。
              </p>
              <Button type="button" variant="outline" size="sm" onClick={() => setFilter('all')}>
                絞り込みを解除
              </Button>
            </div>
          ) : view === 'card' ? (
            <div className="grid grid-cols-[repeat(auto-fill,minmax(176px,1fr))] gap-5">
              {visibleWorks.map((w) => (
                <ProjectCard key={w.id} {...itemProps(w)} />
              ))}

              {/* 新規プロジェクト（カード） */}
              <button
                type="button"
                onClick={openNewWork}
                className="flex min-h-[300px] flex-col items-center justify-center gap-2.5 rounded-lg border-[1.5px] border-outline-variant/50 border-dashed font-sans text-on-surface-variant transition-colors hover:border-primary hover:bg-accent hover:text-primary"
              >
                <Plus className="size-[22px]" />
                <span className="font-medium text-[13px]">新規プロジェクト</span>
                <span className="text-[11px] text-on-surface-variant/60">白紙から始める</span>
              </button>
            </div>
          ) : (
            <div className="overflow-visible rounded-lg border border-outline-variant/30 bg-surface-container-lowest">
              {visibleWorks.map((w) => (
                <ProjectRow key={w.id} {...itemProps(w)} />
              ))}

              {/* 新規プロジェクト（行） */}
              <button
                type="button"
                onClick={openNewWork}
                className="flex w-full items-center justify-center gap-2 py-3.5 font-sans text-[13px] text-on-surface-variant transition-colors hover:bg-accent hover:text-primary"
              >
                <Plus className="size-[15px]" />
                新規プロジェクト
              </button>
            </div>
          )}
        </div>
      </div>

      <TitlePromptDialog
        open={newOpen}
        onOpenChange={setNewOpen}
        title="新しいプロジェクト"
        description="作品のタイトルと形式を選びます。あとから変更できます。"
        label="作品タイトル"
        placeholder="無題の作品"
        defaultValue="無題の作品"
        submitLabel="作成"
        onSubmit={(title) => handleCreate(title)}
      >
        <fieldset className="space-y-2">
          <legend className="font-medium text-sm">形式</legend>
          <div className="flex gap-6">
            {(['novel', 'script'] as const).map((format) => (
              <label key={format} className="flex items-center gap-2 text-sm">
                <input
                  type="radio"
                  name="new-work-format"
                  value={format}
                  checked={newFormat === format}
                  onChange={() => setNewFormat(format)}
                />
                {format === 'novel' ? '小説' : '脚本'}
              </label>
            ))}
          </div>
        </fieldset>
        {/* 書きためた原稿は取り込みページへ渡す */}
        {onEnterImport ? (
          <div className="flex flex-wrap items-center justify-between gap-3 border-outline-variant/30 border-t pt-4">
            <p className="text-on-surface-variant text-xs">
              書きためた原稿があるときは、.txt や貼り付けた本文から作れます。
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setNewOpen(false)
                onEnterImport({ format: newFormat })
              }}
            >
              <FileText className="size-4" />
              テキストから作る
            </Button>
          </div>
        ) : null}
      </TitlePromptDialog>
      <BackupDialog
        open={backupOpen}
        onOpenChange={setBackupOpen}
        workCount={state.workList.length}
        onExport={async () => {
          if (localBackup.exportFile) {
            const file = await localBackup.exportFile()
            triggerDownload({
              filename:
                'kotonoha-backup-' + new Date().toISOString().slice(0, 10) + '.' + file.extension,
              mime: file.mime,
              data: file.data,
            })
          } else {
            const json = await localBackup.exportPlaintext()
            triggerDownload({
              filename: 'kotonoha-backup.json',
              mime: 'application/json',
              data: json,
            })
          }
          // 保存状態インジケータ・執筆量案内が参照する「最後の書き出し日時＋そのときの総文字数」を記録。
          markLocalBackup(
            Date.now(),
            state.workList.reduce((n, w) => n + w.charCount, 0),
          )
        }}
      />
      <WorkMetaDialog
        open={metaTarget !== null}
        onOpenChange={(o) => {
          if (!o) setMetaTarget(null)
        }}
        initial={{
          title: metaTarget?.title,
          author: metaTarget?.author,
          description: metaTarget?.description,
          synopsis: metaTarget?.synopsis,
          // 表紙を初期値に含めないと、保存時に '' 扱いとなり既存表紙が消えてしまう。
          coverImage: metaTarget?.coverImage,
          format: metaTarget?.format,
        }}
        onSubmit={(values) => {
          if (metaTarget) void store.updateWorkMeta(metaTarget.id, values)
        }}
      />
      <ConfirmDialog
        open={deleteTarget !== null}
        onOpenChange={(o) => {
          if (!o) setDeleteTarget(null)
        }}
        title="作品をゴミ箱へ移動しますか？"
        description={
          deleteTarget
            ? `「${deleteTarget.title}」をゴミ箱へ移動します。30日後に自動的に削除されますが、それまでは元に戻せます。`
            : undefined
        }
        confirmLabel="ゴミ箱へ移動"
        destructive={false}
        onConfirm={() => {
          if (deleteTarget) void store.trashWork(deleteTarget.id)
        }}
      />
      <TrashDialog
        open={trashOpen}
        onOpenChange={setTrashOpen}
        trash={state.trashList}
        now={now}
        ttlMs={TRASH_TTL_MS}
        onRestore={(id) => void store.restoreWork(id)}
        onPurge={(id) => void store.purgeWork(id)}
        onEmpty={() => void store.emptyTrash()}
      />
      {/* バックアップ案内（タスク4）。無料の人にだけ、節目のときだけ。執筆画面には出さない。 */}
      {nudge && (
        <BackupNudgeDialog
          open
          headline={nudge.headline}
          body={nudge.body}
          onClose={dismissNudge}
          onFileBackup={() => setBackupOpen(true)}
          onCloud={onOpenCloudPlan}
        />
      )}
    </AppShell>
  )
}
