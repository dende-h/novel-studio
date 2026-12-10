import { ArrowLeft, Plus, Search, Trash2, X } from 'lucide-react'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { GAME_FEATURES } from '@/core/game/features'
import {
  type Appearances,
  categoriesOf,
  matchesQuery,
  PERSON_CATEGORY,
  publicTextOf,
  resolvedNameSet,
  resolveRef,
  sortEntries,
} from '@/core/glossary'
import {
  type AnyDialogQuestion,
  answerOf,
  answerPublic,
  DIALOG_VERSION,
  type DialogSummary,
  dialogRecordDiff,
  dialogStarted,
  dialogSummaryOf,
  parseAliasInput,
  toggleAnswerPublic,
  withDialogAnswer,
  withoutDialogAnswer,
} from '@/core/glossary/dialog'
import { type DialogSession, markSaved } from '@/core/glossary/dialogSession'
import { applyGlossaryFieldPatch, type GlossaryFieldPatch } from '@/core/glossary/patch'
import type { GlossaryEntry } from '@/core/schema'
import type { GameAssetRepository } from '@/core/storage/gameAssetRepository'
import { cn } from '@/lib/utils'
import { thumbnailToDataUrl } from '@/ui/_utils/imageResizer'
import { ConfirmDialog } from '@/ui/components/ConfirmDialog/confirm-dialog'
import { FeatureIntro } from '@/ui/components/FeatureIntro/feature-intro'
import {
  formValuesToFieldPatch,
  GLOSSARY_CATEGORIES,
  type GlossaryFormValues,
} from '@/ui/components/GlossaryEntryForm/glossary-entry-form'
import { GlossaryEntryDetail } from '@/ui/components/GlossaryPeek/entry-detail'
import { DialogNoteSection } from '@/ui/components/GlossaryView/dialog-note-section'
import { DialogPane } from '@/ui/components/GlossaryView/dialog-pane'
import { Pill } from '@/ui/components/GlossaryView/pill'
import { SpriteSection } from '@/ui/components/GlossaryView/sprite-section'
import { VisibilityLabel } from '@/ui/components/GlossaryView/visibility-label'
import { NotationField } from '@/ui/components/NotationField/notation-field'
import { NotationHelpButton } from '@/ui/components/NotationField/notation-help'
import { Button } from '@/ui/components/ui/button'
import { Input } from '@/ui/components/ui/input'
import { Label } from '@/ui/components/ui/label'
import { ZoomableImage } from '@/ui/components/ui/zoomable-image'
import type { NewGlossaryEntry } from '@/ui/store/editorStore'

/**
 * 用語集のメイン画面。**左：項目の一覧（検索・カテゴリ絞り込み）／右：選んだ項目の編集**の
 * 二枚看板（世界観設定・ビートシートと同じ型）。
 *
 * 以前はカード一覧＋閲覧・編集モーダルだったが、用語集は「読みながら直す・項目を渡り歩く」
 * 時間が長い画面なので、1 件ごとにダイアログを開閉するより、切り替えながらその場で書ける
 * 方が速い。公開情報・作者メモは記法つき（@ / [[ サジェスト・プレビュー）。プレビューの
 * [[用語]] クリックは**右のチラ見ドロワー**で開く（本文エディタの用語集パネルと同じ見方）。
 * 編集対象は切り替えない＝書いている場所を失わない。切り替えたいときはチラ見の
 * 「この項目を編集」か、左の一覧・検索から。
 *
 * 右ペインは「フォーム｜対話」の二面（11-glossary-dialog.md）。対話は決まった質問に一問ずつ
 * 答えて項目を育てる入口で、「＋ 新しく登録」は対話で開く（D-DLG-ENTRY）。新規は**下書き**として
 * 手元に置き、「用語集に登録」で初めて保存する。既存の項目はフォームで開く（今までの操作は変えない）。
 *
 * 狭い画面（md 未満）では一覧と編集を切り替え式にする（選ぶと編集・← で一覧へ戻る）。
 */

/** 対話ペインが保存する差分（対話ノートは鍵ごと・分類・読み・別名・公開情報）。渡した欄だけ書き換える。 */
export type GlossaryDialogPatch = Pick<
  GlossaryFieldPatch,
  'dialogPatch' | 'dialogVersion' | 'category' | 'reading' | 'aliases' | 'summary'
>

interface GlossaryViewProps {
  entries: GlossaryEntry[]
  /** 開いている作品のタイトル（サブタイトル表示用・任意）。 */
  workTitle?: string
  /** entry の登場話数・参照回数（findAppearances を App が束縛して渡す）。 */
  getAppearances: (entry: GlossaryEntry) => Appearances
  /** 新規作成（下書きの欄をそのまま渡す。空の欄の畳み方は store が持つ）。作成した entry の id を返す。重複などは reject。 */
  onCreate: (input: NewGlossaryEntry) => Promise<string>
  onUpdate: (id: string, values: GlossaryFormValues) => Promise<void> | void
  /**
   * 対話ペインからの保存。**変わった欄だけ**のパッチ（対話ノート・分類・公開情報）＝フォームの
   * 他の欄や同期で届いた値を巻き込まない（CLAUDE.md「1欄だけの更新で他の欄を落とさない」）。
   */
  onUpdateDialog: (id: string, patch: GlossaryDialogPatch) => Promise<void> | void
  onRename: (id: string, newName: string, opts: { rewriteBody: boolean }) => Promise<void> | void
  onDelete: (id: string) => void
  /** サジェストの「＋ 用語集に登録」（名前だけのクイック作成・作成した名前を返す）。 */
  onCreateEntry?: (name: string) => Promise<string | null>
  /** ゲーム素材の置き場所（渡されたときだけ、人物 entry に「立ち絵」欄が出る。PC 限定）。 */
  gameAssetRepo?: GameAssetRepository
}

