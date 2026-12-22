/// <reference types="@cloudflare/workers-types" />
/**
 * `GET /board/<threadId>` — 通常スレッド・アンケート・常設の板（およびイベント）の共有ページ。
 *
 * 役割：
 * - X（Twitterbot）や Discord / LINE 等の OGP クローラーに、`og:title` / `og:description` /
 *   動的生成 PNG（`/og/board/<id>.png?v=...`）と `twitter:card="summary_large_image"` を返す。
 * - 人間がブラウザで開いた場合は、そのまま SPA の `/#/board/<id>` へ即座に遷移させる
 *   （クローラーは JS を実行しないため OGP 取得を邪魔せず、人間には余計なワンクリックを省く）。
 * - 削除・非表示のスレッドは 404 を返し、本文やメタデータを露出させない。
 */

import { boardOgImageUrl, boardShareUrl } from '../../src/core/board/og-card'
import { escapeHtml } from '../../src/core/board/render'
import { readPublicBoardOgTarget } from '../api/_lib/board-og-data'

const headers = {
  'content-type': 'text/html; charset=utf-8',
  'cache-control': 'no-store',
  'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff',
}

const styles =
  '<style>body{background:#f6f7f0;color:#24332a;font:1rem/1.7 system-ui,sans-serif;margin:0;padding:2rem 1rem}main{background:white;border:1px solid #dce4d8;border-radius:1rem;margin:3vh auto;max-width:40rem;padding:clamp(1rem,5vw,2.5rem)}h1{line-height:1.25;overflow-wrap:anywhere}p{overflow-wrap:anywhere}a{color:#24583d}nav{display:flex;gap:1rem;flex-wrap:wrap;margin-top:1.5rem}</style>'

export const onRequestGet: PagesFunction<{ DB: D1Database }> = async ({ params, env, request }) => {
  const raw = Array.isArray(params.threadId) ? params.threadId[0] : params.threadId
  const id = typeof raw === 'string' ? raw : ''
  const target = id ? await readPublicBoardOgTarget(env.DB, id, Date.now()) : null

  if (!target) {
    return new Response(
      `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>スレッドが見つかりません | コトノハ-leaf-</title>${styles}</head><body><main><h1>スレッドが見つかりません</h1><p>削除されたか、現在公開されていない可能性があります。</p><nav><a href="/#/board">掲示板へ戻る</a></nav></main></body></html>`,
      { status: 404, headers },
    )
  }

  const origin = new URL(request.url).origin
  const canonicalUrl = escapeHtml(boardShareUrl(target.id, origin, target.isEvent))
  const ogImage = escapeHtml(boardOgImageUrl(target.id, origin, target.version))
  const title = escapeHtml(target.title)
  const description = escapeHtml(target.description)
  const appPath = `/#/board/${encodeURIComponent(target.id)}`
  const appPathJson = JSON.stringify(appPath)

  const html = `<!doctype html><html lang="ja"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>${title} | コトノハ-leaf-</title><link rel="canonical" href="${canonicalUrl}">
    <meta property="og:type" content="website"><meta property="og:site_name" content="コトノハ-leaf-">
    <meta property="og:url" content="${canonicalUrl}"><meta property="og:title" content="${title}">
    <meta property="og:description" content="${description}">
    <meta property="og:image" content="${ogImage}">
    <meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">
    <meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="${title}">
    <meta name="twitter:description" content="${description}"><meta name="twitter:image" content="${ogImage}">
    ${styles}
    <script>window.location.replace(${appPathJson});</script>
    </head><body><main>
    <a href="/#/board">コトノハ-leaf- 掲示板</a><h1>${title}</h1>
    <p>${description}</p>
    <nav aria-label="掲示板"><a href="${escapeHtml(appPath)}">スレッドを開く</a></nav>
    </main></body></html>`
  return new Response(html, { headers })
}
