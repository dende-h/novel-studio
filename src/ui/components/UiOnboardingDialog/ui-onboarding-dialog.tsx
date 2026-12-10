import {
  ArrowUpDown,
  Bot,
  Check,
  Columns2,
  Download,
  Filter,
  GripVertical,
  PanelLeft,
  SlidersHorizontal,
  Upload,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import { cn } from '@/lib/utils'
import { Button } from '@/ui/components/ui/button'
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/ui/components/ui/dialog'
import { type SidebarLayout, usePreferences } from '@/ui/hooks/use-preferences'

/** UI/UX ガイドを一度確認・閉じたことを記録する localStorage キー。 */
export const UI_GUIDE_FLAG_KEY = 'ns-ui-guide-v1'

interface UiOnboardingDialogProps {
  open: boolean
  onClose: () => void
}

interface LayoutChoice {
  value: SidebarLayout
  label: string
  badge?: string
  description: string
}

const LAYOUT_CHOICES: LayoutChoice[] = [
  {
    value: 'list',
    label: '標準',
    badge: '既定',
    description: '道具と原稿を 1 本でスクロール。使わない項目は折りたためます。',
  },
  {
    value: 'compact',
    label: 'コンパクト',
    description: '道具を上部に 2 列で集約し、下を原稿一覧の専用エリアにします。',
  },
  {
    value: 'tabs',
    label: 'タブ',
    description: '「原稿」と「道具」をタブで切り替え、原稿一覧を最も広く使えます。',
  },
]

const STEP_TITLES = [
  'サイドバーの表示を 3 種類から選べます',
  '境界線のドラッグで幅を調整できます',
  '取り込み・書き出しが専用ページに',
  '縦横切替と、AI からの更新通知',
  'ライブラリの絞り込みと並び替え',
] as const

const TOTAL_STEPS = STEP_TITLES.length

function LayoutMiniature({ layout }: { layout: SidebarLayout }) {
  return (
    <div
      aria-hidden="true"
      className="flex h-20 w-full flex-col overflow-hidden rounded-md border border-outline-variant/35 bg-surface-container-low p-1.5"
    >
      <div className="mb-1 h-2.5 w-3/4 rounded-xs bg-surface-container-highest" />
      {layout === 'list' ? (
        <div className="flex flex-1 flex-col gap-1">
          <div className="h-2 w-4/5 rounded-xs bg-primary/25" />
          <div className="h-1.5 w-2/3 rounded-xs bg-outline-variant/40" />
          <div className="mt-0.5 h-px w-full bg-outline-variant/30" />
          <div className="h-1.5 w-full rounded-xs bg-on-surface-variant/25" />
          <div className="h-1.5 w-5/6 rounded-xs bg-on-surface-variant/20" />
        </div>
      ) : layout === 'compact' ? (
        <div className="flex flex-1 flex-col gap-1">
          <div className="grid grid-cols-2 gap-1">
            <div className="h-2.5 rounded-xs bg-primary/25" />
            <div className="h-2.5 rounded-xs bg-outline-variant/35" />
            <div className="h-2.5 rounded-xs bg-outline-variant/35" />
            <div className="h-2.5 rounded-xs bg-outline-variant/35" />
          </div>
          <div className="mt-0.5 h-px w-full bg-outline-variant/30" />
          <div className="h-1.5 w-full rounded-xs bg-on-surface-variant/25" />
          <div className="h-1.5 w-4/5 rounded-xs bg-on-surface-variant/20" />
        </div>
      ) : (
        <div className="flex flex-1 flex-col gap-1">
          <div className="grid grid-cols-2 gap-0.5 rounded-xs bg-surface-container-high p-0.5">
            <div className="h-2.5 rounded-xs bg-primary/35" />
            <div className="h-2.5 rounded-xs bg-transparent" />
          </div>
          <div className="h-1.5 w-full rounded-xs bg-on-surface-variant/25" />
          <div className="h-1.5 w-5/6 rounded-xs bg-on-surface-variant/20" />
          <div className="h-1.5 w-3/4 rounded-xs bg-on-surface-variant/20" />
          <div className="h-1.5 w-4/5 rounded-xs bg-on-surface-variant/15" />
        </div>
      )}
    </div>
  )
}

/**
 * 画面の使い方を紹介するオンボーディングガイド（5 ステップ）。
 * サイドバー 3 スタイル（その場でライブ切替）・境界線ドラッグ幅調整・取り込み／書き出し専用ページ・
 * 本文／プレビュー直上の縦横切替と全画面 AI 更新通知・ライブラリ絞り込み／並び替えを案内する。
 */
export function UiOnboardingDialog({ open, onClose }: UiOnboardingDialogProps) {
  const [step, setStep] = useState(0)
  const { sidebarLayout, setSidebarLayout } = usePreferences()

  useEffect(() => {
    if (open) setStep(0)
  }, [open])

  const isLast = step === TOTAL_STEPS - 1

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose()
      }}
    >
      <DialogContent className="sm:max-w-[540px]">
        <DialogHeader>
          <div className="flex items-center justify-between gap-2 pr-6">
            <span className="font-medium text-[11px] text-primary tracking-wider">
              画面の使い方ガイド ({step + 1} / {TOTAL_STEPS})
            </span>
          </div>
          <DialogTitle className="font-serif text-on-surface">{STEP_TITLES[step]}</DialogTitle>
          <DialogDescription>
            {step === 0
              ? '執筆画面のサイドバーから二重スクロールをなくしました。好みの表示をここで選べます。'
              : step === 1
                ? '作業に合わせて各ペインの広さを調整できます。'
                : step === 2
                  ? '原稿の出し入れを落ち着いた専用画面にまとめました。'
                  : step === 3
                    ? '執筆中の切り替えと、AI 連携の気づきやすさを整えました。'
                    : '作品が増えても迷わず探せるように整理しました。'}
          </DialogDescription>
        </DialogHeader>

        <DialogBody className="font-sans text-on-surface-variant text-sm leading-relaxed">
          {step === 0 ? (
            <div className="space-y-3">
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                {LAYOUT_CHOICES.map((choice) => {
                  const selected = sidebarLayout === choice.value
                  return (
                    <button
                      key={choice.value}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => setSidebarLayout(choice.value)}
                      className={cn(
                        'flex flex-col gap-2 rounded-lg border p-2.5 text-left transition-colors',
                        selected
                          ? 'border-primary bg-primary/5 ring-1 ring-primary/30'
                          : 'border-outline-variant/35 bg-surface-container-lowest hover:border-outline-variant/70',
                      )}
                    >
                      <LayoutMiniature layout={choice.value} />
                      <div className="flex items-center justify-between gap-1">
                        <span className="flex items-center gap-1 font-medium text-[13px] text-on-surface">
                          <span>{choice.label}</span>
                          {choice.badge ? (
                            <span className="rounded bg-surface-container-high px-1 py-px font-normal text-[10px] text-on-surface-variant">
                              {choice.badge}
                            </span>
                          ) : null}
                        </span>
                        {selected ? (
                          <Check className="size-3.5 shrink-0 text-primary" aria-hidden />
                        ) : null}
                      </div>
                      <p className="text-[11px] text-on-surface-variant leading-snug">
                        {choice.description}
                      </p>
                    </button>
                  )
                })}
              </div>
              <p className="text-[12px] text-on-surface-variant">
                選んだ表示はすぐ反映されます。あとから「設定」でもいつでも変更できます。
              </p>
            </div>
          ) : step === 1 ? (
            <div className="space-y-3.5">
              {/* 3 ペイン＋縦 3 点グリップの視覚ガイド */}
              <div
                aria-hidden="true"
                className="flex h-24 items-stretch overflow-hidden rounded-lg border border-outline-variant/35 bg-surface-container-low"
              >
                <div className="flex w-[26%] flex-col justify-center gap-1.5 bg-surface-container-low p-2.5">
                  <PanelLeft className="size-4 text-on-surface-variant/70" />
                  <span className="font-medium text-[11px] text-on-surface">サイドバー</span>
                </div>
                <div className="flex w-4 shrink-0 items-center justify-center border-outline-variant/25 border-x bg-primary/10 text-primary">
                  <GripVertical className="size-3.5" />
                </div>
                <div className="flex flex-1 flex-col justify-center gap-1.5 bg-surface-container-lowest p-2.5">
                  <span className="font-medium text-[11px] text-on-surface">本文エディタ</span>
                  <div className="h-1.5 w-4/5 rounded-xs bg-outline-variant/35" />
                  <div className="h-1.5 w-3/5 rounded-xs bg-outline-variant/25" />
                </div>
                <div className="flex w-4 shrink-0 items-center justify-center border-outline-variant/25 border-x bg-primary/10 text-primary">
                  <GripVertical className="size-3.5" />
                </div>
                <div className="flex w-[30%] flex-col justify-center gap-1.5 bg-surface-variant/70 p-2.5">
                  <span className="font-medium text-[11px] text-on-surface">プレビュー</span>
                  <div className="h-1.5 w-4/5 rounded-xs bg-outline-variant/35" />
                  <div className="h-1.5 w-2/3 rounded-xs bg-outline-variant/25" />
                </div>
              </div>
              <ul className="space-y-1.5 text-[13px]">
                <li>
                  <strong className="text-on-surface">境界線の縦 3 点目印</strong>
                  を左右にドラッグすると、サイドバーと本文・プレビューの幅を変えられます（PC）。
                </li>
                <li>
                  境界線を<strong className="text-on-surface">ダブルクリック</strong>
                  すると初期の幅に戻ります。幅は端末に記憶されます。
                </li>
                <li>スクロールバーも細く目立たない見た目に整えました。</li>
              </ul>
            </div>
          ) : step === 2 ? (
            <div className="space-y-3">
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <div className="rounded-lg border border-outline-variant/35 bg-surface-container-lowest p-3.5">
                  <div className="flex items-center gap-2 font-medium text-[13px] text-on-surface">
                    <Upload className="size-4 text-primary" aria-hidden />
                    <span>取り込みページ</span>
                  </div>
                  <p className="mt-1.5 text-[12px] text-on-surface-variant leading-relaxed">
                    テキスト原稿からの作品作成と、バックアップファイルからの復元を 1
                    つの専用ページに統合しました。
                  </p>
                </div>
                <div className="rounded-lg border border-outline-variant/35 bg-surface-container-lowest p-3.5">
                  <div className="flex items-center gap-2 font-medium text-[13px] text-on-surface">
                    <Download className="size-4 text-primary" aria-hidden />
                    <span>書き出しページ</span>
                  </div>
                  <p className="mt-1.5 text-[12px] text-on-surface-variant leading-relaxed">
                    EPUB・Word・小説投稿サイト向け形式などを、ページ内で変換結果をプレビューしながらコピー・保存できます。
                  </p>
                </div>
              </div>
              <p className="text-[12px] text-on-surface-variant">
                どちらもライブラリのサイドバー「入出力・道具」から開けます。
              </p>
            </div>
          ) : step === 3 ? (
            <div className="space-y-3">
              <div className="rounded-lg border border-outline-variant/35 bg-surface-container-lowest p-3.5">
                <div className="flex items-center gap-2 font-medium text-[13px] text-on-surface">
                  <Columns2 className="size-4 text-primary" aria-hidden />
                  <span>本文・プレビュー直上の縦横切替</span>
                </div>
                <p className="mt-1.5 text-[12px] text-on-surface-variant leading-relaxed">
                  本文エディタとプレビューのそれぞれのヘッダーで、縦書き・横書きを個別に切り替えられます。記法ボタン下のショートカットガイドもそのまま確認できます。
                </p>
              </div>
              <div className="rounded-lg border border-outline-variant/35 bg-surface-container-lowest p-3.5">
                <div className="flex items-center gap-2 font-medium text-[13px] text-on-surface">
                  <Bot className="size-4 text-primary" aria-hidden />
                  <span>どの画面でも気づける AI（MCP）更新通知</span>
                </div>
                <p className="mt-1.5 text-[12px] text-on-surface-variant leading-relaxed">
                  AI
                  連携（クラウドプラン）で更新が届いたときは、ライブラリ・執筆画面・設定・書き出しなど、どの画面にいても上部ヘッダーから取り込めます。
                </p>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="rounded-lg border border-outline-variant/35 bg-surface-container-lowest p-3.5">
                <div className="flex flex-wrap items-center gap-2 text-[12px]">
                  <span className="inline-flex items-center gap-1 rounded-full bg-primary px-2.5 py-0.5 font-medium text-primary-foreground">
                    <Filter className="size-3" aria-hidden />
                    すべて
                  </span>
                  <span className="rounded-full border border-outline-variant/40 px-2.5 py-0.5 text-on-surface-variant">
                    小説
                  </span>
                  <span className="rounded-full border border-outline-variant/40 px-2.5 py-0.5 text-on-surface-variant">
                    脚本
                  </span>
                  <span className="rounded-full border border-outline-variant/40 px-2.5 py-0.5 text-on-surface-variant">
                    公開中
                  </span>
                  <span className="ml-auto inline-flex items-center gap-1 rounded-md border border-outline-variant/40 px-2 py-0.5 text-on-surface-variant">
                    <ArrowUpDown className="size-3" aria-hidden />
                    更新順
                  </span>
                </div>
                <p className="mt-2.5 text-[12px] text-on-surface-variant leading-relaxed">
                  ライブラリで形式や公開状態の絞り込み、更新順・タイトル順・文字数順の並び替えができるようになりました。サイドバーのメニューも「作品」「入出力・道具」「記録・交流」に分けて見やすくしています。
                </p>
              </div>
              <div className="flex items-center gap-2 rounded-md bg-surface-container-low px-3 py-2 text-[12px] text-on-surface-variant">
                <SlidersHorizontal className="size-3.5 shrink-0 text-primary" aria-hidden />
                <span>このガイドは「設定」や「ヘルプ」からいつでも見直せます。</span>
              </div>
            </div>
          )}

          {/* ステップドット */}
          <div
            className="mt-5 flex items-center justify-center gap-1.5"
            role="tablist"
            aria-label="ガイドのステップ"
          >
            {STEP_TITLES.map((title, index) => (
              <button
                key={title}
                type="button"
                role="tab"
                aria-selected={index === step}
                aria-label={`ステップ ${index + 1}: ${title}`}
                onClick={() => setStep(index)}
                className={cn(
                  'h-1.5 rounded-full transition-all',
                  index === step
                    ? 'w-5 bg-primary'
                    : 'w-1.5 bg-outline-variant/50 hover:bg-outline-variant',
                )}
              />
            ))}
          </div>
        </DialogBody>

        <DialogFooter className="flex-row items-center justify-between sm:justify-between">
          <Button type="button" variant="ghost" size="sm" onClick={onClose}>
            スキップ
          </Button>
          <div className="flex items-center gap-2">
            {step > 0 ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setStep((s) => Math.max(0, s - 1))}
              >
                前へ
              </Button>
            ) : null}
            {isLast ? (
              <Button type="button" size="sm" onClick={onClose}>
                はじめる
              </Button>
            ) : (
              <Button
                type="button"
                size="sm"
                onClick={() => setStep((s) => Math.min(TOTAL_STEPS - 1, s + 1))}
              >
                次へ
              </Button>
            )}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
