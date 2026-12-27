import { BookMarked, Milestone, Plus, Replace } from 'lucide-react'
import {
  type ComponentProps,
  lazy,
  memo,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { localDateKey } from '@/core/activity'
import { findAppearances, resolvedNameSet, resolveRef } from '@/core/glossary'
import { parseEpisodeBody } from '@/core/parser/parseNotation'
import { reconcileBlockIds } from '@/core/parser/reconcileBlockIds'
import { locateFix, openFixes, type ProofreadDecision, undecide } from '@/core/proofread/decisions'
import { EPISODE_TITLE_MAX, type GlossaryEntry } from '@/core/schema'
import { layoutScriptBlocks, paginate } from '@/core/script/layout'
import { countEpisodeChars, countWorkChars } from '@/core/stats'
import type { ActivityRepository } from '@/core/storage/activityRepository'
import type { GameAssetRepository } from '@/core/storage/gameAssetRepository'
import type { IdeaRepository } from '@/core/storage/ideaRepository'
import type { PlotRepository } from '@/core/storage/plotRepository'
import type { StagingRepository } from '@/core/storage/stagingRepository'
import type { StructureRepository } from '@/core/storage/structureRepository'
import { cn } from '@/lib/utils'
import { isPublishAvailable } from '@/ui/_api/publish'
import { AppShell } from '@/ui/components/AppShell/app-shell'
import { ConfirmDialog } from '@/ui/components/ConfirmDialog/confirm-dialog'
import { EditorPane, type EditorPaneHandle } from '@/ui/components/EditorPane/editor-pane'
import { NotationButtons } from '@/ui/components/EditorPane/notation-buttons'
import { ErrorBoundary } from '@/ui/components/ErrorBoundary/error-boundary'
import { FieldHelp } from '@/ui/components/FieldHelp/field-help'
import { FixListButton } from '@/ui/components/FixListButton/fix-list-button'
import {
  formValuesToFieldPatch,
  GlossaryEntryForm,
  type GlossaryFormValues,
} from '@/ui/components/GlossaryEntryForm/glossary-entry-form'
import { GlossaryPeek } from '@/ui/components/GlossaryPeek/glossary-peek'
import { GlossaryView } from '@/ui/components/GlossaryView/glossary-view'
import { HistoryPanel } from '@/ui/components/HistoryPanel/history-panel'
import { LiveDiff } from '@/ui/components/HistoryPanel/live-diff'
import { PlotPeek } from '@/ui/components/PlotPeek/plot-peek'
import { PreviewPane, type PreviewPosition } from '@/ui/components/PreviewPane/preview-pane'
import { usePreviewHtml } from '@/ui/components/PreviewPane/use-preview-html'
import { ResizeHandle } from '@/ui/components/ResizeHandle/resize-handle'
import { SHEET_PRESETS } from '@/ui/components/ScriptSheet/script-sheet'
import { ScriptSheetView } from '@/ui/components/ScriptSheet/script-sheet-view'
import { SideNav } from '@/ui/components/SideNav/side-nav'
import {
  type CurrentDraft,
  EpisodeImportDialog,
} from '@/ui/components/TextImportDialog/episode-import-dialog'
import { TitlePromptDialog } from '@/ui/components/TitlePromptDialog/title-prompt-dialog'
import { useToast } from '@/ui/components/Toast/toast'
import { Button } from '@/ui/components/ui/button'
import { WorkMetaDialog } from '@/ui/components/WorkMetaDialog/work-meta-dialog'
import { WorkSearchPanel } from '@/ui/components/WorkSearchPanel/work-search-panel'
import { FocusToolbar } from '@/ui/components/WritingModeControls/focus-toolbar'
import { WritingModeControls } from '@/ui/components/WritingModeControls/writing-mode-controls'
import { useAutosave } from '@/ui/hooks/use-autosave'
import { useEditorStore } from '@/ui/hooks/use-editor-store'
import type { NameDismissalRepo } from '@/ui/hooks/use-name-dismissals'
import { useIsNarrow } from '@/ui/hooks/use-narrow'
import { EDITOR_RATIO_MAX, EDITOR_RATIO_MIN, useEditorRatio } from '@/ui/hooks/use-pane-sizes'
import { useOpenProfile } from '@/ui/hooks/use-pen-name'
import { type ProofreadRecordRepo, useProofreadRecord } from '@/ui/hooks/use-proofread-record'
import type { ProofreadRulesRepo } from '@/ui/hooks/use-proofread-rules'
import { useWritingMode } from '@/ui/hooks/use-writing-mode'
import { SNAPSHOT_MIN_INTERVAL_MS } from '@/ui/store/createDefaultStore'
import type { EditorState, EditorStore } from '@/ui/store/editorStore'

interface AppProps {
  store: EditorStore
  /** 入口（ライブラリ）へ戻る */
  onExit?: () => void
  onNavigateExport?: (workId: string, episodeId?: string) => void
  onNavigateImport?: () => void
  onPullMcpUpdate?: () => void
  initialScreen?: 'episodes' | 'staging'
  /** 公開ページへ。投稿はダイアログで完結させず、全体を見渡せる一枚に集約する。 */
  onNavigatePublish?: () => void
  /** 執筆の記録（草・ストリーク）へ */
  onNavigateActivity?: () => void
  /** 掲示板へ（サイドバー）。渡されたときだけ行が出る。 */
  onNavigateBoard?: () => void
  /** 設定ページへ */
  onNavigateSettings?: () => void
  /** ヘルプページへ */
  onNavigateHelp?: () => void
  /** 執筆活動の読み取り（ステータスバーの「今日 +N字」）。省略時は非表示。 */
  activityRepo?: ActivityRepository
  /** 構造レイヤー（マインドマップ等）のリポジトリ。 */
  structureRepo?: StructureRepository
  /** プロット（幕×ビートの物語設計・世界観設定）のリポジトリ。 */
  plotRepo?: PlotRepository
  /** 演出譜（サウンドノベルの Staging）のリポジトリ。 */
  stagingRepo?: StagingRepository
  /** 持ち込みゲーム素材（背景画像）のリポジトリ。 */
  gameAssetRepo?: GameAssetRepository
  /** 推敲の判断（COT-40・直す／このまま）のリポジトリ。Root で sync-touch に包んで渡す。 */
  proofreadRepo?: ProofreadRecordRepo
  /** 推敲画面で候補から外した語（COT-59）のリポジトリ。Root で sync-touch に包んで渡す。 */
  nameDismissalRepo?: NameDismissalRepo
  /** 推敲の作品の決まり（COT-62・例外・表記の好み）のリポジトリ。Root で sync-touch に包んで渡す。 */
  proofreadRulesRepo?: ProofreadRulesRepo
  /** 構想の道具（プロット・アウトライン・相関図・マインドマップ）を出すか＝無料アカウント登録で true。 */
  canUseStructure?: boolean
  /** ネタ帳（マインドマップの取り込み用）。 */
  ideaRepo?: IdeaRepository
}

/** 構造ツール（マインドマップ・相関図＝React Flow、アウトライン＝dnd-kit）は重いので遅延ロードする。 */
const MindmapView = lazy(() => import('@/ui/components/MindmapView/mindmap-view'))
const CorrelationChartView = lazy(
  () => import('@/ui/components/CorrelationChartView/correlation-chart-view'),
)
const OutlineView = lazy(() => import('@/ui/components/OutlineView/outline-view'))
const PlotView = lazy(() => import('@/ui/components/PlotView/plot-view'))
const StagingView = lazy(() => import('@/ui/components/StagingView/staging-view'))
/** 推敲画面（COT-40）。解析 Worker を抱えるので、開いたときだけ読み込む。 */
const ProofreadView = lazy(() => import('@/ui/components/ProofreadView/proofread-view'))

/** 自動保存：本文の入力が止まってから保存するまでの待ち時間(ms)。純ローカル処理なので
 * 短くても安い。同期の push 猶予（保存後 1.5 秒）と直列に効くため、ここも短く保つ。 */
const AUTOSAVE_DELAY_MS = 1000

const EMPTY_GLOSSARY: GlossaryEntry[] = []

function countParagraphs(text: string): number {
  if (text === '') return 0
  let count = 1
  for (let idx = text.indexOf('\n'); idx !== -1; idx = text.indexOf('\n', idx + 1)) {
    count++
  }
  return count
}

/**
 * 遅延ロードした画面を待つあいだの表示。
 *
 * flex-1 で main の幅いっぱいに広げてから中央へ置く。幅を持たせずに置くと、
 * flex の子は内容幅（数十 px）まで縮んでサイドバーの縁に貼りつき、
 * 中央寄せも効かないまま「サイドバーの下に隠れている」ように見える。
 */
function ScreenLoading() {
  return (
    <div className="flex flex-1 items-center justify-center p-8 text-on-surface-variant text-sm">
      読み込み中…
    </div>
  )
}

/**
 * 画面の描画が失敗したときに、その画面の場所だけに出す受け皿。
 * 原稿は端末に残っているので、まずそれを伝えてから復帰の手段を出す。
 */
function ScreenFailure({ retry }: { retry: () => void }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-4 p-8 text-center">
      <p className="text-[15px] text-on-surface">この画面を表示できませんでした。</p>
      <p className="max-w-md text-[13px] text-on-surface-variant leading-relaxed">
        書いた内容はこの端末に保存されています。もう一度開くか、左のメニューから別の画面へ移れます。
      </p>
      <Button variant="outline" onClick={retry}>
        もう一度開く
      </Button>
    </div>
  )
}

