import '@fontsource-variable/inter'
import '@fontsource-variable/source-serif-4'
// 日本語の本文用ウェブフォント（端末差をなくすためバンドル）。
// 縦書き／長文でフォールバック・メトリクスが崩れるのを防ぎ、どの端末でも同じ字形にする。
// unicode-range の subset 分割により、実配信は描画に必要な subset だけが遅延ロードされる。
import '@fontsource-variable/noto-sans-jp'
import '@fontsource-variable/noto-serif-jp'
// 見出し・作品タイトル用のディスプレイ明朝（デザインシステム指定）。本文プレビューは
// グリフ網羅性の高い Noto Serif JP のままにし、見出しだけ Shippori の字形を使う。
import '@fontsource/shippori-mincho-b1/500.css'
import '@fontsource/shippori-mincho-b1/600.css'
import '@fontsource/shippori-mincho-b1/700.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { AuthProvider } from './auth/auth-provider'
import { ErrorBoundary } from './components/ErrorBoundary/error-boundary'
import { ToastProvider } from './components/Toast/toast'
import { Root } from './Root'
import { createDefaultStore } from './store/createDefaultStore'
import './index.css'

declare global {
  interface Window {
    /** index.html の起動前フォールバックへ「アプリが起動した」ことを伝える印。 */
    __nsBooted?: boolean
  }
}

const root = document.getElementById('root')
if (!root) throw new Error('#root not found')

/**
 * PWA の更新を「開きっぱなしのタブ」にも届ける。
 * 既定（自動注入の登録のみ）だと、①更新チェックはページ読込時しか走らず、
 * ②新 SW が有効化されても動作中のページは旧バンドルのまま＝**デプロイ後も一世代前の
 * コードで動き続け、リロード 2 回でようやく最新になる**（stg 検証で毎回踏んだ罠）。
 * ここでは 10 分ごと＋フォーカス時に更新を確認し、新 SW がコントロールを握ったら
 * 一度だけ自動で再読み込みする（原稿は自動保存済み＝IndexedDB にあるので安全）。
 * controllerchange は初回インストール時にも発火するため、既にコントローラが居た
 * とき（＝真の更新）だけ再読み込みする。
 */
const SW_UPDATE_INTERVAL_MS = 10 * 60_000
/** SW 更新による自動再読み込みは 1 セッション 1 回まで（暴走した場合の歯止め）。 */
const SW_RELOAD_KEY = 'ns-sw-reloaded'
if ('serviceWorker' in navigator) {
  // 公開の記法変換ページからは執筆アプリのSWを登録しない。
  if (import.meta.env.PROD) void navigator.serviceWorker.register('/sw.js').catch(() => {})

  const hadController = navigator.serviceWorker.controller !== null
  let reloaded = false
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || reloaded) return
    // タブ単位で 1 回に制限する。何かの拍子に controllerchange が繰り返し起きると、
    // 再読み込み→再登録→再び controllerchange…と無限に回り、白い画面から復帰できなくなる。
    try {
      if (sessionStorage.getItem(SW_RELOAD_KEY)) return
      sessionStorage.setItem(SW_RELOAD_KEY, '1')
    } catch {}
    reloaded = true
    window.location.reload()
  })
  // ready を待って更新ループを登録する。
  //（virtual:pwa-register は workbox-window 依存を増やすため使わない）。
  void navigator.serviceWorker.ready.then((registration) => {
    const check = () => void registration.update().catch(() => {})
    setInterval(check, SW_UPDATE_INTERVAL_MS)
    window.addEventListener('focus', check)
  })
}

// クラウドは自動同期ではなく明示バックアップ/復元モデル（Root の CloudBackupDialog）。
// ストアはローカル正本のみで、保存通知（同期トリガ）は持たない。
const store = createDefaultStore()

/**
 * 起動時に何かが落ちても白い画面で終わらせないための最後の砦。
 * 原稿は端末（IndexedDB）にあるので、まず「消えていない」ことを伝えて再読み込みへ導く。
 */
