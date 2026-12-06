import { ArrowLeft, ArrowLeftRight, FileText, Folder, Upload, X } from 'lucide-react'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import {
  type ManuscriptInput,
  manuscriptBytes,
  readPastedManuscript,
} from '@/core/importer/manuscript'
import { makePostingWork } from '@/core/importer/posting-work'
import type { ManuscriptEpisode, ManuscriptSource } from '@/core/importer/site-formats'
import { looksLikeText, MAX_IMPORT_BYTES, textBytes } from '@/core/importer/text'
import type { Work, WorkFormat } from '@/core/schema'
import type { SourceNotation } from '@/core/sites/portability'
import type { WorkSummary } from '@/core/storage/workRepository'
import { cn } from '@/lib/utils'
import {
  droppedManuscripts,
  type PickedManuscript,
  readManuscriptPicks,
  selectManuscripts,
} from '@/ui/_utils/manuscript-input'
import type { takeNotationHandoff } from '@/ui/_utils/notation-handoff'
import { AppShell } from '@/ui/components/AppShell/app-shell'
import {
  joinEpisodes,
  type ManuscriptSplit,
  splitManuscripts,
} from '@/ui/components/TextImportDialog/manuscript-episodes'
import {
  ImportPreview,
  NotationSelect,
  selectClass,
} from '@/ui/components/TextImportDialog/posting-preview'
import { Button } from '@/ui/components/ui/button'
import { Input } from '@/ui/components/ui/input'
import { Label } from '@/ui/components/ui/label'
import { Switch } from '@/ui/components/ui/switch'
import { Textarea } from '@/ui/components/ui/textarea'
import type { EditorStore } from '@/ui/store/editorStore'
import { BackupImportPanel } from './backup-import-panel'

export type ImportTab = 'manuscript' | 'backup'

type Row = {
  id: number
  name: string
  source?: ManuscriptSource
  error?: string
  inputs: ManuscriptInput[]
  skipped?: true
  file?: File
}

type EpisodeEdit = { title?: string; body?: string; exclude?: boolean; join?: boolean }

export interface ImportPageProps {
  tab: ImportTab
  onSelectTab: (tab: ImportTab) => void
  onBack: () => void
  store: EditorStore
  works: WorkSummary[]
  defaultAuthor: string
  defaultFormat: WorkFormat
  initial?: Awaited<ReturnType<typeof takeNotationHandoff>>
  onSaved: (workId: string) => void
  onImportBundle: (works: Work[]) => Promise<void>
  onRestoreAll?: (json: string) => Promise<void>
  onRestoreFile?: (bytes: Uint8Array) => Promise<void>
}

const TABS: { key: ImportTab; icon: typeof FileText; title: string; desc: string }[] = [
  {
    key: 'manuscript',
    icon: FileText,
    title: '原稿を取り込む',
    desc: 'TXT・フォルダ・原稿ZIP・PDF・EPUB・貼り付け',
  },
  {
    key: 'backup',
    icon: Upload,
    title: 'バックアップを復元',
    desc: 'コトノハの JSON・ZIP から復元または追加',
  },
]

const fmt = (n: number) => n.toLocaleString('ja-JP')
const countBodyChars = (body: string) => Array.from(body.replace(/\s+/gu, '')).length

/**
 * 取り込み専用ページ（`#/import`）。
 * 書き出し（`#/export`）と対になる `AppShell` 構造で、「原稿を取り込む」と「バックアップを復元」を一本化する。
 */
