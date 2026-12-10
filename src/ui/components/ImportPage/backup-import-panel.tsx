import { AlertTriangle, CheckCircle2, RotateCcw, Upload } from 'lucide-react'
import { useRef, useState } from 'react'
import { type CloudBackup, deserializeBackup, isBackupJson } from '@/core/backup'
import { readBackupArchive } from '@/core/backup/archive'
import { importBundle } from '@/core/bundle'
import type { Work } from '@/core/schema'
import { cn } from '@/lib/utils'
import { readFileText } from '@/ui/_utils/download'
import { Button } from '@/ui/components/ui/button'

export interface BackupImportPanelProps {
  /** 作品バンドルの取り込み（id アップサート＝マージ・非破壊）。 */
  onImport: (works: Work[]) => Promise<void>
  /** 全体バックアップからの復元（全置換・破壊的）。 */
  onRestoreAll?: (json: string) => Promise<void>
  onRestoreFile?: (bytes: Uint8Array) => Promise<void>
  /** 取り込み完了後にマイライブラリへ戻る導線。 */
  onBackToLibrary?: () => void
}

type Phase =
  | { kind: 'pick'; error: string | null }
  | { kind: 'confirm'; works: Work[]; fileName: string }
  | { kind: 'restore'; json: string; backup: CloudBackup; fileName: string; bytes?: Uint8Array }
  | { kind: 'done'; count: number }
  | { kind: 'restored' }

const fmtDate = (ms: number) =>
  new Date(ms).toLocaleString('ja-JP', { dateStyle: 'medium', timeStyle: 'short' })

/**
 * 取り込みページ内の「バックアップを復元・取り込み」パネル。
 * 全体バックアップ（全置換）か作品バンドル（追加）かをファイル内容から自動判別する。
 */
