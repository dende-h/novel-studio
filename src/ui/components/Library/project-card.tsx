import { CloudDownload, LoaderCircle, ZoomIn } from 'lucide-react'
import type { WorkSummary } from '@/core/storage/workRepository'
import { coverTone } from '@/ui/_utils/cover-tone'
import { formatCount, formatRelative } from '@/ui/_utils/format'
import { Badge } from '@/ui/components/ui/badge'
import { Button } from '@/ui/components/ui/button'
import { ZoomableImage } from '@/ui/components/ui/zoomable-image'
import type { ProjectActionHandlers } from './project-actions'
import { ProjectMenu } from './project-menu'

interface ProjectCardProps extends ProjectActionHandlers {
  summary: WorkSummary
  now: number
}

/**
 * ライブラリの作品カード（本の表紙型）。カード全体のクリックで執筆へ、
 * 副次操作（書き出し・情報を編集・ゴミ箱へ移動）は右下のケバブメニューに集約する。
 */
export function ProjectCard({
  summary,
  now,
  onWrite,
  onExport,
  onEditMeta,
  onDelete,
  onPublish,
  hasGroveUpdate,
  pullingFromGrove,
  onPullFromGrove,
}: ProjectCardProps) {
  const { id, title, episodeCount, charCount, updatedAt, coverImage, platform } = summary
  const published = platform?.visibility === 'public'
  return (
    <article className="group relative flex flex-col rounded-lg border border-outline-variant/30 bg-surface-container-lowest transition-all hover:border-outline-variant/50 hover:shadow-md">
      {/* カード全体クリック＝執筆（透明オーバーレイ。ケバブだけ上層で操作可能にする） */}
      <button
        type="button"
        onClick={onWrite}
        aria-label={`「${title}」を執筆`}
        className="absolute inset-0 z-0 rounded-lg outline-ring/50 focus-visible:outline-2"
      />

      {/* 表紙 */}
      <div className="pointer-events-none p-2.5 pb-0">
        <div
          className="relative aspect-[3/4] overflow-hidden rounded-md border border-outline-variant/30"
          style={{ background: coverTone(id) }}
        >
          {coverImage ? (
            <>
              <img src={coverImage} alt="" className="absolute inset-0 size-full object-cover" />
              {/* カード全体は「執筆を開く」なので、表紙の拡大は隅の虫めがねに分離する
                  （pointer-events-auto＋z-10 でオーバーレイより前面に置く）。 */}
              <ZoomableImage
                src={coverImage}
                alt={`${title}の表紙`}
                wrapperClassName="pointer-events-auto absolute top-1.5 right-1.5 z-10 rounded-full bg-black/45 p-1.5 text-white opacity-0 transition-opacity hover:bg-black/65 group-hover:opacity-100 focus-visible:opacity-100"
              >
                <ZoomIn className="size-4" aria-hidden />
              </ZoomableImage>
            </>
          ) : (
            <>
              <div className="absolute inset-0 flex items-center justify-center px-3 py-4">
                <div className="max-h-full max-w-full overflow-hidden font-medium font-serif text-[15px] text-on-surface leading-[1.9] tracking-[0.16em] [writing-mode:vertical-rl]">
                  {title}
                </div>
              </div>
              <div className="absolute bottom-2 left-2.5 font-serif text-[9px] text-on-surface-variant/50 tracking-[0.08em]">
                コトノハ-leaf-
              </div>
            </>
          )}
        </div>
      </div>

      {/* メタ */}
      <div className="pointer-events-none flex flex-col gap-1.5 px-3 pt-2.5 pb-3">
        <div className="flex items-center gap-1.5">
          <h3 className="min-w-0 flex-1 truncate font-medium font-sans text-[13px] text-on-surface">
            {title}
          </h3>
          <span className="pointer-events-auto z-10">
            <ProjectMenu
              title={title}
              onExport={onExport}
              onEditMeta={onEditMeta}
              onDelete={onDelete}
              onPublish={onPublish}
              onPullFromGrove={onPullFromGrove}
            />
          </span>
        </div>
        <div className="flex items-center gap-2">
          <Badge
            variant="secondary"
            className="bg-primary-container font-sans text-on-primary-container"
          >
            {episodeCount}話
          </Badge>
          {summary.format === 'script' ? (
            <Badge
              variant="secondary"
              className="shrink-0 bg-secondary-container font-sans text-on-secondary-container"
            >
              脚本
            </Badge>
          ) : null}
          {/* 公開中はメニューを開かなくても分かるようにする（切替の可否判断に必要な情報）。 */}
          {published ? (
            <Badge variant="secondary" className="bg-accent font-sans text-primary">
              公開中
            </Badge>
          ) : null}
          <span className="text-[11px] text-on-surface-variant">{formatCount(charCount)}字</span>
        </div>
        <div className="text-[11px] text-on-surface-variant/70">
          {updatedAt ? `${formatRelative(updatedAt, now)}に編集` : '未保存'}
        </div>
        {hasGroveUpdate && onPullFromGrove ? (
          <div className="pointer-events-auto relative z-10 mt-1 space-y-1.5 border-outline-variant/30 border-t pt-2">
            <Badge
              variant="secondary"
              className="w-full justify-center bg-secondary-container font-sans text-[10px] text-on-secondary-container"
            >
              コトノハ-grove- に新しい変更
            </Badge>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={pullingFromGrove}
              onClick={onPullFromGrove}
              className="h-7 w-full gap-1 px-2 text-[11px]"
            >
              {pullingFromGrove ? (
                <LoaderCircle className="size-3 animate-spin" aria-hidden />
              ) : (
                <CloudDownload className="size-3" aria-hidden />
              )}
              コトノハ-grove- から取り込む
            </Button>
          </div>
        ) : null}
      </div>
    </article>
  )
}
