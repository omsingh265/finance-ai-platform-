import { describe, expect, it } from 'vitest'
import { buildInvoiceQuery, deriveSteps, eventLook, hasActiveFilters, isOverdue } from './logic'

const NOW = new Date(2026, 5, 15, 12, 0, 0)
const base = { createdAt: '2026-06-01T10:00:00Z', approvedAt: null, paidAt: null, updatedAt: '2026-06-02T10:00:00Z' }

describe('isOverdue', () => {
  it('is true for unpaid invoices past due, not on the due day', () => {
    expect(isOverdue({ status: 'PENDING', dueDate: '2026-06-14' }, NOW)).toBe(true)
    expect(isOverdue({ status: 'APPROVED', dueDate: '2026-01-01' }, NOW)).toBe(true)
    expect(isOverdue({ status: 'PENDING', dueDate: '2026-06-15' }, NOW)).toBe(false)
    expect(isOverdue({ status: 'PENDING', dueDate: '2026-07-01' }, NOW)).toBe(false)
  })
  it('ignores paid, rejected and undated invoices', () => {
    expect(isOverdue({ status: 'PAID', dueDate: '2026-01-01' }, NOW)).toBe(false)
    expect(isOverdue({ status: 'REJECTED', dueDate: '2026-01-01' }, NOW)).toBe(false)
    expect(isOverdue({ status: 'PENDING', dueDate: null }, NOW)).toBe(false)
  })
})

describe('deriveSteps', () => {
  const states = (s: ReturnType<typeof deriveSteps>) => s.map((x) => `${x.key}:${x.state}`)
  it('pending', () => expect(states(deriveSteps({ ...base, status: 'PENDING' }))).toEqual(['pending:current', 'approved:upcoming', 'paid:upcoming']))
  it('approved carries the approval time', () => {
    const s = deriveSteps({ ...base, status: 'APPROVED', approvedAt: '2026-06-03T00:00:00Z' })
    expect(states(s)).toEqual(['pending:done', 'approved:current', 'paid:upcoming'])
    expect(s[1].at).toBe('2026-06-03T00:00:00Z')
  })
  it('paid completes the flow', () => {
    const s = deriveSteps({ ...base, status: 'PAID', approvedAt: 'a', paidAt: 'p' })
    expect(states(s)).toEqual(['pending:done', 'approved:done', 'paid:done'])
    expect(s[2].at).toBe('p')
  })
  it('rejected is a two-step variant', () => expect(states(deriveSteps({ ...base, status: 'REJECTED' }))).toEqual(['pending:done', 'rejected:rejected']))
})

describe('filters', () => {
  it('maps filters to clean query params', () => {
    expect(buildInvoiceQuery({ status: '', riskLevel: '', search: '  ', page: 0 })).toEqual({ page: 0, size: 20 })
    expect(buildInvoiceQuery({ status: 'PAID', riskLevel: 'HIGH', search: ' acme ', page: 2 })).toEqual({ status: 'PAID', riskLevel: 'HIGH', search: 'acme', page: 2, size: 20 })
  })
  it('detects active filters', () => {
    expect(hasActiveFilters({ status: '', riskLevel: '', search: ' ' })).toBe(false)
    expect(hasActiveFilters({ status: '', riskLevel: 'LOW', search: '' })).toBe(true)
  })
})

describe('eventLook', () => {
  it('maps event types to tones', () => {
    expect(eventLook('payment.failed').tone).toBe('danger')
    expect(eventLook('payment.completed').tone).toBe('success')
    expect(eventLook('invoice.analyzed').tone).toBe('brand')
    expect(eventLook('invoice.created').tone).toBe('neutral')
    expect(eventLook('something.else').tone).toBe('neutral')
  })
})