/** 下書きの id（登録前の新規項目。一覧には出ない）。 */
const DRAFT_ID = '__glossary_draft__'
/** 「対話の途中」の絞り込み（分類チップの末尾・D-DLG-LIST）。 */
const DIALOG_FILTER = '__dialog_in_progress__'

type PaneTab = 'form' | 'dialog'

/** 名前の前に何か書いてあるか（捨てるときに確認する。分類だけなら聞かない）。 */
const draftHasContent = (d: GlossaryEntry) =>
  dialogStarted(d) ||
  !!d.reading ||
  d.aliases.length > 0 ||
  !!d.summary ||
  !!d.body ||
  !!d.authorNote ||
  !!d.thumbnail
/**
 * 名前がまだ無い新しい項目（登録前）。名前を答える／入れると用語集に登録され、以後は答えるたびに
 * 保存される（D-DLG-ENTRY）。作るたびに別の id にする＝作り直したとき、編集面と対話が新しく立ち上がる。
 */
let draftSeq = 0
const newDraft = (): GlossaryEntry => ({
  id: `${DRAFT_ID}${++draftSeq}`,
  name: '',
  aliases: [],
  createdAt: 0,
  updatedAt: 0,
})

/** 登録前の項目の欄を、作成の入力に写す（空の欄の畳み方は store が持つ）。 */
const toCreateInput = (d: GlossaryEntry, name: string): NewGlossaryEntry => ({
  name: name.trim(),
  aliases: d.aliases,
  category: d.category,
  reading: d.reading,
  summary: publicTextOf(d) || undefined,
  authorNote: d.authorNote,
  thumbnail: d.thumbnail,
  dialog: d.dialog,
  dialogVersion: d.dialogVersion,
})

