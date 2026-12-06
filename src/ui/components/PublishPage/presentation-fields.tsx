import { type KeyboardEvent, type MouseEvent, type PointerEvent, useId, useState } from 'react'
import {
  BINDING_IDS,
  BINDING_LABELS,
  CATCHCOPY_MAX,
  describeMoodPoint,
  MOOD_AXIS_LABELS,
  MOOD_PAD_CENTER,
  MOTIF_IDS,
  MOTIF_LABELS,
  moodPointFromPosition,
  moveMoodPoint,
  OBI_TEXT_MAX,
  resolveBinding,
  type WorkMood,
  type WorkPresentation,
} from '@/core/schema/work-presentation'
import { cn } from '@/lib/utils'
import { Button } from '@/ui/components/ui/button'
import { Input } from '@/ui/components/ui/input'
import { Label } from '@/ui/components/ui/label'
import { Textarea } from '@/ui/components/ui/textarea'
import { CoverMotif, WorkCoverSpecimen } from './cover-preview'

const axisLabelClass = 'pointer-events-none absolute text-[11px] text-on-surface-variant sm:text-xs'

const quadrantLabelClass =
  'pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 select-none font-serif text-[11px] text-on-surface-variant/45 tracking-[0.08em] sm:text-xs'

/** 「・」区切りのラベルが語の途中で折り返されないよう、区切りごとに塊にする */
function AxisLabelText({ text }: { text: string }) {
  const parts = text.split('・')
  if (parts.length < 2) return <>{text}</>
  return (
    <>
      {parts.map((part, index) => (
        <span className="inline-block" key={part}>
          {index < parts.length - 1 ? `${part}・` : part}
        </span>
      ))}
    </>
  )
}

function KeepSettingButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      aria-label={`${label}は公開先の設定を維持`}
      onClick={onClick}
      className="h-7 px-2 text-on-surface-variant text-xs"
    >
      公開先の設定を維持
    </Button>
  )
}

/**
 * 作品の雰囲気（2Dボード）。コトノハ-grove- の MoodSliders と同じ座標軸・ラベル・4象限ガイドを使う。
 * - 横（tone）：左 0 = しっとり・落ち着いた … 右 100 = 明るい・あたたかい
 * - 縦（pace）：上 0 = じっくり読む（描写豊か） … 下 100 = テンポよく進む（会話多め）
 */
