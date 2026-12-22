/// <reference types="@cloudflare/workers-types" />
/**
 * 掲示板 OGP SVG を `@resvg/resvg-wasm` で 1200×630 PNG へレンダリングする。
 *
 * Cloudflare Pages Functions（workerd）制約への対応：
 * - workerd は実行時の `WebAssembly.compile(bytes)` を禁止するため、`.wasm` を静的 import して
 *   コンパイル済み `WebAssembly.Module` として `initWasm` に渡す。
 * - 数 MB の日本語フォント本体を Worker バンドルへ同梱するとサイズ上限を圧迫するため、
 *   Google Fonts の `?text=...` サブセット API から必要な文字だけの TTF（約 20〜40KB）を
 *   オンデマンド取得し、Cloudflare の Cache API（`caches.default`）でキャッシュする。
 * - 外部フォント取得が失敗・タイムアウトした場合は `null` を返し、呼び出し側で
 *   静的 `/lp/ogp.png` にフォールバックする（500 で X のカードを壊さない）。
 */

import { initWasm, Resvg } from '@resvg/resvg-wasm'
// @ts-expect-error Cloudflare Pages Functions は .wasm を WebAssembly.Module として解決する
import resvgWasm from '@resvg/resvg-wasm/index_bg.wasm'
import type { BuiltOgSvg } from '../../../src/core/board/og-card'

const FONT_FETCH_TIMEOUT_MS = 4000
const FONT_CACHE_SECONDS = 60 * 60 * 24 * 7

let wasmReady: Promise<void> | null = null

/** テストから WASM 初期化を差し替えるための内部フック。 */
export function ensureResvgWasm(
  loader: () => Promise<WebAssembly.Module | ArrayBuffer | Uint8Array> = async () =>
    resvgWasm as WebAssembly.Module,
): Promise<void> {
  if (!wasmReady) {
    wasmReady = loader()
      .then((mod) => initWasm(mod))
      .catch((err) => {
        wasmReady = null
        throw err
      })
  }
  return wasmReady
}

function uniqueSortedChars(raw: string): string {
  return [...new Set([...raw])]
    .filter((ch) => ch.trim() !== '' || ch === ' ')
    .sort()
    .join('')
}

function defaultCache(): Cache | null {
  try {
    const storage = (globalThis as { caches?: CacheStorage & { default?: Cache } }).caches
    return storage?.default ?? null
  } catch {
    return null
  }
}

async function fetchWithTimeout(url: string, init?: RequestInit): Promise<Response> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), FONT_FETCH_TIMEOUT_MS)
  try {
    return await fetch(url, { ...init, signal: controller.signal })
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Google Fonts から指定ファミリー・ウェイト・文字集合のサブセット TTF を取得する。
 * Cloudflare Cache API が使える環境では URL キーで 7 日キャッシュする。
 */
async function fetchGoogleSubsetTtf(
  family: string,
  weight: 500 | 700,
  text: string,
): Promise<Uint8Array | null> {
  const subset = uniqueSortedChars(text)
  if (!subset) return null

  const cssUrl = `https://fonts.googleapis.com/css2?family=${encodeURIComponent(family)}:wght@${weight}&text=${encodeURIComponent(subset)}`
  const cacheKey = new Request(`${cssUrl}&_ogttf=1`)
  const cache = defaultCache()

  if (cache) {
    const hit = await cache.match(cacheKey).catch(() => undefined)
    if (hit) {
      return new Uint8Array(await hit.arrayBuffer())
    }
  }

  // 古めの UA で Google Fonts が format('truetype') の .ttf URL を返すようにする
  const cssRes = await fetchWithTimeout(cssUrl, {
    headers: { 'User-Agent': 'Mozilla/5.0' },
  })
  if (!cssRes.ok) return null
  const css = await cssRes.text()
  const match = css.match(/src:\s*url\(([^)]+)\)\s*format\(['"]truetype['"]\)/)
  const fontUrl = match?.[1]?.replace(/^['"]|['"]$/g, '')
  if (!fontUrl) return null

  const fontRes = await fetchWithTimeout(fontUrl)
  if (!fontRes.ok) return null
  const bytes = new Uint8Array(await fontRes.arrayBuffer())
  if (bytes.byteLength === 0) return null

  if (cache) {
    const toStore = new Response(bytes, {
      headers: {
        'content-type': 'font/ttf',
        'cache-control': `public, max-age=${FONT_CACHE_SECONDS}`,
      },
    })
    await cache.put(cacheKey, toStore).catch(() => undefined)
  }

  return bytes
}

export interface RenderOgOptions {
  /** テスト用：外部通信を避けてローカルフォントバッファを渡す場合に指定。 */
  fontBuffers?: Uint8Array[]
  /** テスト用：Node 環境で resvg.wasm の読み込み手段を差し替える。 */
  wasmLoader?: () => Promise<WebAssembly.Module | ArrayBuffer | Uint8Array>
}

/**
 * `BuiltOgSvg` を PNG バイト列に変換する。失敗時は `null`。
 */
export async function renderBoardOgPng(
  built: BuiltOgSvg,
  options?: RenderOgOptions,
): Promise<Uint8Array | null> {
  try {
    await ensureResvgWasm(options?.wasmLoader)

    let fontBuffers = options?.fontBuffers
    if (!fontBuffers) {
      const [serif700, sans500, sans700] = await Promise.all([
        fetchGoogleSubsetTtf('Shippori Mincho', 700, built.serifText),
        fetchGoogleSubsetTtf('Noto Sans JP', 500, built.sansText),
        fetchGoogleSubsetTtf('Noto Sans JP', 700, built.sansText),
      ])
      fontBuffers = [serif700, sans500, sans700].filter((b): b is Uint8Array => b !== null)
      // 最低 1 本も日本語フォントが取れなかった場合は文字化けを防ぐためフォールバックへ倒す
      if (fontBuffers.length === 0) return null
    }

    const resvg = new Resvg(built.svg, {
      font: {
        fontBuffers,
        defaultFontFamily: 'Noto Sans JP',
        serifFamily: 'Shippori Mincho',
        sansSerifFamily: 'Noto Sans JP',
      },
    })
    const rendered = resvg.render()
    try {
      return rendered.asPng()
    } finally {
      rendered.free()
      resvg.free()
    }
  } catch {
    return null
  }
}