export function GlossaryView({
  entries,
  workTitle,
  getAppearances,
  onCreate,
  onUpdate,
  onUpdateDialog,
  onRename,
  onDelete,
  onCreateEntry,
  gameAssetRepo,
}: GlossaryViewProps) {
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState<string | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  // 名前がまだ無い新しい項目（登録前）。選択中は一覧の選択を持たない。名前が入ると登録される。
  const [draft, setDraft] = useState<GlossaryEntry | null>(null)
  const [tab, setTab] = useState<PaneTab>('form')
  // 名前を答えて登録された項目へ引き継ぐ会話（同じ会話を、登録された項目で続ける）。
  // 会話が無ければ「名前だけで作った項目」＝共通 4 問（読み・別名・公開情報）も対話で聞く。
  // 開いた項目が一度使ったら捨てる（別の項目へ移るとき）＝あとで開き直したときに古い会話へ戻らない。
  const handover = useRef<{ id: string; session?: DialogSession } | null>(null)
  // 登録の途中（名前を答えてから登録が終わるまで）。その間の変更は登録された項目への更新に回す
  // ＝二重に登録しない。
  const creating = useRef<{ promise: Promise<string>; session?: DialogSession } | null>(null)
  // 登録が終わって画面が登録された項目に切り替わった（draft が消えた）時点で鍵を外す
  // ＝登録の直後に届いた答えが、古い draft を見てもう一度登録しない。
  useEffect(() => {
    if (draft === null) creating.current = null
  }, [draft])
  // 名前の前に書いた内容を捨てて別の操作へ進む確認（進む先を持つ）。
  const [discardThen, setDiscardThen] = useState<(() => void) | null>(null)
  // 一覧・プレビューからの操作（未解決の [[用語]] の登録など）の失敗。
  const [notice, setNotice] = useState<string | null>(null)
  // プレビューの [[用語]] クリックで開くチラ見ドロワーの対象。
  const [peekId, setPeekId] = useState<string | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<GlossaryEntry | null>(null)

  const categories = useMemo(() => categoriesOf(entries), [entries])
  // 対話の状態は項目ごとに 1 回だけ計算する（一覧の行・絞り込み・件数が共用）。
  const dialogStates = useMemo(() => {
    const map = new Map<string, DialogSummary>()
    for (const e of entries) map.set(e.id, dialogSummaryOf(e))
    return map
  }, [entries])
  const inProgressCount = useMemo(
    () => entries.filter((e) => dialogStates.get(e.id)?.status === 'inProgress').length,
    [entries, dialogStates],
  )
  const visible = useMemo(() => {
    const byQuery = entries.filter((e) => matchesQuery(e, query))
    const byCat =
      category === DIALOG_FILTER
        ? byQuery.filter((e) => dialogStates.get(e.id)?.status === 'inProgress')
        : category
          ? byQuery.filter((e) => (e.category ?? '').trim() === category)
          : byQuery
    return sortEntries(byCat)
  }, [entries, query, category, dialogStates])
  const resolvedNames = useMemo(() => resolvedNameSet(entries), [entries])

  const selected = selectedId ? (entries.find((e) => e.id === selectedId) ?? null) : null
  const current = draft ?? selected
  // 開いている項目の対話の状態（下書きは一覧に無いので、ここで 1 回だけ計算する）
  const currentDialog = useMemo(
    () => (draft ? dialogSummaryOf(draft) : selected ? dialogStates.get(selected.id) : undefined),
    [draft, selected, dialogStates],
  )
  const peeked = peekId ? (entries.find((e) => e.id === peekId) ?? null) : null
  // 選択・チラ見していた項目が消えたら（削除・同期）閉じる＝空の面が残らない。
  useEffect(() => {
    if (selectedId && !entries.some((e) => e.id === selectedId)) setSelectedId(null)
    if (peekId && !entries.some((e) => e.id === peekId)) setPeekId(null)
  }, [entries, selectedId, peekId])
  // 「対話の途中」が空になったら絞り込みを解く（チップも消えるので）。
  useEffect(() => {
    if (category === DIALOG_FILTER && inProgressCount === 0) setCategory(null)
  }, [category, inProgressCount])

  // 名前の前に書いた内容は登録されていない＝タブを閉じる・再読み込みの前に確認を出す。
  const draftDirty = draft !== null && draftHasContent(draft)
  useEffect(() => {
    if (!draftDirty) return
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      // Safari と古い Chrome は preventDefault だけでは確認を出さない。
      e.returnValue = ''
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [draftDirty])

  /** 名前の前に何か書いた項目を開いていれば、確認してから進む。 */
  const guardDraft = (go: () => void) => {
    if (draftDirty) setDiscardThen(() => go)
    else go()
  }
  const selectEntry = (id: string) =>
    guardDraft(() => {
      handover.current = null
      setDraft(null)
      setSelectedId(id)
      setTab('form')
      setPeekId(null)
      setNotice(null)
    })
  /**
   * 用語集に登録し、その項目を開く（下書きの名前が入ったとき・未解決の [[用語]] から）。
   * 対話の途中なら会話ごと引き継ぐ。会話が無ければ共通 4 問も対話で聞く。重複などは reject。
   */
  const createAndOpen = async (
    input: NewGlossaryEntry,
    session: DialogSession | undefined,
    nextTab: PaneTab,
  ) => {
    const id = await onCreate(input)
    // 登録を待つ間に進んだ会話（次の答え）があれば、そちらを引き継ぐ。
    const latest = creating.current?.session ?? session
    handover.current = { id, session: latest ? markSaved(latest) : undefined }
    setDraft(null)
    setSelectedId(id)
    setTab(nextTab)
    setPeekId(null)
    setNotice(null)
    return id
  }
  /** 「＋ 新しく登録」＝名前の無い新しい項目を対話で開く。 */
  const startDraft = () =>
    guardDraft(() => {
      handover.current = null
      setDraft(newDraft())
      setSelectedId(null)
      setTab('dialog')
      setPeekId(null)
      setNotice(null)
    })

  /** プレビューの [[用語]] クリック：解決済み→チラ見、未解決→その名前で登録して対話で開く。 */
  const jumpToRef = (name: string) => {
    const hit = resolveRef(name, entries)
    if (hit) setPeekId(hit.id)
    else
      guardDraft(() => {
        createAndOpen({ name: name.trim() }, undefined, 'dialog').catch((e: unknown) => {
          setNotice(
            `「${name.trim()}」を登録できませんでした。${e instanceof Error ? e.message : ''}`.trim(),
          )
        })
      })
  }

  /** 対話ペイン・対話ノートからの変更を、登録済みの項目へ差分で保存する（変わった欄だけ）。 */
  const updateFromDialog = async (id: string, next: GlossaryEntry, prev: GlossaryEntry) => {
    // 名前の「直す」は改名（前の名前は別名へ退避）＝ほかの欄より先に。
    const name = next.name.trim()
    if (name !== '' && name !== prev.name.trim()) {
      await onRename(id, name, { rewriteBody: false })
    }
    const patch: GlossaryDialogPatch = {}
    if (next.dialog !== prev.dialog) {
      const diff = dialogRecordDiff(prev.dialog, next.dialog)
      if (Object.keys(diff).length > 0) {
        patch.dialogPatch = diff
        patch.dialogVersion = DIALOG_VERSION
      }
    }
    if ((next.category ?? '') !== (prev.category ?? '')) {
      // 空は未設定（formValuesToFieldPatch と同じ畳み方）
      patch.category = next.category?.trim() || undefined
    }
    if ((next.reading ?? '') !== (prev.reading ?? '')) {
      patch.reading = next.reading?.trim() || undefined
    }
    if (next.aliases.join('\u0000') !== prev.aliases.join('\u0000')) {
      patch.aliases = next.aliases
    }
    if (publicTextOf(next) !== publicTextOf(prev)) patch.summary = publicTextOf(next)
    if (Object.keys(patch).length > 0) await onUpdateDialog(id, patch)
  }

  return (
    <div className="flex min-h-0 min-w-0 flex-1 bg-surface">
      <div className="mx-auto flex min-h-0 w-full min-w-0 max-w-[1200px] flex-1 flex-col gap-3 px-5 pt-7 md:px-8">
        {/* ヘッダ（1 行に畳む＝下の一覧と編集面に高さを渡す） */}
        <header className="shrink-0">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <h1 className="font-semibold font-serif text-[24px] text-on-surface">用語集</h1>
            <p className="text-[12.5px] text-on-surface-variant">
              {workTitle ? `「${workTitle}」・${entries.length}項目` : `${entries.length}項目`}
            </p>
          </div>
          {/* 用語集は公開される器。設定やネタバレの行き先を最初に示して、書き分けで迷わせない。 */}
          <p className="mt-0.5 text-[12px] text-on-surface-variant/70">
            本文やプロットから @ で呼び出せる、作品の事典です。投稿すると読者にも見えます
            （作品の決め事やネタバレは、プロットの「世界観設定」へ）。
          </p>
          <FeatureIntro feature="glossary" />
        </header>

        <div className="flex min-h-0 flex-1 items-stretch gap-6">
          {/* 左：検索・絞り込み・項目一覧。狭幅では選択中（下書き含む）は隠して編集面に譲る。 */}
          <nav
            aria-label="用語集の項目"
            className={cn(
              'w-full flex-col gap-2.5 pb-6 md:flex md:w-[17rem] md:shrink-0',
              current ? 'hidden' : 'flex',
            )}
          >
            {/* 「＋ 新しく登録」は対話で開く（D-DLG-ENTRY）。 */}
            <Button onClick={() => startDraft()} size="sm" className="w-full gap-1.5">
              <Plus className="size-4" />
              新しく登録
            </Button>
            <div className="relative">
              <Search className="-translate-y-1/2 absolute top-1/2 left-2.5 size-3.5 text-on-surface-variant/60" />
              <Input
                aria-label="用語集を検索"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="名前・別名・読みで検索"
                className="h-9 pl-8 text-[13px]"
              />
            </div>
            {categories.length > 0 || inProgressCount > 0 ? (
              <fieldset
                className="m-0 flex min-w-0 flex-wrap items-center gap-1 border-0 p-0"
                aria-label="カテゴリで絞り込み"
              >
                <Pill
                  label="すべて"
                  active={category === null}
                  pressed={category === null}
                  className="px-2.5 text-[11.5px]"
                  onClick={() => setCategory(null)}
                />
                {categories.map((c) => (
                  <Pill
                    key={c}
                    label={c}
                    active={category === c}
                    pressed={category === c}
                    className="px-2.5 text-[11.5px]"
                    onClick={() => setCategory((cur) => (cur === c ? null : c))}
                  />
                ))}
                {inProgressCount > 0 ? (
                  <Pill
                    label={`対話の途中 ${inProgressCount}`}
                    active={category === DIALOG_FILTER}
                    pressed={category === DIALOG_FILTER}
                    className="px-2.5 text-[11.5px]"
                    onClick={() =>
                      setCategory((cur) => (cur === DIALOG_FILTER ? null : DIALOG_FILTER))
                    }
                  />
                ) : null}
              </fieldset>
            ) : null}
            {visible.length === 0 ? (
              <p className="px-1 py-8 text-center text-[12.5px] text-on-surface-variant">
                {entries.length === 0
                  ? 'まだ用語集がありません。「新しく登録」または本文の @ から追加できます。'
                  : '条件に合う項目がありません。'}
              </p>
            ) : (
              <ul className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto">
                {visible.map((entry) => (
                  <EntryRow
                    key={entry.id}
                    entry={entry}
                    dialog={dialogStates.get(entry.id) ?? EMPTY_SUMMARY}
                    active={entry.id === selectedId && draft === null}
                    used={getAppearances(entry).refCount > 0}
                    onClick={() => selectEntry(entry.id)}
                  />
                ))}
              </ul>
            )}
          </nav>

          {/* 右：選んだ項目（または新規の下書き）の編集面。狭幅では未選択のとき隠して一覧に譲る。 */}
          <section
            aria-label="項目の編集"
            className={cn(
              'min-h-0 min-w-0 flex-1 flex-col overflow-y-auto pb-10 md:flex',
              current ? 'flex' : 'hidden',
            )}
          >
            {notice ? (
              <p role="alert" className="mb-2 text-[12.5px] text-destructive">
                {notice}
              </p>
            ) : null}
            {current ? (
              <EntryEditor
                key={current.id}
                entry={current}
                unsaved={draft !== null}
                askBase={handover.current?.id === current.id}
                initialSession={
                  handover.current?.id === current.id ? handover.current.session : undefined
                }
                tab={tab}
                onTabChange={setTab}
                dialog={currentDialog ?? EMPTY_SUMMARY}
                appearances={draft ? { episodeIds: [], refCount: 0 } : getAppearances(current)}
                entries={entries}
                resolvedNames={resolvedNames}
                onCommitValues={async (values) => {
                  // 登録前は保存済みの項目と同じ写像・同じ畳み方で手元の entry に当てる。
                  if (draft) {
                    setDraft((d) =>
                      d ? applyGlossaryFieldPatch(d, formValuesToFieldPatch(values), 0) : d,
                    )
                  } else await onUpdate(current.id, values)
                }}
                onCommitName={async (name) => {
                  // 登録前：名前が入った時点で用語集に登録し、その項目を開く（フォームのまま）。
                  if (draft) await createAndOpen(toCreateInput(draft, name), undefined, 'form')
                  else await onRename(current.id, name, { rewriteBody: false })
                }}
                onDialogChange={async (next, prev, session) => {
                  if (draft) {
                    // 登録の途中に届いた変更（登録を待たずに次を答えた）は、登録された項目へ。
                    if (creating.current) {
                      if (session) creating.current.session = session
                      await updateFromDialog(await creating.current.promise, next, prev)
                      return
                    }
                    // 名前を答えたら登録（会話ごと引き継ぐ）。それまでは手元に置く。
                    if (next.name.trim() !== '') {
                      const promise = createAndOpen(toCreateInput(next, next.name), session, tab)
                      creating.current = { promise }
                      try {
                        await promise
                      } catch (e) {
                        creating.current = null
                        throw e
                      }
                    } else setDraft(next)
                    return
                  }
                  await updateFromDialog(current.id, next, prev)
                }}
                onRequestDelete={() => {
                  if (draft) setDraft(null)
                  else setDeleteTarget(current)
                }}
                onCreateEntry={onCreateEntry}
                onRefClick={jumpToRef}
                onBack={() =>
                  guardDraft(() => {
                    handover.current = null
                    if (draft) setDraft(null)
                    else setSelectedId(null)
                  })
                }
                assetRepo={gameAssetRepo}
              />
            ) : (
              <div className="flex flex-1 items-center justify-center px-6">
                <p className="max-w-[26rem] text-center text-[13px] text-on-surface-variant/70 leading-relaxed">
                  左の一覧から項目を選ぶと、ここで編集できます。
                  <br />
                  公開情報・作者メモでは @ や [[ で他の用語を呼び出せます。
                </p>
              </div>
            )}
          </section>
        </div>
      </div>

      {/* プレビューの [[用語]] クリックで開くチラ見ドロワー。本文・プロットの用語集パネルと
          同じく、コンテンツ幅の内側ではなく**メイン領域の右端に全高**で出す。
          編集面はそのまま＝参照しながら書き続けられる。 */}
      {peeked ? (
        <aside
          aria-label="用語のチラ見"
          className="flex w-[min(300px,85vw)] shrink-0 flex-col border-outline-variant/30 border-l bg-surface-container-lowest font-sans"
        >
          <div className="flex shrink-0 items-center justify-between border-outline-variant/30 border-b px-4 py-3">
            <span className="font-medium text-[12px] text-on-surface tracking-widest">
              用語のチラ見
            </span>
            <button
              type="button"
              onClick={() => setPeekId(null)}
              aria-label="チラ見を閉じる"
              className="-mr-1.5 flex size-7 items-center justify-center rounded-md text-on-surface-variant transition-colors hover:text-on-surface"
            >
              <X className="size-4" aria-hidden />
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">
            <div className="flex flex-col gap-2.5 px-4 py-4">
              <GlossaryEntryDetail
                entry={peeked}
                appearances={getAppearances(peeked)}
                editLabel="この項目を編集"
                onEdit={() => selectEntry(peeked.id)}
              />
            </div>
          </div>
        </aside>
      ) : null}

      {/* 名前の前に書いた内容を捨てる確認 */}
      <ConfirmDialog
        open={discardThen !== null}
        onOpenChange={(o) => {
          if (!o) setDiscardThen(null)
        }}
        title="書きかけの項目を捨てますか？"
        description="名前がまだ無いので、用語集には登録されていません。捨てると、ここまでの内容は残りません。"
        confirmLabel="捨てる"
        onConfirm={() => {
          const go = discardThen
          setDiscardThen(null)
          setDraft(null)
          go?.()
        }}
      />

      {/* 削除確認 */}
      <ConfirmDialog
        open={deleteTarget !== null}
        onOpenChange={(o) => {
          if (!o) setDeleteTarget(null)
        }}
        title="この項目を削除しますか？"
        description={
          deleteTarget
            ? `「${deleteTarget.name}」を用語集から削除します。本文中の参照は残り、未解決リンクになります。`
            : undefined
        }
        confirmLabel="削除する"
        onConfirm={() => {
          if (deleteTarget) onDelete(deleteTarget.id)
        }}
      />
    </div>
  )
}

/** 現在値から GlossaryFormValues を組む（1 フィールドずつ差し替えて確定する土台）。 */
function valuesOf(e: GlossaryEntry): GlossaryFormValues {
  return {
    name: e.name,
    aliases: e.aliases,
    category: e.category ?? '',
    reading: e.reading ?? '',
    // 公開情報は概要＋旧・詳細の結合＝一度でも保存すれば summary へ一本化される。
    summary: publicTextOf(e),
    authorNote: e.authorNote ?? '',
    thumbnail: e.thumbnail ?? '',
  }
}

/**
 * 左カラムの 1 行（サムネ or 頭文字・名前・分類と使用状況）。対話を始めた項目だけ進み具合を出す
 * （途中＝細いバーと n/m、済み＝✓・D-DLG-LIST）。手を付けていない項目は今までの見た目のまま。
 */
const EMPTY_SUMMARY: DialogSummary = {
  status: 'none',
  progress: { done: 0, total: 0, later: 0 },
}

function EntryRow({
  entry,
  dialog,
  active,
  used,
  onClick,
}: {
  entry: GlossaryEntry
  dialog: DialogSummary
  active: boolean
  used: boolean
  onClick: () => void
}) {
  const initial = entry.name.trim().charAt(0) || '？'
  const { status } = dialog
  const progress = status === 'inProgress' ? dialog.progress : null
  return (
    <li>
      <button
        type="button"
        onClick={onClick}
        aria-current={active ? 'true' : undefined}
        aria-label={`「${entry.name}」を編集`}
        className={cn(
          'flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left transition-colors',
          active
            ? 'bg-secondary-container text-on-secondary-container'
            : 'text-on-surface hover:bg-surface-container-high',
        )}
      >
        {entry.thumbnail ? (
          <img
            src={entry.thumbnail}
            alt=""
            className="size-8 shrink-0 rounded-md border border-outline-variant/30 object-cover"
          />
        ) : (
          <span
            aria-hidden="true"
            className="flex size-8 shrink-0 items-center justify-center rounded-md bg-accent font-serif text-[13px] text-primary"
          >
            {initial}
          </span>
        )}
        <span className="flex min-w-0 flex-1 flex-col">
          <span className={cn('truncate text-[13px]', active ? 'font-medium' : '')}>
            {entry.name}
          </span>
          <span className="truncate text-[10.5px] text-on-surface-variant/70">
            {[entry.category ?? '未分類', used ? '' : '未使用'].filter(Boolean).join(' ・ ')}
          </span>
          {progress ? (
            <span className="mt-0.5 flex items-center gap-1.5 text-[10.5px] text-on-surface-variant">
              <span
                className="h-1 w-24 overflow-hidden rounded-full bg-surface-container-high"
                aria-hidden
              >
                <span
                  className="block h-full bg-primary"
                  style={{
                    width: `${progress.total > 0 ? Math.round((progress.done / progress.total) * 100) : 0}%`,
                  }}
                />
              </span>
              対話 {progress.done}/{progress.total}
              {progress.later > 0 ? `・あとで ${progress.later}` : ''}
            </span>
          ) : status === 'done' ? (
            <span className="mt-0.5 text-[10.5px] text-primary">✓ 対話済み</span>
          ) : null}
        </span>
      </button>
    </li>
  )
}

/**
 * 右カラムの編集面。モーダルの「保存する」は無く、各フィールドが blur（欄を離れる）で
 * その場で確定する＝世界観設定と同じ書き味。名前・別名の衝突（D-GLOS-UNIQUE）は
 * reject をここで受けてエラー表示し、入力は保つ（打ち直せる）。
 * 見出し横の「フォーム｜対話」で二面を行き来する。対話は一度開いたら隠すだけ（会話の途中を保つ）。
 */
function EntryEditor({
  entry,
  unsaved,
  askBase,
  initialSession,
  tab,
  onTabChange,
  dialog,
  appearances,
  entries,
  resolvedNames,
  onCommitValues,
  onCommitName,
  onDialogChange,
  onRequestDelete,
  onCreateEntry,
  onRefClick,
  onBack,
  assetRepo,
}: {
  entry: GlossaryEntry
  /** まだ用語集に登録していない（名前が入ると登録される）。 */
  unsaved: boolean
  /** 名前だけで作った直後（共通 4 問も対話で聞く）。 */
  askBase: boolean
  /** 登録前から引き継ぐ会話。 */
  initialSession?: DialogSession
  tab: PaneTab
  onTabChange: (tab: PaneTab) => void
  /** 対話の状態と進み具合（親が項目ごとに 1 回だけ計算したもの）。 */
  dialog: DialogSummary
  appearances: Appearances
  entries: GlossaryEntry[]
  resolvedNames: Set<string>
  onCommitValues: (values: GlossaryFormValues) => Promise<void> | void
  onCommitName: (name: string) => Promise<void> | void
  /**
   * 対話ペイン・対話ノートが項目を進めたとき（答え・分類・公開の扱い・公開情報）。prev は直前の項目、
   * session は対話ペインからのときの会話（名前を答えて登録するとき引き継ぐ）。
   */
  onDialogChange: (
    next: GlossaryEntry,
    prev: GlossaryEntry,
    session?: DialogSession,
  ) => Promise<void> | void
  onRequestDelete: () => void
  onCreateEntry?: (name: string) => Promise<string | null>
  onRefClick: (name: string) => void
  onBack: () => void
  assetRepo?: GameAssetRepository
}) {
  const uid = useId()
  const [error, setError] = useState<string | null>(null)
  const [imageBusy, setImageBusy] = useState(false)
  // 対話は最初に開いたときに始める（それまでは台本も作らない）。以後はタブを切り替えても隠すだけ。
  const [dialogOpened, setDialogOpened] = useState(tab === 'dialog')
  useEffect(() => {
    if (tab === 'dialog') setDialogOpened(true)
  }, [tab])

  /** 保存を走らせ、失敗は欄の下のエラーに出す（成功で消す）。 */
  const guarded = async (run: () => Promise<void> | void, fallback: string) => {
    setError(null)
    try {
      await run()
    } catch (e) {
      setError(e instanceof Error ? e.message : fallback)
    }
  }

  const commitField = (patch: Partial<GlossaryFormValues>) =>
    guarded(() => onCommitValues({ ...valuesOf(entry), ...patch }), '保存に失敗しました')

  const commitName = async (name: string) => {
    if (name === entry.name) return
    await guarded(() => onCommitName(name), '名前の変更に失敗しました')
  }

  const onPickImage = async (file: File | undefined) => {
    if (!file) return
    setImageBusy(true)
    setError(null)
    try {
      await commitField({ thumbnail: await thumbnailToDataUrl(file) })
    } catch {
      setError('画像の読み込みに失敗しました')
    } finally {
      setImageBusy(false)
    }
  }

  /** 対話ノート（フォーム側）からの書き換え。空なら答えを消す（畳んで読んでいた旧鍵も）。 */
  const noteAnswer = async (q: AnyDialogQuestion, text: string) => {
    const prevA = answerOf(entry, q.key)
    const t = text.trim()
    const next =
      t === ''
        ? withoutDialogAnswer(entry, q.key)
        : withDialogAnswer(entry, q, { text: t, public: answerPublic(q, prevA) })
    if (next === entry) return
    await guarded(() => onDialogChange(next, entry), '保存に失敗しました')
  }
  const noteToggle = async (key: string) => {
    const next = toggleAnswerPublic(entry, key)
    if (next === entry) return
    await guarded(() => onDialogChange(next, entry), '保存に失敗しました')
  }

  // 既存データに固定リスト外のカテゴリ（旧・自由入力）があれば選択肢に含めて保全する。
  const legacyCategory =
    (entry.category ?? '') !== '' &&
    !(GLOSSARY_CATEGORIES as readonly string[]).includes(entry.category ?? '')
      ? (entry.category as string)
      : null

  const used = appearances.refCount > 0
  const progress = dialog.progress

  return (
    <div className="flex flex-col gap-4">
      {/* 狭幅だけの「← 一覧へ」。md 以上は一覧が常に見えているので出さない。 */}
      <button
        type="button"
        onClick={onBack}
        className="flex w-fit items-center gap-1 rounded-md py-1 pr-2 text-[12.5px] text-on-surface-variant transition-colors hover:text-primary md:hidden"
      >
        <ArrowLeft className="size-3.5" aria-hidden />
        一覧へ
      </button>

      {/* 名前＋フォーム｜対話＋削除。名前は blur で確定（旧名は自動で別名に残り、本文の参照は解決され続ける）。 */}
      {/* 狭幅では名前の下にタブと削除を落とす（横に並べると名前が数文字しか入らない）。 */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between sm:gap-3">
        <div className="min-w-0 sm:flex-1">
          <NameInput
            value={entry.name}
            placeholder={unsaved ? '名前（対話でも決められます）' : undefined}
            allowEmpty={unsaved}
            onCommit={(v) => void commitName(v)}
          />
          <p className="mt-1 text-[11px] text-on-surface-variant/60">
            {unsaved
              ? '新しい項目です。名前を入れると用語集に登録され、そのあとは自動で保存されます。'
              : `名前を変えても、旧名は自動で別名に残り本文中の参照はそのまま解決されます ・ ${
                  used
                    ? `${appearances.episodeIds.length}話・${appearances.refCount}回 登場`
                    : '未使用'
                }`}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <fieldset
            className="m-0 inline-flex overflow-hidden rounded-md border border-outline-variant/40 bg-surface-container-lowest p-0"
            aria-label="フォームと対話の切り替え"
          >
            <PaneTabButton active={tab === 'form'} onClick={() => onTabChange('form')}>
              フォーム
            </PaneTabButton>
            <PaneTabButton active={tab === 'dialog'} onClick={() => onTabChange('dialog')}>
              対話
              <span className="ml-1 text-[10.5px] opacity-80">
                {progress.total > 0 ? `${progress.done}/${progress.total}` : '–'}
              </span>
            </PaneTabButton>
          </fieldset>
          <button
            type="button"
            onClick={onRequestDelete}
            aria-label={unsaved ? '書きかけを捨てる' : `「${entry.name}」を削除`}
            className="flex shrink-0 items-center gap-1 rounded-md px-2 py-1.5 text-[12px] text-on-surface-variant/70 transition-colors hover:bg-error-container hover:text-destructive"
          >
            <Trash2 className="size-3.5" aria-hidden />
            {unsaved ? '捨てる' : '削除'}
          </button>
        </div>
      </div>

      {error ? (
        <p role="alert" className="text-[12.5px] text-destructive">
          {error}
        </p>
      ) : null}

      {/* 対話（一度開いたら隠すだけ＝会話の途中を保つ）。 */}
      {dialogOpened ? (
        <DialogPane
          entry={entry}
          unsaved={unsaved}
          askBase={askBase}
          entries={entries}
          resolvedNames={resolvedNames}
          onChange={onDialogChange}
          initialSession={initialSession}
          onToForm={() => onTabChange('form')}
          onCreateEntry={onCreateEntry}
          onRefClick={onRefClick}
          className={tab === 'dialog' ? undefined : 'hidden'}
        />
      ) : null}

      {tab === 'form' ? (
        <>
          {/* メタ情報（読み・カテゴリ・別名・サムネ）。狭幅で 2 列固定にすると潰れるので 1 列へ落とす。 */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor={`${uid}-reading`}>読み</Label>
              <CommitInput
                id={`${uid}-reading`}
                value={entry.reading ?? ''}
                onCommit={(v) => void commitField({ reading: v.trim() })}
                placeholder="ゆぐどらしる"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`${uid}-category`}>カテゴリ</Label>
              <select
                id={`${uid}-category`}
                value={entry.category ?? ''}
                onChange={(e) => void commitField({ category: e.target.value })}
                className="h-9 w-full rounded-md border border-input bg-surface-container-lowest px-3 font-sans text-base text-on-surface outline-none transition-colors focus:border-primary md:text-sm"
              >
                <option value="">未分類</option>
                {GLOSSARY_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
                {legacyCategory ? <option value={legacyCategory}>{legacyCategory}</option> : null}
              </select>
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-aliases`}>別名（読点区切り）</Label>
            <CommitInput
              id={`${uid}-aliases`}
              value={entry.aliases.join('、')}
              onCommit={(v) => void commitField({ aliases: parseAliasInput(v) })}
              placeholder="世界樹、ワールドツリー"
            />
          </div>

          {/* 公開情報（読者に見える）。記法つき＝@ / [[ サジェストとプレビュー。 */}
          <section className="space-y-1.5">
            <div className="flex items-center gap-2">
              <h2 className="font-medium text-[13px] text-on-surface">公開情報</h2>
              <VisibilityLabel isPublic label="読者に見えます" />
              <NotationHelpButton />
            </div>
            <NotationField
              value={publicTextOf(entry)}
              onCommit={(v) => void commitField({ summary: v.trim() })}
              placeholder="一行の要約から、来歴・見た目などの詳しい説明まで、読者に見せる文をここへ"
              ariaLabel="公開情報"
              resolvedNames={resolvedNames}
              glossary={entries}
              onCreateEntry={onCreateEntry}
              onRefClick={onRefClick}
              textareaClassName="min-h-36 text-[13.5px]"
            />
            <p className="text-[11px] text-on-surface-variant/60 leading-relaxed">
              コトノハ-grove-
              へ投稿すると読者にも見えます（その用語が出てくる話まで読んだ読者だけに開きます）。 @
              または [[
              で他の用語を呼び出せます。プレビューの緑の語はクリックで右にチラ見が開きます。
            </p>
          </section>

          {/* 作者メモ（非公開）。 */}
          <section className="space-y-1.5">
            <div className="flex items-center gap-2">
              <h2 className="font-medium text-[13px] text-on-surface">作者メモ</h2>
              <VisibilityLabel isPublic={false} label="公開されません" />
              <NotationHelpButton />
            </div>
            <NotationField
              value={entry.authorNote ?? ''}
              onCommit={(v) => void commitField({ authorNote: v.trim() })}
              placeholder="この人物の正体、この場所で後に起きること——まだ読者に見せないこと"
              ariaLabel="作者メモ"
              resolvedNames={resolvedNames}
              glossary={entries}
              onCreateEntry={onCreateEntry}
              onRefClick={onRefClick}
              textareaClassName="min-h-24 text-[13.5px]"
            />
            <p className="text-[11px] text-on-surface-variant/60 leading-relaxed">
              この欄だけは投稿時に取り除かれます。作品全体の決め事や設定ルールは、プロットの
              「世界観設定」へ書くとまとまります。
            </p>
          </section>

          {/* 対話ノート（見るだけ・直すのは対話から）。 */}
          <DialogNoteSection
            entry={entry}
            askBase={unsaved || askBase}
            summary={dialog}
            onOpenDialog={() => onTabChange('dialog')}
            onAnswer={(q, text) => void noteAnswer(q, text)}
            onToggleVisibility={(key) => void noteToggle(key)}
            resolvedNames={resolvedNames}
            onRefClick={onRefClick}
            glossary={entries}
            onCreateEntry={onCreateEntry}
          />

          {/* サムネイル。 */}
          <section className="space-y-1.5">
            <Label htmlFor={`${uid}-thumbnail`}>サムネイル画像</Label>
            <div className="flex items-center gap-3">
              {entry.thumbnail ? (
                <ZoomableImage
                  src={entry.thumbnail}
                  alt={`${entry.name}のサムネイル`}
                  className="size-16 rounded-md border border-outline-variant/30 object-cover"
                />
              ) : (
                <div className="flex size-16 shrink-0 items-center justify-center rounded-md border border-outline-variant/30 border-dashed text-on-surface-variant/40 text-xs">
                  なし
                </div>
              )}
              <div className="flex min-w-0 flex-col gap-1.5">
                <input
                  id={`${uid}-thumbnail`}
                  type="file"
                  accept="image/*"
                  onChange={(e) => {
                    void onPickImage(e.target.files?.[0])
                    e.target.value = ''
                  }}
                  className="block w-full text-on-surface-variant text-sm file:mr-3 file:rounded-md file:border-0 file:bg-secondary file:px-3 file:py-1.5 file:font-medium file:text-secondary-foreground file:text-sm hover:file:bg-secondary/80"
                />
                <div className="flex items-center gap-3 text-on-surface-variant/70 text-xs">
                  <span>{imageBusy ? '処理中…' : '正方形に切り抜いて保存'}</span>
                  {entry.thumbnail ? (
                    <button
                      type="button"
                      onClick={() => void commitField({ thumbnail: '' })}
                      className="text-destructive hover:underline"
                    >
                      削除
                    </button>
                  ) : null}
                </div>
              </div>
            </div>
          </section>

          {/* 立ち絵（GAME_FEATURES.sprite が true の版のみ表示。実体は素材層で Work には入らない）。 */}
          {GAME_FEATURES.sprite &&
          !unsaved &&
          assetRepo &&
          PERSON_CATEGORY.test(entry.category ?? '') ? (
            <div className="max-lg:hidden">
              <SpriteSection
                key={entry.name}
                name={entry.name}
                aliases={entry.aliases}
                assetRepo={assetRepo}
              />
            </div>
          ) : null}
        </>
      ) : null}
    </div>
  )
}

/** 「フォーム｜対話」の切替ボタン。 */
function PaneTabButton({
  active,
  onClick,
  children,
}: {
  active: boolean
  onClick: () => void
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        'px-3 py-1.5 text-[12.5px] transition-colors md:py-1',
        active ? 'bg-primary text-white' : 'text-on-surface hover:bg-surface-container-high',
      )}
    >
      {children}
    </button>
  )
}

/** blur / Enter で確定する 1 行入力（PremiseInput と同じ流儀・Esc で戻す）。 */
function CommitInput({
  id,
  value,
  onCommit,
  placeholder,
}: {
  id?: string
  value: string
  onCommit: (v: string) => void
  placeholder?: string
}) {
  const [draft, setDraft] = useState(value)
  const focused = useRef(false)
  useEffect(() => {
    if (!focused.current) setDraft(value)
  }, [value])
  return (
    <Input
      id={id}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onFocus={() => {
        focused.current = true
      }}
      onBlur={() => {
        focused.current = false
        if (draft !== value) onCommit(draft)
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur()
        if (e.key === 'Escape') setDraft(value)
      }}
      placeholder={placeholder}
    />
  )
}

/** 名前の入力（blur で確定・空は元へ戻す。下書きでは空のままにできる）。見出しの見た目のまま編集できる。 */
function NameInput({
  value,
  onCommit,
  placeholder,
  allowEmpty = false,
}: {
  value: string
  onCommit: (v: string) => void
  placeholder?: string
  allowEmpty?: boolean
}) {
  const [draft, setDraft] = useState(value)
  const focused = useRef(false)
  useEffect(() => {
    if (!focused.current) setDraft(value)
  }, [value])
  return (
    <input
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onFocus={() => {
        focused.current = true
      }}
      onBlur={() => {
        focused.current = false
        const v = draft.trim()
        if (v === '' && !allowEmpty) setDraft(value)
        else if (v !== value) onCommit(v)
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur()
        if (e.key === 'Escape') setDraft(value)
      }}
      aria-label="名前"
      placeholder={placeholder}
      className="w-full rounded-md bg-transparent px-1 font-semibold font-serif text-[20px] text-on-surface outline-none transition-colors hover:bg-surface-container-high focus:bg-surface-container-high"
    />
  )
}