function MoodBoard({
  mood,
  onChange,
}: {
  mood: WorkPresentation['mood']
  onChange: (mood: WorkMood | null | undefined) => void
}) {
  const statusId = useId()
  const [hoverPoint, setHoverPoint] = useState<WorkMood | null>(null)

  const handleClick = (event: MouseEvent<HTMLButtonElement>) => {
    // Enter・Space 由来の click は座標を持たない（detail === 0）ので onKeyDown に任せる
    if (event.detail === 0) return
    const rect = event.currentTarget.getBoundingClientRect()
    onChange(
      moodPointFromPosition(
        event.clientX - rect.left,
        event.clientY - rect.top,
        rect.width,
        rect.height,
      ),
    )
  }

  const handlePointerMove = (event: PointerEvent<HTMLButtonElement>) => {
    if (event.pointerType !== 'mouse') return
    const rect = event.currentTarget.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return
    setHoverPoint(
      moodPointFromPosition(
        event.clientX - rect.left,
        event.clientY - rect.top,
        rect.width,
        rect.height,
      ),
    )
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      if (!mood) onChange(MOOD_PAD_CENTER)
      return
    }
    if (event.key === 'Escape' || event.key === 'Delete' || event.key === 'Backspace') {
      if (mood) {
        event.preventDefault()
        onChange(null)
      }
      return
    }
    const next = moveMoodPoint(mood, event.key, event.shiftKey)
    if (next) {
      event.preventDefault()
      onChange(next)
    }
  }

  return (
    <div className="min-w-0 space-y-2">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="font-medium text-on-surface text-sm">作品の雰囲気（任意）</span>
        <span className="text-on-surface-variant/70 text-xs">
          読者が気分で探すときの目安。並び順には使いません
        </span>
      </div>

      <button
        type="button"
        aria-describedby={statusId}
        aria-label="作品の雰囲気を2Dボードから選ぶ"
        data-mood-point={mood ? `${mood.tone},${mood.pace}` : ''}
        onClick={handleClick}
        onKeyDown={handleKeyDown}
        onPointerLeave={() => setHoverPoint(null)}
        onPointerMove={handlePointerMove}
        className={cn(
          'relative block aspect-[3/2] w-full max-w-[480px] touch-manipulation cursor-crosshair select-none overflow-hidden rounded-lg border border-outline-variant/60 bg-surface-container-low sm:aspect-[5/3]',
          'focus-visible:outline-2 focus-visible:outline-primary focus-visible:outline-offset-2',
        )}
      >
        {/* 十字の破線 */}
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-10 top-1/2 border-outline-variant/60 border-t border-dashed"
        />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-8 left-1/2 border-outline-variant/60 border-l border-dashed"
        />

        {/* 4方向の軸ラベル（grove と同一：上=じっくり読む / 下=テンポよく進む） */}
        <span
          aria-hidden="true"
          className={cn(axisLabelClass, 'top-2.5 left-1/2 -translate-x-1/2 whitespace-nowrap')}
        >
          {MOOD_AXIS_LABELS.paceLow}
        </span>
        <span
          aria-hidden="true"
          className={cn(axisLabelClass, 'bottom-2.5 left-1/2 -translate-x-1/2 whitespace-nowrap')}
        >
          {MOOD_AXIS_LABELS.paceHigh}
        </span>
        <span
          aria-hidden="true"
          className={cn(
            axisLabelClass,
            'top-1/2 left-2.5 max-w-[5.5em] -translate-y-1/2 text-left leading-snug sm:left-3.5',
          )}
        >
          <AxisLabelText text={MOOD_AXIS_LABELS.toneLow} />
        </span>
        <span
          aria-hidden="true"
          className={cn(
            axisLabelClass,
            'top-1/2 right-2.5 max-w-[5.5em] -translate-y-1/2 text-right leading-snug sm:right-3.5',
          )}
        >
          <AxisLabelText text={MOOD_AXIS_LABELS.toneHigh} />
        </span>

        {/* 4象限の薄い透かしガイド */}
        <span aria-hidden="true" className={cn(quadrantLabelClass, 'top-[28%] left-[25%]')}>
          静かに浸る
        </span>
        <span aria-hidden="true" className={cn(quadrantLabelClass, 'top-[28%] left-[75%]')}>
          穏やかで温かい
        </span>
        <span aria-hidden="true" className={cn(quadrantLabelClass, 'top-[72%] left-[25%]')}>
          引き込まれる展開
        </span>
        <span aria-hidden="true" className={cn(quadrantLabelClass, 'top-[72%] left-[75%]')}>
          軽快・爽やか
        </span>

        {/* ホバー時の照準 */}
        {hoverPoint ? (
          <>
            <span
              aria-hidden="true"
              className="pointer-events-none absolute size-8 -translate-x-1/2 -translate-y-1/2 rounded-full border border-primary/40 border-dashed bg-primary/5"
              style={{ left: `${hoverPoint.tone}%`, top: `${hoverPoint.pace}%` }}
            />
            <span
              aria-hidden="true"
              className="pointer-events-none absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border border-surface-container-lowest bg-primary/70"
              style={{ left: `${hoverPoint.tone}%`, top: `${hoverPoint.pace}%` }}
            />
          </>
        ) : null}

        {/* 設定済みの位置 */}
        {mood ? (
          <>
            <span
              aria-hidden="true"
              className="pointer-events-none absolute size-9 -translate-x-1/2 -translate-y-1/2 rounded-full border border-primary/50 bg-primary/10"
              style={{ left: `${mood.tone}%`, top: `${mood.pace}%` }}
            />
            <span
              aria-hidden="true"
              className="pointer-events-none absolute size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-surface-container-lowest bg-primary shadow-sm"
              style={{ left: `${mood.tone}%`, top: `${mood.pace}%` }}
            />
          </>
        ) : null}
      </button>

      <div className="flex flex-wrap items-center justify-between gap-2 text-on-surface-variant text-xs">
        <span id={statusId} aria-live="polite">
          {mood
            ? `設定中の雰囲気：${describeMoodPoint(mood)}（探す画面の「気分・雰囲気で探す」で見つかります）`
            : mood === null
              ? '公開先の雰囲気を未設定にします'
              : '枠内をクリックして作品の雰囲気を選べます（未選択のままだと公開先の設定を維持します）'}
        </span>
        <div className="flex flex-wrap items-center gap-1.5">
          {mood ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => onChange(null)}
              className="h-7 px-2.5 text-xs"
            >
              雰囲気を未設定にする
            </Button>
          ) : null}
          {mood !== undefined ? (
            <KeepSettingButton label="作品の雰囲気" onClick={() => onChange(undefined)} />
          ) : null}
        </div>
      </div>
    </div>
  )
}

