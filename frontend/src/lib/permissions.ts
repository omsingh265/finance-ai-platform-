import { useAuthStore } from '../store/authStore'

// Mirrors the server rules (CONTRACTS.md §4). UI hint only: the server stays the authority and still returns 403.
const RULES = {
  'vendor:write': ['ADMIN', 'FINANCE_MANAGER'],
  'invoice:decide': ['ADMIN', 'FINANCE_MANAGER', 'CFO'],
  'invoice:approve-large': ['ADMIN', 'CFO'],
  'payment:retry': ['ADMIN', 'CFO'],
  'audit:read': ['ADMIN', 'AUDITOR', 'CFO', 'FINANCE_MANAGER'],
} as const satisfies Record<string, readonly string[]>

export type Action = keyof typeof RULES

export function can(role: string | null | undefined, action: Action): boolean {
  return !!role && (RULES[action] as readonly string[]).includes(role)
}

export function useCan(action: Action): boolean {
  return can(useAuthStore((s) => s.user?.role), action)
}
