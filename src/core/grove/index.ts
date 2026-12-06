import { z } from 'zod'
import { reconcileBlockIds } from '../parser/reconcileBlockIds'
import {
  BlockSchema,
  type Episode,
  type GlossaryEntry,
  type Work,
  type WorkPlatform,
  WorkSchema,
} from '../schema'
import { WorkPresentationSchema } from '../schema/work-presentation'
import type { WorkSummary } from '../storage/workRepository'

/**
 * コトノハ-grove- 双方向同期（契約 v9）の純ドメインロジック（React 非依存）。
 *
 * - GET /api/kotonoha/works（一覧）および GET /api/kotonoha/works/{workId}（Pull）の応答スキーマ
 * - ローカル作品とリモート作品の突合・自動取り込み／更新あり判定（planGroveListSync）
 * - Pull 応答をローカルの Work へ安全にマージする変換（mergePulledWork）
 *   ※ leaf 独自データ（synopsis・coverImage・author・用語集の authorNote/dialog/thumbnail/aliases・
 *     サウンドノベル設定・別リポジトリの plot/world/staging/proofread/structure）を失わない。
 */

export const GroveWorkListItemSchema = z.object({
  workId: z.string(),
  externalId: z.string().nullable().optional(),
  externalSource: z.string().nullable().optional(),
  title: z.string(),
  visibility: z.enum(['draft', 'public']).optional(),
  kind: z.enum(['serial', 'oneshot']).nullable().optional(),
  format: z.string().nullable().optional(),
  isCompleted: z.boolean().optional(),
  episodeCount: z.number().optional(),
  coverUrl: z.string().nullable().optional(),
  serverUpdatedAt: z.string(),
})
export type GroveWorkListItem = z.infer<typeof GroveWorkListItemSchema>

export const GroveWorkListResponseSchema = z.object({
  ok: z.literal(true),
  schemaVersion: z.number().optional(),
  works: z.array(GroveWorkListItemSchema),
})
export type GroveWorkListResponse = z.infer<typeof GroveWorkListResponseSchema>

export const GrovePulledEpisodeSchema = z.object({
  id: z.string(),
  groveEpisodeId: z.string().optional(),
  position: z.number().optional(),
  title: z.string(),
  visibility: z.enum(['draft', 'public']).optional(),
  scheduledAt: z.string().nullable().optional(),
  blocks: z.array(BlockSchema).default([]),
})
export type GrovePulledEpisode = z.infer<typeof GrovePulledEpisodeSchema>

export const GrovePulledGlossaryEntrySchema = z.object({
  id: z.string(),
  name: z.string(),
  aliases: z.array(z.string()).optional(),
  reading: z.string().nullable().optional(),
  category: z.string().nullable().optional(),
  summary: z.string().nullable().optional(),
  body: z.string().nullable().optional(),
})
export type GrovePulledGlossaryEntry = z.infer<typeof GrovePulledGlossaryEntrySchema>

export const GrovePulledPlatformSchema = z.object({
  genre: z.string().nullable().optional(),
  tags: z.array(z.string()).nullable().optional(),
  declaredAllAges: z.boolean().nullable().optional(),
  declaredOriginal: z.boolean().nullable().optional(),
  visibility: z.enum(['draft', 'public']).nullable().optional(),
  isCompleted: z.boolean().nullable().optional(),
  kind: z.enum(['serial', 'oneshot']).nullable().optional(),
  presentation: z.unknown().optional(),
})
export type GrovePulledPlatform = z.infer<typeof GrovePulledPlatformSchema>

export const GrovePulledWorkPayloadSchema = z.object({
  id: z.string(),
  title: z.string(),
  description: z.string().nullable().optional(),
  format: z.string().nullable().optional(),
  coverUrl: z.string().nullable().optional(),
  updatedAt: z.number().nullable().optional(),
  platform: GrovePulledPlatformSchema.nullable().optional(),
  episodes: z.array(GrovePulledEpisodeSchema).default([]),
  glossary: z.array(GrovePulledGlossaryEntrySchema).nullable().optional(),
})
export type GrovePulledWorkPayload = z.infer<typeof GrovePulledWorkPayloadSchema>

