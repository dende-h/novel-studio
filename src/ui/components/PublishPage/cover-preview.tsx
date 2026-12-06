import type { ReactNode } from 'react'
import { BINDING_TEMPLATES, type BindingId, type MotifId } from '@/core/schema/work-presentation'

interface CoverMotifProps {
  motif: MotifId
  color: string
  className?: string
}

/**
 * 表紙に押す銅版画風のモチーフ（コトノハ-grove- の CoverMotif と同一図柄）。
 */
export function CoverMotif({ motif, color, className }: CoverMotifProps) {
  return (
    <svg
      aria-hidden="true"
      className={className}
      fill="none"
      focusable="false"
      stroke={color}
      viewBox="0 0 120 120"
    >
      {motifPaths(motif, color)}
    </svg>
  )
}

function motifPaths(motif: MotifId, color: string): ReactNode {
  switch (motif) {
    case 'lighthouse':
      return (
        <>
          <circle cx="60" cy="60" opacity="0.65" r="47" strokeDasharray="2 3" strokeWidth="0.8" />
          <circle cx="60" cy="60" opacity="0.85" r="42" strokeWidth="0.9" />
          <path d="M22 92c14-5 29-6 44-3 12 2 23 2 34-2" strokeWidth="1.1" />
          <path d="M53 88l4-42h6l4 42" strokeWidth="1.3" />
          <path d="M51 46h18M54 38h12v8H54zM60 31l-7 7h14l-7-7z" strokeWidth="1.1" />
          <path
            d="M54 42L20 30M54 42L18 46M66 42l34-12M66 42l36 4"
            opacity="0.7"
            strokeWidth="0.9"
          />
          <circle cx="36" cy="27" r="3.5" strokeWidth="1" />
        </>
      )
    case 'clock':
      return (
        <>
          <circle cx="60" cy="62" r="42" strokeWidth="1.2" />
          <circle cx="60" cy="62" r="36" strokeDasharray="1.5 3.5" strokeWidth="0.7" />
          <circle cx="60" cy="62" opacity="0.7" r="25" strokeWidth="0.8" />
          <path d="M55 15h10M60 15v5" strokeWidth="1.3" />
          <path d="M60 62V39M60 62l16 10" strokeLinecap="round" strokeWidth="1.4" />
          <circle cx="60" cy="62" fill={color} r="2.5" />
        </>
      )
    case 'botanical':
      return (
        <>
          <rect height="88" opacity="0.75" rx="41" strokeWidth="0.9" width="82" x="19" y="16" />
          <path d="M44 96c4-26 14-48 30-68" strokeLinecap="round" strokeWidth="1.3" />
          <path d="M52 74c-12-3-18-12-16-22 10 1 18 9 16 22Z" strokeWidth="1.1" />
          <path d="M60 58c12-2 20-10 20-21-11 0-19 8-20 21Z" strokeWidth="1.1" />
          <path d="M67 43c-9-4-13-12-11-20 8 2 13 10 11 20Z" strokeWidth="1.1" />
        </>
      )
    case 'stars':
      return (
        <>
          <circle cx="60" cy="60" r="44" strokeWidth="1" />
          <ellipse
            cx="60"
            cy="60"
            opacity="0.8"
            rx="44"
            ry="18"
            strokeWidth="0.9"
            transform="rotate(-28 60 60)"
          />
          <path
            d="M60 25l3.2 11L74 39l-10.8 3.2L60 53l-3.2-10.8L46 39l10.8-3L60 25Z"
            strokeWidth="1.1"
          />
          <path d="M35 74l16-10 20 8 15-14" strokeDasharray="2 2" strokeWidth="0.9" />
        </>
      )
    case 'letter':
      return (
        <>
          <circle cx="60" cy="60" opacity="0.65" r="44" strokeWidth="0.8" />
          <rect height="46" rx="2" strokeWidth="1.2" width="68" x="26" y="38" />
          <path d="M27 40l33 25 33-25" strokeWidth="1.1" />
          <circle cx="60" cy="64" fill={color} fillOpacity="0.2" r="6.5" strokeWidth="1.2" />
        </>
      )
    case 'hourglass':
      return (
        <>
          <circle cx="60" cy="60" opacity="0.7" r="44" strokeWidth="0.9" />
          <path d="M38 28h44M38 92h44" strokeLinecap="round" strokeWidth="1.5" />
          <path
            d="M45 28c0 18 15 26 15 32s-15 14-15 32M75 28c0 18-15 26-15 32s15 14 15 32"
            strokeWidth="1.3"
          />
          <path d="M48 90c3-7 8-11 12-11s9 4 12 11H48Z" fill={color} fillOpacity="0.28" />
        </>
      )
    case 'train':
      return (
        <>
          <circle cx="60" cy="60" opacity="0.75" r="44" strokeWidth="0.9" />
          <path d="M18 72h84" strokeWidth="1.3" />
          <path d="M24 72v20M48 72v20M72 72v20M96 72v20" strokeWidth="1.1" />
          <rect height="12" rx="1" strokeWidth="1.2" width="26" x="30" y="57" />
          <rect height="12" rx="1" strokeWidth="1.2" width="28" x="60" y="57" />
        </>
      )
    default:
      return (
        <>
          <circle cx="60" cy="60" opacity="0.8" r="44" strokeWidth="0.9" />
          <circle cx="60" cy="60" r="24" strokeWidth="1.2" />
          <circle cx="60" cy="60" r="9" strokeWidth="1.1" />
          <path d="M60 28v8M60 84v8M28 60h8M84 60h8" strokeLinecap="round" strokeWidth="1.2" />
        </>
      )
  }
}

