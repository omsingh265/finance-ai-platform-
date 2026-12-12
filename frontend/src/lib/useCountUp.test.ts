import { afterEach, describe, expect, it, vi } from 'vitest'
import { renderHook, waitFor } from '@testing-library/react'
import { useCountUp } from './useCountUp'

afterEach(() => { vi.unstubAllGlobals() })

describe('useCountUp', () => {
  it('jumps straight to the target when the user prefers reduced motion', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }))
    const { result } = renderHook(() => useCountUp(1234))
    expect(result.current).toBe(1234)
  })

  it('animates up to the target otherwise', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: false }))
    const { result } = renderHook(() => useCountUp(500, 60))
    expect(result.current).toBe(0)
    await waitFor(() => expect(result.current).toBe(500))
  })

  it('returns null for missing or non-finite values so callers can show a placeholder', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }))
    expect(renderHook(() => useCountUp(undefined)).result.current).toBeNull()
    expect(renderHook(() => useCountUp(NaN)).result.current).toBeNull()
  })
})
