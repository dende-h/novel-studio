import {
  type GrovePullResponse,
  GrovePullResponseSchema,
  type GroveWorkListItem,
  GroveWorkListResponseSchema,
} from '@/core/grove'
import { PLATFORM_ORIGIN } from '@/ui/_api/publish'

/**
 * コトノハ-grove- （novel platform）からの双方向同期（一覧取得・単一作品 Pull）クライアント。
 *
 * 契約 v9：
 * - GET {PLATFORM_ORIGIN}/api/kotonoha/works
 * - GET {PLATFORM_ORIGIN}/api/kotonoha/works/{workId}
 *
 * 認証は投稿と同じ Clerk セッション JWT（Authorization: Bearer <token>）。
 */

type GetToken = () => Promise<string | null>

export type GroveWorkListResult =
  | { ok: true; works: GroveWorkListItem[] }
  | { ok: false; message: string; status?: number }

export type GrovePullResult =
  | { ok: true; data: GrovePullResponse }
  | { ok: false; message: string; status?: number }

/** コトノハ-grove- にある自分の作品一覧を取得する。 */
export async function fetchGroveWorks(getToken: GetToken): Promise<GroveWorkListResult> {
  const jwt = await requireToken(getToken)
  if (typeof jwt !== 'string') return jwt

  let res: Response
  try {
    res = await fetch(`${PLATFORM_ORIGIN}/api/kotonoha/works`, {
      headers: { Authorization: `Bearer ${jwt}` },
    })
  } catch {
    return {
      ok: false,
      message: 'コトノハ-grove- に接続できませんでした。通信環境を確認してください',
    }
  }

  const payload = await readJson(res)
  if (!res.ok) {
    return {
      ok: false,
      status: res.status,
      message: messageOf(payload, defaultErrorMessage(res.status)),
    }
  }

  const parsed = GroveWorkListResponseSchema.safeParse(payload)
  if (!parsed.success) {
    return {
      ok: false,
      status: res.status,
      message: 'コトノハ-grove- の作品一覧を読み込めませんでした',
    }
  }
  return { ok: true, works: parsed.data.works }
}

/** コトノハ-grove- から単一作品の最新内容（本文・エピソード・用語集・公開設定）を取得する。 */
export async function fetchGroveWork(
  getToken: GetToken,
  groveWorkId: string,
): Promise<GrovePullResult> {
  const jwt = await requireToken(getToken)
  if (typeof jwt !== 'string') return jwt
  if (!groveWorkId) {
    return { ok: false, message: 'コトノハ-grove- の作品 ID が見つかりませんでした' }
  }

  let res: Response
  try {
    res = await fetch(`${PLATFORM_ORIGIN}/api/kotonoha/works/${encodeURIComponent(groveWorkId)}`, {
      headers: { Authorization: `Bearer ${jwt}` },
    })
  } catch {
    return {
      ok: false,
      message: 'コトノハ-grove- に接続できませんでした。通信環境を確認してください',
    }
  }

  const payload = await readJson(res)
  if (!res.ok) {
    return {
      ok: false,
      status: res.status,
      message: messageOf(payload, defaultErrorMessage(res.status)),
    }
  }

  const parsed = GrovePullResponseSchema.safeParse(payload)
  if (!parsed.success) {
    return {
      ok: false,
      status: res.status,
      message: 'コトノハ-grove- から作品の内容を読み込めませんでした',
    }
  }
  return { ok: true, data: parsed.data }
}

async function requireToken(getToken: GetToken): Promise<string | { ok: false; message: string }> {
  if (!PLATFORM_ORIGIN) {
    return { ok: false, message: '公開先が設定されていません' }
  }
  const jwt = await getToken()
  if (!jwt) {
    return { ok: false, message: 'コトノハ-grove- と同期するにはサインインが必要です' }
  }
  return jwt
}

async function readJson(res: Response): Promise<Record<string, unknown>> {
  try {
    return (await res.json()) as Record<string, unknown>
  } catch {
    return {}
  }
}

function messageOf(payload: Record<string, unknown>, fallback: string): string {
  return typeof payload.message === 'string' && payload.message.trim() !== ''
    ? payload.message
    : fallback
}

function defaultErrorMessage(status: number): string {
  if (status === 401) return 'コトノハ-grove- と同期するにはサインインが必要です'
  if (status === 404) return 'コトノハ-grove- に対象の作品が見つかりませんでした'
  if (status === 503) {
    return 'コトノハ-grove- が一時的に利用できません。時間をおいてお試しください'
  }
  return 'コトノハ-grove- から取得できませんでした。時間をおいてお試しください'
}
