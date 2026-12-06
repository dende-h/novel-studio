import { ArrowLeft, Download, Headphones, Play, Trash2 } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { Staging } from '@/core/game'
import { narrationFilename } from '@/core/narration/mp3'
import {
  locateRef,
  openingSegments,
  plainText,
  resolveSegments,
  segmentFingerprint,
} from '@/core/narration/resolve'
import {
  type Entitlement,
  NARRATION_MODEL_LABELS,
  NARRATION_PAID_MODELS,
  type NarrationPaidModel,
  STYLES,
  type VoiceCue,
  type VoiceSegment,
  type VoiceTake,
} from '@/core/narration/types'
import type { Work } from '@/core/schema'
import type { StagingRepository } from '@/core/storage/stagingRepository'
import { triggerDownload } from '@/ui/_utils/download'
import { useAuth } from '@/ui/auth/auth-context'
import { ConfirmDialog } from '@/ui/components/ConfirmDialog/confirm-dialog'
import { McpUpdateButton } from '@/ui/components/McpUpdateButton/mcp-update-button'
import { Button } from '@/ui/components/ui/button'
import { useEditorStore } from '@/ui/hooks/use-editor-store'
import { assembleNarration } from '@/ui/narration/audio'
import { narrationService } from '@/ui/narration/service'
import type { EditorStore } from '@/ui/store/editorStore'
import { NarrationPlayer } from './narration-player'
import './narration.css'

function matchesAdopted(
  segment: VoiceSegment,
  take: VoiceTake | undefined,
  access: Entitlement | null,
) {
  if (!take) return false
  if (segment.fingerprint === take.fingerprint) return true
  const voiceVersion = access?.voices.find((voice) => voice.id === segment.voiceId)?.version
  const models = take.model ? [take.model] : Object.keys(NARRATION_MODEL_LABELS)
  return models.some(
    (model) => take.fingerprint === segmentFingerprint(segment, model, voiceVersion),
  )
}

function remainingRetentionLabel(takes: (VoiceTake | undefined)[]): string | null {
  const expiries = takes
    .map((t) => t?.expiresAt)
    .filter((v): v is number => typeof v === 'number' && v > 0)
  if (!expiries.length) return null
  const earliest = Math.min(...expiries)
  const diffMs = earliest - Date.now()
  if (diffMs <= 0) return 'サーバー保管期限切れ（再生成が必要）'
  const days = Math.max(1, Math.ceil(diffMs / 86400_000))
  return `サーバー保管：あと約${days}日`
}

export function NarrationRoute({
  store,
  workId,
  episodeId,
  stagingRepo,
  syncAudioRemoval,
}: {
  store: EditorStore
  workId: string
  episodeId: string
  stagingRepo: StagingRepository
  syncAudioRemoval?: () => Promise<unknown>
}) {
  const state = useEditorStore(store)
  const [error, setError] = useState('')
  useEffect(() => {
    if (state.work?.id !== workId)
      void store
        .openWork(workId)
        .catch(() => setError('作品を開けませんでした。ライブラリから選び直してください。'))
  }, [store, workId, state.work?.id])
  if (error)
    return (
      <main className="narration-studio">
        <a href="#/">ライブラリへ</a>
        <p role="alert">{error}</p>
      </main>
    )
  if (state.work?.id !== workId) return <p>作品を読み込み中…</p>
  return (
    <NarrationPage
      key={workId}
      work={state.work}
      initialEpisodeId={episodeId}
      stagingRepo={stagingRepo}
      syncAudioRemoval={syncAudioRemoval}
    />
  )
}

interface PlaybackState {
  url: string
  timeline: { start: number; end: number }[]
  segments: VoiceSegment[]
  label: string
  kind: 'full' | 'block' | 'preview'
}

