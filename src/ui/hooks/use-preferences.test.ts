import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { setReadingSize, setSidebarLayout, setTheme, usePreferences } from './use-preferences'

describe('usePreferences', () => {
  afterEach(() => {
    localStorage.clear()
    setTheme('system')
    setReadingSize('medium')
    setSidebarLayout('list')
  })

  it('既定のサイドバー表示は list（標準）', () => {
    const { result } = renderHook(() => usePreferences())
    expect(result.current.sidebarLayout).toBe('list')
  })

  it('setSidebarLayout で compact / tabs / list へ切り替えられ、localStorage にも保存される', () => {
    const { result } = renderHook(() => usePreferences())

    act(() => {
      result.current.setSidebarLayout('compact')
    })
    expect(result.current.sidebarLayout).toBe('compact')
    expect(localStorage.getItem('ns-sidebar-layout')).toBe('compact')

    act(() => {
      result.current.setSidebarLayout('tabs')
    })
    expect(result.current.sidebarLayout).toBe('tabs')
    expect(localStorage.getItem('ns-sidebar-layout')).toBe('tabs')
  })
})
