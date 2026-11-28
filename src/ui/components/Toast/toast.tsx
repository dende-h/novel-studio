import { X } from 'lucide-react'
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react'

/**
 * 最小トースト機構（依存追加なし・所有）。一時的な通知（例：別端末ログインによる強制サインアウト）を
 * 画面下に数秒だけ出す。`useToast().show(message)` で表示。プロバイダ未設定でも no-op で安全に呼べる。
 */

interface ToastAction {
  label: string
  onSelect: () => void
}

interface ToastItem {
  id: number
  message: string
  action?: ToastAction
}

interface ToastApi {
  show: (message: string, action?: ToastAction) => () => void
}

const AUTO_DISMISS_MS = 6000
const ACTION_DISMISS_MS = 12000

const ToastContext = createContext<ToastApi | null>(null)

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([])
  const nextId = useRef(0)
  const timers = useRef(new Map<number, ReturnType<typeof setTimeout>>())

  const dismiss = useCallback((id: number) => {
    const timer = timers.current.get(id)
    if (timer === undefined) return
    clearTimeout(timer)
    timers.current.delete(id)
    setItems((prev) => prev.filter((item) => item.id !== id))
  }, [])

  const show = useCallback(
    (message: string, action?: ToastAction) => {
      const id = nextId.current++
      setItems((prev) => [...prev, { id, message, action }])
      timers.current.set(
        id,
        setTimeout(() => dismiss(id), action ? ACTION_DISMISS_MS : AUTO_DISMISS_MS),
      )
      return () => dismiss(id)
    },
    [dismiss],
  )

  // アンマウント時に保留中のタイマーを破棄する（解放後 setState の警告を防ぐ）。
  useEffect(() => {
    const pending = timers.current
    return () => {
      for (const t of pending.values()) clearTimeout(t)
      pending.clear()
    }
  }, [])

  return (
    <ToastContext.Provider value={{ show }}>
      {children}
      <div
        className="pointer-events-none fixed inset-x-0 bottom-4 z-50 flex flex-col items-center gap-2 px-4"
        aria-live="polite"
      >
        {items.map((t) => (
          <div
            key={t.id}
            role="status"
            className="pointer-events-auto flex max-w-sm flex-wrap items-center justify-center gap-x-3 gap-y-1 rounded-full bg-on-surface px-5 py-2.5 text-center font-sans text-[13px] text-background shadow-lg"
          >
            <span>{t.message}</span>
            {t.action && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  className="rounded-full bg-background px-3 py-1 font-medium text-on-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-background"
                  onClick={() => {
                    dismiss(t.id)
                    t.action?.onSelect()
                  }}
                >
                  {t.action.label}
                </button>
                <button
                  type="button"
                  aria-label="通知を閉じる"
                  onClick={() => dismiss(t.id)}
                  className="grid size-6 place-items-center rounded-full hover:bg-background/20 focus-visible:outline-2 focus-visible:outline-background"
                >
                  <X className="size-4" aria-hidden />
                </button>
              </div>
            )}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  )
}

/** トースト API を読む。プロバイダ未設定（テスト・部分描画）でも no-op を返すので安全。 */
export function useToast(): ToastApi {
  return useContext(ToastContext) ?? NOOP_TOAST
}

const NOOP_TOAST: ToastApi = { show: () => () => {} }