function NarrationPage({
  work,
  initialEpisodeId,
  stagingRepo,
  syncAudioRemoval,
}: {
  work: Work
  initialEpisodeId: string
  stagingRepo: StagingRepository
  syncAudioRemoval?: () => Promise<unknown>
}) {
  const auth = useAuth()
  const service = useMemo(
    () => narrationService(work.id, auth.getToken, auth.userId ?? 'local'),
    [work.id, auth.getToken, auth.userId],
  )
  const { record, entitlement, error, saving, sending } = useSyncExternalStore(
    service.subscribe,
    service.getSnapshot,
  )

  useEffect(() => {
    const refreshOnReturn = () => {
      if (document.visibilityState === 'visible' && service.getSnapshot().record)
        void service.refresh()
    }
    refreshOnReturn()
    document.addEventListener('visibilitychange', refreshOnReturn)
    return () => document.removeEventListener('visibilitychange', refreshOnReturn)
  }, [service])

  const [showSaving, setShowSaving] = useState(false)
  useEffect(() => {
    if (!saving) {
      setShowSaving(false)
      return
    }
    const timer = window.setTimeout(() => setShowSaving(true), 450)
    return () => window.clearTimeout(timer)
  }, [saving])

  const [episodeId, setEpisodeId] = useState(initialEpisodeId || work.episodes[0]?.id || '')
  const episode = work.episodes.find((e) => e.id === episodeId) ?? work.episodes[0]
  const [stagings, setStagings] = useState<Staging[]>([])
  const [selectedBlockId, setSelectedBlockId] = useState<string | null>(null)
  const [dictSurface, setDictSurface] = useState('')
  const [dictReading, setDictReading] = useState('')
  const [notice, setNotice] = useState('')
  const [mobilePanel, setMobilePanel] = useState<'manuscript' | 'inspector'>('manuscript')
  const [busy, setBusy] = useState(false)
  const [confirmation, setConfirmation] = useState<{
    title: string
    description: string
    label: string
    destructive?: boolean
    action: () => void
  } | null>(null)
  const [generationRequest, setGenerationRequest] = useState<{
    segments: VoiceSegment[]
    regenerate: boolean
    whole?: boolean
    preview?: boolean
    retry?: boolean
    model?: NarrationPaidModel
  } | null>(null)
  const [consent, setConsent] = useState(() => localStorage.getItem('ns-narration-consent') === '1')

  // 共通プレーヤー 1 本（通し再生 / 1ブロック再生 / 冒頭試聴）
  const audioRef = useRef<HTMLAudioElement>(null)
  const [playback, setPlayback] = useState<PlaybackState | null>(null)
  const [position, setPosition] = useState(0)
  const inspectorRef = useRef<HTMLElement>(null)

  const acceptedKey = JSON.stringify(record?.accepted ?? {})
  // biome-ignore lint/correctness/useExhaustiveDependencies: Only adopted audio changes invalidate loaded playback.
  useEffect(() => {
    setPlayback(null)
    setPosition(0)
  }, [acceptedKey, episode?.id])

  useEffect(
    () => () => {
      if (playback) URL.revokeObjectURL(playback.url)
    },
    [playback],
  )

  useEffect(() => {
    const dismiss = (event: Event) => {
      for (const menu of document.querySelectorAll<HTMLDetailsElement>(
        '.narration-popover[open]',
      )) {
        if (
          event instanceof KeyboardEvent
            ? event.key === 'Escape'
            : !menu.contains(event.target as Node)
        )
          menu.open = false
      }
    }
    document.addEventListener('pointerdown', dismiss)
    document.addEventListener('keydown', dismiss)
    return () => {
      document.removeEventListener('pointerdown', dismiss)
      document.removeEventListener('keydown', dismiss)
    }
  }, [])

  useEffect(() => {
    if (selectedBlockId === undefined) return
    if (inspectorRef.current) inspectorRef.current.scrollTop = 0
  }, [selectedBlockId])

  useEffect(() => {
    void stagingRepo.listByWork(work.id).then(setStagings)
  }, [work.id, stagingRepo])

  const routeRef = useRef(window.location.hash)
  const leaving = useRef(false)
  useEffect(() => {
    if (!record) return
    const runningNow = record.takes.some((t) => ['queued', 'generating'].includes(t.state))
    const move = (next: string) => {
      const action = () => {
        void service
          .flush()
          .then(() => {
            leaving.current = true
            window.location.hash = next
          })
          .catch((e) => setNotice(e.message))
      }
      if (!runningNow && !saving) action()
      else
        setConfirmation({
          title: '朗読の画面を離れますか？',
          description:
            '設定を保存して移動します。' +
            (runningNow ? '生成中の音声は画面を離れてもサーバー側で生成を続けます。' : ''),
          label: '保存して移動',
          action,
        })
    }
    const click = (e: MouseEvent) => {
      const link = (e.target as Element).closest?.('a')
      if (!link?.hash || link.hash.startsWith('#/narration/')) return
      e.preventDefault()
      e.stopImmediatePropagation()
      move(link.hash)
    }
    const hash = (e: HashChangeEvent) => {
      if (leaving.current || window.location.hash.startsWith('#/narration/')) {
        routeRef.current = window.location.hash
        return
      }
      if (!runningNow && !saving) return
      e.stopImmediatePropagation()
      const next = window.location.hash
      history.replaceState(null, '', routeRef.current)
      move(next)
    }
    const unload = (e: BeforeUnloadEvent) => {
      if (saving) e.preventDefault()
    }
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSelectedBlockId(null)
    }
    document.addEventListener('click', click, true)
    window.addEventListener('hashchange', hash, true)
    window.addEventListener('beforeunload', unload)
    document.addEventListener('keydown', key)
    return () => {
      document.removeEventListener('click', click, true)
      window.removeEventListener('hashchange', hash, true)
      window.removeEventListener('beforeunload', unload)
      document.removeEventListener('keydown', key)
    }
  }, [record, saving, service])

  if (!record || !episode)
    return (
      <main className="narration-studio" data-mobile-panel={mobilePanel}>
        <a href="#/write">執筆へ戻る</a>
        <p>{episode ? '設定を読み込み中…' : '話を追加すると朗読を作れます。'}</p>
      </main>
    )

  // ひとり朗読に一本化（旧データの mode='cast' も互換読み込みしつつ solo として扱う）
  const settings = {
    ...record.settings,
    ...record.settings.episodes?.[episode.id],
    mode: 'solo' as const,
  }
  settings.cues = settings.cues.map((c) =>
    c.episodeId === episode.id
      ? {
          ...c,
          refs: c.refs.map(
            (r) =>
              locateRef(
                r,
                plainText(episode.blocks.find((b) => b.id === r.blockId)?.inlines ?? []),
              ) ?? r,
          ),
        }
      : c,
  )

  const staging = stagings.find((s) => s.episodeId === episode.id)
  const modelAllowances = entitlement?.modelAllowances
  const requestedModel = modelAllowances ? (settings.model ?? 'drama-3') : undefined
  const model = requestedModel ?? entitlement?.model
  const quota = requestedModel ? modelAllowances?.[requestedModel] : entitlement
  const generation = entitlement
    ? { model: model ?? entitlement.model, voices: entitlement.voices }
    : undefined

  const segments = resolveSegments(episode, settings, staging, generation)
  // 1ブロック＝1塊にまとめる（複数ブロック選択・文単位の細切れ選択を廃止）
  const blocks = (() => {
    const map = new Map<string, VoiceSegment[]>()
    for (const seg of segments) {
      const list = map.get(seg.blockId)
      if (list) list.push(seg)
      else map.set(seg.blockId, [seg])
    }
    return [...map.entries()].map(([blockId, segs]) => ({
      blockId,
      segments: segs,
      text: plainText(episode.blocks.find((b) => b.id === blockId)?.inlines ?? []),
    }))
  })()

  const selectedBlock = selectedBlockId
    ? (blocks.find((b) => b.blockId === selectedBlockId) ?? null)
    : null
  const scope: 'episode' | 'range' = selectedBlock ? 'range' : 'episode'
  const targetSegments = selectedBlock ? selectedBlock.segments : segments

  const selectedBlockRef = selectedBlock
    ? [{ blockId: selectedBlock.blockId, snapshot: selectedBlock.text }]
    : []

  const matchingCue = settings.cues.findLast(
    (c) =>
      c.episodeId === episode.id &&
      (scope === 'episode'
        ? c.scope === 'episode'
        : c.scope === 'range' &&
          c.refs.length === 1 &&
          c.refs[0]?.blockId === selectedBlock?.blockId &&
          c.refs[0]?.start === undefined),
  )

  const activeCue: VoiceCue = matchingCue ?? {
    id: crypto.randomUUID(),
    episodeId: episode.id,
    scope,
    refs: selectedBlockRef,
    direction: '',
  }

  const episodeTakes = record.takes.filter((take) => take.segmentId.startsWith(episode.id + ':'))
  const deletableAudio = episodeTakes.some(
    (take) => take.state === 'ready' || take.state === 'missing',
  )
  const deletionBlocked = episodeTakes.some((take) =>
    ['queued', 'generating', 'unknown'].includes(take.state),
  )
  const running = record.takes.filter((t) => t.state === 'queued' || t.state === 'generating')

  const accepted = (segment: VoiceSegment) =>
    record.takes.find((t) => t.id === record.accepted[segment.id] && t.state === 'ready')
  const cached = (s: VoiceSegment) =>
    record.takes
      .filter((t) => t.segmentId === s.id && t.fingerprint === s.fingerprint && t.state === 'ready')
      .at(-1)

  const opening = openingSegments(segments)
  const previewReady = opening.length > 0 && opening.every(cached)

  const operation = record.operation
  const operationJobs = new Set(operation?.jobs)
  const generated = new Set(
    record.takes
      .filter((take) => take.state === 'ready' && operationJobs.has(take.jobId))
      .map((take) => JSON.stringify([take.segmentId, take.fingerprint])),
  )
  const ungenerated = operation?.segments.filter(
    (segment) => !generated.has(JSON.stringify([segment.id, segment.fingerprint])),
  )
  const preparing = !!operation && ungenerated?.length === 0

  const missing = segments.filter((s) => !accepted(s))
  const pending = segments.filter(
    (s) =>
      !matchesAdopted(s, accepted(s), entitlement) &&
      !record.takes.some(
        (t) => t.segmentId === s.id && t.fingerprint === s.fingerprint && t.state === 'ready',
      ) &&
      !running.some((t) => t.segmentId === s.id),
  )
  const changed = segments.filter(
    (s) => accepted(s) && !matchesAdopted(s, accepted(s), entitlement),
  )

  const needsSentenceRebuild = (record.snapshots?.[episode.id] ?? []).some(
    (saved) => !segments.some((current) => current.id === saved.id),
  )

  const cost = (items: VoiceSegment[]) => items.reduce((n, s) => n + s.characters, 0)
  const readyToGenerate = (items: VoiceSegment[], allowance = quota) =>
    !!entitlement?.enabled &&
    items.length > 0 &&
    !!allowance &&
    cost(items) <= allowance.remaining &&
    !sending &&
    !preparing &&
    !running.length &&
    !record.takes.some((t) => t.state === 'unknown') &&
    !items.some((s) => s.characters > 800)

  const patchSettings = (patch: Partial<typeof settings>) => {
    const { style, narrator, mode: _mode, model: nextModel, ...rest } = patch
    service.changeSettings({
      ...record.settings,
      ...rest,
      episodes:
        style !== undefined || narrator !== undefined || nextModel !== undefined
          ? {
              ...record.settings.episodes,
              [episode.id]: {
                ...record.settings.episodes?.[episode.id],
                mode: 'solo',
                ...(nextModel !== undefined ? { model: nextModel } : {}),
                style: style ?? settings.style,
                narrator: narrator ?? settings.narrator,
              },
            }
          : record.settings.episodes,
    })
  }

  const patchCue = (patch: Partial<VoiceCue>) => {
    const next = { ...activeCue, ...patch }
    patchSettings({ cues: [...settings.cues.filter((c) => c.id !== activeCue.id), next] })
  }

  const clearSelectedBlockCue = () => {
    if (!selectedBlock) return
    patchSettings({
      cues: settings.cues.filter(
        (c) =>
          !(
            c.episodeId === episode.id &&
            c.scope === 'range' &&
            c.refs.some((r) => r.blockId === selectedBlock.blockId)
          ),
      ),
    })
  }

  const act = async (task: () => Promise<void>) => {
    setBusy(true)
    setNotice('')
    try {
      await task()
    } catch (e) {
      setNotice(e instanceof Error ? e.message : '処理できませんでした。もう一度お試しください。')
    } finally {
      setBusy(false)
    }
  }

  const generate = (
    items: VoiceSegment[],
    regenerate = false,
    whole = false,
    preview = false,
    retry = false,
    jobModel = requestedModel,
  ) => {
    if (!whole && !preview && needsSentenceRebuild) {
      setNotice(
        '前回の音声と区間の分け方が異なります。一話を再生成するとブロック単位の調整が使えます。',
      )
      return
    }
    if (whole && !regenerate) {
      items = items.map((segment) => {
        const take = accepted(segment)
        return take && matchesAdopted(segment, take, entitlement)
          ? { ...segment, fingerprint: take.fingerprint }
          : segment
      })
    }
    if (
      !consent ||
      (whole && (!!record.snapshots?.[episode.id] || segments.some(accepted)) && !retry)
    ) {
      setGenerationRequest({ segments: items, regenerate, whole, preview, retry, model: jobModel })
      return
    }
    void act(() => service.generate(items, regenerate, { whole, preview, retry, model: jobModel }))
  }

  const playSegments = async (
    items: VoiceSegment[],
    kind: PlaybackState['kind'],
    label: string,
    useCached = false,
  ) => {
    audioRef.current?.pause()
    const takes = items.map((s) => (useCached ? cached(s) : accepted(s)))
    if (!items.length || takes.some((t) => !t)) {
      throw new Error('まだ音声のない箇所があります。先に生成してください。')
    }
    const built = await assembleNarration(items, takes as VoiceTake[], service)
    setPlayback({
      url: URL.createObjectURL(new Blob([built.data], { type: 'audio/mpeg' })),
      timeline: built.timeline,
      segments: items,
      label,
      kind,
    })
    setPosition(0)
  }

  const loadFullPlayback = async () => {
    const items = record.snapshots?.[episode.id] ?? segments
    await playSegments(items, 'full', '一話の読み')
  }

  const exportCurrentEpisode = async () => {
    const pieces = record.snapshots?.[episode.id] ?? segments
    const takes = pieces.map(accepted)
    if (!pieces.length || takes.some((t) => !t))
      throw new Error(`「${episode.title}」に未生成の箇所があります。`)
    const built = await assembleNarration(pieces, takes as VoiceTake[], service)
    triggerDownload({
      filename: narrationFilename(work.title, episode.title, work.episodes.indexOf(episode)),
      mime: 'audio/mpeg',
      data: built.data,
    })
    setNotice('MP3を保存しました。')
  }

  const requestExport = () => {
    const action = () => void act(exportCurrentEpisode)
    if (changed.length > 0) {
      setConfirmation({
        title: '現在の音声をMP3で保存しますか？',
        description:
          '設定や原稿の変更がまだ反映されていない箇所があります。現在生成済みの音声をそのまま保存します。',
        label: 'MP3で保存',
        action,
      })
    } else {
      action()
    }
  }

  const addDictionaryEntry = () => {
    const surface = dictSurface.trim()
    const reading = dictReading.trim()
    if (!surface || !reading) return
    patchSettings({
      dictionary: [
        ...settings.dictionary.filter((d) => d.surface !== surface),
        { id: crypto.randomUUID(), surface, reading },
      ],
    })
    setDictSurface('')
    setDictReading('')
  }

  const fullItems = record.snapshots?.[episode.id] ?? segments
  const canPlayOrExport = fullItems.length > 0 && fullItems.every((s) => Boolean(accepted(s)))
  const retentionText = remainingRetentionLabel(fullItems.map(accepted))

  const currentPlayingSegmentId = playback
    ? playback.segments[playback.timeline.findIndex((t) => position >= t.start && position < t.end)]
        ?.id
    : undefined

  const availabilityError = error === '朗読制作は現在、運営による検証中です。' ? error : ''
  const showSignIn =
    auth.available && !auth.isSignedIn && error === '朗読を作るにはサインインしてください。'
  const bannerError = availabilityError || showSignIn ? '' : error
  const saveLabel = showSaving ? '保存中…' : '設定を保存済み'
  const voices = entitlement?.voices ?? []

  const voiceSample = (voiceId: string) => {
    const sample = voices.find((voice) => voice.id === voiceId)
    if (!sample?.sampleUrl) return null
    return (
      // biome-ignore lint/a11y/useMediaCaption: 声の比較用サンプル。
      <audio
        key={sample.id}
        controls
        preload="none"
        src={sample.sampleUrl}
        aria-label="声のサンプル"
      />
    )
  }

  const wholeGenerationTargets =
    !record.snapshots?.[episode.id] && missing.length ? pending : segments
  const wholeIsRegenerate = !!record.snapshots?.[episode.id] || !missing.length

  return (
    <main className="narration-studio" data-mobile-panel={mobilePanel}>
      <header className="narration-header">
        <a href="#/write" className="narration-back">
          <ArrowLeft size={17} />
          執筆へ
        </a>
        <div className="narration-title">
          <p title={work.title}>{work.title}</p>
          <h1>
            <Headphones size={18} />
            朗読制作
          </h1>
        </div>
        <McpUpdateButton />
        <details className="narration-popover">
          <summary className="narration-quota-trigger">
            <span className="narration-model">{model && NARRATION_MODEL_LABELS[model]}</span>
            {quota ? `残り ${quota.remaining.toLocaleString()}文字` : '利用枠'}{' '}
            <span aria-hidden="true">⌄</span>
          </summary>
          <section className="narration-popover-body narration-quota" aria-label="利用枠">
            <div>
              <strong>
                {model
                  ? NARRATION_MODEL_LABELS[model]
                  : availabilityError
                    ? '利用枠'
                    : '利用枠を確認中'}
              </strong>
              {entitlement?.development && (
                <span className="narration-tag">
                  {entitlement.model === 's2.1-pro-free' ? '開発用・無料API' : '開発用・有料API'}
                </span>
              )}
              <p>
                {availabilityError ||
                  entitlement?.label ||
                  'サインインすると利用枠を確認できます。'}
              </p>
              {availabilityError && (
                <button type="button" onClick={() => void act(() => service.refresh(true))}>
                  状態を更新
                </button>
              )}
            </div>
            {modelAllowances && (
              <label className="narration-model-choice">
                この話のモデル
                <select
                  value={requestedModel}
                  disabled={sending}
                  onChange={(event) =>
                    patchSettings({ model: event.target.value as NarrationPaidModel })
                  }
                >
                  {NARRATION_PAID_MODELS.map((option) => (
                    <option key={option} value={option}>
                      {NARRATION_MODEL_LABELS[option]}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {modelAllowances ? (
              <div className="narration-quota-numbers">
                {NARRATION_PAID_MODELS.map((option) => (
                  <p key={option}>
                    {NARRATION_MODEL_LABELS[option]} 残り{' '}
                    <strong>{modelAllowances[option].remaining.toLocaleString()}文字</strong>
                  </p>
                ))}
                <p>共通の利用枠です。S2.1 Proでは同じ枠で2倍の文字数を生成できます。</p>
                <p>
                  {entitlement?.periodEnd &&
                    `${new Date(entitlement.periodEnd).toLocaleDateString('ja-JP')} に更新`}
                </p>
              </div>
            ) : (
              entitlement && (
                <div className="narration-quota-numbers">
                  <strong>
                    残り {entitlement.remaining.toLocaleString()}
                    <small>文字 / {entitlement.limit.toLocaleString()}文字</small>
                  </strong>
                  <p>
                    使用済み {entitlement.used.toLocaleString()}文字・予約中{' '}
                    {entitlement.reserved.toLocaleString()}文字
                    <br />
                    {entitlement.periodEnd
                      ? `${new Date(entitlement.periodEnd).toLocaleDateString('ja-JP')} に更新`
                      : '初回のみの体験枠'}
                  </p>
                </div>
              )
            )}
          </section>
        </details>
        <span className="narration-save" role="status">
          {saveLabel}
        </span>
        <Button
          variant={canPlayOrExport ? 'default' : 'outline'}
          disabled={busy || !canPlayOrExport}
          onClick={requestExport}
        >
          <Download size={15} />
          MP3で保存
        </Button>
      </header>

      <nav className="narration-mobile-nav" aria-label="作業画面">
        <button
          type="button"
          aria-pressed={mobilePanel === 'manuscript'}
          onClick={() => setMobilePanel('manuscript')}
        >
          原稿
        </button>
        <button
          type="button"
          aria-pressed={mobilePanel === 'inspector'}
          onClick={() => setMobilePanel('inspector')}
        >
          {selectedBlock ? '選択中の行' : '一話の設定'}
        </button>
      </nav>

      {showSignIn && (
        <div className="narration-notice flex flex-wrap items-center gap-2">
          <span>無料アカウントで最初の500文字を試せます。</span>
          <Button size="sm" onClick={auth.openSignUp}>
            無料登録
          </Button>
          <Button variant="outline" size="sm" onClick={auth.openSignIn}>
            サインイン
          </Button>
        </div>
      )}

      {(bannerError || notice) && (
        <div className="narration-notice" role="status">
          {notice || bannerError}
          <button type="button" onClick={() => void act(() => service.refresh(true))}>
            状態を更新
          </button>
        </div>
      )}

      <div className="narration-workspace">
        <section className="narration-manuscript">
          <div className="narration-manuscript-toolbar">
            <div className="narration-section-head">
              <label>
                <span className="sr-only">話を選ぶ</span>
                <select
                  value={episode.id}
                  title={episode.title}
                  onChange={(e) => {
                    setEpisodeId(e.target.value)
                    setSelectedBlockId(null)
                    setPlayback(null)
                    setPosition(0)
                    window.history.replaceState(
                      null,
                      '',
                      `#/narration/${encodeURIComponent(work.id)}/${encodeURIComponent(e.target.value)}`,
                    )
                  }}
                >
                  {work.episodes.map((e, i) => (
                    <option key={e.id} value={e.id}>
                      {i + 1}. {e.title}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="narration-selection-bar">
              <span>
                {selectedBlock
                  ? `1ブロック選択中（${selectedBlock.text.length}文字）`
                  : '一話全体（ブロックを選ぶと個別に指示できます）'}
              </span>
            </div>
            <section className="narration-state-legend" aria-label="本文の色分け">
              <span className="narration-legend-title">状態</span>
              {(
                [
                  ['empty', '未生成'],
                  ['ready', '生成済み'],
                  ['changed', '変更あり'],
                  ['working', '生成中'],
                  ['error', '要確認'],
                ] as const
              ).map(([tone, label]) => (
                <span key={tone} data-narration-state={tone} className="narration-state-tag">
                  {label}
                </span>
              ))}
            </section>
            <p className="narration-help">
              生成した音声はサーバーに7日間保管されます。期限前に「MP3で保存」から端末へ保存してください。
            </p>
          </div>

          {segments.some((s) => s.characters > 800) && (
            <p role="alert" className="narration-notice">
              800文字を超える区間があります。長い文やセリフは本文で分けてください。
            </p>
          )}

          {/* biome-ignore lint/a11y/noStaticElementInteractions: Blank space deselects; Escape and the explicit button provide keyboard equivalents. */}
          <div
            className="narration-paragraphs"
            onClick={(e) => {
              if (!(e.target as HTMLElement).closest('[data-selectable]')) setSelectedBlockId(null)
            }}
            role="presentation"
          >
            {blocks.map((block, index) => {
              const segs = block.segments
              const active = selectedBlockId === block.blockId
              const isCurrent = segs.some((s) => s.id === currentPlayingSegmentId)
              const hasRunning = segs.some((s) => running.some((t) => t.segmentId === s.id))
              const allAccepted = segs.every((s) => Boolean(accepted(s)))
              const allMatch =
                allAccepted && segs.every((s) => matchesAdopted(s, accepted(s), entitlement))
              const lastAttempt = segs
                .map((s) => record.takes.filter((t) => t.segmentId === s.id).at(-1))
                .find((t) => t && ['failed', 'unknown', 'missing'].includes(t.state))

              const status = hasRunning
                ? '生成中'
                : allMatch
                  ? '生成済み'
                  : allAccepted
                    ? '変更あり'
                    : lastAttempt?.state === 'failed'
                      ? '生成に失敗'
                      : lastAttempt?.state === 'unknown'
                        ? '結果を確認中'
                        : lastAttempt?.state === 'missing'
                          ? '保管期限切れ'
                          : '未生成'

              const tone = {
                生成済み: 'ready',
                未生成: 'empty',
                生成中: 'working',
                変更あり: 'changed',
                生成に失敗: 'error',
                結果を確認中: 'error',
                保管期限切れ: 'error',
              }[status]

              const blockCue = settings.cues.findLast(
                (c) =>
                  c.episodeId === episode.id &&
                  c.scope === 'range' &&
                  c.refs.some((r) => r.blockId === block.blockId),
              )

              return (
                <div className="narration-block" key={block.blockId}>
                  <div
                    data-narration-state={tone}
                    className={`narration-paragraph ${active ? 'is-selected' : ''} ${isCurrent ? 'is-playing' : ''}`}
                  >
                    <button
                      type="button"
                      data-selectable
                      className="narration-paragraph-select"
                      aria-pressed={active}
                      aria-label={`段落${index + 1}を選ぶ`}
                      onClick={() => {
                        setSelectedBlockId(active ? null : block.blockId)
                        if (!active) setMobilePanel('inspector')
                      }}
                    >
                      <span className="narration-prose">
                        {active ? <mark>{block.text}</mark> : block.text}
                      </span>
                    </button>
                  </div>
                  <div className="narration-paragraph-meta">
                    <span data-narration-state={tone} className="narration-state-tag">
                      {status}
                    </span>
                    {allAccepted && (
                      <button
                        type="button"
                        data-selectable
                        disabled={busy}
                        onClick={() =>
                          void act(() => playSegments(segs, 'block', `段落${index + 1}の読み`))
                        }
                      >
                        <Play size={12} style={{ display: 'inline', verticalAlign: '-2px' }} /> 再生
                      </button>
                    )}
                    {blockCue?.direction && (
                      <span title={blockCue.direction}>
                        指示：{blockCue.direction.slice(0, 24)}
                        {blockCue.direction.length > 24 ? '…' : ''}
                      </span>
                    )}
                    {lastAttempt?.error && <span role="status">{lastAttempt.error}</span>}
                  </div>
                </div>
              )
            })}
          </div>
        </section>

        <aside
          ref={inspectorRef}
          data-scope={scope}
          className="narration-inspector"
          aria-label="読み方の設定"
        >
          {scope === 'episode' ? (
            <>
              <section>
                <h2>一話全体の設定</h2>
                <label>
                  語り手の声（ひとり朗読）
                  <select
                    value={settings.narrator}
                    onChange={(e) => patchSettings({ narrator: e.target.value })}
                  >
                    {voices.length ? (
                      voices.map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.label}
                        </option>
                      ))
                    ) : (
                      <option value="default">設定済みの声</option>
                    )}
                  </select>
                </label>
                {voiceSample(settings.narrator)}
                <label>
                  朗読スタイル
                  <select
                    value={settings.style}
                    onChange={(e) => patchSettings({ style: e.target.value })}
                  >
                    {STYLES.map((style) => (
                      <option key={style.id} value={style.id}>
                        {style.label}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="narration-timing">
                  <label>
                    速さ
                    <select
                      value={matchingCue?.speed ?? ''}
                      onChange={(e) =>
                        patchCue({ speed: e.target.value ? Number(e.target.value) : undefined })
                      }
                    >
                      <option value="">スタイル通り</option>
                      <option value="0.9">ゆっくり</option>
                      <option value="1">普段の速さ</option>
                      <option value="1.1">少し速く</option>
                    </select>
                  </label>
                  <label>
                    段落のあとの間
                    <select
                      value={matchingCue?.pauseMs ?? ''}
                      onChange={(e) =>
                        patchCue({ pauseMs: e.target.value ? Number(e.target.value) : undefined })
                      }
                    >
                      <option value="">スタイル通り</option>
                      <option value="0">文末の間のみ</option>
                      <option value="350">短め 0.35秒</option>
                      <option value="700">長め 0.7秒</option>
                      <option value="1500">余韻 1.5秒</option>
                    </select>
                  </label>
                </div>
              </section>

              <section className="narration-trial">
                <Button
                  variant="outline"
                  className="narration-wide"
                  disabled={
                    busy ||
                    (!previewReady &&
                      (!entitlement?.preview?.remaining || !opening.length || running.length > 0))
                  }
                  onClick={() => {
                    if (previewReady) {
                      void act(() => playSegments(opening, 'preview', '冒頭の試聴', true))
                    } else {
                      generate(opening, false, false, true)
                    }
                  }}
                >
                  冒頭を試聴
                </Button>
                <p className="narration-help">
                  冒頭 {cost(opening)}文字 · 文字数消費なし（本日残り{' '}
                  {entitlement?.preview?.remaining ?? '—'}回）
                </p>
              </section>

              <section className="narration-generate">
                {segments.length > 0 && (
                  <Button
                    className="narration-wide"
                    disabled={
                      !!record.operation ||
                      !(
                        readyToGenerate(wholeGenerationTargets) ||
                        (missing.length > 0 && !pending.length && !running.length)
                      ) ||
                      busy
                    }
                    onClick={() => generate(segments, wholeIsRegenerate, true)}
                  >
                    {sending
                      ? '生成を開始中…'
                      : wholeIsRegenerate
                        ? '一話を再生成（上書き）'
                        : '一話を生成'}
                  </Button>
                )}
                <p className="narration-cost">
                  今回の消費 <strong>{cost(wholeGenerationTargets).toLocaleString()}文字</strong>
                  {quota && <> / 残り {quota.remaining.toLocaleString()}文字</>}
                </p>
                {wholeIsRegenerate && (
                  <p className="narration-help">
                    再生成が完了すると、この話の現在の音声は上書きされます。
                  </p>
                )}
              </section>

              <details className="narration-dictionary">
                <summary>作品の読み辞書（{settings.dictionary.length}件）</summary>
                <p className="narration-help">
                  読み間違いやすい固有名詞などを登録します（原稿のルビが優先されます）。
                </p>
                <div className="narration-dict-row">
                  <label>
                    表記
                    <input
                      value={dictSurface}
                      placeholder="例：雨音"
                      onChange={(e) => setDictSurface(e.target.value)}
                    />
                  </label>
                  <label>
                    読み
                    <input
                      value={dictReading}
                      placeholder="例：あまね"
                      onChange={(e) => setDictReading(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') addDictionaryEntry()
                      }}
                    />
                  </label>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={!dictSurface.trim() || !dictReading.trim()}
                    onClick={addDictionaryEntry}
                  >
                    追加
                  </Button>
                </div>
                {settings.dictionary.map((entry) => (
                  <div className="narration-dict-row" key={entry.id}>
                    <label>
                      表記
                      <input
                        value={entry.surface}
                        onChange={(e) =>
                          patchSettings({
                            dictionary: settings.dictionary.map((d) =>
                              d.id === entry.id ? { ...d, surface: e.target.value } : d,
                            ),
                          })
                        }
                      />
                    </label>
                    <label>
                      読み
                      <input
                        value={entry.reading}
                        onChange={(e) =>
                          patchSettings({
                            dictionary: settings.dictionary.map((d) =>
                              d.id === entry.id ? { ...d, reading: e.target.value } : d,
                            ),
                          })
                        }
                      />
                    </label>
                    <button
                      type="button"
                      aria-label={`${entry.surface}を辞書から外す`}
                      onClick={() =>
                        patchSettings({
                          dictionary: settings.dictionary.filter((d) => d.id !== entry.id),
                        })
                      }
                    >
                      ×
                    </button>
                  </div>
                ))}
              </details>

              {deletableAudio && (
                <div style={{ marginTop: 16 }}>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="narration-wide text-destructive"
                    disabled={busy || saving || sending || deletionBlocked}
                    onClick={() =>
                      setConfirmation({
                        title: 'この話の朗読音声を削除しますか？',
                        description:
                          'この端末に保存されている音声を削除します。原稿や読み方の設定は残ります。',
                        label: '音声を削除',
                        destructive: true,
                        action: () =>
                          void act(async () => {
                            await service.deleteEpisodeAudio(episode.id)
                            audioRef.current?.pause()
                            setPlayback(null)
                            setNotice('この話の朗読音声を削除しました。')
                            await syncAudioRemoval?.()
                          }),
                      })
                    }
                  >
                    <Trash2 size={14} />
                    この話の音声を削除
                  </Button>
                </div>
              )}
            </>
          ) : (
            <section className="narration-direction">
              <div className="narration-section-head">
                <h2>選択中のブロック</h2>
                <button type="button" onClick={() => setSelectedBlockId(null)}>
                  × 一話全体へ
                </button>
              </div>
              <button
                type="button"
                className="narration-return"
                onClick={() => {
                  setMobilePanel('manuscript')
                  requestAnimationFrame(() =>
                    document
                      .querySelector('.narration-paragraph.is-selected')
                      ?.scrollIntoView({ behavior: 'smooth', block: 'center' }),
                  )
                }}
              >
                ← 原稿に戻る
              </button>
              <blockquote>{selectedBlock?.text}</blockquote>

              <div className="narration-performance">
                <label>
                  どう読んでほしい？（任意）
                  <textarea
                    rows={3}
                    maxLength={180}
                    value={matchingCue?.direction ?? ''}
                    placeholder="少し寂しそうに。最後の「ありがと」だけ温かく"
                    onChange={(e) => patchCue({ direction: e.target.value })}
                  />
                </label>
                <div className="narration-chips">
                  {['ささやく', '寂しそうに', '温かく', '元気に'].map((text) => (
                    <button
                      type="button"
                      key={text}
                      onClick={() =>
                        patchCue({
                          direction:
                            `${matchingCue?.direction ? matchingCue.direction + '。' : ''}${text}`.slice(
                              0,
                              180,
                            ),
                        })
                      }
                    >
                      {text}
                    </button>
                  ))}
                </div>
              </div>

              <details>
                <summary>速さ・間の調整（詳細）</summary>
                <div className="narration-timing">
                  <label>
                    速さ
                    <select
                      value={matchingCue?.speed ?? ''}
                      onChange={(e) =>
                        patchCue({ speed: e.target.value ? Number(e.target.value) : undefined })
                      }
                    >
                      <option value="">スタイル通り</option>
                      <option value="0.9">ゆっくり</option>
                      <option value="1">普段の速さ</option>
                      <option value="1.1">少し速く</option>
                    </select>
                  </label>
                  <label>
                    段落のあとの間
                    <select
                      value={matchingCue?.pauseMs ?? ''}
                      onChange={(e) =>
                        patchCue({ pauseMs: e.target.value ? Number(e.target.value) : undefined })
                      }
                    >
                      <option value="">スタイル通り</option>
                      <option value="0">文末の間のみ</option>
                      <option value="350">短め 0.35秒</option>
                      <option value="700">長め 0.7秒</option>
                      <option value="1500">余韻 1.5秒</option>
                    </select>
                  </label>
                </div>
              </details>

              {needsSentenceRebuild && (
                <p role="status" className="narration-help">
                  前回の音声と区間の分け方が異なります。一話全体へ戻って再生成してください。
                </p>
              )}

              <div className="narration-trial">
                <Button
                  className="narration-wide"
                  disabled={
                    needsSentenceRebuild ||
                    !readyToGenerate(targetSegments) ||
                    busy ||
                    !!record.operation
                  }
                  onClick={() => generate(targetSegments, true)}
                >
                  {targetSegments.some((s) => Boolean(accepted(s)))
                    ? 'このブロックを再生成（上書き）'
                    : 'このブロックを生成'}
                </Button>
                <p className="narration-cost">
                  今回の消費 <strong>{cost(targetSegments).toLocaleString()}文字</strong>
                </p>
                <p className="narration-help">
                  生成が完了すると、このブロックの音声は新しい読みで上書きされます。
                </p>

                {targetSegments.length > 0 && targetSegments.every((s) => Boolean(accepted(s))) && (
                  <Button
                    variant="outline"
                    className="narration-wide"
                    disabled={busy}
                    onClick={() =>
                      void act(() => playSegments(targetSegments, 'block', '選択中のブロック'))
                    }
                  >
                    <Play size={14} />
                    このブロックを再生
                  </Button>
                )}

                {matchingCue && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="narration-wide text-destructive"
                    onClick={clearSelectedBlockCue}
                  >
                    このブロックの個別設定をクリア
                  </Button>
                )}
              </div>
            </section>
          )}
        </aside>
      </div>

      <footer className="narration-transport">
        {operation && !sending && !running.length && !!ungenerated?.length && (
          <div className="narration-progress">
            未完了の区間があります。
            <Button
              disabled={
                busy ||
                !readyToGenerate(
                  ungenerated,
                  operation.model ? modelAllowances?.[operation.model] : quota,
                )
              }
              onClick={() =>
                generate(
                  ungenerated,
                  true,
                  operation.whole,
                  operation.preview,
                  true,
                  operation.model ?? requestedModel,
                )
              }
            >
              未完了の区間を再生成 · {cost(ungenerated)}文字
            </Button>
          </div>
        )}
        {running.length > 0 && (
          <div className="narration-progress" role="status">
            生成中：残り {running.length}区間
            {[...new Set(running.map((t) => t.jobId))].map((id) => (
              <button type="button" key={id} onClick={() => void act(() => service.cancel(id))}>
                未着手の区間を止める
              </button>
            ))}
          </div>
        )}

        <div className="narration-player narration-full-player">
          <NarrationPlayer
            audioRef={audioRef}
            url={playback?.url}
            label={playback?.label ?? '一話の読み'}
            position={position}
            onPosition={setPosition}
            transport
            disabled={busy || (!playback && !canPlayOrExport)}
            onRequestPlay={() => void act(loadFullPlayback)}
          />
          <Button
            variant="outline"
            size="sm"
            disabled={!playback || playback.kind !== 'full'}
            onClick={() => {
              const idx =
                playback?.timeline.findIndex((t) => position >= t.start && position < t.end) ?? -1
              const part = playback?.segments[idx < 0 ? playback.segments.length - 1 : idx]
              if (part) {
                audioRef.current?.pause()
                setSelectedBlockId(part.blockId)
                setMobilePanel('inspector')
              }
            }}
          >
            ここを直す
          </Button>
        </div>

        <div className="narration-footer-status">
          <span role="status">
            {running.length || sending
              ? '音声を生成中'
              : preparing
                ? '音声を読み込み中…'
                : canPlayOrExport
                  ? changed.length
                    ? `変更あり ${changed.length}区間（このままMP3保存もできます）`
                    : '再生・MP3保存ができます'
                  : '一話を生成すると再生・保存できます'}
          </span>
          <span>
            {retentionText && <>{retentionText} · </>}
            {quota && (
              <>
                使用 {quota.used.toLocaleString()} / {quota.limit.toLocaleString()}文字
              </>
            )}
          </span>
        </div>
      </footer>

      <ConfirmDialog
        open={generationRequest !== null}
        onOpenChange={(open) => {
          if (!open) setGenerationRequest(null)
        }}
        title={
          generationRequest?.whole && (!!record.snapshots?.[episode.id] || segments.some(accepted))
            ? '一話を再生成して上書きしますか？'
            : '原稿を送信して音声を作りますか？'
        }
        description={
          '原稿・読み・演技指示をFish Audioへ送信します。' +
          (generationRequest?.preview
            ? '冒頭試聴は文字数消費なし。'
            : '今回 ' +
              cost(
                (generationRequest?.segments ?? []).filter(
                  (s) => generationRequest?.regenerate || !cached(s),
                ),
              ).toLocaleString() +
              '文字。生成後の残り ' +
              Math.max(
                0,
                ((generationRequest?.model ? modelAllowances?.[generationRequest.model] : quota)
                  ?.remaining ?? 0) -
                  cost(
                    (generationRequest?.segments ?? []).filter(
                      (s) => generationRequest?.regenerate || !cached(s),
                    ),
                  ),
              ).toLocaleString() +
              '文字。') +
          (generationRequest?.whole && (!!record.snapshots?.[episode.id] || segments.some(accepted))
            ? '生成が完了すると現在の音声を上書きします。残したい場合は先にMP3で保存してください。'
            : '')
        }
        confirmLabel="同意して生成"
        destructive={false}
        onConfirm={() => {
          if (!generationRequest) return
          setConsent(true)
          localStorage.setItem('ns-narration-consent', '1')
          void act(() =>
            service.generate(generationRequest.segments, generationRequest.regenerate, {
              whole: generationRequest.whole,
              preview: generationRequest.preview,
              retry: generationRequest.retry,
              model: generationRequest.model,
            }),
          )
        }}
      />
      <ConfirmDialog
        open={!!confirmation}
        onOpenChange={(open) => {
          if (!open) setConfirmation(null)
        }}
        title={confirmation?.title ?? ''}
        description={confirmation?.description}
        confirmLabel={confirmation?.label}
        cancelLabel="作業を続ける"
        destructive={confirmation?.destructive ?? false}
        onConfirm={() => confirmation?.action()}
      />
    </main>
  )
}