export function ImportPage({
  tab,
  onSelectTab,
  onBack,
  store,
  works,
  defaultAuthor,
  defaultFormat,
  initial,
  onSaved,
  onImportBundle,
  onRestoreAll,
  onRestoreFile,
}: ImportPageProps) {
  return (
    <AppShell
      onBrandClick={onBack}
      sidebar={
        <nav
          aria-label="取り込みの種類"
          className="flex w-sidebar shrink-0 flex-col gap-2 overflow-y-auto border-outline-variant/30 border-r bg-surface-container-low px-3 py-4"
        >
          <Button
            type="button"
            variant="ghost"
            onClick={onBack}
            className="justify-start px-2.5 text-on-surface-variant"
          >
            <ArrowLeft aria-hidden /> マイライブラリに戻る
          </Button>
          {TABS.map(({ key, icon: Icon, title, desc }) => (
            <button
              key={key}
              type="button"
              aria-current={tab === key ? 'page' : undefined}
              onClick={() => onSelectTab(key)}
              className={cn(
                'flex items-start gap-2.5 rounded-md border-l-4 px-2.5 py-3 text-left font-sans transition-colors',
                tab === key
                  ? 'border-primary bg-surface-container-highest text-primary'
                  : 'border-transparent text-on-surface-variant hover:bg-surface-container-high',
              )}
            >
              <Icon aria-hidden className="mt-0.5 size-4 shrink-0" />
              <div className="min-w-0">
                <div className="font-medium text-sm">{title}</div>
                <p className="mt-0.5 text-on-surface-variant text-xs">{desc}</p>
              </div>
            </button>
          ))}
          <div className="mt-auto border-outline-variant/30 border-t pt-3">
            <a
              href="/notation-converter/"
              className="flex w-full items-center gap-2.5 rounded-md px-3 py-2 font-medium font-sans text-[13px] text-on-surface-variant no-underline transition-colors hover:bg-surface-container-high hover:text-on-surface"
            >
              <ArrowLeftRight className="size-[15px] shrink-0" aria-hidden />
              <span className="flex-1 truncate">ルビ・傍点を変換</span>
            </a>
          </div>
        </nav>
      }
    >
      <div className="min-w-0 flex-1 overflow-y-auto px-4 py-5 sm:px-8 lg:px-10 lg:py-9">
        <div className="mx-auto max-w-[1120px] space-y-6 pb-16">
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="px-0 lg:hidden"
            onClick={onBack}
          >
            <ArrowLeft aria-hidden /> マイライブラリに戻る
          </Button>

          {tab === 'backup' ? (
            <>
              <header>
                <h1 className="font-semibold font-serif text-[26px] text-on-surface">
                  バックアップを復元
                </h1>
                <p className="mt-1 text-on-surface-variant text-sm">
                  書き出したデータ（JSON・ZIP）を取り込みます。全体バックアップは全置換で復元、作品ファイルは追加で取り込みます。
                </p>
              </header>
              <BackupImportPanel
                onImport={onImportBundle}
                onRestoreAll={onRestoreAll}
                onRestoreFile={onRestoreFile}
                onBackToLibrary={onBack}
              />
            </>
          ) : (
            <ManuscriptImportWorkspace
              store={store}
              works={works}
              defaultAuthor={defaultAuthor}
              defaultFormat={defaultFormat}
              initial={initial}
              onBack={onBack}
              onSaved={onSaved}
            />
          )}
        </div>
      </div>
    </AppShell>
  )
}