export function BackupImportPanel({
  onImport,
  onRestoreAll,
  onRestoreFile,
  onBackToLibrary,
}: BackupImportPanelProps) {
  const [phase, setPhase] = useState<Phase>({ kind: 'pick', error: null })
  const [busy, setBusy] = useState(false)
  const [dragging, setDragging] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  const reset = () => {
    setPhase({ kind: 'pick', error: null })
    setBusy(false)
  }

  const onPickFile = async (file: File) => {
    try {
      if (file.name.toLowerCase().endsWith('.zip') && onRestoreFile) {
        const bytes = new Uint8Array(await file.arrayBuffer())
        const { json } = readBackupArchive(bytes)
        setPhase({
          kind: 'restore',
          json,
          backup: deserializeBackup(json),
          fileName: file.name,
          bytes,
        })
        return
      }
      const text = await readFileText(file)
      if (onRestoreAll && isBackupJson(text)) {
        const backup = deserializeBackup(text)
        setPhase({ kind: 'restore', json: text, backup, fileName: file.name })
        return
      }
      const works = importBundle(text)
      setPhase({ kind: 'confirm', works, fileName: file.name })
    } catch {
      setPhase({
        kind: 'pick',
        error:
          'このファイルは取り込めませんでした。コトノハ-leaf- で書き出したバックアップ（JSON・ZIP）を選んでください。',
      })
    }
  }

  const handleImport = async () => {
    if (phase.kind !== 'confirm') return
    setBusy(true)
    try {
      await onImport(phase.works)
      setPhase({ kind: 'done', count: phase.works.length })
    } finally {
      setBusy(false)
    }
  }

  const handleRestore = async () => {
    if (phase.kind !== 'restore') return
    setBusy(true)
    try {
      if (phase.bytes) await onRestoreFile?.(phase.bytes)
      else await onRestoreAll?.(phase.json)
      setPhase({ kind: 'restored' })
    } catch (error) {
      setPhase({
        kind: 'pick',
        error:
          error instanceof Error ? error.message : '復元できませんでした。もう一度お試しください。',
      })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="max-w-2xl space-y-5">
      <input
        ref={inputRef}
        type="file"
        accept="application/json,.json,application/zip,.zip"
        className="sr-only"
        aria-label="バックアップファイル"
        onChange={(e) => {
          const file = e.target.files?.[0]
          e.target.value = ''
          if (file) void onPickFile(file)
        }}
      />

      {phase.kind === 'pick' && (
        <section
          aria-label="バックアップファイルの選択"
          onDragOver={(e) => {
            e.preventDefault()
            setDragging(true)
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault()
            setDragging(false)
            const file = e.dataTransfer.files?.[0]
            if (file) void onPickFile(file)
          }}
          className={cn(
            'space-y-4 rounded-xl border-2 border-dashed bg-surface-container-lowest p-8 text-center transition-colors',
            dragging ? 'border-primary bg-primary/5' : 'border-outline-variant/50',
          )}
        >
          <div className="mx-auto flex size-11 items-center justify-center rounded-full bg-surface-container-low text-primary">
            <Upload className="size-5" aria-hidden />
          </div>
          <div className="space-y-1">
            <p className="font-medium text-on-surface text-sm">
              ここにバックアップファイルをドロップ
            </p>
            <p className="text-on-surface-variant text-xs">
              コトノハ-leaf- で書き出した JSON・ZIP（全体バックアップは全置換、作品ファイルは追加）
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            onClick={() => inputRef.current?.click()}
            className="gap-2 text-primary"
          >
            <Upload className="size-4" aria-hidden />
            バックアップを選択
          </Button>
          {phase.error ? (
            <p
              role="alert"
              className="flex items-start gap-2 rounded-md bg-destructive/10 p-3 text-left text-destructive text-sm"
            >
              <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
              <span>{phase.error}</span>
            </p>
          ) : null}
        </section>
      )}

      {phase.kind === 'confirm' && (
        <section className="space-y-4 rounded-xl border border-outline-variant/40 bg-surface-container-lowest p-5">
          <p className="text-on-surface text-sm">
            <span className="font-medium">{phase.fileName}</span> から{' '}
            <span className="font-medium">{phase.works.length}作品</span>を取り込みます。
          </p>
          {phase.works.length > 0 ? (
            <ul className="max-h-56 space-y-1 overflow-y-auto rounded-md border border-outline-variant/30 p-3 text-on-surface-variant text-sm">
              {phase.works.map((w) => (
                <li key={w.id} className="truncate">
                  {w.title || '無題の作品'}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-on-surface-variant text-sm">取り込める作品がありません。</p>
          )}
          <p className="flex items-start gap-2 rounded-md bg-surface-container-low p-3 text-on-surface-variant text-xs">
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
            <span>
              同じ作品（同一ID）は取り込んだ内容で上書きされます。履歴（版）は復元されません。
            </span>
          </p>
          <div className="flex flex-wrap justify-end gap-2 pt-1">
            <Button variant="outline" onClick={reset} disabled={busy} className="text-primary">
              別のファイル
            </Button>
            <Button
              onClick={() => void handleImport()}
              disabled={busy || phase.works.length === 0}
              className="gap-2"
            >
              <Upload className="size-4" aria-hidden />
              取り込む
            </Button>
          </div>
        </section>
      )}

      {phase.kind === 'restore' && (
        <section className="space-y-4 rounded-xl border border-outline-variant/40 bg-surface-container-lowest p-5">
          <p className="text-on-surface text-sm">
            <span className="font-medium">{phase.fileName}</span>（{fmtDate(phase.backup.createdAt)}
            時点）から全体を復元します。
          </p>
          <ul className="grid grid-cols-2 gap-x-4 gap-y-1.5 rounded-md border border-outline-variant/30 bg-surface-container-low p-3.5 text-on-surface-variant text-sm sm:grid-cols-3">
            <li>作品：{phase.backup.works.length}</li>
            <li>ゴミ箱：{phase.backup.trash.length}</li>
            <li>ネタ帳：{phase.backup.ideas.length}</li>
            <li>プロット：{phase.backup.plots.length}</li>
            <li>構造データ：{phase.backup.structures.length}</li>
            <li>ビジュアルノベルの演出：{phase.backup.stagings.length}</li>
            <li>推敲の判断：{phase.backup.proofreads.length}話</li>
            <li>推敲で外した語：{phase.backup.nameDismissals.length}作品</li>
            <li>推敲の決まり：{phase.backup.proofreadRules.length}作品</li>
            <li>朗読：{phase.backup.narrations?.length ?? 0}作品</li>
            <li>持ち込み背景：{phase.backup.gameAssets.length}</li>
            <li>執筆記録：{phase.backup.activity.length}日</li>
          </ul>
          <p className="flex items-start gap-2 rounded-md bg-destructive/10 p-3.5 text-destructive text-xs leading-relaxed">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span>
              現在のすべてのデータ（作品・用語集・プロット・構造データ・ネタ帳・推敲の判断・推敲で外した語・推敲の決まり・執筆記録・ゴミ箱・プロフィール）が、このバックアップの内容に置き換わります。この操作は取り消せません。
            </span>
          </p>
          <div className="flex flex-wrap justify-end gap-2 pt-1">
            <Button variant="outline" onClick={reset} disabled={busy} className="text-primary">
              別のファイル
            </Button>
            <Button
              variant="destructive"
              onClick={() => void handleRestore()}
              disabled={busy}
              className="gap-2"
            >
              <RotateCcw className="size-4" aria-hidden />
              すべて置き換えて復元
            </Button>
          </div>
        </section>
      )}

      {phase.kind === 'done' && (
        <section className="space-y-4 rounded-xl border border-outline-variant/40 bg-surface-container-lowest p-6">
          <p className="flex items-center gap-2 text-on-surface text-sm">
            <CheckCircle2 className="size-5 text-primary" aria-hidden />
            {phase.count}作品を取り込みました。
          </p>
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="outline" onClick={reset}>
              続けて取り込む
            </Button>
            {onBackToLibrary ? (
              <Button onClick={onBackToLibrary}>マイライブラリへ戻る</Button>
            ) : null}
          </div>
        </section>
      )}

      {phase.kind === 'restored' && (
        <section className="space-y-4 rounded-xl border border-outline-variant/40 bg-surface-container-lowest p-6">
          <p className="flex items-center gap-2 text-on-surface text-sm">
            <CheckCircle2 className="size-5 text-primary" aria-hidden />
            全体を復元しました。反映するにはページを再読み込みしてください。
          </p>
          <div className="flex justify-end">
            <Button onClick={() => window.location.reload()} className="gap-2">
              <RotateCcw className="size-4" aria-hidden />
              再読み込み
            </Button>
          </div>
        </section>
      )}
    </div>
  )
}
