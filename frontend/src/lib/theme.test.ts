import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { applyTheme, NEXT_MODE, resolveDark, useThemeStore, useThemeSync } from './theme'

function mockSystemDark(dark: boolean) {
  const listeners = new Set<() => void>()
  const query = {
    matches: dark,
    addEventListener: (_: string, fn: () => void) => listeners.add(fn),
    removeEventListener: (_: string, fn: () => void) => listeners.delete(fn),
  }
  vi.stubGlobal('matchMedia', () => query)
  return { flip: () => { query.matches = !query.matches; listeners.forEach((fn) => fn()) } }
}

beforeEach(() => { document.documentElement.classList.remove('dark'); useThemeStore.setState({ mode: 'system' }); localStorage.clear() })
afterEach(() => { vi.unstubAllGlobals() })

describe('theme', () => {
  it('explicit modes win over the OS setting', () => {
    mockSystemDark(true)
    expect(resolveDark('light')).toBe(false)
    expect(resolveDark('dark')).toBe(true)
    expect(resolveDark('system')).toBe(true)
  })

  it('applyTheme toggles the dark class on <html>', () => {
    mockSystemDark(false)
    applyTheme('dark'); expect(document.documentElement.classList.contains('dark')).toBe(true)
    applyTheme('light'); expect(document.documentElement.classList.contains('dark')).toBe(false)
  })

  it('cycles system -> light -> dark -> system', () => {
    expect(NEXT_MODE.system).toBe('light')
    expect(NEXT_MODE.light).toBe('dark')
    expect(NEXT_MODE.dark).toBe('system')
  })

  it('persists under fap-theme in the shape index.html reads before first paint', () => {
    mockSystemDark(false)
    act(() => useThemeStore.getState().setMode('dark'))
    const stored = JSON.parse(localStorage.getItem('fap-theme') ?? '{}')
    expect(stored.state.mode).toBe('dark')
  })

  it('in system mode it follows OS changes live; in an explicit mode it ignores them', () => {
    const os = mockSystemDark(false)
    renderHook(() => useThemeSync())
    expect(document.documentElement.classList.contains('dark')).toBe(false)
    act(() => os.flip())
    expect(document.documentElement.classList.contains('dark')).toBe(true)
    act(() => useThemeStore.getState().setMode('light'))
    act(() => os.flip())
    expect(document.documentElement.classList.contains('dark')).toBe(false)
  })
})