export const GrovePullResponseSchema = z.object({
  ok: z.literal(true),
  schemaVersion: z.number().optional(),
  groveWorkId: z.string(),
  serverUpdatedAt: z.string(),
  work: GrovePulledWorkPayloadSchema,
})
export type GrovePullResponse = z.infer<typeof GrovePullResponseSchema>

/**
 * ISO 8601 の更新日時を比較し、リモートがローカルの前回同期時刻より新しいか判定する。
 * `localSyncedAt` が未記録なら常に新しいとみなす。
 */
export function isRemoteNewer(
  remoteServerUpdatedAt: string,
  localSyncedAt: string | undefined,
): boolean {
  if (!localSyncedAt) return true
  const remoteMs = Date.parse(remoteServerUpdatedAt)
  const localMs = Date.parse(localSyncedAt)
  if (Number.isFinite(remoteMs) && Number.isFinite(localMs)) {
    return remoteMs > localMs
  }
  return remoteServerUpdatedAt > localSyncedAt
}

export type LocalWorkRef = Pick<WorkSummary, 'id' | 'groveWorkId' | 'groveSyncedAt' | 'platform'>

/**
 * grove の一覧項目に対応するローカル作品を突き合わせる。
 * 1. groveWorkId 一致 → 2. externalId === local.id → 3. workId === local.id の順に探す。
 */
export function findLocalWorkForRemote<T extends Pick<LocalWorkRef, 'id' | 'groveWorkId'>>(
  remote: GroveWorkListItem,
  localWorks: readonly T[],
): T | undefined {
  const byGroveId = localWorks.find((w) => w.groveWorkId === remote.workId)
  if (byGroveId) return byGroveId
  if (remote.externalId) {
    const byExternalId = localWorks.find((w) => w.id === remote.externalId)
    if (byExternalId) return byExternalId
  }
  return localWorks.find((w) => w.id === remote.workId)
}

export interface GroveListSyncPlan {
  /** leaf にまだ存在しない（ゴミ箱にも無い）ため自動取り込みする作品 */
  toAutoImport: GroveWorkListItem[]
  /** leaf に既に存在し、grove 側に新しい変更がある作品（キーは local Work.id） */
  remoteUpdates: Record<string, GroveWorkListItem>
}

/**
 * grove の作品一覧と手元の作品一覧を比較し、「自動取り込みする作品」と
 * 「更新バッジ／取り込みボタンを出す既存作品」を仕分ける。
 */
export function planGroveListSync(
  remoteWorks: readonly GroveWorkListItem[],
  localWorks: readonly LocalWorkRef[],
  trashedIds: readonly string[] = [],
): GroveListSyncPlan {
  const trashed = new Set(trashedIds)
  const toAutoImport: GroveWorkListItem[] = []
  const remoteUpdates: Record<string, GroveWorkListItem> = {}

  for (const remote of remoteWorks) {
    const local = findLocalWorkForRemote(remote, localWorks)
    if (!local) {
      if (trashed.has(remote.workId)) continue
      if (remote.externalId && trashed.has(remote.externalId)) continue
      toAutoImport.push(remote)
      continue
    }

    let newer = false
    if (local.groveSyncedAt) {
      newer = isRemoteNewer(remote.serverUpdatedAt, local.groveSyncedAt)
    } else if (local.platform?.lastPublishedAt !== undefined) {
      const remoteMs = Date.parse(remote.serverUpdatedAt)
      newer = Number.isFinite(remoteMs) ? remoteMs > local.platform.lastPublishedAt : true
    } else {
      newer = true
    }
    if (newer) {
      remoteUpdates[local.id] = remote
    }
  }

  return { toAutoImport, remoteUpdates }
}

export interface MergePulledWorkOptions {
  /** 現在時刻（ms）。updatedAt や新規用語集の createdAt に使う。 */
  now?: number
  /** 新規取り込み作品に付与する既定の著者名（プロフィール設定など）。 */
  defaultAuthor?: string
  /** 管理画面 URL を補完するための platform オリジン。 */
  platformOrigin?: string
}

