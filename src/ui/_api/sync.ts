/**
 * Work 単位同期の API クライアント（`/api/sync/*`）。
 * 認証は Clerk JWT（Bearer）のみ。失敗（オフライン・未ログイン・4xx/5xx）は例外を投げず
 * null / false で返し、呼び出し側（reconcile）が次の機会に自然に再試行する。
 * push の CAS 409 だけは「競合」として区別して返す（黙った上書きの構造的排除）。
 */

import type { ActivityDay } from '@/core/sync/activityMerge'
import type { RemoteWorkMeta } from '@/core/sync/types'

type GetToken = () => Promise<string | null>

/** 通信が詰まったまま「同期中…」が固まらないための既定タイムアウト。 */
const SHORT_TIMEOUT_MS = 15_000
const DEFAULT_TIMEOUT_MS = 30_000
const TRANSFER_TIMEOUT_MS = 60_000

function timeoutSignal(ms: number): { signal?: AbortSignal } {
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
    return { signal: AbortSignal.timeout(ms) }
  }
  return {}
}

/**
 * タブを閉じる直前の送信を生き残らせる keepalive。ブラウザ仕様で本文 64KiB までの
 * 制限があるため、小さい本文のときだけ付ける（大きい作品は通常の送信＝次回起動時に再送）。
 */
function keepaliveIf(body: string): { keepalive?: boolean } {
  // 上限は UTF-16 の文字列長ではなく送信バイト数。大きな原稿は再エンコードを省く。
  if (body.length >= 60_000) return {}
  return new TextEncoder().encode(body).byteLength < 60_000 ? { keepalive: true } : {}
}

async function authHeader(getToken: GetToken): Promise<Record<string, string> | null> {
  const jwt = await getToken()
  return jwt ? { Authorization: `Bearer ${jwt}` } : null
}

/** サーバの同期世代（works の MAX(synced_at)・activity の MAX(updated_at)）。 */
export interface SyncVersion {
  works: number
  activity: number
}

/**
 * 同期世代の軽量チェック。前回値から動いていなければ本同期を省略できる（~15 秒間隔の
 * ポーリングを安くするためのもの）。未ログイン/失敗は null。
 */
export async function getSyncVersion(getToken: GetToken): Promise<SyncVersion | null> {
  const headers = await authHeader(getToken)
  if (!headers) return null
  try {
    const res = await fetch('/api/sync/version', { headers, ...timeoutSignal(SHORT_TIMEOUT_MS) })
    if (!res.ok) return null
    return (await res.json()) as SyncVersion
  } catch {
    return null
  }
}

/** 同期メタの一覧（サーバ側の真実）。未ログイン/失敗は null（＝今回の同期を見送る）。 */
export async function getSyncManifest(getToken: GetToken): Promise<RemoteWorkMeta[] | null> {
  const headers = await authHeader(getToken)
  if (!headers) return null
  try {
    const res = await fetch('/api/sync/manifest', {
      headers,
      ...timeoutSignal(DEFAULT_TIMEOUT_MS),
    })
    if (!res.ok) return null
    return ((await res.json()) as { works: RemoteWorkMeta[] }).works
  } catch {
    return null
  }
}

/** pull 用：1 作品の平文 JSON とメタ。無い/失敗は null。 */
export async function getSyncWork(
  getToken: GetToken,
  workId: string,
): Promise<{ json: string; updatedAt: number; trashedAt: number; docHash: string } | null> {
  const headers = await authHeader(getToken)
  if (!headers) return null
  try {
    const res = await fetch(`/api/sync/work?id=${encodeURIComponent(workId)}`, {
      headers,
      ...timeoutSignal(TRANSFER_TIMEOUT_MS),
    })
    if (!res.ok) return null
    return {
      json: await res.text(),
      updatedAt: Number(res.headers.get('x-updated-at')) || 0,
      trashedAt: Number(res.headers.get('x-trashed-at')) || 0,
      docHash: res.headers.get('x-doc-hash') ?? '',
    }
  } catch {
    return null
  }
}

/** push の結果。conflict はサーバ側が進んでいた（CAS 不成立）ことを表す。 */
export type PutSyncResult =
  | { ok: true; docHash: string; syncedAt: number }
  | { ok: false; conflict: RemoteWorkMeta }
  | { ok: false; rateLimited: true }

