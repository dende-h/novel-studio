/// <reference types="@cloudflare/workers-types" />
/**
 * `GET /og/board/<threadId>.png` — 掲示板スレッド／アンケート／イベント／常設の板の
 * 動的 OGP 画像（1200×630 PNG）を返すエンドポイント。
 *
 * `/api/` 外に置く理由：`public/robots.txt` が `/api/` を `Disallow` しているため、
 * X（Twitterbot）等のクローラーにブロックされずに OGP 画像を取得させるため。
 */

import { eventShareOrigin } from '../../../src/core/board/events'
import { buildBoardOgSvg } from '../../../src/core/board/og-card'
import { readPublicBoardOgTarget } from '../../api/_lib/board-og-data'
import { type RenderOgOptions, renderBoardOgPng } from '../../api/_lib/board-og-render'

const PNG_CACHE_CONTROL = 'public, max-age=300, s-maxage=600, stale-while-revalidate=3600'

function stripPngSuffix(raw: string): string {
  return raw.endsWith('.png') ? raw.slice(0, -4) : raw
}

function defaultCache(): Cache | null {
  try {
    const storage = (globalThis as { caches?: CacheStorage & { default?: Cache } }).caches
    return storage?.default ?? null
  } catch {
    return null
  }
}

export async function handleBoardOgImageRequest(
  context: {
    params: { id?: string | string[] }
    env: { DB: D1Database }
    request: Request
  },
  renderOptions?: RenderOgOptions,
): Promise<Response> {
  const rawParam = Array.isArray(context.params.id) ? context.params.id[0] : context.params.id
  const threadId = typeof rawParam === 'string' ? stripPngSuffix(rawParam) : ''

  if (!threadId || threadId.length > 100) {
    return new Response('Not Found', {
      status: 404,
      headers: { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' },
    })
  }

  const cache = defaultCache()
  const cacheKey = new Request(context.request.url, { method: 'GET' })
  if (cache) {
    const cached = await cache.match(cacheKey).catch(() => undefined)
    if (cached) return cached
  }

  const target = await readPublicBoardOgTarget(context.env.DB, threadId, Date.now())
  if (!target) {
    return new Response('Not Found', {
      status: 404,
      headers: { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' },
    })
  }

  const built = buildBoardOgSvg(target.card)
  const png = await renderBoardOgPng(built, renderOptions)

  if (!png) {
    // 外部フォント障害等で生成できない場合も 500 にせず静的 OGP 画像へフォールバックする
    const fallback = `${eventShareOrigin(new URL(context.request.url).origin)}/lp/ogp.png`
    return Response.redirect(fallback, 302)
  }

  const response = new Response(png, {
    status: 200,
    headers: {
      'content-type': 'image/png',
      'cache-control': PNG_CACHE_CONTROL,
      'x-content-type-options': 'nosniff',
    },
  })

  if (cache) {
    await cache.put(cacheKey, response.clone()).catch(() => undefined)
  }

  return response
}

export const onRequestGet: PagesFunction<{ DB: D1Database }> = (context) =>
  handleBoardOgImageRequest(context)
