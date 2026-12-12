import type { LucideIcon } from 'lucide-react'
import { AlertTriangle, Banknote, BrainCircuit, Building2, CircleCheck, FilePlus2, FileText, Pencil } from 'lucide-react'
import type { InvoiceStats, InvoiceTrendPoint, PaymentStats, RiskCounts } from '../../lib/types'
import type { Tone } from '../../components/ui'

export function greeting(hour: number): string {
  if (hour < 5) return 'Good night'
  if (hour < 12) return 'Good morning'
  if (hour < 18) return 'Good afternoon'
  return 'Good evening'
}

export function monthLabel(month: string): string {
  const [y, m] = month.split('-').map(Number)
  return new Date(y, m - 1, 1).toLocaleDateString('en-US', { month: 'short' })
}

export function trendSeries(points: InvoiceTrendPoint[] | undefined) {
  const pts = points ?? []
  return {
    labels: pts.map((p) => monthLabel(p.month)),
    counts: pts.map((p) => p.count),
    invoiced: pts.map((p) => Number(p.totalAmount)),
    paid: pts.map((p) => Number(p.paidAmount)),
    hasData: pts.some((p) => p.count > 0 || Number(p.totalAmount) > 0),
  }
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

export function summarySentence(stats: InvoiceStats | undefined, failedPayments = 0): string {
  if (!stats) return 'Loading your latest numbers…'
  const parts: string[] = []
  if (stats.pending > 0) {
    parts.push(`${plural(stats.pending, 'invoice awaits', 'invoices await')} approval`)
  }
  if (stats.highRisk > 0) parts.push(`${stats.highRisk} ${stats.highRisk === 1 ? 'is' : 'are'} high risk`)
  if (failedPayments > 0) parts.push(`${plural(failedPayments, 'payment has', 'payments have')} failed`)
  if (parts.length === 0) return 'Nothing needs your attention right now.'
  return parts.join(', ') + '.'
}

export function riskSegments(counts: RiskCounts | undefined) {
  return [
    { label: 'Low', value: counts?.LOW ?? 0, color: 'var(--chart-2)' },
    { label: 'Medium', value: counts?.MEDIUM ?? 0, color: 'var(--chart-3)' },
    { label: 'High', value: counts?.HIGH ?? 0, color: 'var(--chart-4)' },
    { label: 'Unscored', value: counts?.UNSCORED ?? 0, color: 'var(--chart-5)' },
  ]
}

export function statusSlices(stats: InvoiceStats | undefined) {
  return [
    { label: 'Pending', value: stats?.pending ?? 0, color: 'var(--chart-3)' },
    { label: 'Approved', value: stats?.approved ?? 0, color: 'var(--chart-1)' },
    { label: 'Paid', value: stats?.paid ?? 0, color: 'var(--chart-2)' },
    { label: 'Rejected', value: stats?.rejected ?? 0, color: 'var(--chart-4)' },
  ]
}

export function failedPayments(p: PaymentStats | undefined): number {
  return p?.failed ?? 0
}

export interface EventLook { icon: LucideIcon; tone: Tone }

const EVENT_LOOKS: Record<string, EventLook> = {
  'vendor.created': { icon: Building2, tone: 'brand' },
  'vendor.updated': { icon: Pencil, tone: 'neutral' },
  'invoice.created': { icon: FilePlus2, tone: 'brand' },
  'invoice.analyzed': { icon: BrainCircuit, tone: 'info' },
  'invoice.status_changed': { icon: CircleCheck, tone: 'success' },
  'payment.completed': { icon: Banknote, tone: 'success' },
  'payment.failed': { icon: AlertTriangle, tone: 'danger' },
}

export function eventLook(eventType: string): EventLook {
  return EVENT_LOOKS[eventType] ?? { icon: FileText, tone: 'neutral' }
}

export function eventTitle(eventType: string): string {
  const text = eventType.replace(/[._]/g, ' ')
  return text.charAt(0).toUpperCase() + text.slice(1)
}

export function entityLink(entityType: string, entityId: string): string {
  switch (entityType.toUpperCase()) {
    case 'INVOICE': return `/invoices/${entityId}`
    case 'VENDOR': return '/vendors'
    case 'PAYMENT': return '/payments'
    default: return '/audit'
  }
}
