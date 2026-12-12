import { History } from 'lucide-react'
import api from '../../lib/axios'
import { useCan } from '../../lib/permissions'
import { POLL, usePolledQuery } from '../../lib/polling'
import { formatDateTime, timeAgo } from '../../lib/format'
import { errorStatus, type AuditLog, type PageResponse } from '../../lib/types'
import { cn } from '../../lib/utils'
import { Card, CardHeader, Skeleton } from '../../components/ui'
import { eventLook } from './logic'

const TONE_CHIP = {
  neutral: 'bg-muted text-muted-foreground', brand: 'bg-chart-1/15 text-brand', success: 'bg-success-soft text-success',
  warning: 'bg-warning-soft text-warning', danger: 'bg-danger-soft text-danger', info: 'bg-info-soft text-info',
} as const

export default function AuditTimeline({ invoiceId }: { invoiceId: number }) {
  const allowed = useCan('audit:read')
  const { data, isLoading, error } = usePolledQuery<PageResponse<AuditLog>>({
    enabled: allowed,
    queryKey: ['audit', 'invoice', invoiceId],
    queryFn: () => api.get('/audit', { params: { entityType: 'INVOICE', entityId: invoiceId, size: 50 } }).then((r) => r.data),
    retry: false,
    pollMs: POLL.normal,
  })
  const rows = data?.content ?? []
  return (
    <Card>
      <CardHeader title="Audit timeline" subtitle="Every event recorded for this invoice" icon={History} />
      {!allowed || errorStatus(error) === 403 ? (
        <p className="text-sm text-muted-foreground">Your role does not have access to the audit trail.</p>
      ) : isLoading ? (
        <div className="space-y-4">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-9 w-full" />)}</div>
      ) : error ? (
        <p className="text-sm text-muted-foreground">Audit trail is unavailable right now.</p>
      ) : rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">No audit events recorded yet.</p>
      ) : (
        <ol>
          {rows.map((e, i) => {
            const { icon: Icon, tone } = eventLook(e.eventType)
            return (
              <li key={e.id} className="relative flex gap-3 pb-5 last:pb-0">
                {i < rows.length - 1 && <span aria-hidden="true" className="absolute bottom-0 left-4 top-8 w-px -translate-x-1/2 bg-border" />}
                <span className={cn('relative z-[1] grid h-8 w-8 shrink-0 place-items-center rounded-full', TONE_CHIP[tone])}>
                  <Icon className="h-4 w-4" aria-hidden="true" />
                </span>
                <div className="min-w-0 pt-0.5">
                  <p className="truncate text-sm font-semibold text-foreground">{e.eventType}</p>
                  <p className="text-xs text-muted-foreground">
                    {e.actor} · <time dateTime={e.occurredAt} title={formatDateTime(e.occurredAt)}>{timeAgo(e.occurredAt)}</time>
                  </p>
                </div>
              </li>
            )
          })}
        </ol>
      )}
    </Card>
  )
}