function StartupFailure({ retry }: { retry: () => void }) {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-5 bg-background px-6 text-center font-sans text-on-surface">
      <p className="text-base">画面を読み込めませんでした。</p>
      <p className="text-on-surface-variant text-sm">
        通信が途切れた可能性があります。書いた原稿はこの端末に保存されているので、
        もう一度読み込めばそのまま続けられます。
      </p>
      <div className="flex gap-3">
        <button
          type="button"
          onClick={retry}
          className="rounded-full border border-outline-variant/60 px-5 py-2.5 text-sm"
        >
          もう一度試す
        </button>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="rounded-full bg-primary px-5 py-2.5 text-on-primary text-sm"
        >
          再読み込み
        </button>
      </div>
    </div>
  )
}

// ここまで来た＝アプリの JS が届いた。index.html の「起動前の受け」を止める。
// この印を立てないと、起動後に遅れて失敗した動的チャンク（Clerk のチャンクなど）まで
// index.html 側が「起動失敗」と拾い、下でリトライ記録を消しているせいで
// 1 回だけのはずの自動再読み込みが無限に繰り返される。
window.__nsBooted = true
// 記録も落とす（次に取り損ねた時、また一度だけ取り直せるように）。
try {
  sessionStorage.removeItem('ns-boot-retry')
} catch {}

createRoot(root).render(
  <StrictMode>
    <ErrorBoundary fallback={(retry) => <StartupFailure retry={retry} />}>
      <AuthProvider>
        <ToastProvider>
          <Root store={store} />
        </ToastProvider>
      </AuthProvider>
    </ErrorBoundary>
  </StrictMode>,
)

// STG の明示したタブ限定。時刻と所要時間だけをブラウザ内で短時間照合する。
if (
  location.hostname === 'stg.novel-studio-b2m.pages.dev' &&
  new URLSearchParams(location.search).get('frameProbe') === '1'
) {
  const recent = new Map<number, number>()
  const frames: number[] = []
  let total = 0
  let last = 0
  const log = (label: string, ...v: number[]) =>
    console.info('frame-probe', label, ...v.map(Math.round))
  function tick() {
    const now = performance.now()
    if (now - last > 2000) return
    frames.push(now)
    if (frames.length > 180) frames.shift()
    requestAnimationFrame(tick)
  }
  document.addEventListener(
    'keydown',
    (e) => {
      if (!(e.target instanceof HTMLTextAreaElement) || !e.key.startsWith('Arrow')) return
      const now = performance.now()
      if (!last || now - last > 2000) requestAnimationFrame(tick)
      const gap = now - last
      last = now
      recent.set(e.timeStamp, ++total)
      if (recent.size > 256) recent.delete(recent.keys().next().value ?? -1)
      if (gap > 38) log('n/gap/queue', total, gap, now - e.timeStamp)
      if (total % 480 === 0) log('keys', total)
    },
    true,
  )
  for (const type of ['event', 'longtask', 'long-animation-frame']) {
    if (!PerformanceObserver.supportedEntryTypes.includes(type)) continue
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        if (!total || entry.startTime + entry.duration < last - 2000) continue
        if (type !== 'event') {
          log(type, total, entry.startTime - last, entry.duration)
          continue
        }
        if (entry.name !== 'keydown' && entry.name !== 'keyup') continue
        const e = entry as PerformanceEventTiming & {
          presentationTime?: number
          renderStart?: number
        }
        const start = e.startTime
        const frame = frames.find((t) => t >= e.processingEnd)
        const visible = e.presentationTime || start + e.duration
        const i =
          recent.get(start) ??
          Array.from(recent)
            .reverse()
            .find(([t]) => t <= start)?.[1] ??
          0
        log(
          entry.name + '/n/duration/queue/handler/afterHandler/raf/render/present',
          i,
          e.duration,
          e.processingStart - start,
          e.processingEnd - e.processingStart,
          visible - e.processingEnd,
          frame ? frame - start : -1,
          e.renderStart ? e.renderStart - start : -1,
          e.presentationTime ? e.presentationTime - start : -1,
        )
      }
    }).observe({ type, durationThreshold: 32 } as PerformanceObserverInit)
  }
  log('ready')
}
