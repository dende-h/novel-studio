import { BookText, CloudUpload, Download, ExternalLink, LoaderCircle } from 'lucide-react'
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { GAME_FEATURES } from '@/core/game/features'
import { mergeBackgroundCatalog, mergeBgmCatalog, mergeSeCatalog } from '@/core/game/templates'
import { type GrovePullResponse, mergePulledWork } from '@/core/grove'
import {
  MAX_DESCRIPTION_LENGTH,
  PLATFORM_GENRES,
  PLATFORM_MAX_TAG_LENGTH,
  PLATFORM_MAX_TAGS,
  type Work,
  type WorkPlatform,
} from '@/core/schema'
import { type WorkPresentation, WorkPresentationSchema } from '@/core/schema/work-presentation'
import { countEpisodeChars } from '@/core/stats'
import type { GameAssetRepository } from '@/core/storage/gameAssetRepository'
import type { StagingRepository } from '@/core/storage/stagingRepository'
import { cn } from '@/lib/utils'
import { type AuthorStatus, fetchAuthorStatus } from '@/ui/_api/author'
import { fetchGroveWork } from '@/ui/_api/grove'
import {
  canPublishPublicly,
  describePublishBlocked,
  hasStagingCues,
  type NovelGameBundleInput,
  novelGameEpisodeOf,
  PLATFORM_ORIGIN,
  type PublishConflict,
  type PublishOptions,
  type PublishResult,
  publishWorkToPlatform,
} from '@/ui/_api/publish'
import { triggerDownload } from '@/ui/_utils/download'
import { episodeKakuyomuExport, episodeNarouExport, workEpubExport } from '@/ui/_utils/exporters'
import { ConfirmDialog } from '@/ui/components/ConfirmDialog/confirm-dialog'
import { PageLayout } from '@/ui/components/PageLayout/page-layout'
import { AuthorRegisterCard } from '@/ui/components/PublishPage/author-register-card'
import { GroveConflictDialog } from '@/ui/components/PublishPage/grove-conflict-dialog'
import { PresentationFields } from '@/ui/components/PublishPage/presentation-fields'
import { Button } from '@/ui/components/ui/button'
import { Label } from '@/ui/components/ui/label'
import { Switch } from '@/ui/components/ui/switch'
import { Textarea } from '@/ui/components/ui/textarea'
import { createAssetHostingApi, pullHostedAssets } from '@/ui/game/asset-hosting'
import {
  loadTemplateCatalog,
  resolveTemplateBackgrounds,
  resolveTemplateBgms,
  resolveTemplateSes,
  templateBgKeysOf,
  templateBgmKeysOf,
  templateSeKeysOf,
} from '@/ui/game/template-catalog'

/** コトノハ-grove- 上での見え方。契約の `visibility` と同じ 2 値。 */
type Visibility = 'draft' | 'public'

/** 公開設定の保存内容（作品へ書き戻して、次に開いたときと再送に引き継ぐ）。 */
export interface PublishPersistValues {
  description: string
  platform: WorkPlatform
  /** 契約 v9：grove 側の作品 UUID */
  groveWorkId?: string
  /** 契約 v9：grove 側の最新更新日時（ISO 8601） */
  groveSyncedAt?: string
}

interface PublishPageProps {
  /** 公開する作品。null なら開く前（ライブラリから作品を選び直してもらう）。 */
  work: Work | null
  getToken: () => Promise<string | null>
  /** Clerk にサインイン済みか。未サインインなら投稿も作者登録もできない。 */
  isSignedIn: boolean
  onSignIn?: () => void
  /** 入力内容と投稿結果を作品へ保存する。 */
  onPersist: (workId: string, values: PublishPersistValues) => void
  /** コンフリクト時に コトノハ-grove- の最新内容をローカル作品へマージして保存する。 */
  onApplyGrovePull?: (pulled: GrovePullResponse) => Promise<Work>
  /** 戻り先（既定は執筆画面）。 */
  backHref?: string
  backLabel?: string
  /** 演出譜の置き場所（渡されたときだけ「サウンドノベル」の切り替えが出る・契約 v4）。 */
  stagingRepo?: Pick<StagingRepository, 'listByWork'>
  /** ゲーム素材の置き場所（サウンドノベルの背景・立ち絵を同梱するのに使う）。 */
  gameAssetRepo?: Pick<GameAssetRepository, 'list' | 'save'>
}

/** 自由タグの入力（読点／カンマ／改行区切り）を配列へ。trim・空除去・重複除去。 */
export function parseTags(raw: string): string[] {
  const out: string[] = []
  for (const part of raw.split(/[,、\n]/)) {
    const t = part.trim()
    if (t !== '' && !out.includes(t)) out.push(t)
  }
  return out
}

