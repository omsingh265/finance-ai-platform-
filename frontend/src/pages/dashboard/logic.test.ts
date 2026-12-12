import { describe, expect, it } from 'vitest'
import { entityLink, eventLook, greeting, riskSegments, statusSlices, summarySentence, trendSeries } from './logic'
import type { InvoiceStats } from '../../lib/types'

const stats = (o: Partial<InvoiceStats> = {}): InvoiceStats => ({
  total: 20, pending: 13, approved: 1, rejected: 2, paid: 4, totalAmount: 1, paidAmount: 1, pendingAmount: 1, highRisk: 2, ...o,
})

describe('dashboard logic', () => {
  it('greets by time of day', () => {
    expect([2, 9, 12, 17, 18, 23].map(greeting)).toEqual(
      ['Good night', 'Good morning', 'Good afternoon', 'Good afternoon', 'Good evening', 'Good evening'])
  })

  it('turns trend points into chart series', () => {
    const s = trendSeries([
      { month: '2026-05', count: 0, totalAmount: 0, paidAmount: 0 },
      { month: '2026-06', count: 3, totalAmount: 120.5, paidAmount: 20 },
    ])
    expect(s.labels).toEqual(['May', 'Jun'])
    expect(s.counts).toEqual([0, 3])
    expect(s.invoiced).toEqual([0, 120.5])
    expect(s.paid).toEqual([0, 20])
    expect(s.hasData).toBe(true)
    expect(trendSeries([{ month: '2026-05', count: 0, totalAmount: 0, paidAmount: 0 }]).hasData).toBe(false)
    expect(trendSeries(undefined).labels).toEqual([])
  })

  it('writes the summary from real numbers', () => {
    expect(summarySentence(stats())).toBe('13 invoices await approval, 2 are high risk.')
    expect(summarySentence(stats({ pending: 1, highRisk: 1 }), 2)).toBe('1 invoice awaits approval, 1 is high risk, 2 payments have failed.')
    expect(summarySentence(stats({ pending: 0, highRisk: 0 }))).toBe('Nothing needs your attention right now.')
    expect(summarySentence(undefined)).toMatch(/Loading/)
  })

  it('builds risk segments and tolerates missing counts', () => {
    expect(riskSegments({ LOW: 5, MEDIUM: 3, HIGH: 1, UNSCORED: 2 }).map((s) => [s.label, s.value])).toEqual(
      [['Low', 5], ['Medium', 3], ['High', 1], ['Unscored', 2]])
    expect(riskSegments(undefined).every((s) => s.value === 0)).toBe(true)
    expect(statusSlices(stats()).map((s) => s.value)).toEqual([13, 1, 4, 2])
  })

  it('maps events to icons, tones and links', () => {
    expect(eventLook('payment.failed').tone).toBe('danger')
    expect(eventLook('something.else').tone).toBe('neutral')
    expect(entityLink('INVOICE', '7')).toBe('/invoices/7')
    expect(entityLink('PAYMENT', '1')).toBe('/payments')
  })
})
