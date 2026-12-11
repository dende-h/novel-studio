import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  ASIDE_WIDTH_DEFAULT,
  ASIDE_WIDTH_MAX,
  ASIDE_WIDTH_MIN,
  clampAsideWidth,
  clampEditorRatio,
  clampSidebarWidth,
  EDITOR_RATIO_DEFAULT,
  EDITOR_RATIO_MAX,
  EDITOR_RATIO_MIN,
  resetPaneSizesForTest,
  SIDEBAR_WIDTH_DEFAULT,
  SIDEBAR_WIDTH_MAX,
  SIDEBAR_WIDTH_MIN,
  useAsideWidth,
  useEditorRatio,
  useSidebarWidth,
} from './use-pane-sizes'

beforeEach(() => {
  localStorage.clear()
  resetPaneSizesForTest()
})

describe('use-pane-sizes', () => {
  it('サイドバー幅を最小・最大および画面幅の40%以内に収める', () => {
    expect(clampSidebarWidth(100)).toBe(SIDEBAR_WIDTH_MIN)
    expect(clampSidebarWidth(600)).toBe(SIDEBAR_WIDTH_MAX)
    expect(clampSidebarWidth(400, 800)).toBe(320)
    expect(clampSidebarWidth(Number.NaN)).toBe(SIDEBAR_WIDTH_DEFAULT)
  })

  it('右パネル幅を最小・最大および画面幅の45%以内に収める', () => {
    expect(clampAsideWidth(100)).toBe(ASIDE_WIDTH_MIN)
    expect(clampAsideWidth(800)).toBe(ASIDE_WIDTH_MAX)
    expect(clampAsideWidth(500, 1000)).toBe(450)
    expect(clampAsideWidth(Number.NaN)).toBe(ASIDE_WIDTH_DEFAULT)
  })

  it('本文比率を許容範囲に収める', () => {
    expect(clampEditorRatio(0.1)).toBe(EDITOR_RATIO_MIN)
    expect(clampEditorRatio(0.95)).toBe(EDITOR_RATIO_MAX)
    expect(clampEditorRatio(0.6234)).toBe(0.623)
    expect(clampEditorRatio(Number.NaN)).toBe(EDITOR_RATIO_DEFAULT)
  })

  it('サイドバー幅の変更を保存し、リセットで初期値へ戻す', () => {
    const { result } = renderHook(() => useSidebarWidth())
    expect(result.current.width).toBe(SIDEBAR_WIDTH_DEFAULT)

    act(() => result.current.setWidth(320))
    expect(result.current.width).toBe(320)
    expect(localStorage.getItem('ns-sidebar-width')).toBe('320')

    act(() => result.current.resetWidth())
    expect(result.current.width).toBe(SIDEBAR_WIDTH_DEFAULT)
    expect(localStorage.getItem('ns-sidebar-width')).toBeNull()
  })

  it('右パネル幅の変更を保存し、リセットで初期値へ戻す', () => {
    const { result } = renderHook(() => useAsideWidth())
    expect(result.current.width).toBe(ASIDE_WIDTH_DEFAULT)

    act(() => result.current.setWidth(420))
    expect(result.current.width).toBe(420)
    expect(localStorage.getItem('ns-aside-width')).toBe('420')

    act(() => result.current.resetWidth())
    expect(result.current.width).toBe(ASIDE_WIDTH_DEFAULT)
    expect(localStorage.getItem('ns-aside-width')).toBeNull()
  })

  it('本文比率の変更を保存し、リセットで初期値へ戻す', () => {
    const { result } = renderHook(() => useEditorRatio())
    expect(result.current.ratio).toBeCloseTo(EDITOR_RATIO_DEFAULT, 4)

    act(() => result.current.setRatio(0.68))
    expect(result.current.ratio).toBe(0.68)
    expect(localStorage.getItem('ns-editor-ratio')).toBe('0.68')

    act(() => result.current.resetRatio())
    expect(result.current.ratio).toBeCloseTo(EDITOR_RATIO_DEFAULT, 4)
    expect(localStorage.getItem('ns-editor-ratio')).toBeNull()
  })
})