/** 原稿エディタ（サイドバー＋ツールバー＋本文／プレビュー＋用語集パネル／履歴）。 */
export function App(props: AppProps) {
  const { store } = props
  const state = useEditorStore(store)
  const { show } = useToast()
  useAutosave(
    state.draft,
    state.dirty && state.workOperation === 'idle',
    () => {
      void store
        .save()
        .catch(() => show('保存できませんでした。下書きは残っています。本文を確認してください'))
    },
    AUTOSAVE_DELAY_MS,
  )

  // 本文の入力は即時。連続削除中・長文編集中の組版・DOM測定はまとめて行う。
  // 短文の通常入力では state 更新の二度描画を避けるため、直前コミット値を基準に即座に反映する。
  const [, setRenderTick] = useState(0)
  const committedRef = useRef({ episode: state.currentEpisodeId, text: state.draft })
  const pendingSince = useRef<number | null>(null)
  const committed = committedRef.current
  const immediateDisplay =
    committed.episode !== state.currentEpisodeId ||
    committed.text === state.draft ||
    (state.draft.length < 3000 && state.draft.length >= committed.text.length)
  const displayText = immediateDisplay ? state.draft : committed.text
  useLayoutEffect(() => {
    committedRef.current = { episode: state.currentEpisodeId, text: displayText }
  }, [state.currentEpisodeId, displayText])
  useEffect(() => {
    if (displayText === state.draft) {
      pendingSince.current = null
      return
    }
    const update = () => {
      pendingSince.current = null
      committedRef.current = { episode: state.currentEpisodeId, text: state.draft }
      setRenderTick((t) => t + 1)
    }
    // 長押し中も最大250msごとに編集中の原稿へ追従させる。
    pendingSince.current ??= performance.now()
    const timer = setTimeout(
      update,
      Math.min(85, Math.max(0, 250 - (performance.now() - pendingSince.current))),
    )
    return () => clearTimeout(timer)
  }, [state.draft, state.currentEpisodeId, displayText])

  // 下書きだけが変わった間、周辺 UI はプレビューの更新時にまとめて描く。
  const { draft, ...rest } = state
  return <Writer {...props} {...rest} displayText={displayText} />
}

function DraftEditor({
  store,
  ...props
}: { store: EditorStore } & Omit<ComponentProps<typeof EditorPane>, 'value'>) {
  const { draft } = useEditorStore(store)
  return <EditorPane {...props} value={draft} />
}

function DraftCounts({ store }: { store: EditorStore }) {
  const { draft } = useEditorStore(store)
  return (
    <>
      {countParagraphs(draft)}段落 ・ {draft.length}文字
    </>
  )
}