function ManuscriptImportWorkspace({
  store,
  works,
  defaultAuthor,
  defaultFormat,
  initial,
  onBack,
  onSaved,
}: {
  store: EditorStore
  works: WorkSummary[]
  defaultAuthor: string
  defaultFormat: WorkFormat
  initial?: Awaited<ReturnType<typeof takeNotationHandoff>>
  onBack: () => void
  onSaved: (id: string) => void
}) {
  const [rows, setRows] = useState<Row[]>([])
  const nextId = useRef(1)
  const pickedFiles = useRef<HTMLInputElement>(null)
  const folder = useRef<HTMLInputElement>(null)
  const [paste, setPaste] = useState(initial?.text ?? '')
  const [showPaste, setShowPaste] = useState(Boolean(initial))
  const [dragging, setDragging] = useState(false)
  const [mode, setMode] = useState<ManuscriptSplit>('files')
  const [separators, setSeparators] = useState(false)
  const [keepHeadingInBody, setKeepHeadingInBody] = useState(false)
  const [notation, setNotation] = useState<SourceNotation>(initial?.notation ?? 'auto')
  const [supplements, setSupplements] = useState(false)
  const [target, setTarget] = useState('')
  const [format, setFormat] = useState<WorkFormat>(defaultFormat)
  const [titleEdit, setTitleEdit] = useState<string>()
  const [authorEdit, setAuthorEdit] = useState<string>()
  const [order, setOrder] = useState<string[]>([])
  const [edits, setEdits] = useState<Record<string, EpisodeEdit>>({})
  const [previewId, setPreviewId] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [reading, setReading] = useState(false)
  const readingRef = useRef<AbortController | null>(null)
  useEffect(() => () => readingRef.current?.abort(), [])
  const [error, setError] = useState('')
  const id = useId()

  useEffect(() => {
    setFormat(defaultFormat)
  }, [defaultFormat])

  useEffect(() => {
    if (!initial) return
    setPaste(initial.text)
    setShowPaste(true)
    setNotation(initial.notation)
  }, [initial])

  const pasted = useMemo(() => {
    if (!showPaste || !paste.trim()) return {}
    try {
      return { source: readPastedManuscript(paste) }
    } catch (cause) {
      return { error: cause instanceof Error ? cause.message : '貼り付けた原稿を読めません' }
    }
  }, [paste, showPaste])

  const sources = useMemo(() => {
    const listed = rows
      .flatMap((row) => (row.source ? [{ id: row.id, source: row.source }] : []))
      .sort((a, b) => a.source.name.localeCompare(b.source.name, 'ja', { numeric: true }))
    return pasted.source ? [...listed, { id: 0, source: pasted.source }] : listed
  }, [rows, pasted.source])

  const main = sources.find(({ source }) => source.structured) ?? sources[0]
  const root = main?.source.name.split('/')[0]
  const defaultTitle =
    !main?.source.structured && root && main?.source.name.includes('/') ? root : main?.source.title
  const title = titleEdit ?? defaultTitle ?? ''
  const author = authorEdit ?? main?.source.author ?? defaultAuthor
  const sameTitles = works.filter((work) => title.trim() && title.trim() === work.title.trim())

  const items = useMemo(
    () => splitManuscripts(sources, mode, title, { separators, keepHeadingInBody }),
    [sources, mode, title, separators, keepHeadingInBody],
  )
  const all = [
    ...order.flatMap((key) => items.filter((item) => item.id === key)),
    ...items.filter((item) => !order.includes(item.id)),
  ].map((item) => ({
    ...item,
    episode: {
      ...item.episode,
      title: edits[item.id]?.title ?? item.episode.title,
      body: edits[item.id]?.body ?? item.episode.body,
    },
  }))
  const multipleOrigins = new Set(all.map((item) => item.group)).size > 1
  const groups = all.reduce<{ ids: string[]; episode: ManuscriptEpisode }[]>((result, item) => {
    const edit = edits[item.id]
    if (edit?.exclude ?? item.episode.frontMatter) return result
    const last = result.at(-1)
    if (edit?.join && last) {
      last.ids.push(item.id)
      last.episode = joinEpisodes(last.episode, item.episode)
    } else result.push({ ids: [item.id], episode: item.episode })
    return result
  }, [])
  const selected = groups.map((group) => group.episode)
  const totalChars = selected.reduce((sum, ep) => sum + countBodyChars(ep.body), 0)
  const active = all.find((item) => item.id === previewId) ?? all[0]
  const combined =
    active && groups.find((group) => group.ids.length > 1 && group.ids.includes(active.id))
  const previewAssets = useAssetUrls(
    active ? sources.find((source) => active.id.startsWith(`${source.id}-`))?.source : undefined,
  )
  const fileForPreview =
    active &&
    rows.find(
      (row) =>
        row.file && row.source?.episodes.some((episode) => episode.path === active.episode.path),
    )?.file
  const totalBytes = manuscriptBytes(rows) + (showPaste ? textBytes(paste) : 0)
  const invalidBody = selected.some(
    (episode) => !episode.body.trim() || !looksLikeText(episode.body),
  )
  const canSave =
    selected.length > 0 &&
    !rows.some((row) => row.error) &&
    !pasted.error &&
    !reading &&
    !busy &&
    !invalidBody &&
    totalBytes <= MAX_IMPORT_BYTES &&
    !!(target || title.trim())

  const patchEpisode = (key: string, edit: EpisodeEdit) =>
    setEdits((current) => ({ ...current, [key]: { ...current[key], ...edit } }))

  async function add(getPicks: (signal: AbortSignal) => Promise<PickedManuscript[]>) {
    if (readingRef.current || busy) return
    const operation = new AbortController()
    const { signal } = operation
    readingRef.current = operation
    setReading(true)
    setError('')
    try {
      const picks = await getPicks(signal)
      signal.throwIfAborted()
      const seen = new Set(
        rows.flatMap((row) => row.inputs.map((file) => file.path.normalize('NFC'))),
      )
      const admitted: PickedManuscript[] = []
      const next: Row[] = []
      const paths = (pick: PickedManuscript) => pick.path.normalize('NFC')
      let bytes = totalBytes
      for (const pick of picks) {
        if (/(?:^|\/)(?:\.DS_Store|Thumbs\.db)$/i.test(pick.path)) continue
        let reason = ''
        if (seen.has(paths(pick))) reason = '同じ相対パスのファイルがあります'
        else if (bytes + pick.file.size > MAX_IMPORT_BYTES || seen.size >= 2000)
          reason = '原稿は合計20 MB・2,000件まで取り込めます'
        if (reason) next.push({ id: nextId.current++, name: pick.path, error: reason, inputs: [] })
        else {
          bytes += pick.file.size
          seen.add(paths(pick))
          admitted.push(pick)
        }
        if (next.length >= 2000) break
      }
      const results = await readManuscriptPicks(admitted, signal)
      signal.throwIfAborted()
      const pickedByPath = new Map(admitted.map((pick) => [pick.path, pick.file]))
      for (const result of results) {
        const input = result.inputs.length === 1 ? result.inputs[0] : undefined
        next.push({
          ...result,
          id: nextId.current++,
          file: input && /\.pdf$/i.test(input.path) ? pickedByPath.get(input.path) : undefined,
        })
      }
      setRows((current) => [...current, ...next])
    } catch (cause) {
      if (!signal.aborted) setError(cause instanceof Error ? cause.message : '原稿を読み込めません')
    } finally {
      if (readingRef.current === operation) readingRef.current = null
      if (!signal.aborted) setReading(false)
    }
  }

  function move(index: number, delta: number) {
    const keys = all.map((item) => item.id)
    const other = index + delta
    if (other < 0 || other >= keys.length) return
    ;[keys[index], keys[other]] = [keys[other]!, keys[index]!]
    setOrder(keys)
  }

  async function save() {
    if (!canSave) return
    setBusy(true)
    setError('')
    try {
      const work = makePostingWork(
        {
          title: target ? (works.find((item) => item.id === target)?.title ?? title) : title,
          author,
          description: main?.source.description,
          format,
          episodes: selected,
          sources: sources.map((item) => item.source),
          notation,
          supplements,
        },
        () => crypto.randomUUID(),
        Date.now,
      )
      if (target) await store.appendImportedEpisodes(target, work)
      else await store.importWorks([work])
      onSaved(target || work.id)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '原稿を保存できませんでした')
    } finally {
      setBusy(false)
    }
  }

  const targetWork = target ? works.find((w) => w.id === target) : null

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-semibold font-serif text-[26px] text-on-surface">原稿を取り込む</h1>
          <p className="mt-1 text-on-surface-variant text-sm">
            ファイルや貼り付けた原稿から、新しい作品を作るか、既存作品の末尾に話を追加できます。
          </p>
        </div>
        <label className="grid min-w-0 max-w-full gap-1 text-sm">
          保存先
          <select
            className={`${selectClass} w-full sm:w-64`}
            value={target}
            onChange={(event) => setTarget(event.target.value)}
          >
            <option value="">新しい作品を作る</option>
            {works.map((work) => (
              <option key={work.id} value={work.id}>
                {work.title}（{work.episodeCount}話）に追加
              </option>
            ))}
          </select>
        </label>
      </header>

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,390px)_minmax(0,1fr)]">
        {/* 左カラム：原稿の読み込みと分け方・作品設定 */}
        <section className="min-w-0 space-y-5" aria-label="原稿と保存先">
          <div className="space-y-3 rounded-xl border border-outline-variant/40 bg-surface-container-lowest p-4">
            <h2 className="font-semibold font-serif text-base text-on-surface">原稿を読み込む</h2>
            <fieldset
              aria-label="原稿を選ぶ"
              className={cn(
                'space-y-3 rounded-lg border-2 border-dashed p-4 text-center transition-colors',
                dragging
                  ? 'border-primary bg-primary/5'
                  : 'border-outline-variant/50 bg-surface-container-low',
              )}
              onDragOver={(event) => {
                event.preventDefault()
                setDragging(true)
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(event) => {
                event.preventDefault()
                setDragging(false)
                const transfer = event.dataTransfer
                void add((signal) => droppedManuscripts(transfer, signal))
              }}
            >
              <p className="text-on-surface-variant text-sm">
                TXT、原稿ZIP、PDF、EPUBをここにドロップできます。
              </p>
              <input
                type="file"
                aria-label="原稿ファイル"
                ref={pickedFiles}
                accept=".txt,.zip,.pdf,.epub"
                multiple
                hidden
                onChange={(event) => {
                  const picks = selectManuscripts(Array.from(event.currentTarget.files ?? []))
                  event.currentTarget.value = ''
                  void add(async () => picks)
                }}
              />
              <input
                type="file"
                aria-label="原稿フォルダ"
                ref={folder}
                {...{ webkitdirectory: '' }}
                multiple
                hidden
                onChange={(event) => {
                  const picks = selectManuscripts(Array.from(event.currentTarget.files ?? []))
                  event.currentTarget.value = ''
                  void add(async () => picks)
                }}
              />
              <div className="flex flex-wrap justify-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="gap-1.5 text-primary"
                  disabled={reading || busy}
                  onClick={() => pickedFiles.current?.click()}
                >
                  <Upload className="size-3.5" aria-hidden />
                  ファイルを選ぶ
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="gap-1.5"
                  disabled={reading || busy}
                  onClick={() => folder.current?.click()}
                >
                  <Folder className="size-3.5" aria-hidden />
                  フォルダを選ぶ
                </Button>
              </div>
            </fieldset>

            <div className="space-y-2 rounded-lg border border-outline-variant/40 p-3">
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={showPaste}
                  disabled={busy || reading}
                  onChange={(event) => setShowPaste(event.target.checked)}
                  className="accent-primary"
                />
                本文を貼り付けて取り込む
              </label>
              {showPaste && (
                <div className="space-y-1">
                  <label htmlFor={`${id}-paste`} className="text-sm">
                    貼り付ける原稿
                  </label>
                  <Textarea
                    id={`${id}-paste`}
                    rows={6}
                    value={paste}
                    disabled={busy || reading}
                    placeholder={'第1話　はじまり\n\n　ここに本文を貼り付けます。'}
                    onChange={(event) => setPaste(event.target.value)}
                  />
                </div>
              )}
              {pasted.error && (
                <p role="alert" className="text-destructive text-sm">
                  {pasted.error}
                </p>
              )}
            </div>

            {reading && (
              <p role="status" className="text-on-surface-variant text-sm">
                原稿を読み込み中…
              </p>
            )}

            {rows.length > 0 && (
              <ul className="max-h-52 space-y-2 overflow-auto text-sm">
                {rows.map((row) => (
                  <li
                    key={row.id}
                    className="rounded-md border border-outline-variant/40 bg-background p-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex min-w-0 items-center gap-2">
                        <FileText className="size-4 shrink-0 text-on-surface-variant" aria-hidden />
                        <span className="break-all text-on-surface">{row.name}</span>
                      </span>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-7 shrink-0 gap-1 px-2 text-on-surface-variant text-xs"
                        aria-label={`${row.name}を外す`}
                        disabled={busy || reading}
                        onClick={() =>
                          setRows((current) => current.filter((item) => item.id !== row.id))
                        }
                      >
                        <X className="size-3.5" aria-hidden />
                        外す
                      </Button>
                    </div>
                    {row.skipped && (
                      <p className="mt-1 text-on-surface-variant text-xs">
                        本文として取り込まないファイルです。
                      </p>
                    )}
                    {row.error && (
                      <p role="alert" className="mt-1 text-destructive text-xs">
                        {row.error}
                      </p>
                    )}
                    {row.source?.warnings.length ? (
                      <details open className="mt-1.5 text-xs">
                        <summary className="text-on-surface-variant">取込時の確認</summary>
                        <ul className="mt-1 space-y-1 text-on-surface-variant">
                          {[...new Set(row.source.warnings)].map((warning) => (
                            <li key={warning}>{warning}</li>
                          ))}
                        </ul>
                      </details>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="space-y-4 rounded-xl border border-outline-variant/40 bg-surface-container-lowest p-4">
            <h2 className="font-semibold font-serif text-base text-on-surface">作品と分け方</h2>
            {!target && (
              <div className="space-y-3">
                <fieldset className="space-y-1.5 text-sm">
                  <legend className="font-medium">作品の形式</legend>
                  <div className="flex gap-5">
                    <label className="flex items-center gap-1.5">
                      <input
                        type="radio"
                        name={`${id}-format`}
                        checked={format === 'novel'}
                        onChange={() => setFormat('novel')}
                      />
                      小説
                    </label>
                    <label className="flex items-center gap-1.5">
                      <input
                        type="radio"
                        name={`${id}-format`}
                        checked={format === 'script'}
                        onChange={() => setFormat('script')}
                      />
                      脚本
                    </label>
                  </div>
                </fieldset>
                <div className="space-y-1">
                  <Label htmlFor={`${id}-title`}>作品名</Label>
                  <Input
                    id={`${id}-title`}
                    value={title}
                    onChange={(event) => setTitleEdit(event.target.value)}
                  />
                </div>
                {sameTitles.length > 0 && (
                  <p className="text-on-surface-variant text-xs">
                    同じ作品名があります。
                    {sameTitles.map((work) => `${work.title}（${work.episodeCount}話）`).join('、')}
                  </p>
                )}
                <div className="space-y-1">
                  <Label htmlFor={`${id}-author`}>著者名</Label>
                  <Input
                    id={`${id}-author`}
                    value={author}
                    onChange={(event) => setAuthorEdit(event.target.value)}
                  />
                </div>
                {main?.source.description && (
                  <details className="text-sm">
                    <summary className="text-on-surface-variant">あらすじ</summary>
                    <p className="mt-1 whitespace-pre-wrap text-xs leading-relaxed">
                      {main.source.description}
                    </p>
                  </details>
                )}
              </div>
            )}

            <div className="space-y-3 border-outline-variant/30 border-t pt-3">
              <label className="grid gap-1 text-sm">
                話の分け方
                <select
                  className={selectClass}
                  value={mode}
                  onChange={(event) => {
                    setMode(event.target.value as ManuscriptSplit)
                    setOrder([])
                    setEdits({})
                    setPreviewId(undefined)
                  }}
                >
                  <option value="files">原稿の話順／1ファイル＝1話</option>
                  <option value="heading">見出し行で分ける</option>
                  <option value="whole">1話にまとめる</option>
                </select>
              </label>

              {mode === 'heading' && (
                <div className="space-y-2.5 rounded-lg border border-outline-variant/30 bg-surface-container-low p-3">
                  <p className="text-on-surface-variant text-xs">
                    見出し行＝「第1話」「プロローグ」「1.」「#」などで始まる短い行
                  </p>
                  <div className="flex items-center justify-between gap-3">
                    <Label htmlFor={`${id}-sep`} className="font-normal text-on-surface text-xs">
                      罫線だけの行（--- や ＊＊＊）でも分ける
                    </Label>
                    <Switch
                      id={`${id}-sep`}
                      checked={separators}
                      onCheckedChange={(v) => {
                        setSeparators(v)
                        setOrder([])
                        setEdits({})
                        setPreviewId(undefined)
                      }}
                    />
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <Label htmlFor={`${id}-keep`} className="font-normal text-on-surface text-xs">
                      見出し行を本文にも残す
                    </Label>
                    <Switch
                      id={`${id}-keep`}
                      checked={keepHeadingInBody}
                      onCheckedChange={(v) => {
                        setKeepHeadingInBody(v)
                        setOrder([])
                        setEdits({})
                        setPreviewId(undefined)
                      }}
                    />
                  </div>
                </div>
              )}

              <NotationSelect value={notation} onChange={setNotation} importHelp="work" />

              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={supplements}
                  onChange={(event) => setSupplements(event.target.checked)}
                  className="accent-primary"
                />
                前書きと後書きを本文に含める
              </label>
            </div>
          </div>
        </section>

        {/* 右カラム：取り込む話の一覧と本文プレビュー */}
        <section className="min-w-0 space-y-5" aria-label="取り込む話の確認">
          <div className="space-y-3 rounded-xl border border-outline-variant/40 bg-surface-container-lowest p-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="font-semibold font-serif text-lg text-on-surface">
                取り込む話（{selected.length}話）
              </h2>
              {selected.length > 0 && (
                <span className="text-on-surface-variant text-xs tabular-nums">
                  合計 {fmt(totalChars)} 字
                </span>
              )}
            </div>
            {!all.length && (
              <p className="rounded-lg border border-outline-variant/30 border-dashed p-6 text-center text-on-surface-variant text-sm">
                原稿を選ぶと、話タイトルと本文を確認できます。
              </p>
            )}
            {all.length > 0 && (
              <ol className="max-h-72 space-y-2 overflow-auto pr-1">
                {all.map((item, index) => {
                  const isActive = active?.id === item.id
                  return (
                    <li
                      key={item.id}
                      className={cn(
                        'rounded-lg border p-2.5 transition-colors',
                        isActive
                          ? 'border-primary/60 bg-accent/60'
                          : 'border-outline-variant/40 bg-background',
                      )}
                    >
                      <div className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          aria-label={`${index + 1}話目を取り込む`}
                          checked={!(edits[item.id]?.exclude ?? item.episode.frontMatter)}
                          onChange={(event) =>
                            patchEpisode(item.id, { exclude: !event.target.checked })
                          }
                          className="accent-primary"
                        />
                        <span className="w-5 shrink-0 text-on-surface-variant text-xs tabular-nums">
                          {index + 1}
                        </span>
                        <Input
                          aria-label={`${index + 1}話目のタイトル`}
                          value={item.episode.title}
                          placeholder={`第${index + 1}話`}
                          onChange={(event) => patchEpisode(item.id, { title: event.target.value })}
                          className="h-8 text-sm"
                        />
                        <Button
                          type="button"
                          size="sm"
                          variant={isActive ? 'default' : 'outline'}
                          onClick={() => setPreviewId(item.id)}
                          aria-pressed={isActive}
                        >
                          本文
                        </Button>
                      </div>
                      <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 pl-7 text-on-surface-variant text-xs">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="tabular-nums">
                            {fmt(countBodyChars(item.episode.body))} 字
                          </span>
                          {multipleOrigins && <span className="break-all">{item.group}</span>}
                        </div>
                        <div className="flex items-center gap-1">
                          <Button
                            type="button"
                            aria-label={`${index + 1}話目を上へ`}
                            variant="ghost"
                            size="sm"
                            className="h-6 px-1.5"
                            disabled={index === 0}
                            onClick={() => move(index, -1)}
                          >
                            ↑
                          </Button>
                          <Button
                            type="button"
                            aria-label={`${index + 1}話目を下へ`}
                            variant="ghost"
                            size="sm"
                            className="h-6 px-1.5"
                            disabled={index === all.length - 1}
                            onClick={() => move(index, 1)}
                          >
                            ↓
                          </Button>
                          {index > 0 && (
                            <label className="ml-1 flex items-center gap-1">
                              <input
                                type="checkbox"
                                checked={Boolean(edits[item.id]?.join)}
                                onChange={(event) =>
                                  patchEpisode(item.id, { join: event.target.checked })
                                }
                                className="accent-primary"
                              />
                              前の話につなぐ
                            </label>
                          )}
                        </div>
                      </div>
                    </li>
                  )
                })}
              </ol>
            )}
          </div>

          {combined && (
            <details
              open
              className="rounded-xl border border-outline-variant/40 bg-surface-container-lowest p-4 text-sm"
            >
              <summary className="font-medium">
                つないだ本文（{combined.episode.title || 'タイトル未入力'}）
              </summary>
              <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-md bg-surface-container-low p-3 font-sans text-xs leading-6">
                {combined.episode.body}
              </pre>
            </details>
          )}

          {active && (
            <div className="rounded-xl border border-outline-variant/40 bg-surface-container-lowest p-4">
              <ImportPreview
                episode={active.episode}
                notation={notation}
                supplements={supplements}
                onEdit={(body) => patchEpisode(active.id, { body })}
                assets={previewAssets}
                openPdf={
                  fileForPreview &&
                  (() => {
                    const url = URL.createObjectURL(fileForPreview)
                    window.open(url, '_blank', 'noopener,noreferrer')
                    window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
                  })
                }
              />
            </div>
          )}
        </section>
      </div>

      {/* スティッキー確定バー */}
      <div className="sticky bottom-0 -mx-4 border-outline-variant/30 border-t bg-background/95 px-4 py-3.5 backdrop-blur sm:-mx-8 sm:px-8 lg:-mx-10 lg:px-10">
        <div className="mx-auto flex max-w-[1120px] flex-wrap items-center justify-between gap-3">
          {error || totalBytes > MAX_IMPORT_BYTES || invalidBody ? (
            <p role="alert" className="text-destructive text-sm">
              {error ||
                (invalidBody
                  ? '取り込む話の本文を入力し、読み込めない文字を除いてください。'
                  : '原稿は展開後も合計20 MBまで取り込めます。')}
            </p>
          ) : (
            <p className="text-on-surface-variant text-xs tabular-nums">
              {selected.length > 0
                ? targetWork
                  ? `「${targetWork.title}」の末尾へ ${selected.length}話（${fmt(totalChars)}字）を追加します`
                  : `新しい作品「${title.trim() || '無題の作品'}」として ${selected.length}話（${fmt(totalChars)}字）を作成します`
                : '原稿を読み込むと作品を作成できます'}
            </p>
          )}
          <div className="flex items-center gap-2">
            <Button type="button" variant="outline" disabled={busy} onClick={onBack}>
              戻る
            </Button>
            <Button type="button" disabled={!canSave} onClick={() => void save()}>
              {busy ? '保存中…' : target ? '話を追加' : '作品を作る'}
            </Button>
          </div>
        </div>
      </div>
    </div>
  )
}

function useAssetUrls(source?: ManuscriptSource) {
  const [assets, setAssets] = useState<{ path: string; url: string }[]>([])
  useEffect(() => {
    const next = (source?.assets ?? []).map(({ path, data }) => ({
      path,
      url: URL.createObjectURL(new Blob([new Uint8Array(data)])),
    }))
    setAssets(next)
    return () => {
      for (const asset of next) URL.revokeObjectURL(asset.url)
    }
  }, [source])
  return assets
}
