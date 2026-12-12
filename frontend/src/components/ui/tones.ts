export type Tone = 'neutral' | 'brand' | 'success' | 'warning' | 'danger' | 'info'

export const STATUS_TONE: Record<string, Tone> = {
  PENDING: 'warning', APPROVED: 'info', REJECTED: 'danger', PAID: 'success',
  PROCESSING: 'warning', COMPLETED: 'success', FAILED: 'danger',
}
export const RISK_TONE: Record<string, Tone> = { LOW: 'success', MEDIUM: 'warning', HIGH: 'danger' }