const Writer = memo(function Writer({
  store,
  onExit,
  onNavigatePublish,
  onNavigateExport,
  onNavigateImport,
  onPullMcpUpdate,
  initialScreen = 'episodes',
  onNavigateActivity,
  onNavigateBoard,
  onNavigateSettings,
  onNavigateHelp,
  activityRepo,
  structureRepo,
  plotRepo,
  stagingRepo,
  gameAssetRepo,
  proofreadRepo,
  nameDismissalRepo,
  proofreadRulesRepo,
  canUseStructure,
  ideaRepo,
  displayText,
  ...state
}: AppProps & Omit<EditorState, 'draft'> & { displayText: string }) {
  const { show } = useToast()
  // プロフィールの編集はアプリに 1 つ（Root が持つ）。ここは開く口を叩くだけ。
  const openProfile = useOpenProfile()
  const [newEpisodeOpen, setNewEpisodeOpen] = useState(false)
  const [importDraft, setImportDraft] = useState<CurrentDraft | null>(null)
  const [undoImport, setUndoImport] = useState<{ draft: CurrentDraft; imported: string } | null>(
    null,
  )
  const [metaOpen, setMetaOpen] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [activeScreen, setActiveScreen] = useState<
    'episodes' | 'glossary' | 'outline' | 'mindmap' | 'chart' | 'plot' | 'staging' | 'proofread'
  >(initialScreen)
  // キャレット移動だけでは執筆画面を再描画しない。プレビューの再表示にも最新位置を使う。
  const latestCaretRef = useRef<PreviewPosition | null>(null)
  const followRef = useRef<(() => void) | null>(null)
  const onCaretChange = useCallback((value: string, offset: number) => {
    latestCaretRef.current = { value, offset }
    followRef.current?.()
  }, [])
  const onDraftChange = useCallback((v: string) => store.setDraft(v), [store])
  const onCreateGlossaryEntry = useCallback(
    (name: string) => store.addGlossaryEntry({ name }),
    [store],
  )
  // プレビューの組み方向（日本語小説の標準＝縦書きが既定。ツールバーで切替）。
  const [orientation, setOrientation] = useState<'vertical' | 'horizontal'>('vertical')
  // 狭幅（lg 未満）で本文とプレビューのどちらを見せるか。縦書きは画面高＝行長のため
  // 上下に分割すると読めなくなる。lg 以上は max-lg: が不活性で従来どおり横並びのまま（D-EDIT-2）。
  const [pane, setPane] = useState<'editor' | 'preview'>('editor')
  // 一括置換パネル（この話の本文だけを対象）。
  const [replaceOpen, setReplaceOpen] = useState(false)
  // 用語集パネル（この話に登場＋選択 entry のチラ見）。@参照クリックでも開く。
  const [glossaryPanelOpen, setGlossaryPanelOpen] = useState(false)
  // 「この話のプロット」パネル（episodeRef が現在話のビート＋実字数/予定字数の進捗）。
  const [plotPanelOpen, setPlotPanelOpen] = useState(false)
  // パネル等からプロット画面へ飛ぶときの着地ビート（PlotView が消費して null に戻す）。
  const [plotFocusBeatId, setPlotFocusBeatId] = useState<string | null>(null)
  // 推敲画面の「本文で直す」から戻ったときに選ぶ箇所（EditorPane の描画後に selectRange して null に戻す）。
  const [pendingFix, setPendingFix] = useState<{
    episodeId: string
    decision: ProofreadDecision
  } | null>(null)
  // 用語集パネルで選択中の entry（id で引いて常に最新を見る）。
  const [peekId, setPeekId] = useState<string | null>(null)
  // クイック作成の初期値（null は閉じている）。未解決の @参照・GlossaryPeek（名前だけ／空フォーム）と、
  // 推敲画面の「用語集に登録」（名前・読み・カテゴリ入り・COT-59）から開く。
  const [quickCreate, setQuickCreate] = useState<Partial<GlossaryEntry> | null>(null)
  // 推敲画面から開いたときだけ、閉じたときに「作成したか」を返す。フォーカスの行き先は推敲画面が決める
  // （このダイアログはトリガーを持たないので、閉じると既定ではフォーカスが body に落ちる）。
  const registerResolveRef = useRef<((result: 'created' | 'cancelled') => void) | null>(null)
  const registerCreatedRef = useRef(false)
  // 用語集パネルからの編集対象。作成と同じくその場のモーダルで完結させる（本文から離れさせない）。
  const [editEntryId, setEditEntryId] = useState<string | null>(null)
  // ツールバーの記法ボタンから本文へ挿入するためのハンドル（選択範囲は EditorPane が持つ）。
  const editorRef = useRef<EditorPaneHandle>(null)
  const splitRef = useRef<HTMLDivElement>(null)
  const {
    ratio: editorRatio,
    setRatio: setEditorRatio,
    resetRatio: resetEditorRatio,
  } = useEditorRatio()
  // 置換・取り込みでは編集中の原文と一致を確認するため、表示待ちの本文も購読する。
  const panelDraft = useSyncExternalStore(store.subscribe, () =>
    replaceOpen || importDraft ? store.getSnapshot().draft : null,
  )
  const searchButtonRef = useRef<HTMLButtonElement>(null)
  // biome-ignore lint/correctness/useExhaustiveDependencies: ストアの検索元は本文・話の更新時に再取得する
  const searchSources = useMemo(
    () => (replaceOpen ? store.getSearchSources() : []),
    [store, replaceOpen, state.work, panelDraft, state.currentEpisodeId],
  )
  const closeSearch = () => {
    setReplaceOpen(false)
    searchButtonRef.current?.focus()
  }
  const appInteractionRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const root = appInteractionRef.current
    if (!root) return
    const nodes = root.querySelectorAll<HTMLElement>('button, input, textarea, select, a')
    for (const node of nodes) {
      if (!node.closest('[data-work-search-panel]')) node.inert = state.workOperation !== 'idle'
    }
  }, [state.workOperation])
  const [deleteEpisodeTarget, setDeleteEpisodeTarget] = useState<{
    id: string
    title: string
  } | null>(null)
  const [renameEpisodeTarget, setRenameEpisodeTarget] = useState<{
    id: string
    title: string
  } | null>(null)

  useEffect(() => {
    void store.init()
  }, [store])

  const work = state.work

  // 構造化3機能（アウトライン/相関図/マインドマップ）は PC 専用。dnd-kit / React Flow の
  // ノード・辺の削除が opacity-0 group-hover のみでタッチから到達できないため、狭幅では入口を消す。
  const narrow = useIsNarrow()
  const structureAvailable = Boolean(work && canUseStructure && structureRepo && !narrow)
  const plotAvailable = Boolean(work && canUseStructure && plotRepo && !narrow)
  // 演出（サウンドノベル）も同じ条件（アカウント登録＝D-GAME-ACCOUNT と同じ線・PC 専用＝D-GAME-PC）。
  const stagingAvailable = Boolean(work && canUseStructure && stagingRepo && !narrow)
  // 推敲（COT-40）も同じ線（無料のアカウント登録・PC 専用）。脚本の作品には出さない（脚本は書式チェックのまま）。
  const proofreadAvailable = Boolean(
    work && work.format !== 'script' && canUseStructure && proofreadRepo && !narrow,
  )
  // 広い画面で構造ツールを開いたまま縮める／回転すると、入口が消えても activeScreen が
  // 残って操作不能な画面に閉じ込められる。CSS では state を戻せないので JS で戻す。
  useEffect(() => {
    if (
      narrow &&
      (activeScreen === 'outline' ||
        activeScreen === 'mindmap' ||
        activeScreen === 'chart' ||
        activeScreen === 'plot' ||
        activeScreen === 'staging' ||
        activeScreen === 'proofread')
    ) {
      setActiveScreen('episodes')
    }
  }, [narrow, activeScreen])

  // 辞書 entry の name+aliases から解決済み名の集合を作り、プレビューの ref を
  // 解決（グレーリンク）／未解決（点線）で描き分ける（D-GLOS-PREVIEW-API）。
  const resolvedNames = useMemo(() => resolvedNameSet(work?.glossary ?? []), [work?.glossary])
  const [diffOpen, setDiffOpen] = useState(false)
  const [baseline, setBaseline] = useState({
    episode: state.currentEpisodeId,
    text: displayText,
    id: null as string | null,
  })
  if (baseline.episode !== state.currentEpisodeId)
    setBaseline({ episode: state.currentEpisodeId, text: displayText, id: null })
  const versions = useMemo(
    () =>
      state.snapshots.filter(
        (s) => s.origin === 'manual' && s.work.episodes[0]?.id === state.currentEpisodeId,
      ),
    [state.snapshots, state.currentEpisodeId],
  )
  const selectVersion = useCallback((id: string) => setBaseline((prev) => ({ ...prev, id })), [])
  const selected =
    baseline.id === '' ? undefined : (versions.find((v) => v.id === baseline.id) ?? versions[0])
  const writingMode = useWritingMode(
    Boolean(state.currentEpisodeId && activeScreen === 'episodes'),
    !narrow,
  )
  const visiblePreview = !writingMode.focus && !diffOpen && (!narrow || pane === 'preview')
  const episode = work?.episodes.find((e) => e.id === state.currentEpisodeId) ?? null
  const isNovel = Boolean(work && work.format !== 'script')
  const { record: proofreadRecord, save: saveProofread } = useProofreadRecord(
    isNovel ? proofreadRepo : undefined,
    work?.id,
    episode?.id,
  )
  const hasFixDecision = Boolean(proofreadRecord?.decisions.some((d) => d.verdict === 'fix'))
  const scriptPreview = visiblePreview && work?.format === 'script'
  const parsed = useMemo(
    () => (scriptPreview || plotPanelOpen || hasFixDecision ? parseEpisodeBody(displayText) : null),
    [displayText, scriptPreview, plotPanelOpen, hasFixDecision],
  )
  const workChars = useMemo(() => (work ? countWorkChars(work) : 0), [work])
  const previewHtmlParts = usePreviewHtml(
    visiblePreview && !scriptPreview ? displayText : null,
    resolvedNames,
    parsed,
  )
  // 脚本は HTML ではなく原稿用紙（20字×20行など）に組む。縦横の切替は用紙の型の切替になる。
  const sheetPreset = SHEET_PRESETS[orientation]
  const scriptPages = useMemo(
    () =>
      scriptPreview && parsed
        ? paginate(layoutScriptBlocks(parsed, sheetPreset), sheetPreset)
        : null,
    [parsed, scriptPreview, sheetPreset],
  )
  // 「この話のプロット」の進捗（実字数）。プレビューと同じ正本パーサで数える。
  const draftChars = useMemo(
    () => (plotPanelOpen && parsed ? countEpisodeChars({ id: '', title: '', blocks: parsed }) : 0),
    [parsed, plotPanelOpen],
  )
  const onEpisodes = activeScreen === 'episodes'
  const lastAuto = state.snapshots.find((s) => !s.origin || s.origin === 'edit')?.at
  const workId = work?.id
  useEffect(() => {
    if (!workId) return
    const tick = () => {
      if (store.getSnapshot().work?.id === workId)
        void store.checkpoint().catch(() => show('自動復元履歴を記録できませんでした'))
    }
    let repeat: ReturnType<typeof setInterval> | undefined
    const start = setTimeout(
      () => {
        tick()
        repeat = setInterval(tick, SNAPSHOT_MIN_INTERVAL_MS)
      },
      Math.max(0, (lastAuto ?? Date.now()) + SNAPSHOT_MIN_INTERVAL_MS - Date.now()),
    )
    return () => {
      clearTimeout(start)
      clearInterval(repeat)
    }
  }, [store, workId, lastAuto, show])
  const saveVersion = useCallback(async () => {
    const current = store.getSnapshot()
    if (!current.currentEpisodeId || current.workOperation !== 'idle') return
    try {
      await store.saveVersion(current.currentEpisodeId, current.draft)
      setBaseline((prev) =>
        prev.episode === current.currentEpisodeId ? { ...prev, id: null } : prev,
      )
      show('版を保存しました', {
        label: '保存版を見る',
        onSelect: () => {
          setGlossaryPanelOpen(false)
          setPlotPanelOpen(false)
          setHistoryOpen(true)
        },
      })
    } catch {
      show('版を保存できませんでした。もう一度お試しください')
    }
  }, [store, show])
  useEffect(() => {
    if (!onEpisodes || !episode) return
    const shortcut = (e: KeyboardEvent) => {
      if (
        (e.ctrlKey || e.metaKey) &&
        e.key.toLowerCase() === 's' &&
        !e.altKey &&
        !e.shiftKey &&
        !e.isComposing
      ) {
        e.preventDefault()
        if (!document.querySelector('[role="dialog"]')) void saveVersion()
      }
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  }, [episode, onEpisodes, saveVersion])
  const currentDraft =
    work && episode && panelDraft !== null
      ? {
          workId: work.id,
          episodeId: episode.id,
          draft: panelDraft,
          title: episode.title,
        }
      : null
  const canUndoImport = useSyncExternalStore(store.subscribe, () =>
    Boolean(
      undoImport &&
        work?.id === undoImport.draft.workId &&
        episode?.id === undoImport.draft.episodeId &&
        store.getSnapshot().draft === undoImport.imported,
    ),
  )
  const undoBodyImport = async () => {
    if (!canUndoImport || !undoImport) return
    try {
      await store.applyImportedBody({
        ...undoImport.draft,
        expected: undoImport.imported,
        body: undoImport.draft.draft,
      })
      setUndoImport(null)
      show('本文の取り込みを取り消しました')
    } catch {
      show('本文を元に戻せませんでした。履歴から確認できます')
    }
  }
  const focusMode = writingMode.focus
  const previousFocusMode = useRef(false)
  useLayoutEffect(() => {
    if (focusMode || (previousFocusMode.current && (pane === 'editor' || !narrow))) {
      editorRef.current?.focus()
    }
    previousFocusMode.current = focusMode
  }, [focusMode, pane, narrow])

  const openExport = async () => {
    if (!work) return
    try {
      if (episode) await store.save()
      onNavigateExport?.(work.id, episode?.id)
    } catch {
      show('保存できませんでした。下書きは残っています。もう一度お試しください')
    }
  }

  // 投稿は作品まるごとを送るので、書き出しと同じく編集中の本文を先に保存してから公開ページへ移る。
  const openPublish = async () => {
    try {
      if (episode) await store.save()
      onNavigatePublish?.()
    } catch {
      show('保存できませんでした。下書きは残っています。もう一度お試しください')
    }
  }

  // 推敲画面（COT-40）は保存済みの本文を読むので、書き出し・公開と同じく先に保存してから移る。
  const enterProofread = useCallback(async () => {
    try {
      if (store.getSnapshot().currentEpisodeId) await store.save()
      setActiveScreen('proofread')
    } catch {
      show('保存できませんでした。下書きは残っています。もう一度お試しください')
    }
  }, [store, show])

  // 執筆画面の「直す箇所」（COT-40）：推敲画面で「直す」と決めた判断のうち、まだ直っていないもの。
  // 下書きを id 付きの段落に読み直して（保存の reconcile と同じ）照合するので、保存を待たずに件数が減る。
  const draftBlocks = useMemo(
    () => (hasFixDecision && episode && parsed ? reconcileBlockIds(episode.blocks, parsed) : []),
    [hasFixDecision, episode, parsed],
  )
  const fixes = useMemo(
    () => (hasFixDecision ? openFixes(proofreadRecord, draftBlocks) : []),
    [hasFixDecision, proofreadRecord, draftBlocks],
  )
  const selectFix = (range: { start: number; end: number; whole: boolean }) => {
    setPane('editor')
    requestAnimationFrame(() => editorRef.current?.selectRange(range.start, range.end))
    if (range.whole) show('その箇所だけを選べなかったため、段落全体を選びました')
  }

  // 「本文で直す」：話を開いて執筆画面に戻り、EditorPane が描かれてから選ぶ。
  // 話を切り替えた直後は判断の記録がまだ前の話のものなので、渡された判断 1 件だけで位置を求める。
  useEffect(() => {
    if (!pendingFix || activeScreen !== 'episodes') return
    if (state.currentEpisodeId !== pendingFix.episodeId || !episode || !editorRef.current) return
    const { draft } = store.getSnapshot()
    const blocks = reconcileBlockIds(episode.blocks, parseEpisodeBody(draft))
    const [fix] = openFixes(
      {
        workId: work?.id ?? '',
        episodeId: episode.id,
        updatedAt: 0,
        decisions: [pendingFix.decision],
      },
      blocks,
    )
    setPendingFix(null)
    if (fix) selectFix(locateFix(fix, draft))
  })

  const getAppearances = useCallback(
    (entry: GlossaryEntry) =>
      work ? findAppearances(work, entry) : { episodeIds: [], refCount: 0 },
    [work],
  )

  // パネルの選択は id 参照で常に最新の entry を引く（改名/削除に追従）。
  const peekEntry = useMemo(
    () => (peekId ? ((work?.glossary ?? []).find((e) => e.id === peekId) ?? null) : null),
    [peekId, work?.glossary],
  )
  // 編集対象も id 参照で引く（改名・削除に追従し、古い値でフォームを開かない）。
  const editEntry = useMemo(
    () => (editEntryId ? ((work?.glossary ?? []).find((e) => e.id === editEntryId) ?? null) : null),
    [editEntryId, work?.glossary],
  )

  /**
   * 用語集 entry の編集確定。改名を先に確定（衝突は reject させてダイアログに出す）、
   * その後フィールドを更新する。用語集ページ（GlossaryView）内の編集と同じ順序。
   */
  const submitEntryEdit = useCallback(
    async (entry: GlossaryEntry, values: GlossaryFormValues) => {
      if (values.name !== entry.name) {
        await store.renameGlossaryEntry(entry.id, values.name, { rewriteBody: false })
      }
      await store.updateGlossaryEntry(entry.id, formValuesToFieldPatch(values))
    },
    [store],
  )

  /** 推敲画面の「用語集に登録」（COT-59）。名前・読み・カテゴリ入りで開き、閉じたら結果を返す。 */
  const registerName = useCallback(
    (draft: { name: string; reading?: string; category?: string }) =>
      new Promise<'created' | 'cancelled'>((resolve) => {
        registerResolveRef.current?.('cancelled')
        registerResolveRef.current = resolve
        registerCreatedRef.current = false
        setQuickCreate({ name: draft.name, reading: draft.reading, category: draft.category })
      }),
    [],
  )
  /** 推敲画面から開いたときだけ既定の戻り先を止め、結果を返す（handler は常に同じものを渡す）。 */
  const onQuickCreateCloseAutoFocus = useCallback((event: Event) => {
    const resolve = registerResolveRef.current
    if (!resolve) return
    event.preventDefault()
    registerResolveRef.current = null
    resolve(registerCreatedRef.current ? 'created' : 'cancelled')
  }, [])

  // プレビューの @参照クリック：解決済み→用語集パネルで表示、未解決→当該名でクイック作成。
  const onRefClick = useCallback(
    (name: string) => {
      const entry = resolveRef(name, work?.glossary ?? [])
      if (entry) {
        setHistoryOpen(false)
        setPlotPanelOpen(false)
        setPeekId(entry.id)
        setGlossaryPanelOpen(true)
      } else {
        setQuickCreate({ name })
      }
    },
    [work?.glossary],
  )

  /**
   * サジェストの「＋ 用語集に登録」（本文のクイック作成と同じ：分類なしで名前だけ作る）。
   * プロット・世界観設定・用語集の各入力欄で共有する。
   */
  const createPlainGlossaryEntry = useCallback(
    async (name: string) => {
      try {
        return (await store.addGlossaryEntry({ name })).name
      } catch {
        // 既存と重複（D-GLOS-UNIQUE）ならその既存の表記をそのまま使う。
        return resolveRef(name, store.getSnapshot().work?.glossary ?? [])?.name ?? null
      }
    },
    [store],
  )

  // ステータスバーの「今日 +N字」：保存が確定するたびに当日分 1 キーだけを読み直す。
  const [todayNet, setTodayNet] = useState<number | null>(null)
  useEffect(() => {
    if (focusMode || !activityRepo || state.status !== 'saved') return
    let alive = true
    const key = localDateKey(Date.now())
    const loadToday =
      typeof activityRepo.get === 'function'
        ? activityRepo.get(key).then((day) => day?.net ?? 0)
        : activityRepo.list().then((days) => days.find((d) => d.date === key)?.net ?? 0)
    void loadToday.then((net) => {
      if (alive) setTodayNet(net)
    })
    return () => {
      alive = false
    }
  }, [activityRepo, state.status, focusMode])

  const saveStatusProp = useMemo(
    () => ({ dirty: state.dirty, status: state.status }),
    [state.dirty, state.status],
  )
  const openExportRef = useRef(openExport)
  openExportRef.current = openExport
  const handleExport = useCallback(() => {
    void openExportRef.current()
  }, [])
  const openPublishRef = useRef(openPublish)
  openPublishRef.current = openPublish
  const handlePublish = useCallback(() => {
    void openPublishRef.current()
  }, [])
  const handleImportBody = useCallback(() => {
    const { work, currentEpisodeId, draft } = store.getSnapshot()
    const episode = work?.episodes.find((e) => e.id === currentEpisodeId)
    if (work && episode)
      setImportDraft({ workId: work.id, episodeId: episode.id, draft, title: episode.title })
  }, [store])
  const undoBodyImportRef = useRef(undoBodyImport)
  undoBodyImportRef.current = undoBodyImport
  const handleUndoBodyImport = useCallback(() => {
    void undoBodyImportRef.current()
  }, [])
  const handleToggleHistory = useCallback(() => {
    setGlossaryPanelOpen(false)
    setPlotPanelOpen(false)
    setHistoryOpen((v) => !v)
  }, [])
  const handleCloseAside = useCallback(() => {
    setHistoryOpen(false)
    setGlossaryPanelOpen(false)
    setPlotPanelOpen(false)
  }, [])
  const getPreviewPosition = useCallback(() => {
    const position = latestCaretRef.current
    return position?.value === displayText ? position : null
  }, [displayText])

  const sideNavEpisodes = useMemo(
    () => work?.episodes.map((e) => ({ id: e.id, title: e.title })) ?? [],
    [work?.episodes],
  )
  const sideNavCta = useMemo(
    () => ({
      label: '新しいエピソード',
      onClick: () => setNewEpisodeOpen(true),
      disabled: !work,
    }),
    [work],
  )
  const navCollection = useCallback(() => onExit?.(), [onExit])
  const navEpisodes = useCallback(() => setActiveScreen('episodes'), [])
  const navGlossary = useCallback(() => setActiveScreen('glossary'), [])
  const navMindmap = useCallback(() => setActiveScreen('mindmap'), [])
  const navChart = useCallback(() => setActiveScreen('chart'), [])
  const navOutline = useCallback(() => setActiveScreen('outline'), [])
  const navPlot = useCallback(() => setActiveScreen('plot'), [])
  const navStaging = useCallback(() => setActiveScreen('staging'), [])
  const navProofread = useCallback(() => {
    void enterProofread()
  }, [enterProofread])
  const openWorkMeta = useCallback(() => setMetaOpen(true), [])
  const selectEpisode = useCallback(
    (id: string) => {
      store.openEpisode(id)
      setActiveScreen('episodes')
    },
    [store],
  )
  const requestRenameEpisode = useCallback(
    (id: string) => {
      const ep = store.getSnapshot().work?.episodes.find((e) => e.id === id)
      if (ep) setRenameEpisodeTarget({ id, title: ep.title })
    },
    [store],
  )
  const requestDeleteEpisode = useCallback(
    (id: string) => {
      const ep = store.getSnapshot().work?.episodes.find((e) => e.id === id)
      if (ep) setDeleteEpisodeTarget({ id, title: ep.title })
    },
    [store],
  )

  return (
    <div ref={appInteractionRef} className="h-full" aria-busy={state.workOperation !== 'idle'}>
      <AppShell
        focusMode={focusMode}
        focusControls={
          <FocusToolbar
            mode={writingMode}
            save={{ dirty: state.dirty, status: state.status }}
            scriptMode={work?.format === 'script'}
            onApply={(kind) => editorRef.current?.applyNotation(kind)}
            onFocusEditor={() => editorRef.current?.focus()}
          />
        }
        onBrandClick={onExit}
        workTitle={work?.title}
        episodeTitle={activeScreen === 'episodes' && episode ? episode.title : undefined}
        saveStatus={saveStatusProp}
        onExport={onNavigateExport ? handleExport : undefined}
        onPullMcpUpdate={onPullMcpUpdate}
        onImportBody={onEpisodes && episode ? handleImportBody : undefined}
        onUndoBodyImport={onEpisodes && canUndoImport ? handleUndoBodyImport : undefined}
        onPublish={isPublishAvailable && work && onNavigatePublish ? handlePublish : undefined}
        onToggleHistory={episode && onEpisodes ? handleToggleHistory : undefined}
        historyOpen={historyOpen}
        onCloseAside={handleCloseAside}
        sidebar={
          <SideNav
            workTitle={work?.title}
            workFormat={work?.format}
            workMeta={
              work
                ? `${work.episodes.length}話 ・ ${workChars.toLocaleString('ja-JP')}字`
                : undefined
            }
            active={activeScreen}
            onNavigateCollection={navCollection}
            onNavigateActivity={onNavigateActivity}
            onNavigateBoard={onNavigateBoard}
            onNavigateSettings={onNavigateSettings}
            onNavigateHelp={onNavigateHelp}
            onNavigateEpisodes={work ? navEpisodes : undefined}
            onNavigateGlossary={work ? navGlossary : undefined}
            onNavigateMindmap={structureAvailable ? navMindmap : undefined}
            onNavigateChart={structureAvailable ? navChart : undefined}
            onNavigateOutline={structureAvailable ? navOutline : undefined}
            onNavigatePlot={plotAvailable ? navPlot : undefined}
            onNavigateStaging={stagingAvailable ? navStaging : undefined}
            onNavigateProofread={proofreadAvailable ? navProofread : undefined}
            cta={sideNavCta}
            profile={state.profile}
            onEditProfile={openProfile}
            // 執筆中に作品情報（あらすじ・表紙）を直せるようにする。ダイアログは既存のものをそのまま開く。
            onEditWorkMeta={work ? openWorkMeta : undefined}
            episodes={sideNavEpisodes}
            currentEpisodeId={state.currentEpisodeId}
            onSelectEpisode={selectEpisode}
            onRenameEpisode={requestRenameEpisode}
            onDeleteEpisode={requestDeleteEpisode}
          />
        }
        aside={
          onEpisodes && plotPanelOpen && work && plotRepo ? (
            <PlotPeek
              repo={plotRepo}
              workId={work.id}
              episodeId={state.currentEpisodeId}
              actualChars={draftChars}
              glossary={work.glossary ?? []}
              episodes={work.episodes}
              resolvedNames={resolvedNames}
              ideaRepo={ideaRepo}
              onRefClick={onRefClick}
              onJumpBeat={(beatId) => {
                setPlotFocusBeatId(beatId)
                setActiveScreen('plot')
              }}
              onOpenPlot={() => setActiveScreen('plot')}
              onClose={() => setPlotPanelOpen(false)}
            />
          ) : (onEpisodes || activeScreen === 'plot') && glossaryPanelOpen && work ? (
            <GlossaryPeek
              entries={work.glossary ?? []}
              // プロット画面では「この話に登場」チップの母集団になる本文が無いので空を渡す
              // （選んだ用語の中身＝用語集の見え方は本文編集とまったく同じ）。
              draft={onEpisodes ? displayText : ''}
              entry={peekEntry}
              appearances={peekEntry ? getAppearances(peekEntry) : null}
              onSelect={(id) => setPeekId(id)}
              onQuickCreate={(name) => setQuickCreate({ name })}
              onClose={() => setGlossaryPanelOpen(false)}
              // 作成と同じくその場のモーダルで編集する（用語集ページへ飛ばさない）。
              // パネルは開いたままにして、編集後にチップ一覧へ自然に戻れるようにする。
              onEdit={() => {
                if (peekEntry) setEditEntryId(peekEntry.id)
              }}
              onNewEntry={() => setQuickCreate({ name: '' })}
            />
          ) : historyOpen && episode && onEpisodes ? (
            <HistoryPanel
              snapshots={state.snapshots}
              currentEpisodeId={state.currentEpisodeId}
              currentText={displayText}
              onRestore={(id) =>
                void store
                  .restoreWithBackup(id)
                  .catch(() => show('復元できませんでした。本文を確認してください'))
              }
              onRename={(id, name) =>
                void store
                  .renameVersion(id, name)
                  .catch(() => show('版の名前を変更できませんでした'))
              }
              onCompare={(id) => {
                setBaseline((prev) => ({ ...prev, id }))
                setDiffOpen(true)
                setPane('preview')
                setHistoryOpen(false)
              }}
              onClose={() => setHistoryOpen(false)}
            />
          ) : undefined
        }
      >
        {/*
        画面ごとの描画エラーをここで受け止める。境界がアプリの根元にしか無かったころは、
        1 画面の例外でサイドバーもヘッダーも巻き添えに消え、利用者からは「別の画面へ飛ばされて
        メニューが減った」ようにしか見えなかった（リロードでしか戻れない）。
        activeScreen を key にしているので、別の画面へ移れば境界は張り直される。
      */}
        <ErrorBoundary key={activeScreen} fallback={(retry) => <ScreenFailure retry={retry} />}>
          {activeScreen === 'proofread' && work && proofreadRepo ? (
            <Suspense fallback={<ScreenLoading />}>
              <ProofreadView
                work={work}
                currentEpisodeId={state.currentEpisodeId}
                repo={proofreadRepo}
                namesRepo={nameDismissalRepo}
                rulesRepo={proofreadRulesRepo}
                onRegisterName={registerName}
                onFixInEditor={(target) => {
                  setPendingFix(target)
                  if (target.episodeId !== state.currentEpisodeId)
                    store.openEpisode(target.episodeId)
                  setActiveScreen('episodes')
                }}
              />
            </Suspense>
          ) : activeScreen === 'staging' && work && stagingRepo ? (
            <Suspense fallback={<ScreenLoading />}>
              <StagingView
                repo={stagingRepo}
                work={work}
                currentEpisodeId={state.currentEpisodeId}
                assetRepo={gameAssetRepo}
              />
            </Suspense>
          ) : activeScreen === 'plot' && work && plotRepo ? (
            <Suspense fallback={<ScreenLoading />}>
              <PlotView
                repo={plotRepo}
                workId={work.id}
                glossary={work.glossary ?? []}
                episodes={work.episodes}
                ideaRepo={ideaRepo}
                structureRepo={structureRepo}
                focusBeatId={plotFocusBeatId}
                onConsumeFocus={() => setPlotFocusBeatId(null)}
                onOpenEpisode={(id) => {
                  store.openEpisode(id)
                  setActiveScreen('episodes')
                }}
                onCreateEpisode={async (title) => {
                  // createEpisode は末尾に追加して id を返さないため、直後の snapshot から引く。
                  await store.createEpisode(title)
                  const snap = store.getSnapshot()
                  const ep = snap.work?.episodes[snap.work.episodes.length - 1]
                  return ep && ep.title === title ? ep.id : null
                }}
                onRefClick={onRefClick}
                onCreatePlainGlossaryEntry={createPlainGlossaryEntry}
                onCreateGlossaryEntry={async (name, category) => {
                  try {
                    const entry = await store.addGlossaryEntry({ name, category })
                    return entry.id
                  } catch {
                    // 既存と重複（D-GLOS-UNIQUE）なら、その既存エントリを選ぶ。
                    const existing = resolveRef(name, store.getSnapshot().work?.glossary ?? [])
                    return existing?.id ?? null
                  }
                }}
              />
            </Suspense>
          ) : activeScreen === 'mindmap' && work && structureRepo ? (
            <Suspense fallback={<ScreenLoading />}>
              <MindmapView repo={structureRepo} workId={work.id} ideaRepo={ideaRepo} />
            </Suspense>
          ) : activeScreen === 'chart' && work && structureRepo ? (
            <Suspense fallback={<ScreenLoading />}>
              <CorrelationChartView
                repo={structureRepo}
                workId={work.id}
                glossary={work.glossary ?? []}
              />
            </Suspense>
          ) : activeScreen === 'outline' && work && structureRepo ? (
            <Suspense fallback={<ScreenLoading />}>
              <OutlineView
                repo={structureRepo}
                workId={work.id}
                episodes={work.episodes}
                onOpenEpisode={(id) => {
                  store.openEpisode(id)
                  setActiveScreen('episodes')
                }}
                onReorder={(ids) => void store.reorderEpisodes(ids)}
              />
            </Suspense>
          ) : activeScreen === 'glossary' && work ? (
            <GlossaryView
              entries={work.glossary ?? []}
              workTitle={work.title}
              getAppearances={getAppearances}
              onCreate={async (input) => (await store.addGlossaryEntry(input)).id}
              onUpdate={async (id, values) => {
                await store.updateGlossaryEntry(id, formValuesToFieldPatch(values))
              }}
              onUpdateDialog={async (id, patch) => {
                // 変わった欄だけ（対話ノートは鍵ごと）。空の畳み方も store が持つ。
                await store.updateGlossaryEntry(id, patch)
              }}
              onRename={async (id, newName, opts) => {
                await store.renameGlossaryEntry(id, newName, opts)
              }}
              onDelete={(id) => void store.deleteGlossaryEntry(id)}
              onCreateEntry={createPlainGlossaryEntry}
              gameAssetRepo={gameAssetRepo}
            />
          ) : episode ? (
            <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col">
              {/* エディタツールバー */}
              <div
                hidden={focusMode}
                className={cn(
                  'flex min-h-[46px] shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 border-outline-variant/30 border-b bg-surface-container-lowest px-4 py-2',
                  focusMode && 'hidden!',
                )}
              >
                {/* 話タイトル。PC はヘッダーの作品名の後ろに出すので、ここは狭幅だけ。
                    専用の段に1行で置き、入りきらない分は … で省く（ボタンの列を押し出さない）。 */}
                <p
                  title={episode.title}
                  className="w-full min-w-0 basis-full truncate font-medium font-sans text-[13px] text-on-surface lg:hidden"
                >
                  {episode.title}
                </p>
                <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2.5">
                  {/* 本文／プレビューの切替（狭幅のみ）。組み方向トグルと同じ視覚言語で揃える。 */}
                  <fieldset
                    aria-label="表示する面"
                    className="m-0 flex items-center gap-1 border-0 p-0 lg:hidden"
                  >
                    <button
                      type="button"
                      aria-pressed={pane === 'editor'}
                      onClick={() => setPane('editor')}
                      className={cn(
                        'flex h-9 items-center rounded-md px-3 font-sans text-xs transition-colors',
                        pane === 'editor'
                          ? 'bg-primary text-white'
                          : 'text-on-surface-variant hover:bg-surface-container-high',
                      )}
                    >
                      本文
                    </button>
                    <button
                      type="button"
                      aria-pressed={pane === 'preview' && !diffOpen}
                      onClick={() => {
                        setPane('preview')
                        setDiffOpen(false)
                      }}
                      className={cn(
                        'flex h-9 items-center rounded-md px-3 font-sans text-xs transition-colors',
                        pane === 'preview' && !diffOpen
                          ? 'bg-primary text-white'
                          : 'text-on-surface-variant hover:bg-surface-container-high',
                      )}
                    >
                      プレビュー
                    </button>
                    <button
                      type="button"
                      aria-pressed={pane === 'preview' && diffOpen}
                      onClick={() => {
                        setPane('preview')
                        setDiffOpen(true)
                      }}
                      className="h-9 rounded-md px-3 text-xs aria-pressed:bg-primary aria-pressed:text-white"
                    >
                      差分
                    </button>
                  </fieldset>
                  <Button
                    size="sm"
                    variant="outline"
                    title="現在の話を履歴に残して比較元にします（Ctrl / ⌘ + S）"
                    onClick={() => void saveVersion()}
                  >
                    版を保存
                  </Button>
                  {/* 記法の挿入（PC のみ。狭幅はキーボード直上の記法バーが担当する）。
                  選択があれば囲み、無ければ空の型を置く。ショートカットは EditorPane 側。 */}
                  <div className="flex flex-wrap items-center gap-1 max-lg:hidden">
                    <NotationButtons
                      scriptMode={work?.format === 'script'}
                      onApply={(kind) => editorRef.current?.applyNotation(kind)}
                    />
                    {work?.format === 'script' ? (
                      // 脚本の書き方（判別・字下げ・Tab 操作・自動で揃うもの）は ⓘ に畳む。
                      <FieldHelp
                        title="脚本の書き方"
                        description="行頭の書き方だけで柱・セリフ・ト書きを見分けます。字下げや余白は自動で揃います。"
                        className="ml-1"
                      >
                        <ul className="list-disc space-y-1 pl-5">
                          <li>
                            <strong>柱</strong>：行頭に ○
                            を付けて場所と時間を書きます。例「○公園（夕方）」
                          </li>
                          <li>
                            <strong>セリフ</strong>
                            ：行頭に話者名、続けて「」で書きます。例「ユイ「こんにちは」」。話者名の後ろに（声）のような補足を1つ付けられます
                          </li>
                          <li>
                            <strong>ト書き</strong>
                            ：柱でもセリフでもない行はすべてト書きです。プレビューと書き出しで自動的に3字下がるので、字下げを打つ必要はありません。人物が初めて登場するト書きでは、名前の後ろに年齢を付けます。例「ベンチに座るユイ（１７）」
                          </li>
                          <li>
                            <strong>場面転換</strong>：***
                            だけの行。プレビューと書き出しでは「×　　×　　×」になります
                          </li>
                        </ul>
                        <p>
                          自分で字下げしたいときは Tab で3字下げ、Shift+Tab
                          で解除できます。字下げした行で Enter
                          を押すと次の行も字下げのまま続きます。
                          行頭に「が来るト書き（例：「立入禁止」の看板がある。）は、字下げしておくとセリフと間違われません。
                        </p>
                        <p>
                          柱や場面転換の前の空行、！？の後ろの1マス、半角の英数字（全角に揃えます）は、打っても打たなくても仕上がりは同じです。
                          縦書きでは数字を漢数字で書くのが一般的です。
                        </p>
                        <p>
                          右のプレビューは20字×20行の原稿用紙で、枚数が分かります。書き出しは「書き出し」から
                          Word（A4／B5）かテキストを選べます。本文の下の「書式チェック」で確認候補を見られます。
                        </p>
                      </FieldHelp>
                    ) : null}
                  </div>
                  {/* 集中・行を中央には PC だけの機能（スマホは横書き・通常表示に固定）。 */}
                  {narrow ? null : (
                    <WritingModeControls
                      mode={writingMode}
                      onFocusEditor={() => editorRef.current?.focus()}
                    />
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  {isNovel ? (
                    <FixListButton
                      fixes={fixes}
                      blocks={draftBlocks}
                      onJump={(fix) => selectFix(locateFix(fix, store.getSnapshot().draft))}
                      onRemove={(decision) => {
                        if (proofreadRecord)
                          void saveProofread(undecide(proofreadRecord, decision, Date.now()))
                      }}
                      onOpenProofread={proofreadAvailable ? () => void enterProofread() : undefined}
                    />
                  ) : null}
                  <Button
                    variant="ghost"
                    size="sm"
                    ref={searchButtonRef}
                    aria-label="検索・置換"
                    aria-pressed={replaceOpen}
                    onClick={() => {
                      setPane('editor')
                      setReplaceOpen((v) => !v)
                    }}
                    className={cn(
                      'gap-1.5 text-on-surface-variant hover:text-primary',
                      replaceOpen && 'bg-accent text-primary',
                    )}
                  >
                    <Replace className="size-4" aria-hidden />
                    <span className="max-lg:hidden">検索・置換</span>
                  </Button>
                  {canUseStructure && plotRepo ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label="この話のプロット"
                      aria-pressed={plotPanelOpen}
                      onClick={() => {
                        setHistoryOpen(false)
                        setGlossaryPanelOpen(false)
                        setPlotPanelOpen((v) => !v)
                      }}
                      className={cn(
                        'gap-1.5 text-on-surface-variant hover:text-primary',
                        plotPanelOpen && 'bg-accent text-primary',
                      )}
                    >
                      <Milestone className="size-4" aria-hidden />
                      <span className="max-lg:hidden">プロット</span>
                    </Button>
                  ) : null}
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label="用語集パネル"
                    aria-pressed={glossaryPanelOpen}
                    onClick={() => {
                      setHistoryOpen(false)
                      setPlotPanelOpen(false)
                      setGlossaryPanelOpen((v) => !v)
                    }}
                    className={cn(
                      'gap-1.5 text-on-surface-variant hover:text-primary',
                      glossaryPanelOpen && 'bg-accent text-primary',
                    )}
                  >
                    <BookMarked className="size-4" aria-hidden />
                    <span className="max-lg:hidden">用語集</span>
                  </Button>
                </div>
              </div>

              {/* 本文＋プレビュー。lg 以上はドラッグで幅を調整可能な横並び、lg 未満は pane で切り替える（D-EDIT-2）。 */}
              <div ref={splitRef} className="flex min-h-0 flex-1">
                <div
                  style={
                    !narrow && !focusMode
                      ? { flexGrow: editorRatio * 100, flexShrink: 1, flexBasis: 0 }
                      : undefined
                  }
                  className={cn(
                    'relative flex min-w-0 flex-[1.3_1_0%] flex-col',
                    pane !== 'editor' && !focusMode && 'max-lg:hidden',
                    focusMode && 'border-r-0! bg-surface-container-lowest',
                  )}
                >
                  {/* 本文ペインのヘッダー（組み方向トグルを本文の直上に近接配置。PC のみ・集中時は隠す）。 */}
                  {!narrow && !focusMode ? (
                    <div className="flex h-9 shrink-0 items-center justify-between border-outline-variant/30 border-b bg-surface-container-low/70 px-4">
                      <span className="font-medium font-sans text-on-surface-variant text-xs">
                        本文
                      </span>
                      <fieldset
                        aria-label="本文の組み方向"
                        className="m-0 flex shrink-0 items-center gap-1 border-0 p-0"
                      >
                        {(['horizontal', 'vertical'] as const).map((direction) => {
                          const vertical = direction === 'vertical'
                          const selected = writingMode.vertical === vertical
                          return (
                            <button
                              key={direction}
                              type="button"
                              aria-pressed={selected}
                              onClick={() => {
                                if (!selected) writingMode.toggleVertical()
                                editorRef.current?.focus()
                              }}
                              className={cn(
                                'flex h-[24px] items-center rounded-md px-2.5 font-sans text-xs transition-colors',
                                selected
                                  ? 'bg-primary text-white'
                                  : 'text-on-surface-variant hover:bg-surface-container-high',
                              )}
                            >
                              {vertical ? '縦書き' : '横書き'}
                            </button>
                          )
                        })}
                      </fieldset>
                    </div>
                  ) : null}
                  <DraftEditor
                    store={store}
                    ref={editorRef}
                    focusMode={focusMode}
                    vertical={writingMode.vertical}
                    typewriter={writingMode.typewriter}
                    readOnly={state.workOperation !== 'idle'}
                    scriptMode={work?.format === 'script'}
                    onChange={onDraftChange}
                    onCaretChange={onCaretChange}
                    glossary={work?.glossary ?? EMPTY_GLOSSARY}
                    onCreateEntry={onCreateGlossaryEntry}
                  />
                  {replaceOpen && panelDraft !== null ? (
                    <div hidden={focusMode} className={focusMode ? 'hidden' : 'contents'}>
                      <WorkSearchPanel
                        key={work?.id ?? 'none'}
                        sources={searchSources}
                        episodeId={episode.id}
                        busy={state.workOperation !== 'idle'}
                        value={panelDraft}
                        onApply={async (next, count, keepOpen = false) => {
                          if (keepOpen) store.setDraft(next)
                          else if (work) {
                            // 全置換も本文の取り込みと同じく、退避成功後に書き換える。
                            // モーダルを閉じるまで Undo できるよう開いたままにする。
                            try {
                              await store.applyImportedBody({
                                workId: work.id,
                                episodeId: episode.id,
                                expected: panelDraft,
                                body: next,
                              })
                            } catch {
                              show('一括置換できませんでした。本文を確認してもう一度お試しください')
                              return false
                            }
                          }
                          show(`${count}件を置換しました`)
                          return true
                        }}
                        onJump={(match) => {
                          setPane('editor')
                          requestAnimationFrame(() =>
                            editorRef.current?.selectRange(match.start, match.end),
                          )
                        }}
                        onClose={closeSearch}
                        onReplace={async (sources, query, replacement, target) => {
                          if (!work) return false
                          const result = await store.replaceWorkMatches({
                            workId: work.id,
                            sources,
                            query,
                            replacement,
                            target,
                          })
                          if (result.committed)
                            show(result.warning ?? `${result.count}件を置換しました`)
                          return result.committed
                        }}
                        onUndo={async (entry) => {
                          if (!work) return false
                          if (
                            entry.mode === 'draft' &&
                            entry.changes.length === 1 &&
                            entry.changes[0]?.episodeId === episode.id
                          ) {
                            const [change] = entry.changes
                            if (store.getSnapshot().draft !== change.after) {
                              throw new Error('本文が変わったため元に戻せませんでした')
                            }
                            store.setDraft(change.before)
                            show('置換を元に戻しました')
                            return true
                          }
                          const result = await store.restoreWorkReplacements({
                            workId: work.id,
                            changes: entry.changes,
                          })
                          if (result.committed) show(result.warning ?? '置換を元に戻しました')
                          return result.committed
                        }}
                        onNavigate={async (sources, query, match) => {
                          if (!work) return
                          const range = await store.navigateWorkMatch({
                            workId: work.id,
                            sources,
                            query,
                            match,
                          })
                          setPane('editor')
                          requestAnimationFrame(() =>
                            editorRef.current?.selectRange(range.start, range.end),
                          )
                        }}
                      />
                    </div>
                  ) : null}
                </div>
                <ResizeHandle
                  label="本文とプレビューの幅を調整"
                  value={Math.round(editorRatio * 100)}
                  min={Math.round(EDITOR_RATIO_MIN * 100)}
                  max={Math.round(EDITOR_RATIO_MAX * 100)}
                  onDrag={(clientX) => {
                    const rect = splitRef.current?.getBoundingClientRect()
                    if (!rect || rect.width <= 0) return
                    setEditorRatio((clientX - rect.left) / rect.width)
                  }}
                  onStep={(dir) => setEditorRatio(editorRatio + dir * 0.03)}
                  onReset={resetEditorRatio}
                  className={cn('max-lg:hidden', focusMode && 'hidden!')}
                />
                <div
                  style={
                    !narrow && !focusMode
                      ? { flexGrow: (1 - editorRatio) * 100, flexShrink: 1, flexBasis: 0 }
                      : undefined
                  }
                  className={cn(
                    'flex min-w-0 flex-[1_1_0%] flex-col',
                    pane !== 'preview' && 'max-lg:hidden',
                    focusMode && 'hidden!',
                  )}
                >
                  {/* プレビューペインのヘッダー（組み方向トグルをプレビューの直上に近接配置）。 */}
                  <div
                    className={cn(
                      'flex h-9 shrink-0 items-center justify-between border-outline-variant/30 border-b bg-surface-container-low/70 px-2',
                      diffOpen && 'max-lg:hidden',
                    )}
                  >
                    <div className="flex gap-1 max-lg:hidden">
                      {(['プレビュー', '差分'] as const).map((label, i) => (
                        <button
                          key={label}
                          type="button"
                          aria-pressed={diffOpen === (i === 1)}
                          onClick={() => setDiffOpen(i === 1)}
                          className="whitespace-nowrap rounded-md px-2 py-1 text-xs aria-pressed:bg-primary aria-pressed:text-white"
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                    {!diffOpen && (
                      <fieldset
                        aria-label="プレビューの組み方向"
                        className="m-0 flex items-center gap-1 border-0 p-0"
                      >
                        <button
                          type="button"
                          aria-pressed={orientation === 'horizontal'}
                          onClick={() => setOrientation('horizontal')}
                          className={cn(
                            'flex h-[24px] items-center rounded-md px-2.5 font-sans text-xs transition-colors',
                            orientation === 'horizontal'
                              ? 'bg-primary text-white'
                              : 'text-on-surface-variant hover:bg-surface-container-high',
                          )}
                        >
                          横書き
                        </button>
                        <button
                          type="button"
                          aria-pressed={orientation === 'vertical'}
                          onClick={() => setOrientation('vertical')}
                          className={cn(
                            'flex h-[24px] items-center rounded-md px-2.5 font-sans text-xs transition-colors',
                            orientation === 'vertical'
                              ? 'bg-primary text-white'
                              : 'text-on-surface-variant hover:bg-surface-container-high',
                          )}
                        >
                          縦書き
                        </button>
                      </fieldset>
                    )}
                  </div>
                  <div className="min-h-0 flex-1">
                    {diffOpen && (focusMode || (narrow && pane === 'editor')) ? null : diffOpen ? (
                      <LiveDiff
                        vertical={writingMode.vertical}
                        versions={versions}
                        selected={selected}
                        initial={baseline.text}
                        text={displayText}
                        onSelect={selectVersion}
                      />
                    ) : scriptPages ? (
                      <ScriptSheetView pages={scriptPages} preset={sheetPreset} />
                    ) : (
                      <PreviewPane
                        htmlParts={previewHtmlParts}
                        ref={followRef}
                        getPosition={getPreviewPosition}
                        followActive={!focusMode && (!narrow || pane === 'preview')}
                        onRefClick={onRefClick}
                        orientation={orientation}
                      />
                    )}
                  </div>
                </div>
              </div>

              {/* ステータスバー */}
              <div
                className={cn(
                  'flex h-[38px] shrink-0 items-center justify-between border-outline-variant/30 border-t bg-surface-container-lowest px-4 max-lg:h-7',
                  focusMode && 'hidden!',
                )}
              >
                {/* 狭幅は縦を本文に譲る（TopAppBar+ツールバー+ここで既に 120px 超を消費している）。 */}
                <span className="font-sans text-[11px] text-on-surface-variant/60 max-lg:hidden">
                  自動保存 ON
                </span>
                <span className="font-sans text-[12px] text-on-surface-variant tabular-nums">
                  {!focusMode && <DraftCounts store={store} />}
                  {todayNet !== null
                    ? ` ・ 今日 ${todayNet >= 0 ? '+' : ''}${todayNet.toLocaleString('ja-JP')}字`
                    : ''}
                </span>
              </div>
            </div>
          ) : work ? (
            <div className="relative flex flex-1 flex-col items-center justify-center gap-4 p-8">
              <Button
                ref={searchButtonRef}
                aria-label="検索・置換"
                onClick={() => setReplaceOpen((v) => !v)}
              >
                検索・置換
              </Button>
              {replaceOpen ? (
                <WorkSearchPanel
                  sources={searchSources}
                  value=""
                  busy={false}
                  onApply={() => {}}
                  onNavigate={async () => {}}
                  onReplace={async () => {}}
                  onClose={closeSearch}
                />
              ) : null}
              <button
                type="button"
                onClick={() => setNewEpisodeOpen(true)}
                className="group flex flex-col items-center justify-center rounded-xl border-2 border-outline-variant/50 border-dashed px-12 py-10 font-sans text-on-surface-variant transition-colors hover:bg-surface-container-low"
              >
                <div className="mb-4 flex size-12 items-center justify-center rounded-full bg-surface-container-highest transition-colors group-hover:bg-primary group-hover:text-on-primary">
                  <Plus className="size-5" />
                </div>
                <h3 className="font-semibold font-serif text-lg text-on-surface">
                  新しいエピソードを追加
                </h3>
                <p className="text-sm">白紙から書き始める</p>
              </button>
            </div>
          ) : (
            <div className="flex flex-1 items-center justify-center p-8 text-center text-on-surface-variant text-sm">
              ライブラリから作品を開いてください
            </div>
          )}
        </ErrorBoundary>

        <TitlePromptDialog
          open={newEpisodeOpen}
          onOpenChange={setNewEpisodeOpen}
          title="新しいエピソード"
          description="この作品に追加する話のタイトルを入力します。"
          label="話タイトル"
          placeholder={`第${(work?.episodes.length ?? 0) + 1}話`}
          defaultValue={`第${(work?.episodes.length ?? 0) + 1}話`}
          submitLabel="追加"
          maxLength={EPISODE_TITLE_MAX}
          onSubmit={(title) => void store.createEpisode(title)}
        />
        {/* 話タイトルの変更（現在のタイトルをプリフィル・本文には影響しない）。 */}
        <TitlePromptDialog
          open={renameEpisodeTarget !== null}
          onOpenChange={(o) => {
            if (!o) setRenameEpisodeTarget(null)
          }}
          title="話のタイトルを変更"
          description="この話の表示名を変更します。本文には影響しません。"
          label="話タイトル"
          defaultValue={renameEpisodeTarget?.title ?? ''}
          submitLabel="変更"
          maxLength={EPISODE_TITLE_MAX}
          onSubmit={(title) => {
            if (renameEpisodeTarget) void store.renameEpisode(renameEpisodeTarget.id, title)
          }}
        />
        {/* 用語集パネルからの編集（名前の変更も同じダイアログ。旧名は自動で別名に残る）。 */}
        <GlossaryEntryForm
          open={editEntry !== null}
          onOpenChange={(o) => {
            if (!o) setEditEntryId(null)
          }}
          mode="edit"
          initial={editEntry ?? undefined}
          onSubmit={async (values) => {
            if (editEntry) await submitEntryEdit(editEntry, values)
          }}
          glossary={work?.glossary ?? []}
          onCreateEntry={createPlainGlossaryEntry}
        />
        {/* クイック作成（未解決 @参照・GlossaryPeek・推敲画面の「用語集に登録」）。 */}
        <GlossaryEntryForm
          open={quickCreate !== null}
          onOpenChange={(o) => {
            if (!o) setQuickCreate(null)
          }}
          mode="create"
          initial={quickCreate ?? undefined}
          onSubmit={async (values) => {
            await store.addGlossaryEntry({ name: values.name, ...formValuesToFieldPatch(values) })
            registerCreatedRef.current = true
          }}
          glossary={work?.glossary ?? []}
          onCreateEntry={createPlainGlossaryEntry}
          onCloseAutoFocus={onQuickCreateCloseAutoFocus}
        />
        {importDraft && (
          <EpisodeImportDialog
            opened={importDraft}
            current={currentDraft}
            onClose={() => setImportDraft(null)}
            onOpenFullImport={onNavigateImport}
            onCommit={async (draft, body) => {
              await store.applyImportedBody({ ...draft, expected: draft.draft, body })
              setUndoImport({ draft, imported: body })
              show('本文を取り込みました')
            }}
          />
        )}
        {work ? (
          <WorkMetaDialog
            open={metaOpen}
            onOpenChange={setMetaOpen}
            initial={{
              title: work.title,
              author: work.author,
              description: work.description,
              synopsis: work.synopsis,
              coverImage: work.coverImage,
              format: work.format,
            }}
            onSubmit={(values) => void store.updateWorkMeta(work.id, values)}
          />
        ) : null}
        <ConfirmDialog
          open={deleteEpisodeTarget !== null}
          onOpenChange={(o) => {
            if (!o) setDeleteEpisodeTarget(null)
          }}
          title="この話を削除しますか？"
          description={
            deleteEpisodeTarget
              ? `「${deleteEpisodeTarget.title}」を削除します。この操作は取り消せません。`
              : undefined
          }
          confirmLabel="削除する"
          onConfirm={() => {
            if (deleteEpisodeTarget) void store.deleteEpisode(deleteEpisodeTarget.id)
          }}
        />
      </AppShell>
    </div>
  )
})
