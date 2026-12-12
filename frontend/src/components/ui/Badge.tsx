import type { ReactNode } from 'react'
import { cn } from '../../lib/utils'
import type { InvoiceStatus, PaymentStatus, RiskLevel } from '../../lib/types'
import { RISK_TONE, STATUS_TONE, type Tone } from './tones'

const TONES: Record<Tone, { box: string; dot: string }> = {
  neutral: { box: 'bg-muted text-muted-foreground', dot: 'bg-muted-foreground/60' },
  brand: { box: 'bg-info-soft text-brand', dot: 'bg-brand' },
  success: { box: 'bg-success-soft text-success', dot: 'bg-success' },
  warning: { box: 'bg-warning-soft text-warning', dot: 'bg-warning' },
  danger: { box: 'bg-danger-soft text-danger', dot: 'bg-danger' },
  info: { box: 'bg-info-soft text-info', dot: 'bg-info' },
}

export function Badge({ tone = 'neutral', dot = true, children, className }: { tone?: Tone; dot?: boolean; children: ReactNode; className?: string }) {
  const t = TONES[tone]
  return (
    <span className={cn('inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide', t.box, className)}>
      {dot && <span aria-hidden="true" className={cn('h-1.5 w-1.5 rounded-full', t.dot)} />}
      {children}
    </span>
  )
}

export function StatusBadge({ status }: { status: InvoiceStatus | PaymentStatus | string }) {
  return <Badge tone={STATUS_TONE[status] ?? 'neutral'}>{status}</Badge>
}

export function RiskBadge({ level, score }: { level: RiskLevel | string | null | undefined; score?: number | null }) {
  if (!level) return <span className="text-xs text-muted-foreground">pending…</span>
  return <Badge tone={RISK_TONE[level] ?? 'neutral'}>{level}{score != null ? ` · ${score}` : ''}</Badge>
}

export function SeverityBadge({ severity }: { severity: string }) {
  return <Badge tone={RISK_TONE[severity] ?? 'neutral'} dot={false}>{severity}</Badge>
}
