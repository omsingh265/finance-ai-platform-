import { Check, X } from 'lucide-react'
import { formatDateTime } from '../../lib/format'
import type { Invoice } from '../../lib/types'
import { cn } from '../../lib/utils'
import { deriveSteps, type StepState } from './logic'

const DOT: Record<StepState, string> = {
  done: 'bg-success text-white',
  current: 'bg-primary text-primary-foreground ring-4 ring-primary/20',
  upcoming: 'border-2 border-input bg-card text-muted-foreground',
  rejected: 'bg-danger text-white',
}
const STATE_LABEL: Record<StepState, string> = { done: 'completed', current: 'current step', upcoming: 'not reached', rejected: 'rejected' }

export default function Stepper({ inv }: { inv: Pick<Invoice, 'status' | 'createdAt' | 'approvedAt' | 'paidAt' | 'updatedAt'> }) {
  const steps = deriveSteps(inv)
  return (
    <ol aria-label="Invoice progress" className="flex">
      {steps.map((s, i) => (
        <li key={s.key} className="relative flex flex-1 flex-col items-center px-1 text-center" aria-current={s.state === 'current' ? 'step' : undefined}>
          {i > 0 && (
            <span aria-hidden="true" className={cn('absolute right-1/2 top-4 h-0.5 w-full -translate-y-1/2', s.state === 'upcoming' ? 'bg-border' : s.state === 'rejected' ? 'bg-danger' : 'bg-success')} />
          )}
          <span className={cn('relative z-[1] grid h-8 w-8 place-items-center rounded-full text-xs font-bold', DOT[s.state])}>
            {s.state === 'done' ? <Check className="h-4 w-4" aria-hidden="true" /> : s.state === 'rejected' ? <X className="h-4 w-4" aria-hidden="true" /> : i + 1}
          </span>
          <span className="mt-2 text-sm font-semibold text-foreground">{s.label}<span className="sr-only"> ({STATE_LABEL[s.state]})</span></span>
          <span className="num mt-0.5 min-h-[16px] text-xs text-muted-foreground">{s.at && s.state !== 'upcoming' ? formatDateTime(s.at) : ''}</span>
        </li>
      ))}
    </ol>
  )
}