/**
 * grove からの Pull 応答を leaf の `Work` へ安全にマージする。
 *
 * - タイトル・あらすじ・形式・エピソード（本文・順番・公開状態）・図鑑（公開情報）・platform 設定を更新
 * - エピソードの `id` は grove 応答の `id` をそのまま維持（再送時に読者記録を失わない）
 * - 既存エピソードのブロック ID は `reconcileBlockIds` で引き継ぎ、サウンドノベル演出譜のアンカーを守る
 * - leaf 独自領域（`synopsis`・`coverImage`・`author`・用語集の `authorNote`/`dialog`/`thumbnail`/`aliases`・
 *   `platform.novelGame`/`novelGameEpisodes`）は消さずに保持する
 */
export function mergePulledWork(
  pulled: GrovePullResponse,
  existing: Work | undefined,
  options: MergePulledWorkOptions = {},
): Work {
  const now = options.now ?? Date.now()
  const rw = pulled.work

  // position 昇順（同値・未指定は元順を維持する安定ソート）
  const sortedRemoteEpisodes = rw.episodes
    .map((ep, idx) => ({ ep, idx }))
    .sort((a, b) => (a.ep.position ?? a.idx) - (b.ep.position ?? b.idx) || a.idx - b.idx)
    .map((item) => item.ep)

  const existingEpById = new Map((existing?.episodes ?? []).map((ep) => [ep.id, ep]))
  const episodes: Episode[] = sortedRemoteEpisodes.map((rep) => {
    const prev = existingEpById.get(rep.id)
    const blocks = prev ? reconcileBlockIds(prev.blocks, rep.blocks) : rep.blocks
    return {
      id: rep.id,
      title: rep.title,
      blocks,
    }
  })

  // 用語集マージ：公開情報（name/reading/category/summary）を更新しつつ、leaf 独自欄を保持
  let glossary: GlossaryEntry[] | undefined = existing?.glossary
  if (rw.glossary !== undefined && rw.glossary !== null) {
    const prevById = new Map((existing?.glossary ?? []).map((g) => [g.id, g]))
    const prevByName = new Map((existing?.glossary ?? []).map((g) => [g.name.trim(), g]))
    const mergedEntries: GlossaryEntry[] = rw.glossary.map((rg) => {
      const prev = prevById.get(rg.id) ?? prevByName.get(rg.name.trim())
      const summaryText = rg.summary?.trim() ?? ''
      const bodyText = rg.body?.trim() ?? ''
      const mergedPublic =
        summaryText && bodyText && summaryText !== bodyText
          ? `${summaryText}\n\n${bodyText}`
          : summaryText || bodyText
      return {
        id: rg.id,
        name: rg.name,
        aliases: rg.aliases ?? prev?.aliases ?? [],
        ...(rg.category ? { category: rg.category } : {}),
        ...(rg.reading ? { reading: rg.reading } : {}),
        ...(mergedPublic ? { summary: mergedPublic } : {}),
        ...(prev?.authorNote !== undefined ? { authorNote: prev.authorNote } : {}),
        ...(prev?.thumbnail !== undefined ? { thumbnail: prev.thumbnail } : {}),
        ...(prev?.dialog !== undefined ? { dialog: prev.dialog } : {}),
        ...(prev?.dialogVersion !== undefined ? { dialogVersion: prev.dialogVersion } : {}),
        createdAt: prev?.createdAt ?? now,
        updatedAt: now,
      }
    })
    glossary =
      mergedEntries.length === 0 && existing?.glossary === undefined ? undefined : mergedEntries
  }

  // platform 設定マージ：grove 設定を反映しつつ、サウンドノベル等の leaf ローカル専用欄を保持
  const rp = rw.platform ?? undefined
  const lp = existing?.platform
  const fallbackEpVisibility: 'draft' | 'public' = rp?.visibility === 'public' ? 'public' : 'draft'
  const episodeVisibility: Record<string, 'draft' | 'public'> = Object.fromEntries(
    sortedRemoteEpisodes.map((ep) => [
      ep.id,
      ep.visibility === 'public'
        ? 'public'
        : ep.visibility === 'draft'
          ? 'draft'
          : fallbackEpVisibility,
    ]),
  )
  const visibility: 'draft' | 'public' =
    rp?.visibility === 'public' || rp?.visibility === 'draft'
      ? rp.visibility
      : Object.values(episodeVisibility).some((v) => v === 'public')
        ? 'public'
        : 'draft'

  const serverMs = Date.parse(pulled.serverUpdatedAt)
  const lastPublishedAt = lp?.lastPublishedAt ?? (Number.isFinite(serverMs) ? serverMs : now)
  const manageUrl =
    lp?.manageUrl ??
    (options.platformOrigin
      ? `${options.platformOrigin}/dashboard/works/${pulled.groveWorkId}/episodes`
      : undefined)

  const genre = rp ? (rp.genre ? rp.genre : undefined) : lp?.genre
  const presentation =
    rp?.presentation !== undefined
      ? WorkPresentationSchema.parse(rp.presentation)
      : lp?.presentation
  const platform: WorkPlatform = {
    ...(genre ? { genre } : {}),
    ...(Array.isArray(rp?.tags) ? { tags: rp.tags } : lp?.tags ? { tags: lp.tags } : {}),
    ...(typeof rp?.declaredAllAges === 'boolean'
      ? { declaredAllAges: rp.declaredAllAges }
      : lp?.declaredAllAges !== undefined
        ? { declaredAllAges: lp.declaredAllAges }
        : {}),
    ...(typeof rp?.declaredOriginal === 'boolean'
      ? { declaredOriginal: rp.declaredOriginal }
      : lp?.declaredOriginal !== undefined
        ? { declaredOriginal: lp.declaredOriginal }
        : {}),
    visibility,
    ...(typeof rp?.isCompleted === 'boolean'
      ? { isCompleted: rp.isCompleted }
      : lp?.isCompleted !== undefined
        ? { isCompleted: lp.isCompleted }
        : {}),
    ...(rp?.kind === 'serial' || rp?.kind === 'oneshot'
      ? { kind: rp.kind }
      : lp?.kind !== undefined
        ? { kind: lp.kind }
        : {}),
    ...(presentation !== undefined ? { presentation } : {}),
    episodeVisibility,
    ...(lp?.novelGame !== undefined ? { novelGame: lp.novelGame } : {}),
    ...(lp?.novelGameEpisodes !== undefined ? { novelGameEpisodes: lp.novelGameEpisodes } : {}),
    lastPublishedAt,
    ...(lp?.workUrl ? { workUrl: lp.workUrl } : {}),
    ...(manageUrl ? { manageUrl } : {}),
  }

  const author = existing?.author ?? (options.defaultAuthor?.trim() || undefined)
  const description =
    typeof rw.description === 'string' && rw.description.trim() !== '' ? rw.description : undefined
  const updatedAt = Math.max(now, rw.updatedAt ?? 0, (existing?.updatedAt ?? 0) + 1)

  const merged: Work = {
    id: existing ? existing.id : rw.id,
    title: rw.title,
    episodes,
    ...(author !== undefined ? { author } : {}),
    ...(description !== undefined ? { description } : {}),
    updatedAt,
    ...(glossary !== undefined ? { glossary } : {}),
    ...(existing?.coverImage !== undefined ? { coverImage: existing.coverImage } : {}),
    platform,
    ...(rw.format === 'script' ? { format: 'script' as const } : {}),
    ...(existing?.synopsis !== undefined ? { synopsis: existing.synopsis } : {}),
    ...(existing?.manuscriptImport !== undefined
      ? { manuscriptImport: existing.manuscriptImport }
      : {}),
    groveWorkId: pulled.groveWorkId,
    groveSyncedAt: pulled.serverUpdatedAt,
  }

  return WorkSchema.parse(merged)
}
