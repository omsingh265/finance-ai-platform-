import { describe, expect, it } from 'vitest'
import { renderHook } from '@testing-library/react'
import { can, useCan, type Action } from './permissions'
import { useAuthStore } from '../store/authStore'

const ROLES = ['EMPLOYEE', 'FINANCE_MANAGER', 'AUDITOR', 'CFO', 'ADMIN'] as const
const MATRIX: Record<Action, readonly string[]> = {
  'vendor:write': ['ADMIN', 'FINANCE_MANAGER'],
  'invoice:decide': ['ADMIN', 'FINANCE_MANAGER', 'CFO'],
  'invoice:approve-large': ['ADMIN', 'CFO'],
  'payment:retry': ['ADMIN', 'CFO'],
  'audit:read': ['ADMIN', 'AUDITOR', 'CFO', 'FINANCE_MANAGER'],
}

describe('can()', () => {
  for (const [action, allowed] of Object.entries(MATRIX) as [Action, readonly string[]][]) {
    for (const role of ROLES) {
      it(`${action} for ${role} -> ${allowed.includes(role)}`, () => {
        expect(can(role, action)).toBe(allowed.includes(role))
      })
    }
  }
  it('denies anonymous / unknown roles', () => {
    expect(can(null, 'vendor:write')).toBe(false)
    expect(can(undefined, 'audit:read')).toBe(false)
    expect(can('HACKER', 'payment:retry')).toBe(false)
  })
})

describe('useCan()', () => {
  it('reads the role from the auth store', () => {
    useAuthStore.setState({ user: { id: '1', email: 'x@y.z', role: 'AUDITOR' } })
    expect(renderHook(() => useCan('audit:read')).result.current).toBe(true)
    expect(renderHook(() => useCan('vendor:write')).result.current).toBe(false)
  })
})