/**
 * CAS 付き push。`baseHash` が最後に同期した時点のサーバ docHash（新規は ''）。
 * 一致しなければサーバは受理せず 409 を返す＝他端末の変更を黙って上書きしない。
 */
export async function putSyncWork(
  getToken: GetToken,
  workId: string,
  plaintext: string,
  opts: { baseVersion?: number; baseHash: string; updatedAt: number; trashedAt: number },
): Promise<PutSyncResult | null> {
  const headers = await authHeader(getToken)
  if (!headers) return null
  try {
    const delivery = keepaliveIf(plaintext)
    const res = await fetch(`/api/sync/work?id=${encodeURIComponent(workId)}`, {
      method: 'PUT',
      headers: {
        ...headers,
        'content-type': 'application/json',
        'x-base-hash': opts.baseHash,
        ...versionHeader(opts.baseVersion),
        'x-updated-at': String(opts.updatedAt),
        'x-trashed-at': String(opts.trashedAt),
      },
      // 大きな作品は Blob で渡し、送信中の文字列の複製を避ける。
      body: delivery.keepalive ? plaintext : new Blob([plaintext], { type: 'application/json' }),
      ...delivery,
      ...timeoutSignal(TRANSFER_TIMEOUT_MS),
    })
    if (res.status === 409) {
      const body = (await res.json()) as { meta: RemoteWorkMeta }
      return { ok: false, conflict: body.meta }
    }
    if (res.status === 429) {
      return { ok: false, rateLimited: true }
    }
    if (!res.ok) return null
    const body = (await res.json()) as { docHash: string; syncedAt: number }
    return { ok: true, ...body }
  } catch {
    return null
  }
}

/** ゴミ箱状態の伝播（blob 不変）。古い patch はサーバが 409 で棄却する（LWW）。 */
export async function patchSyncWork(
  getToken: GetToken,
  workId: string,
  body: { baseVersion?: number; trashedAt: number; updatedAt: number },
): Promise<
  { ok: true } | { ok: false; conflict: RemoteWorkMeta } | { ok: false; rateLimited: true } | null
> {
  const headers = await authHeader(getToken)
  if (!headers) return null
  try {
    const payload = JSON.stringify(body)
    const res = await fetch(`/api/sync/work?id=${encodeURIComponent(workId)}`, {
      method: 'PATCH',
      headers: {
        ...headers,
        ...versionHeader(body.baseVersion),
        'content-type': 'application/json',
      },
      body: payload,
      ...keepaliveIf(payload),
      ...timeoutSignal(DEFAULT_TIMEOUT_MS),
    })
    if (res.status === 409) {
      const data = (await res.json()) as { meta: RemoteWorkMeta }
      return { ok: false, conflict: data.meta }
    }
    if (res.status === 429) {
      return { ok: false, rateLimited: true }
    }
    return res.ok ? { ok: true } : null
  } catch {
    return null
  }
}

/**
 * 執筆の記録（日別活動）の同期。ローカル全日分を送り、サーバが日付ごと max マージした
 * 全量を受け取る（加算的データ＝衝突なし・CAS 不要）。未ログイン/失敗は null。
 */
export async function postSyncActivity(
  getToken: GetToken,
  days: ActivityDay[],
): Promise<ActivityDay[] | null> {
  const headers = await authHeader(getToken)
  if (!headers) return null
  try {
    const payload = JSON.stringify({ days })
    const res = await fetch('/api/sync/activity', {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: payload,
      ...keepaliveIf(payload),
      ...timeoutSignal(DEFAULT_TIMEOUT_MS),
    })
    if (!res.ok) return null
    return ((await res.json()) as { days: ActivityDay[] }).days
  } catch {
    return null
  }
}

/** purge の伝播（トゥームストーン化・R2 blob 削除）。冪等。 */
export async function deleteSyncWork(
  getToken: GetToken,
  workId: string,
  at: number,
  version?: number,
): Promise<boolean> {
  const headers = await authHeader(getToken)
  if (!headers) return false
  try {
    const res = await fetch(
      `/api/sync/work?id=${encodeURIComponent(workId)}&at=${encodeURIComponent(String(at))}`,
      {
        method: 'DELETE',
        headers: { ...headers, ...versionHeader(version) },
        keepalive: true,
        ...timeoutSignal(DEFAULT_TIMEOUT_MS),
      },
    )
    return res.ok
  } catch {
    return false
  }
}

function versionHeader(version?: number): Record<string, string> {
  return version === undefined ? {} : { 'x-base-version': String(version) }
}