/** タグが コトノハ-grove- の受け入れ条件に収まっているか。収まらなければ理由を返す。 */
export function validateTags(tags: string[]): string | null {
  if (tags.length > PLATFORM_MAX_TAGS) {
    return `タグは${PLATFORM_MAX_TAGS}件までです（いま${tags.length}件）`
  }
  if (tags.some((t) => t.length > PLATFORM_MAX_TAG_LENGTH)) {
    return `タグは1件あたり${PLATFORM_MAX_TAG_LENGTH}字までです`
  }
  return null
}

/**
 * 公開ページ。作品ひとつぶんの「公開に関わること」を1枚にまとめる。
 *
 * 以前はダイアログで、押した瞬間に作品まるごとが飛んでいった。単話の話なのか作品全体の話なのか
 * が分からず、話ごとに伏せることもできなかった。ここでは
 * **全体を見渡してから、確認して、まとめて反映する**という順序にしている。
 *
 * 「公開状態を更新」の確認が済んだら、話ごとの公開状態をまとめて反映する。
 */
export function PublishPage({
  work,
  getToken,
  isSignedIn,
  onSignIn,
  onPersist,
  onApplyGrovePull,
  backHref = '#/write',
  backLabel = '執筆画面へ戻る',
  stagingRepo,
  gameAssetRepo,
}: PublishPageProps) {
  const uid = useId()
  const [description, setDescription] = useState('')
  const [presentation, setPresentation] = useState<WorkPresentation>({})
  const [genre, setGenre] = useState('')
  const [tagsText, setTagsText] = useState('')
  const [isCompleted, setIsCompleted] = useState(false)
  const [kind, setKind] = useState<'serial' | 'oneshot'>('serial')
  const [allAges, setAllAges] = useState(false)
  const [original, setOriginal] = useState(false)
  const [episodeVisibility, setEpisodeVisibility] = useState<Record<string, Visibility>>({})
  /** 話ごとのサウンドノベル（話ID → する / しない）。**ここに true がある話だけ**が対象 */
  const [novelGameEpisodes, setNovelGameEpisodes] = useState<Record<string, boolean>>({})
  /** 演出を付けてある話のID。選んだ話に演出がまだ無いことを知らせるのに使う */
  const [stagedEpisodeIds, setStagedEpisodeIds] = useState<Set<string>>(new Set())

  const [confirmOpen, setConfirmOpen] = useState(false)
  const [pending, setPending] = useState(false)
  const [result, setResult] = useState<Exclude<PublishResult, PublishConflict> | null>(null)
  const [conflict, setConflict] = useState<PublishConflict | null>(null)
  const [pullingConflict, setPullingConflict] = useState(false)
  const [pulledNotice, setPulledNotice] = useState<string | null>(null)

  /** コトノハ-grove- 側の作者登録の状態。null＝まだ分からない（取得中・未サインイン等）。 */
  const [author, setAuthor] = useState<AuthorStatus | null>(null)

  // 同期済みの作品ID。開いた作品が変わったときだけ入力を作り直すための目印
  // （投稿が成功すると work が差し替わる。毎回同期すると、出したばかりの結果と入力が飛ぶ）。
  const syncedId = useRef<string | null>(null)

  const syncFormFromWork = useCallback((target: Work) => {
    const p = target.platform
    setDescription(target.description ?? '')
    setPresentation(p?.presentation ? { ...p.presentation } : {})
    setGenre(p?.genre ?? '')
    setTagsText((p?.tags ?? []).join('、'))
    setIsCompleted(p?.isCompleted ?? false)
    setKind(p?.kind ?? 'serial')
    setAllAges(p?.declaredAllAges === true)
    setOriginal(p?.declaredOriginal === true)
    // 旧形式の下書き作品には以前の公開指定が残ることがある。表示は保存済みの公開状態に合わせる。
    const initialVisibility = p?.visibility ?? 'draft'
    setEpisodeVisibility(
      Object.fromEntries(
        target.episodes.map((ep) => [
          ep.id,
          p?.visibility === 'draft'
            ? 'draft'
            : (p?.episodeVisibility?.[ep.id] ?? initialVisibility),
        ]),
      ),
    )
    setNovelGameEpisodes({ ...(p?.novelGameEpisodes ?? {}) })
  }, [])

  useEffect(() => {
    if (!work || syncedId.current === work.id) return
    syncedId.current = work.id
    syncFormFromWork(work)
    setResult(null)
    setConflict(null)
    setPulledNotice(null)
  }, [work, syncFormFromWork])

  // どの話に演出を付けてあるか。**選ぶ材料ではなく知らせる材料**——演出ゼロの話を
  // 選んでも公開はできる（文字だけで進む）ので、そうなっていることだけ伝える
  useEffect(() => {
    if (!work || !stagingRepo) return
    let alive = true
    void stagingRepo.listByWork(work.id).then((list) => {
      if (!alive) return
      setStagedEpisodeIds(new Set(list.filter(hasStagingCues).map((s) => s.episodeId)))
    })
    return () => {
      alive = false
    }
  }, [work, stagingRepo])

  // 作者登録が済んでいるかを先に確かめる。投稿を試して 403 で知る作りにはしない。
  useEffect(() => {
    if (!isSignedIn) {
      setAuthor(null)
      return
    }
    let alive = true
    void fetchAuthorStatus(getToken).then((res) => {
      if (alive) setAuthor(res.ok ? res.status : null)
    })
    return () => {
      alive = false
    }
  }, [isSignedIn, getToken])

  const episodes = work?.episodes ?? []
  const publicEpisodes = episodes.filter((ep) => episodeVisibility[ep.id] === 'public')
  const publicCount = publicEpisodes.length
  const visibility = publicCount > 0 ? 'public' : 'draft'
  const setAllEpisodeVisibility = (next: Visibility) =>
    setEpisodeVisibility(Object.fromEntries(episodes.map((ep) => [ep.id, next])))

  const showGameSwitches = Boolean(stagingRepo && gameAssetRepo) && publicCount > 0
  const gameEpisodes = publicEpisodes.filter((ep) => novelGameEpisodeOf(novelGameEpisodes, ep.id))
  const gameCount = gameEpisodes.length
  // 下書きにするだけなら、選択済みのプレイヤーは公開先に残す。
  const clearGame =
    Boolean(stagingRepo && gameAssetRepo) &&
    work?.platform?.novelGame === true &&
    gameCount === 0 &&
    (publicCount > 0 || !episodes.some((ep) => novelGameEpisodeOf(novelGameEpisodes, ep.id)))
  const unstagedGameCount = gameEpisodes.filter((ep) => !stagedEpisodeIds.has(ep.id)).length

  const tags = parseTags(tagsText)
  const tagError = validateTags(tags)
  const declarationsOk = canPublishPublicly({
    declaredAllAges: allAges,
    declaredOriginal: original,
  })
  /** 公開に倒したいのに誓約が足りない。押させずに理由を出す。 */
  const blockedByDeclarations = publicCount > 0 && !declarationsOk
  const needsAuthor = isSignedIn && author !== null && !author.isAuthor
  // コトノハ-grove- に出る作者名。**投稿バンドルの著者名は使われない**——コトノハ-grove- は
  // 登録済みのペンネーム（platform の profiles.display_name）を常に優先する。
  // 取れていないとき（未サインイン・通信断）は空文字＝名前の話をしない。
  const authorName = isSignedIn && author?.isAuthor ? author.penName : ''
  const canSubmit =
    work !== null && isSignedIn && !pending && tagError === null && !blockedByDeclarations

  /** 送信・保存する投稿設定。画面の入力から毎回作り直す（前回値のマージは古い値を残す）。 */
  const buildPlatform = (): WorkPlatform => {
    const { lastPublishedAt, workUrl, manageUrl } = work?.platform ?? {}
    const sendablePresentation = WorkPresentationSchema.parse(presentation)
    return {
      ...(sendablePresentation ? { presentation: sendablePresentation } : {}),
      ...(genre !== '' ? { genre } : {}),
      tags,
      declaredAllAges: allAges,
      declaredOriginal: original,
      visibility,
      isCompleted,
      kind,
      episodeVisibility: Object.fromEntries(
        episodes.map((ep) => [ep.id, episodeVisibility[ep.id] ?? 'draft']),
      ),
      // 作品ぜんたいの切り替えは持たない（対象は話ごとの記録だけで決まる）。
      // 公開先にプレイヤーがあるかの控え。下書き化で据え置く場合も残す。
      ...(gameCount > 0 || (work?.platform?.novelGame && !clearGame) ? { novelGame: true } : {}),
      ...(Object.keys(novelGameEpisodes).length > 0 ? { novelGameEpisodes } : {}),
      ...(lastPublishedAt !== undefined ? { lastPublishedAt } : {}),
      ...(workUrl ? { workUrl } : {}),
      ...(manageUrl ? { manageUrl } : {}),
    }
  }

  const submit = async (options?: PublishOptions) => {
    if (!work || !canSubmit) return
    setPending(true)
    setResult(null)
    setPulledNotice(null)

    const platform = buildPlatform()
    const desc = description.trim()
    // 公開対象のプレイヤーを同梱し、すべて外した場合は解除を明示する。
    let gameInput: NovelGameBundleInput | undefined
    if (stagingRepo && gameAssetRepo) {
      if (gameCount > 0) {
        await pullHostedAssets(gameAssetRepo, createAssetHostingApi(getToken)).catch(() => null)
        const stagings = await stagingRepo.listByWork(work.id)
        const manifest = await loadTemplateCatalog()
        const gameEpisodeIds = new Set(gameEpisodes.map((ep) => ep.id))
        const selectedStagings = stagings.filter((s) => gameEpisodeIds.has(s.episodeId))
        const templates = await resolveTemplateBackgrounds(
          templateBgKeysOf(selectedStagings),
          mergeBackgroundCatalog(manifest),
          { fallback: 'none' },
        )
        const templateSes = await resolveTemplateSes(
          templateSeKeysOf(selectedStagings),
          mergeSeCatalog(manifest),
          { fallback: 'none' },
        )
        const templateBgms = await resolveTemplateBgms(
          templateBgmKeysOf(selectedStagings),
          mergeBgmCatalog(manifest),
          { fallback: 'none' },
        )
        if (
          templates.missing.length > 0 ||
          templateSes.missing.length > 0 ||
          templateBgms.missing.length > 0
        ) {
          setResult({
            ok: false,
            message: `テンプレ素材（背景${GAME_FEATURES.bgm ? '・BGM' : ''}${GAME_FEATURES.se ? '・効果音' : ''}）を取得できませんでした。通信環境を確認して、もう一度お試しください`,
          })
          setPending(false)
          return
        }
        gameInput = {
          stagings,
          gameAssets: [
            ...(await gameAssetRepo.list()),
            ...templates.assets,
            ...templateSes.assets,
            ...templateBgms.assets,
          ],
        }
      } else if (clearGame) {
        gameInput = { stagings: [], gameAssets: [], enabled: false }
      }
    }
    const payloadWork: Work = { ...work, description: desc, platform }
    const res = options
      ? await publishWorkToPlatform(getToken, payloadWork, gameInput, options)
      : await publishWorkToPlatform(getToken, payloadWork, gameInput)

    if (res.ok) {
      const nextGroveWorkId = res.workId ?? work.groveWorkId
      const nextGroveSyncedAt = res.serverUpdatedAt ?? work.groveSyncedAt
      onPersist(work.id, {
        description: desc,
        platform: {
          ...platform,
          // 誓約欠け・運営の非表示で公開されないことがある。記録は「実際にどうなったか」に合わせる
          visibility: res.published ? 'public' : 'draft',
          lastPublishedAt: Date.now(),
          manageUrl: res.manageUrl,
          ...(res.workUrl ? { workUrl: res.workUrl } : {}),
        },
        ...(nextGroveWorkId ? { groveWorkId: nextGroveWorkId } : {}),
        ...(nextGroveSyncedAt ? { groveSyncedAt: nextGroveSyncedAt } : {}),
      })
      setConflict(null)
      setResult(res)
    } else if (res.conflict) {
      setConflict(res)
      setResult(null)
    } else {
      if (res.needsAuthor) {
        // 登録が要ると分かったので、そのまま登録カードを出す
        setAuthor({ isAuthor: false, suspended: false, penName: '' })
      }
      setResult(res)
    }
    setPending(false)
  }

  const handlePullFromConflict = async () => {
    if (!work || !conflict) return
    setPullingConflict(true)
    const targetGroveWorkId = conflict.workId || work.groveWorkId || ''
    const pulled = await fetchGroveWork(getToken, targetGroveWorkId)
    if (!pulled.ok) {
      setConflict(null)
      setResult({ ok: false, message: pulled.message })
      setPullingConflict(false)
      return
    }
    const merged = onApplyGrovePull
      ? await onApplyGrovePull(pulled.data)
      : mergePulledWork(pulled.data, work, { platformOrigin: PLATFORM_ORIGIN })
    if (!onApplyGrovePull) {
      onPersist(work.id, {
        description: merged.description ?? '',
        platform: merged.platform ?? buildPlatform(),
        ...(merged.groveWorkId ? { groveWorkId: merged.groveWorkId } : {}),
        ...(merged.groveSyncedAt ? { groveSyncedAt: merged.groveSyncedAt } : {}),
      })
    }
    syncFormFromWork(merged)
    setConflict(null)
    setResult(null)
    setPulledNotice(
      'コトノハ-grove- の最新内容を取り込みました。内容を確認して、必要ならもう一度「公開状態を更新」してください。',
    )
    setPullingConflict(false)
  }

  const handleForceOverwrite = () => {
    setConflict(null)
    void submit({ forceOverwrite: true })
  }

  if (!work) {
    return (
      <PageLayout title="公開の管理" backHref="#/" backLabel="ライブラリへ戻る">
        <p className="text-[14px] text-on-surface-variant">
          公開する作品が開かれていません。ライブラリから作品を選んでください。
        </p>
      </PageLayout>
    )
  }

  return (
    <PageLayout
      title="公開の管理"
      description={`${work.title} を コトノハ-grove-（読者向けサイト）へ出すための設定です。`}
      backHref={backHref}
      backLabel={backLabel}
      wide
    >
      <div className="space-y-6">
        {!isSignedIn ? (
          <section className="rounded-xl border border-outline-variant/40 bg-surface-container-low p-5">
            <h2 className="font-semibold font-serif text-[17px] text-on-surface">
              公開にはサインインが必要です
            </h2>
            <p className="mt-1.5 text-[13px] text-on-surface-variant leading-relaxed">
              執筆アカウントがそのまま公開アカウントになります。書き出しは
              サインインしなくても使えます。
            </p>
            {onSignIn ? (
              <Button type="button" onClick={onSignIn} className="mt-4">
                サインイン
              </Button>
            ) : null}
          </section>
        ) : null}

        {needsAuthor ? (
          <AuthorRegisterCard
            status={author}
            getToken={getToken}
            onRegistered={(penName) => {
              setAuthor({ isAuthor: true, suspended: false, penName })
              setResult(null)
            }}
          />
        ) : null}

        {/* 0. どの名前で公開されるか。押してから知る作りにしない */}
        {!needsAuthor && authorName !== '' ? <AuthorNameCard penName={authorName} /> : null}

        {/* 2. ビジュアルノベル（契約 v4）。どの話を対象にするかは下の一覧で選ぶ */}
        {stagingRepo && gameAssetRepo ? (
          <section className="rounded-xl border border-outline-variant/40 bg-surface-container-lowest p-5">
            <h2 className="font-semibold font-serif text-[17px] text-on-surface">
              ビジュアルノベル
            </h2>
            <p className="mt-1.5 text-[13px] text-on-surface-variant leading-relaxed">
              コトノハ-grove- に「ビジュアルノベルで読む」形の読み方を足します。出すのは話ごとです。
              下の「話ごとの公開」で、この形にする話をひとつずつ選んでください。
              <strong className="font-semibold">選んでいない話は出ません</strong>
              ——演出を付けてある話でも、調整の途中なら手元に置いたままにできます。
              文章での読み方はそのまま残ります。スマートフォンでも遊べます。
            </p>
            {publicCount === 0 ? (
              <p className="mt-3 text-[12px] text-on-surface-variant/70">
                話を公開にすると、その話のビジュアルノベルを選べます。
              </p>
            ) : (
              <>
                <p className="mt-3 text-[12px] text-on-surface-variant/70 tabular-nums">
                  {gameCount === 0
                    ? 'いまはどの話も選ばれていません。下の一覧で、ビジュアルノベルにする話を選んでください。'
                    : `公開する ${publicCount} 話のうち ${gameCount} 話をビジュアルノベルにします。`}
                </p>
                {unstagedGameCount > 0 ? (
                  <p className="mt-1.5 text-[12px] text-on-surface-variant/70 tabular-nums">
                    そのうち {unstagedGameCount} 話には演出（話者・背景
                    {GAME_FEATURES.sprite ? '・立ち絵' : ''}
                    {GAME_FEATURES.bgm ? '・BGM' : ''}
                    {GAME_FEATURES.se ? '・効果音' : ''}
                    ）がまだありません。黒い画面に本文が出る形で進みます。
                  </p>
                ) : null}
              </>
            )}
          </section>
        ) : null}

        <section className="rounded-xl border border-outline-variant/40 bg-surface-container-lowest p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-semibold font-serif text-[17px] text-on-surface">話ごとの公開</h2>
            {episodes.length > 0 ? (
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={publicCount === episodes.length}
                  onClick={() => setAllEpisodeVisibility('public')}
                >
                  すべて公開
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={publicCount === 0}
                  onClick={() => setAllEpisodeVisibility('draft')}
                >
                  すべて下書き
                </Button>
              </div>
            ) : null}
          </div>
          <p role="status" className="mt-1.5 text-[13px] text-on-surface-variant leading-relaxed">
            {publicCount > 0
              ? `公開する話が ${publicCount} 話あるため、作品は公開されます。`
              : '公開する話がないため、作品は非公開（下書き）で保存されます。'}
          </p>
          {work.platform?.lastPublishedAt !== undefined || work.groveWorkId ? (
            <p className="mt-2 text-[12px] text-on-surface-variant/70">
              現在の コトノハ-grove- での状態は「
              {work.platform?.visibility === 'public' ? '公開' : '下書き'}」です。
            </p>
          ) : null}

          {episodes.length === 0 ? (
            <p className="mt-4 text-[13px] text-on-surface-variant/70">
              まだ話がありません。執筆画面で話を追加してください。
            </p>
          ) : (
            <ul className="mt-4 flex flex-col divide-y divide-outline-variant/30 border-outline-variant/30 border-y">
              {episodes.map((ep, index) => {
                const epVisible = episodeVisibility[ep.id] === 'public'
                const epGame = novelGameEpisodeOf(novelGameEpisodes, ep.id)
                return (
                  <li
                    key={ep.id}
                    className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3 sm:flex-nowrap"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-baseline gap-2">
                        <span className="shrink-0 text-[12px] text-on-surface-variant/60 tabular-nums">
                          {index + 1}
                        </span>
                        <span className="truncate font-sans text-[14px] text-on-surface">
                          {ep.title || '無題'}
                        </span>
                      </div>
                      <span className="ml-6 text-[11px] text-on-surface-variant/60 tabular-nums">
                        {countEpisodeChars(ep).toLocaleString('ja-JP')}字
                      </span>
                    </div>

                    {/* 書き出しは話ごと。コトノハ-grove- に出さない話でも、外部サイトへは出せる。
                        脚本は投稿サイトの体裁に合わないので出さない（Word・テキストは「書き出し」から）。 */}
                    {work.format === 'script' ? null : (
                      <div className="flex shrink-0 items-center gap-1">
                        <ExportButton
                          label="カクヨム"
                          onClick={() => triggerDownload(episodeKakuyomuExport(work.title, ep))}
                        />
                        <ExportButton
                          label="なろう"
                          onClick={() => triggerDownload(episodeNarouExport(work.title, ep))}
                        />
                      </div>
                    )}

                    <div className="flex shrink-0 items-center gap-2">
                      {showGameSwitches && (
                        <div className="mr-2 flex items-center gap-1.5">
                          <span
                            aria-hidden
                            className={cn(
                              'font-sans text-[12px]',
                              epGame && epVisible
                                ? 'text-on-surface-variant'
                                : 'text-on-surface-variant/50',
                            )}
                          >
                            ビジュアルノベル
                          </span>
                          <Switch
                            aria-label={`「${ep.title || '無題'}」をビジュアルノベルにする`}
                            checked={epGame && epVisible}
                            disabled={!epVisible}
                            onCheckedChange={(next) =>
                              setNovelGameEpisodes((prev) => ({ ...prev, [ep.id]: next }))
                            }
                          />
                        </div>
                      )}
                      {/* 行が並ぶので、状態表示は目で追う用。読み上げには話名入りの aria-label を使う */}
                      <span
                        aria-hidden
                        className="w-10 text-right font-sans text-[12px] text-on-surface-variant"
                      >
                        {epVisible ? '公開' : '下書き'}
                      </span>
                      <Switch
                        aria-label={`「${ep.title || '無題'}」を公開する`}
                        checked={epVisible}
                        onCheckedChange={(next) =>
                          setEpisodeVisibility((prev) => ({
                            ...prev,
                            [ep.id]: next ? 'public' : 'draft',
                          }))
                        }
                      />
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
        </section>

        {/* 4. コトノハ-grove- へ渡す情報 */}
        <section className="space-y-5 rounded-xl border border-outline-variant/40 bg-surface-container-lowest p-5">
          <h2 className="font-semibold font-serif text-[17px] text-on-surface">
            コトノハ-grove- へ渡す情報
          </h2>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label htmlFor={`${uid}-description`}>あらすじ</Label>
              <span
                className={cn(
                  'text-xs tabular-nums',
                  description.length >= MAX_DESCRIPTION_LENGTH
                    ? 'text-destructive'
                    : 'text-on-surface-variant/50',
                )}
              >
                {description.length}/{MAX_DESCRIPTION_LENGTH}
              </span>
            </div>
            <Textarea
              id={`${uid}-description`}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="作品の紹介文。検索の対象にもなります。（任意）"
              rows={4}
              maxLength={MAX_DESCRIPTION_LENGTH}
              className="max-h-40"
            />
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <span className="font-medium text-sm">種別</span>
              <div className="flex gap-2">
                {(['serial', 'oneshot'] as const).map((k) => (
                  <button
                    key={k}
                    type="button"
                    aria-pressed={kind === k}
                    onClick={() => setKind(k)}
                    className={cn(
                      'rounded-full border px-4 py-1.5 text-sm transition-colors',
                      kind === k
                        ? 'border-primary bg-primary/10 text-primary'
                        : 'border-outline-variant/50 text-on-surface-variant hover:bg-surface-container-high',
                    )}
                  >
                    {k === 'serial' ? '連載' : '読み切り'}
                  </button>
                ))}
              </div>
            </div>
            <div className="flex items-center justify-between gap-3 rounded-md border border-outline-variant/30 p-3">
              <Label htmlFor={`${uid}-completed`} className="font-normal text-on-surface text-sm">
                完結済みにする
                <span className="mt-0.5 block text-on-surface-variant text-xs">
                  完結済みとして読者に伝わります。あとから変えられます。
                </span>
              </Label>
              <Switch
                id={`${uid}-completed`}
                checked={isCompleted}
                onCheckedChange={setIsCompleted}
              />
            </div>
          </div>

          <fieldset className="space-y-2">
            <legend className="font-medium text-sm">ジャンル（固定タグ・1つ選択）</legend>
            <div className="flex flex-wrap gap-2">
              {PLATFORM_GENRES.map((g) => {
                const selected = genre === g
                return (
                  <button
                    key={g}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => setGenre(selected ? '' : g)}
                    className={cn(
                      'rounded-full border px-3.5 py-1 text-xs transition-colors',
                      selected
                        ? 'border-primary bg-primary text-white'
                        : 'border-outline-variant/50 bg-surface-container-lowest text-on-surface-variant hover:bg-surface-container-high',
                    )}
                  >
                    {g}
                  </button>
                )
              })}
            </div>
          </fieldset>

          <div className="space-y-2">
            <Label htmlFor={`${uid}-tags`}>
              自由タグ（読点区切り・{PLATFORM_MAX_TAGS}件まで・任意）
            </Label>
            <Textarea
              id={`${uid}-tags`}
              value={tagsText}
              onChange={(e) => setTagsText(e.target.value)}
              placeholder="異世界、幼馴染、ハッピーエンド"
              rows={2}
              className="max-h-20"
            />
            {tagError ? (
              <p role="alert" className="text-destructive text-xs">
                {tagError}
              </p>
            ) : (
              <p className="text-on-surface-variant/70 text-xs">
                ジャンルに収まらない言葉は自由タグへ。1件{PLATFORM_MAX_TAG_LENGTH}字まで。
              </p>
            )}
          </div>

          <PresentationFields
            workId={work.groveWorkId ?? work.id}
            title={work.title}
            coverImage={work.coverImage}
            value={presentation}
            onChange={setPresentation}
            disabled={pending}
          />

          <fieldset className="space-y-2 rounded-lg border border-outline-variant/30 p-3">
            <legend className="px-1 font-sans text-on-surface-variant text-xs">
              投稿時の2つの約束
            </legend>
            {publicCount === 0 && !declarationsOk ? (
              <p className="text-on-surface-variant text-xs">
                下書きの送信時にも確認できます。公開するには両方の確認が必要です。
              </p>
            ) : null}
            <label className="flex cursor-pointer items-start gap-2 font-sans text-on-surface text-sm">
              <input
                type="checkbox"
                checked={allAges}
                onChange={(e) => setAllAges(e.target.checked)}
                className="mt-0.5 size-4 accent-primary"
              />
              {/* 文は1つの要素にまとめる。flex 直下にテキストを置くと語ごとに項目化して折り返しが崩れる */}
              <span>この作品は全年齢向けの内容です</span>
            </label>
            <label className="flex cursor-pointer items-start gap-2 font-sans text-on-surface text-sm">
              <input
                type="checkbox"
                checked={original}
                onChange={(e) => setOriginal(e.target.checked)}
                className="mt-0.5 size-4 accent-primary"
              />
              <span>この作品は自分自身による一次創作です（無断転載ではありません）</span>
            </label>
          </fieldset>
        </section>

        {/* 5. 手元に取り出す（作品まるごと） */}
        <section className="rounded-xl border border-outline-variant/40 bg-surface-container-lowest p-5">
          <h2 className="font-semibold font-serif text-[17px] text-on-surface">作品を書き出す</h2>
          {work.format === 'script' ? (
            <p className="mt-1.5 text-[13px] text-on-surface-variant leading-relaxed">
              脚本は Word（縦書き
              20字×20行）か、体裁を整えたテキスト（.txt）に書き出せます。エディタの「書き出し」から「脚本（提出用）」を選んでください。
            </p>
          ) : (
            <>
              <p className="mt-1.5 text-[13px] text-on-surface-variant leading-relaxed">
                カクヨム・小説家になろうへは話ごとに出せます（各話の行のボタン）。 EPUB
                は1作品＝1冊として、縦書きで書き出します。
              </p>
              <Button
                type="button"
                variant="outline"
                onClick={() => triggerDownload(workEpubExport(work))}
                className="mt-4 gap-2 text-primary"
              >
                <BookText className="size-4" aria-hidden />
                EPUB を書き出す
              </Button>
            </>
          )}
        </section>

        {pulledNotice ? (
          <div className="rounded-xl border border-primary/30 bg-primary/5 p-4">
            <p className="font-sans text-on-surface text-sm leading-relaxed">{pulledNotice}</p>
          </div>
        ) : null}

        {result ? <PublishResultPanel result={result} /> : null}

        {/* 反映はここだけ。設定をいじった時点では何も起きない */}
        <div className="sticky bottom-0 -mx-6 border-outline-variant/30 border-t bg-background/95 px-6 py-4 backdrop-blur">
          <div className="flex flex-wrap items-center justify-end gap-3">
            {blockedByDeclarations ? (
              <p id={`${uid}-publish-blocked`} className="text-[12px] text-on-surface-variant">
                公開するには、「全年齢」と「一次創作」の両方にチェックを入れてください。
              </p>
            ) : null}
            {needsAuthor ? (
              <p className="text-[12px] text-on-surface-variant">
                先に作者登録を済ませてください。
              </p>
            ) : null}
            <Button
              type="button"
              onClick={() => setConfirmOpen(true)}
              disabled={!canSubmit}
              aria-describedby={blockedByDeclarations ? `${uid}-publish-blocked` : undefined}
              className="gap-2"
            >
              {pending ? (
                <LoaderCircle className="size-4 animate-spin" aria-hidden />
              ) : (
                <CloudUpload className="size-4" aria-hidden />
              )}
              公開状態を更新
            </Button>
          </div>
        </div>
      </div>

      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title={visibility === 'public' ? 'この内容で公開しますか？' : '下書きとして保存しますか？'}
        description={
          visibility === 'public'
            ? `「${work.title}」を${
                authorName === '' ? '' : `、作者名「${authorName}」で`
              }公開します。${publicCount}話が読者に見えるようになります${
                episodes.length - publicCount > 0
                  ? `（${episodes.length - publicCount}話は非公開のまま）`
                  : ''
              }。本文もいまの内容で置き換わります。`
            : work.platform?.visibility === 'public'
              ? `「${work.title}」の全話を コトノハ-grove- で下書きにします。読者からは見えなくなります（いいね・コメントは残ります）。`
              : `「${work.title}」を コトノハ-grove- に下書きとして保存します。`
        }
        confirmLabel={visibility === 'public' ? '公開する' : '下書きとして保存'}
        destructive={false}
        onConfirm={() => void submit()}
      />

      <GroveConflictDialog
        open={conflict !== null}
        onOpenChange={(open) => {
          if (!open) setConflict(null)
        }}
        message={
          conflict?.message ??
          'コトノハ-grove- 側で新しい変更が行われています。先に変更を取り込むか、上書き送信を選んでください。'
        }
        busy={pullingConflict || pending}
        onPull={() => void handlePullFromConflict()}
        onForceOverwrite={handleForceOverwrite}
      />
    </PageLayout>
  )
}

/** 話ごとの書き出しボタン（行の中に収まる小さいもの）。 */
function ExportButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={`${label}形式のテキストを書き出す`}
      className="flex items-center gap-1 rounded-md border border-outline-variant/40 px-2 py-1 font-sans text-[11px] text-on-surface-variant transition-colors hover:bg-surface-container-high hover:text-primary"
    >
      <Download className="size-3" aria-hidden />
      {label}
    </button>
  )
}

/** 反映の結果（公開されたか・失敗理由）と、次に開く先の導線。 */
function PublishResultPanel({ result }: { result: Exclude<PublishResult, PublishConflict> }) {
  if (!result.ok) {
    return (
      <div role="alert" className="space-y-2 rounded-xl border border-destructive/40 p-4">
        <p className="font-sans text-destructive text-sm leading-relaxed">{result.message}</p>
        {result.registerUrl && !result.needsAuthor ? (
          <PlatformLink href={result.registerUrl}>コトノハ-grove- を開く</PlatformLink>
        ) : null}
      </div>
    )
  }

  return (
    <div className="space-y-2 rounded-xl border border-primary/30 bg-primary/5 p-4">
      <p className="font-sans text-on-surface text-sm leading-relaxed">
        {result.published
          ? '公開しました。読者が読める状態です。'
          : result.publishBlocked
            ? describePublishBlocked(result.publishBlocked)
            : '下書きとして反映しました。まだ読者には見えません。'}
      </p>
      <div className="flex flex-wrap gap-3">
        {result.published && result.workUrl ? (
          <PlatformLink href={result.workUrl}>公開ページを開く</PlatformLink>
        ) : null}
        <PlatformLink href={result.manageUrl}>コトノハ-grove- の管理画面を開く</PlatformLink>
      </div>
    </div>
  )
}

/**
 * この作品がどの名前で公開されるか。**押す前に見えるところへ出す**。
 *
 * コトノハ-grove- の作者名とコトノハ-leaf- のペンネームは別々に持っている。投稿バンドルにも著者名は
 * 入っているが、コトノハ-grove- はそれを無視して登録済みのペンネームを常に優先する
 *（platform の `import-work.ts`）。画面のどこにも出していなかったので、
 * 「どちらの名前で出るのか」「片方を変えたらもう片方も変わるのか」を確かめようがなかった。
 *
 * 名前そのものを大きく出し、説明は 2 つに分ける——いまどうなっているか（1 つめ）と、
 * 変えたいときどうなるか（2 つめ）。変更の口は コトノハ-grove- 側にしかないので、リンクで渡す。
 */
function AuthorNameCard({ penName }: { penName: string }) {
  return (
    <section className="rounded-xl border border-outline-variant/40 bg-surface-container-lowest p-5">
      <h2 className="font-semibold font-serif text-[17px] text-on-surface">作者名</h2>
      <p className="mt-2 font-medium text-[15px] text-on-surface [overflow-wrap:anywhere]">
        {penName}
      </p>
      <p className="mt-2 text-[13px] text-on-surface-variant leading-relaxed">
        コトノハ-grove- では、この名前で作者として表示されます。コトノハ-leaf-
        のペンネームとは別の設定なので、ペンネームを変えてもここは変わりません。
      </p>
      <p className="mt-1.5 text-[13px] text-on-surface-variant leading-relaxed">
        名前は コトノハ-grove-
        の設定で変えられます。変えると、これまでに公開した作品の作者名も一緒に変わります。
      </p>
      {PLATFORM_ORIGIN ? (
        <div className="mt-4">
          <PlatformLink href={`${PLATFORM_ORIGIN}/settings`}>
            コトノハ-grove- の設定を開く
          </PlatformLink>
        </div>
      ) : null}
    </section>
  )
}

/** コトノハ-grove- への外部リンク（別タブ）。 */
function PlatformLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex items-center gap-1.5 font-sans text-primary text-sm hover:underline"
    >
      {children}
      <ExternalLink className="size-3.5" aria-hidden />
    </a>
  )
}
