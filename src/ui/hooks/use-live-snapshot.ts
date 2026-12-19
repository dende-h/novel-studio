import { useEffect, useRef } from 'react'
import type { BackupService } from '@/ui/backup/backup-service'
import type { EditorStore } from '@/ui/store/editorStore'
import { subscribeSyncTouch } from '@/ui/sync/sync-touch'

/** 編集が止まってからライブスナップショットへ送るまでの猶予（過剰アップロードを抑える）。 */
const DEBOUNCE_MS = 4000
/** 打鍵継続中に全量バックアップ送信を先送りする上限。 */
const MAX_TYPING_DEFER_MS = 30_000

/**
 * MCP を接続済みの会員に限り、編集をデバウンスしてライブスナップショットへ片方向 push する。
 * AI が「最新の作品」を読めるようにするための上書き保存（版は作らない・PUT /api/backup）。
 * タブが隠れる/離脱する直前と、無効化・アンマウント時に未送信分を flush して取りこぼしを防ぐ。
 *
 * 契機は store の変化に加えて sync-touch（構造・プロット・ネタ帳の編集）も拾う。これが無いと
 * プロットだけを直した状態が AI に届かず、AI が古いプロットを前提に書き、その取り込みで
 * こちらの編集が押し戻される（同期が D1 から取り戻すが、退避が無用に増える）。
 * 送信に失敗したら dirty を戻して次の契機で送り直す（黙って古いままにしない）。
 *
 * enabled=false（未接続 or 非会員）では一切 push しない＝オプトインした人のデータだけが上がる。
 */
export function useLiveSnapshot(
  store: EditorStore,
  service: BackupService | null,
  enabled: boolean,
  /**
   * 未取り込みの AI 編集があってサーバに push を拒否されたときの通知。
   * AI の成果を守るためにサーバが弾いた状態なので、取り込みを促す合図として使う。
   */
  onAiEditPending?: () => void,
): void {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const dirty = useRef(false)
  const dirtySince = useRef<number | null>(null)
  const sending = useRef(false)
  // 通知コールバックは毎レンダーで新しくなり得るので ref 経由（effect を貼り直さない）。
  const onAiEditPendingRef = useRef(onAiEditPending)
  onAiEditPendingRef.current = onAiEditPending

  useEffect(() => {
    if (!service || !enabled) return

    let active = true
    let rerunNeeded = false
    const isActivelyTyping = () =>
      typeof store.getSnapshot === 'function' && Boolean(store.getSnapshot().dirty)
    const remainingDeferMs = () =>
      dirtySince.current === null
        ? MAX_TYPING_DEFER_MS
        : MAX_TYPING_DEFER_MS - (Date.now() - dirtySince.current)

    const clear = () => {
      if (timer.current) {
        clearTimeout(timer.current)
        timer.current = null
      }
    }
    const flush = (force = false) => {
      if (!dirty.current) return
      clear()
      if (!force && isActivelyTyping()) {
        const cap = remainingDeferMs()
        if (cap > 0) {
          timer.current = setTimeout(() => flush(false), Math.min(DEBOUNCE_MS, cap))
          return
        }
      }
      if (sending.current) {
        rerunNeeded = true
        return
      }
      dirty.current = false
      dirtySince.current = null
      rerunNeeded = false
      sending.current = true
      void service
        .pushLive()
        .then((res) => {
          if (res === 'ai_edit_pending') onAiEditPendingRef.current?.()
          // オフライン等の失敗は dirty へ戻す（次の編集・離脱時に送り直す）。
          // 落としたままだと AI がいつまでも古い内容を読み、取り込みで押し戻される。
          if (res === 'failed') dirty.current = true
        })
        .finally(() => {
          sending.current = false
          if (active && rerunNeeded && dirty.current && !timer.current) {
            rerunNeeded = false
            timer.current = setTimeout(() => flush(false), DEBOUNCE_MS)
          }
        })
    }
    const schedule = () => {
      dirty.current = true
      dirtySince.current ??= Date.now()
      clear()
      timer.current = setTimeout(() => flush(false), DEBOUNCE_MS)
    }
    // 全作品の収集・JSON 化は重いため、執筆再開中は送信タイマーを後ろへ逃がす。
    const deferIfTyping = () => {
      if (!dirty.current || !isActivelyTyping()) return
      const cap = remainingDeferMs()
      if (cap <= 0) return
      clear()
      timer.current = setTimeout(() => flush(false), Math.min(DEBOUNCE_MS, cap))
    }
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flush(true)
    }
    const onPageHide = () => flush(true)

    const unsub = store.subscribePersist
      ? store.subscribePersist(schedule)
      : store.subscribe(schedule)
    const unsubTyping = store.subscribePersist ? store.subscribe(deferIfTyping) : () => {}
    // 構造・プロット・ネタ帳の編集は store を通らないので専用シグナルでも拾う。
    const unsubTouch = subscribeSyncTouch(schedule)
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('pagehide', onPageHide)

    return () => {
      active = false
      unsub()
      unsubTyping()
      unsubTouch()
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('pagehide', onPageHide)
      flush(true) // 無効化/アンマウント時にも未送信分を送る
      clear()
    }
  }, [store, service, enabled])
}
