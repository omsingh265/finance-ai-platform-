import axios from 'axios'

// Shapes follow CONTRACTS.md §4 / §6. Fields the AI fills in later may be null.
export type InvoiceStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'PAID'
export type RiskLevel = 'LOW' | 'MEDIUM' | 'HIGH'
export type Severity = 'LOW' | 'MEDIUM' | 'HIGH'
export type PaymentStatus = 'PROCESSING' | 'COMPLETED' | 'FAILED'

export interface PageResponse<T> {
  content: T[]
  page: number
  size: number
  totalElements: number
  totalPages: number
  last: boolean
}

export interface RiskFlag {
  code: string
  severity: Severity | string
  message: string
}

export interface InvoiceItem {
  id?: number
  description: string
  quantity: number
  unitPrice: number
  lineTotal?: number
}

export interface Invoice {
  id: number
  invoiceNumber: string
  vendorId: number | null
  vendorName: string
  issueDate: string | null
  dueDate: string | null
  currency: string
  subtotal: number
  taxAmount: number
  totalAmount: number
  status: InvoiceStatus
  source: 'MANUAL' | 'UPLOAD' | string
  documentKey: string | null
  extractionConfidence: number | null
  riskScore: number | null
  riskLevel: RiskLevel | null
  aiSummary: string | null
  riskFlags: RiskFlag[] | null
  complianceOk: boolean | null
  complianceIssues: RiskFlag[] | null
  rejectionReason: string | null
  approvedBy: string | null
  approvedAt: string | null
  paidAt: string | null
  paymentId: number | null
  items: InvoiceItem[] | null
  createdBy: string
  createdAt: string
  updatedAt: string
}

export interface InvoiceStats {
  total: number
  pending: number
  approved: number
  rejected: number
  paid: number
  totalAmount: number
  paidAmount: number
  pendingAmount: number
  highRisk: number
  approvedStaleCount?: number
  riskCounts?: RiskCounts
}

export interface RiskCounts {
  LOW: number
  MEDIUM: number
  HIGH: number
  UNSCORED: number
}

/** One calendar month of invoices by issue date (REJECTED excluded). `month` is yyyy-MM. */
export interface InvoiceTrendPoint {
  month: string
  count: number
  totalAmount: number
  paidAmount: number
}

export interface Payment {
  id: number
  invoiceId: number
  invoiceNumber: string
  vendorName: string
  amount: number
  currency: string
  status: PaymentStatus
  reference: string
  failureReason: string | null
  processedBy: string | null
  createdAt: string
  completedAt: string | null
}

export interface PaymentStats {
  total: number
  completed: number
  failed: number
  totalPaid: number
}

export interface AuditLog {
  id: number
  eventId: string
  eventType: string
  entityType: string
  entityId: string
  actor: string
  topic: string
  payload: Record<string, unknown> | null
  occurredAt: string
  recordedAt: string
}

export interface AuditStats {
  total: number
  last24h: number
  byEventType: Record<string, number>
  byEntityType: Record<string, number>
}

export interface Notification {
  id: number
  channel: 'IN_APP' | 'EMAIL'
  recipient: string
  title: string
  message: string
  severity: 'INFO' | 'SUCCESS' | 'WARNING' | 'ERROR'
  entityType: string | null
  entityId: string | null
  read: boolean
  createdAt: string
}

export interface ChatResponse {
  reply: string
  session_id: string
  model: string
  agent: string
  agents_used: string[]
  tools_used: { tool: string; args?: unknown; ok: boolean }[]
  trace: { step: string | number; agent?: string; detail?: string }[]
  tokens_used: number | null
}

export interface Vendor {
  id: number
  name: string
  status?: string
}

/** Typed view of the error body our services return (Spring ProblemDetail or {message}). */
export interface ApiError { status?: number; detail?: string }

export function toApiError(err: unknown): ApiError {
  if (!axios.isAxiosError(err)) return {}
  const body: unknown = err.response?.data
  const rec = typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {}
  const pick = (v: unknown) => (typeof v === 'string' && v ? v : undefined)
  return { status: err.response?.status, detail: pick(rec.detail) ?? pick(rec.message) }
}

/** Extract the ProblemDetail `detail` (or a fallback) from an unknown thrown value. */
export function errorDetail(err: unknown, fallback: string): string {
  return toApiError(err).detail ?? fallback
}

export function errorStatus(err: unknown): number | undefined {
  return toApiError(err).status
}