interface WorkCoverSpecimenProps {
  title: string
  binding: BindingId
  motif: MotifId
  author?: string
  obiText?: string | null
  showObi?: boolean
  /** 選択肢カード内の小さな見本か（帯・作者名を省略してすっきり見せる） */
  compact?: boolean
}

/**
 * コトノハ-grove- の装丁見本（WorkCoverBinding と同じ布地・背・箔・題箋・帯の組版）。
 */
export function WorkCoverSpecimen({
  title,
  binding,
  motif,
  author,
  obiText,
  showObi = true,
  compact = false,
}: WorkCoverSpecimenProps) {
  const style = BINDING_TEMPLATES[binding]
  const visibleObi = !compact && showObi && Boolean(obiText?.trim())

  return (
    <div
      aria-hidden="true"
      className="relative flex size-full select-none flex-col overflow-hidden rounded-[2px]"
      style={{ background: style.clothBg }}
    >
      {/* 右綴じの背クロス */}
      <div
        className="absolute inset-y-0 right-0 z-[3] w-[9%] min-w-[3px] opacity-90"
        style={{ background: style.spineBg }}
      >
        <div className="mt-[25%] h-px w-full opacity-40" style={{ background: style.foil }} />
        <div
          className="absolute bottom-[16%] h-px w-full opacity-40"
          style={{ background: style.foil }}
        />
      </div>

      {/* 箔押しの飾り罫 */}
      <div
        className="pointer-events-none absolute top-[5%] right-[12%] bottom-[5%] left-[5%] z-[2] border opacity-35"
        style={{ borderColor: style.foil }}
      />

      {/* 本体：右に題箋、左にモチーフと作者名 */}
      <div className="relative z-[3] flex min-h-0 flex-1 flex-row-reverse items-start justify-between gap-[6%] px-[11%] py-[9%] pr-[15%]">
        <div
          className="flex max-h-full min-h-0 flex-col items-center px-[5%] py-[7%]"
          style={{
            background: style.slipBg,
            border: `1px solid ${style.slipBorder}`,
          }}
        >
          <p
            className="max-h-full overflow-hidden font-medium font-serif leading-[1.25] tracking-[0.06em] [writing-mode:vertical-rl]"
            style={{
              color: style.slipInk,
              fontSize: compact ? '5px' : '11px',
            }}
          >
            {title || '無題'}
          </p>
        </div>

        <div className="flex h-full min-w-0 flex-col items-start justify-between">
          <CoverMotif
            className={compact ? 'size-4 shrink-0 opacity-90' : 'size-10 shrink-0 opacity-90'}
            color={style.foil}
            motif={motif}
          />
          {!compact && author ? (
            <div className="mt-auto flex items-end gap-1 pt-1">
              <span
                className="max-h-14 overflow-hidden text-[9px] tracking-[0.08em] opacity-90 [writing-mode:vertical-rl]"
                style={{ color: style.subText }}
              >
                {author}
              </span>
              <span
                className="mb-0.5 inline-block size-1.5 shrink-0 opacity-85"
                style={{ background: style.seal }}
              />
            </div>
          ) : null}
        </div>
      </div>

      {visibleObi ? (
        <div
          className="relative z-[6] mb-[6%] border-y py-1 pr-[12%] pl-2"
          style={{ background: style.obiBg, borderColor: style.obiBorder }}
        >
          <p
            className="line-clamp-2 break-words text-[9px] leading-[1.35] tracking-[0.02em]"
            style={{ color: style.obiInk }}
          >
            {obiText}
          </p>
        </div>
      ) : (
        <div className="h-[5%] shrink-0" />
      )}
    </div>
  )
}
