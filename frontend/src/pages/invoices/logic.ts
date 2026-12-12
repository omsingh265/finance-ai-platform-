import { Bot, CheckCircle2, CircleDot, FilePlus2, Landmark, ShieldAlert, XCircle, type LucideIcon } from 'lucide-react'
import { cleanParams } from '../../lib/format'
import type { Invoice, InvoiceStatus } from '../../lib/types'
import type { Tone } from '../../components/ui'

export const PAGE_SIZE = 20

export interface InvoiceFilters { status: string; riskLevel: string; search: string; page: number }

export function buildInvoiceQuery(f: InvoiceFilters) {
  return cleanParams({ status: f.status, riskLevel: f.riskLevel, search: f.search.trim(), page: f.page, size: PAGE_SIZE })
}

export function hasActiveFilters(f: Pick<InvoiceFilters, 'status' | 'riskLevel' | 'search'>): boolean {
  return !!(f.status || f.riskLevel || f.search.trim())
}

/** An invoice is overdue when it is still unpaid (pending or approved) and its due date is before today. */
export function isOverdue(inv: Pick<Invoice, 'status' | 'dueDate'>, now: Date = new Date()): boolean {
  if (!inv.dueDate || (inv.status !== 'PENDING' && inv.status !== 'APPROVED')) return false
  const due = new Date(`${inv.dueDate.slice(0, 10)}T00:00:00`)
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  return !Number.isNaN(due.getTime()) && due.getTime() < today.getTime()
}

export type StepState = 'done' | 'current' | 'upcoming' | 'rejected'
export interface Step { key: string; label: string; state: StepState; at: string | null }

export function deriveSteps(inv: Pick<Invoice, 'status' | 'createdAt' | 'approvedAt' | 'paidAt' | 'updatedAt'>): Step[] {
  const status: InvoiceStatus = inv.status
  const submitted: Step = { key: 'pending', label: 'Pending review', state: status === 'PENDING' ? 'current' : 'done', at: inv.createdAt }
  if (status === 'REJECTED') {
    return [submitted, { key: 'rejected', label: 'Rejected', state: 'rejected', at: inv.updatedAt }]
  }
  const approved: Step = {
    key: 'approved', label: 'Approved',
    state: status === 'PENDING' ? 'upcoming' : status === 'APPROVED' ? 'current' : 'done',
    at: inv.approvedAt,
  }
  const paid: Step = { key: 'paid', label: 'Paid', state: status === 'PAID' ? 'done' : 'upcoming', at: inv.paidAt }
  return [submitted, approved, paid]
}

export interface EventLook { icon: LucideIcon; tone: Tone }

export function eventLook(eventType: string): EventLook {
  const t = eventType.toLowerCase()
  if (t.includes('failed') || t.includes('reject')) return { icon: XCircle, tone: 'danger' }
  if (t.includes('payment') || t.includes('paid')) return { icon: Landmark, tone: 'success' }
  if (t.includes('approv')) return { icon: CheckCircle2, tone: 'info' }
  if (t.includes('analy') || t.includes('review')) return { icon: Bot, tone: 'brand' }
  if (t.includes('flag') || t.includes('risk')) return { icon: ShieldAlert, tone: 'warning' }
  if (t.includes('created') || t.includes('upload')) return { icon: FilePlus2, tone: 'neutral' }
  return { icon: CircleDot, tone: 'neutral' }
}
