import { useCallback, useSyncExternalStore } from 'react'

/** サイドバー幅の既定値・許容範囲（px）。既定 248px は index.css の --spacing-sidebar と揃える。 */
export const SIDEBAR_WIDTH_DEFAULT = 248
export const SIDEBAR_WIDTH_MIN = 180
export const SIDEBAR_WIDTH_MAX = 420
const SIDEBAR_WIDTH_KEY = 'ns-sidebar-width'

/** 右パネル（プロット・用語集・履歴など）幅の既定値・許容範囲（px）。既定 300px は従来の固定幅と揃える。 */
export const ASIDE_WIDTH_DEFAULT = 300
export const ASIDE_WIDTH_MIN = 240
export const ASIDE_WIDTH_MAX = 560
const ASIDE_WIDTH_KEY = 'ns-aside-width'

/** 本文とプレビューの幅比率（本文が占める割合）。既定は従来の 1.3 : 1（≒ 0.565）。 */
export const EDITOR_RATIO_DEFAULT = 1.3 / 2.3
export const EDITOR_RATIO_MIN = 0.25
export const EDITOR_RATIO_MAX = 0.78
const EDITOR_RATIO_KEY = 'ns-editor-ratio'

export function clampSidebarWidth(px: number, viewportWidth?: number): number {
  const maxByViewport =
    viewportWidth && viewportWidth > 0 ? Math.floor(viewportWidth * 0.4) : SIDEBAR_WIDTH_MAX
  const max = Math.max(SIDEBAR_WIDTH_MIN, Math.min(SIDEBAR_WIDTH_MAX, maxByViewport))
  if (!Number.isFinite(px)) return SIDEBAR_WIDTH_DEFAULT
  return Math.round(Math.min(max, Math.max(SIDEBAR_WIDTH_MIN, px)))
}

export function clampAsideWidth(px: number, viewportWidth?: number): number {
  const maxByViewport =
    viewportWidth && viewportWidth > 0 ? Math.floor(viewportWidth * 0.45) : ASIDE_WIDTH_MAX
  const max = Math.max(ASIDE_WIDTH_MIN, Math.min(ASIDE_WIDTH_MAX, maxByViewport))
  if (!Number.isFinite(px)) return ASIDE_WIDTH_DEFAULT
  return Math.round(Math.min(max, Math.max(ASIDE_WIDTH_MIN, px)))
}

export function clampEditorRatio(ratio: number): number {
  if (!Number.isFinite(ratio)) return EDITOR_RATIO_DEFAULT
  return Math.min(EDITOR_RATIO_MAX, Math.max(EDITOR_RATIO_MIN, Math.round(ratio * 1000) / 1000))
}

function readStoredNumber(key: string): number | null {
  try {
    if (typeof localStorage === 'undefined') return null
    const raw = localStorage.getItem(key)
    if (raw === null) return null
    const n = Number(raw)
    return Number.isFinite(n) ? n : null
  } catch {
    return null
  }
}

function writeStoredNumber(key: string, value: number): void {
  try {
    if (typeof localStorage === 'undefined') return
    localStorage.setItem(key, String(value))
  } catch {
    // プライベートブラウズ等で保存できない場合はメモリ値のみ維持する。
  }
}

function removeStored(key: string): void {
  try {
    if (typeof localStorage === 'undefined') return
    localStorage.removeItem(key)
  } catch {
    // no-op
  }
}

interface PaneSizeStore {
  sidebarWidth: number
  asideWidth: number
  editorRatio: number
}

function loadInitial(): PaneSizeStore {
  const storedSidebar = readStoredNumber(SIDEBAR_WIDTH_KEY)
  const storedAside = readStoredNumber(ASIDE_WIDTH_KEY)
  const storedRatio = readStoredNumber(EDITOR_RATIO_KEY)
  return {
    sidebarWidth: storedSidebar === null ? SIDEBAR_WIDTH_DEFAULT : clampSidebarWidth(storedSidebar),
    asideWidth: storedAside === null ? ASIDE_WIDTH_DEFAULT : clampAsideWidth(storedAside),
    editorRatio: storedRatio === null ? EDITOR_RATIO_DEFAULT : clampEditorRatio(storedRatio),
  }
}

let state: PaneSizeStore = loadInitial()
const listeners = new Set<() => void>()

function emit() {
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function getSnapshot(): PaneSizeStore {
  return state
}

/** テスト用：モジュール singleton を localStorage から再読込する。 */
export function resetPaneSizesForTest(): void {
  state = loadInitial()
  emit()
}

export function useSidebarWidth() {
  const { sidebarWidth } = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
  const setWidth = useCallback((px: number, viewportWidth?: number) => {
    const next = clampSidebarWidth(px, viewportWidth)
    if (next === state.sidebarWidth) return
    state = { ...state, sidebarWidth: next }
    writeStoredNumber(SIDEBAR_WIDTH_KEY, next)
    emit()
  }, [])
  const resetWidth = useCallback(() => {
    removeStored(SIDEBAR_WIDTH_KEY)
    if (state.sidebarWidth === SIDEBAR_WIDTH_DEFAULT) return
    state = { ...state, sidebarWidth: SIDEBAR_WIDTH_DEFAULT }
    emit()
  }, [])
  return { width: sidebarWidth, setWidth, resetWidth }
}

export function useAsideWidth() {
  const { asideWidth } = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
  const setWidth = useCallback((px: number, viewportWidth?: number) => {
    const next = clampAsideWidth(px, viewportWidth)
    if (next === state.asideWidth) return
    state = { ...state, asideWidth: next }
    writeStoredNumber(ASIDE_WIDTH_KEY, next)
    emit()
  }, [])
  const resetWidth = useCallback(() => {
    removeStored(ASIDE_WIDTH_KEY)
    if (state.asideWidth === ASIDE_WIDTH_DEFAULT) return
    state = { ...state, asideWidth: ASIDE_WIDTH_DEFAULT }
    emit()
  }, [])
  return { width: asideWidth, setWidth, resetWidth }
}

export function useEditorRatio() {
  const { editorRatio } = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
  const setRatio = useCallback((ratio: number) => {
    const next = clampEditorRatio(ratio)
    if (next === state.editorRatio) return
    state = { ...state, editorRatio: next }
    writeStoredNumber(EDITOR_RATIO_KEY, next)
    emit()
  }, [])
  const resetRatio = useCallback(() => {
    removeStored(EDITOR_RATIO_KEY)
    if (state.editorRatio === EDITOR_RATIO_DEFAULT) return
    state = { ...state, editorRatio: EDITOR_RATIO_DEFAULT }
    emit()
  }, [])
  return { ratio: editorRatio, setRatio, resetRatio }
}