interface PresentationFieldsProps {
  /** 表紙見本に入れる作品 ID（groveWorkId があればそちらを種にして grove と一致させる） */
  workId: string
  /** 表紙見本に入れる作品タイトル */
  title: string
  /** 作品に設定済みの表紙画像（ある場合は画像が優先される旨を案内） */
  coverImage?: string
  value: WorkPresentation
  onChange: (value: WorkPresentation) => void
  disabled?: boolean
}

/**
 * コトノハ-grove- 向けの「表紙デザイン・帯・雰囲気」設定。
 *
 * コトノハ-grove- の作品作成・作品編集フォームと同じ項目名・選択肢（全8種の表紙デザイン／
 * 全8種のモチーフ／帯の文言・表示／キャッチコピー／作品の雰囲気 2D ボード）を揃えている。
 */
export function PresentationFields({
  workId,
  title,
  coverImage,
  value,
  onChange,
  disabled = false,
}: PresentationFieldsProps) {
  const headingId = useId()
  const obiInputId = useId()
  const showObiId = useId()
  const catchcopyId = useId()

  const resolved = resolveBinding(workId, { binding: value.binding, motif: value.motif })
  const obiLength = [...(value.obiText ?? '')].length
  const catchcopyLength = [...(value.catchcopy ?? '')].length
  const showObiChecked = value.showObi !== false
  const hasSettings = Object.values(value).some((field) => field !== undefined)

  return (
    <fieldset
      aria-labelledby={headingId}
      disabled={disabled}
      className="min-w-0 space-y-6 border-outline-variant/40 border-t pt-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 flex-1 space-y-1">
          <h3 id={headingId} className="font-semibold font-serif text-[16px] text-on-surface">
            表紙デザイン・帯・雰囲気
          </h3>
          <p className="text-on-surface-variant text-xs leading-relaxed">
            公開後もいつでも変更できます。ここで設定した項目だけを コトノハ-grove-
            へ反映し、未変更の項目は公開先の設定を維持します。
          </p>
        </div>

        {/* 仕上がり見本（ミニプレビュー） */}
        <div className="flex shrink-0 items-center gap-3 rounded-lg border border-outline-variant/40 bg-surface-container-low p-2.5">
          <div className="aspect-[1/1.45] w-[96px] shrink-0 overflow-hidden rounded-[2px] shadow-sm">
            {coverImage ? (
              <img src={coverImage} alt={`${title}の表紙`} className="size-full object-cover" />
            ) : (
              <WorkCoverSpecimen
                title={title}
                binding={resolved.binding}
                motif={resolved.motif}
                obiText={value.obiText}
                showObi={showObiChecked}
              />
            )}
          </div>
          <div className="max-w-[160px] space-y-0.5 text-[11px] text-on-surface-variant">
            <p className="font-medium text-on-surface">{BINDING_LABELS[resolved.binding].name}</p>
            <p>モチーフ：{MOTIF_LABELS[resolved.motif]}</p>
            {coverImage ? (
              <p className="text-[10px] text-on-surface-variant/75">
                表紙画像を設定中のため、一覧では表紙画像が優先されます。
              </p>
            ) : null}
          </div>
        </div>
      </div>

      {/* 1. 表紙デザイン（全8種） */}
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-medium text-on-surface text-sm">表紙デザイン（全8種）</span>
          <div className="flex flex-wrap items-center gap-1.5">
            {value.binding !== null ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => onChange({ ...value, binding: null })}
                className="h-7 px-2.5 text-xs"
              >
                自動選択にする
              </Button>
            ) : null}
            {value.binding !== undefined ? (
              <KeepSettingButton
                label="表紙デザイン"
                onClick={() => onChange({ ...value, binding: undefined })}
              />
            ) : null}
          </div>
        </div>
        <ul
          aria-label="表紙デザイン"
          className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4"
        >
          {BINDING_IDS.map((id) => {
            const label = BINDING_LABELS[id]
            const isSelected = value.binding === id
            return (
              <li key={id}>
                <button
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => onChange({ ...value, binding: id })}
                  className={cn(
                    'flex h-full w-full items-center gap-2.5 rounded-lg border p-2.5 text-left transition-colors',
                    isSelected
                      ? 'border-primary bg-primary/5 ring-1 ring-primary'
                      : 'border-outline-variant/40 bg-surface-container-lowest hover:bg-surface-container-low',
                  )}
                >
                  <span className="pointer-events-none block aspect-[1/1.45] w-9 shrink-0">
                    <WorkCoverSpecimen title={title} binding={id} motif={resolved.motif} compact />
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate font-medium font-serif text-on-surface text-xs">
                      {label.name}
                    </span>
                    <span className="mt-0.5 line-clamp-2 block text-[11px] text-on-surface-variant leading-tight">
                      {label.description}
                    </span>
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
        <p className="text-on-surface-variant text-xs">
          {value.binding === undefined
            ? `公開先の設定を維持します（未設定時は自動で「${BINDING_LABELS[resolved.binding].name}」が表示されます）。`
            : value.binding === null
              ? `自動選択に戻します（この作品では「${BINDING_LABELS[resolved.binding].name}」）。`
              : `選択中：${BINDING_LABELS[value.binding].name}`}
        </p>
      </div>

      {/* 2. 表紙のモチーフ（全8種） */}
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-medium text-on-surface text-sm">表紙のモチーフ（全8種）</span>
          <div className="flex flex-wrap items-center gap-1.5">
            {value.motif !== null ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => onChange({ ...value, motif: null })}
                className="h-7 px-2.5 text-xs"
              >
                自動選択にする
              </Button>
            ) : null}
            {value.motif !== undefined ? (
              <KeepSettingButton
                label="表紙のモチーフ"
                onClick={() => onChange({ ...value, motif: undefined })}
              />
            ) : null}
          </div>
        </div>
        <ul aria-label="表紙のモチーフ" className="flex flex-wrap gap-2">
          {MOTIF_IDS.map((id) => {
            const isSelected = value.motif === id
            return (
              <li key={id}>
                <button
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => onChange({ ...value, motif: id })}
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs transition-colors',
                    isSelected
                      ? 'border-primary bg-primary text-white'
                      : 'border-outline-variant/50 bg-surface-container-lowest text-on-surface hover:bg-surface-container-high',
                  )}
                >
                  <CoverMotif className="size-4 shrink-0" color="currentColor" motif={id} />
                  {MOTIF_LABELS[id]}
                </button>
              </li>
            )
          })}
        </ul>
        <p className="text-on-surface-variant text-xs">
          {value.motif === undefined
            ? `公開先の設定を維持します（未設定時は自動で「${MOTIF_LABELS[resolved.motif]}」が選ばれます）。`
            : value.motif === null
              ? `自動選択に戻します（この作品では「${MOTIF_LABELS[resolved.motif]}」）。`
              : `選択中：${MOTIF_LABELS[value.motif]}`}
        </p>
      </div>

      {/* 3. 帯の文言・表示 */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Label htmlFor={obiInputId}>帯の文言（任意）</Label>
          <div className="flex flex-wrap items-center gap-3">
            <label
              htmlFor={showObiId}
              className="flex cursor-pointer items-center gap-1.5 font-sans text-on-surface text-xs"
            >
              <input
                id={showObiId}
                type="checkbox"
                checked={showObiChecked}
                onChange={(e) => onChange({ ...value, showObi: e.target.checked })}
                className="size-3.5 accent-primary"
              />
              表紙に帯を表示する
            </label>
            {value.showObi !== undefined ? (
              <KeepSettingButton
                label="帯の表示"
                onClick={() => onChange({ ...value, showObi: undefined })}
              />
            ) : null}
          </div>
        </div>
        <Input
          id={obiInputId}
          value={value.obiText ?? ''}
          placeholder={
            value.obiText === null
              ? '公開先の帯の文言を消去します'
              : '一覧で目を引くキャッチフレーズ（25字まで）'
          }
          onChange={(event) => {
            const next = [...event.target.value].slice(0, OBI_TEXT_MAX).join('')
            onChange({ ...value, obiText: next || null })
          }}
        />
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 text-on-surface-variant">
            {value.obiText === null ? <span>公開先の帯の文言を消去します</span> : null}
            {value.obiText !== undefined ? (
              <KeepSettingButton
                label="帯の文言"
                onClick={() => onChange({ ...value, obiText: undefined })}
              />
            ) : null}
          </div>
          <span
            className={cn(
              'tabular-nums',
              obiLength >= OBI_TEXT_MAX ? 'text-destructive' : 'text-on-surface-variant/60',
            )}
          >
            {obiLength} / {OBI_TEXT_MAX}字
          </span>
        </div>
      </div>

      {/* 4. キャッチコピー */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <Label htmlFor={catchcopyId}>キャッチコピー（任意）</Label>
          <span
            className={cn(
              'text-xs tabular-nums',
              catchcopyLength >= CATCHCOPY_MAX ? 'text-destructive' : 'text-on-surface-variant/60',
            )}
          >
            {catchcopyLength} / {CATCHCOPY_MAX}字
          </span>
        </div>
        <Textarea
          id={catchcopyId}
          rows={3}
          value={value.catchcopy ?? ''}
          placeholder={
            value.catchcopy === null
              ? '公開先のキャッチコピーを消去します'
              : '未設定なら、あらすじの書き出しで代わりに紹介します'
          }
          onChange={(event) => {
            const next = [...event.target.value].slice(0, CATCHCOPY_MAX).join('')
            onChange({ ...value, catchcopy: next || null })
          }}
          className="max-h-32"
        />
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <p className="text-on-surface-variant/70">
            試し読みと作品ページに表示される一行紹介（{CATCHCOPY_MAX}字まで）
          </p>
          {value.catchcopy !== undefined ? (
            <KeepSettingButton
              label="キャッチコピー"
              onClick={() => onChange({ ...value, catchcopy: undefined })}
            />
          ) : null}
        </div>
      </div>

      {/* 5. 作品の雰囲気（2Dボード） */}
      <MoodBoard mood={value.mood} onChange={(mood) => onChange({ ...value, mood })} />

      {hasSettings ? (
        <div className="pt-1">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => onChange({})}
            className="h-auto max-w-full whitespace-normal text-left"
          >
            表紙デザイン・帯・雰囲気の送信設定をすべて外す
          </Button>
        </div>
      ) : null}
    </fieldset>
  )
}
