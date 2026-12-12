import { Fragment, useState } from 'react'
import { Link } from 'react-router-dom'
import { keepPreviousData } from '@tanstack/react-query'
import { Activity, Building2, ChevronRight, CreditCard, FileText, Lock, ScrollText, Search, X, type LucideIcon } from 'lucide-react'
import api from '../lib/axios'
import { cleanParams, formatDateTime, timeAgo } from '../lib/format'
import { errorDetail, errorStatus, type AuditLog as AuditEntry, type AuditStats, type PageResponse } from '../lib/types'
import { useCan } from '../lib/permissions'
import { POLL, usePolledQuery } from '../lib/polling'
import { cn } from '../lib/utils'
import { Avatar, Button, EmptyState, ErrorNote, Input, PageShell, Pagination, Select, SkeletonRows, TableCard } from '../components/ui'

const SUBTITLE = 'Append-only record of every event on the Kafka bus'

const ENTITY_ICON: Record<string, LucideIcon> = { INVOICE: FileText, PAYMENT: CreditCard, VENDOR: Building2 }
const eventIcon = (eventType: string): LucideIcon => ENTITY_ICON[eventType.split('.')[0].toUpperCase()] ?? Activity

export default function AuditLog() {
  if (!useCan('audit:read')) {
    return (
      <PageShell title="Audit log" subtitle={SUBTITLE}>
        <div className="surface">
          <EmptyState icon={Lock} title="Access restricted" hint="The audit log is available to ADMIN, AUDITOR, CFO and FINANCE_MANAGER roles. Ask an administrator if you need access." />
        </div>
      </PageShell>
    )
  }
  return <AuditLogView />
}

function Chip({ children, tone = 'neutral' }: { children: React.ReactNode; tone?: 'neutral' | 'brand' }) {
  return (
    <span className={cn('rounded-full border px-3 py-1', tone === 'brand' ? 'border-transparent bg-info-soft text-brand' : 'bg-card text-muted-foreground')}>
      {children}
    </span>
  )
}

function AuditLogView() {
  const [page, setPage] = useState(0)
  const [entityType, setEntityType] = useState('')
  const [eventType, setEventType] = useState('')
  const [actor, setActor] = useState('')
  const [search, setSearch] = useState('')
  const [open, setOpen] = useState<number | null>(null)

  const stats = usePolledQuery<AuditStats>({
    queryKey: ['audit-stats'],
    queryFn: () => api.get('/audit/stats').then((r) => r.data),
    retry: false,
    pollMs: POLL.slow,
  })
  const params = cleanParams({ entityType, eventType, actor, search, page, size: 20 })
  const { data, isLoading, error } = usePolledQuery<PageResponse<AuditEntry>>({
    queryKey: ['audit', 'list', params],
    queryFn: () => api.get('/audit', { params }).then((r) => r.data),
    placeholderData: keepPreviousData,
    retry: false,
    pollMs: false,
  })
  const rows = data?.content ?? []
  const eventTypes = Object.keys(stats.data?.byEventType ?? {}).sort()
  const filtered = !!(entityType || eventType || actor || search)
  const reset = (fn: (v: string) => void) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => { fn(e.target.value); setPage(0) }
  const clear = () => { setEntityType(''); setEventType(''); setActor(''); setSearch(''); setPage(0) }

  return (
    <PageShell title="Audit log" subtitle={SUBTITLE}>
      {stats.data && (
        <div className="mb-5 flex flex-wrap gap-2 text-xs">
          <Chip><b className="num text-foreground">{stats.data.total}</b> total</Chip>
          <Chip><b className="num text-foreground">{stats.data.last24h}</b> last 24h</Chip>
          {Object.entries(stats.data.byEntityType ?? {}).map(([k, v]) => <Chip key={k} tone="brand">{k}: <b className="num">{v}</b></Chip>)}
          {Object.entries(stats.data.byEventType ?? {}).map(([k, v]) => <Chip key={k}><span className="font-mono">{k}</span>: <b className="num text-foreground">{v}</b></Chip>)}
        </div>
      )}

      <div className="surface mb-4 flex flex-wrap items-center gap-3 p-3">
        <div className="relative min-w-[200px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input aria-label="Search audit events" value={search} onChange={reset(setSearch)} placeholder="Search…" className="pl-9" />
        </div>
        <Select aria-label="Filter by entity" value={entityType} onChange={reset(setEntityType)} className="w-auto">
          <option value="">All entities</option>
          {['INVOICE', 'PAYMENT', 'VENDOR'].map((s) => <option key={s}>{s}</option>)}
        </Select>
        <Select aria-label="Filter by event" value={eventType} onChange={reset(setEventType)} className="w-auto max-w-[180px]">
          <option value="">All events</option>
          {eventTypes.map((s) => <option key={s}>{s}</option>)}
        </Select>
        <Input aria-label="Filter by actor" value={actor} onChange={reset(setActor)} placeholder="Actor…" className="w-40" />
        {filtered && <Button variant="ghost" size="sm" icon={X} onClick={clear}>Clear</Button>}
      </div>

      <TableCard>
        {errorStatus(error) === 403 ? <EmptyState icon={Lock} title="Access denied" hint="The audit log is limited to ADMIN, AUDITOR, CFO and FINANCE_MANAGER roles." />
          : error ? <div className="p-4"><ErrorNote>{errorDetail(error, 'Could not load audit log')}</ErrorNote></div>
          : !isLoading && rows.length === 0 ? <EmptyState icon={ScrollText} title="No audit events match" hint={filtered ? 'Try clearing a filter.' : undefined} />
          : (
            <table className="dt">
              <thead>
                <tr><th className="w-10"><span className="sr-only">Details</span></th><th>Event</th><th>Entity</th><th>Actor</th><th>When</th></tr>
              </thead>
              <tbody>
                {isLoading ? <SkeletonRows cols={5} /> : rows.map((e) => {
                  const expanded = open === e.id
                  const Icon = eventIcon(e.eventType)
                  const toggle = () => setOpen(expanded ? null : e.id)
                  return (
                    <Fragment key={e.id}>
                      <tr onClick={toggle} className="cursor-pointer">
                        <td>
                          <button
                            type="button"
                            aria-expanded={expanded}
                            aria-label={`${expanded ? 'Hide' : 'Show'} payload for ${e.eventType}`}
                            onClick={(ev) => { ev.stopPropagation(); toggle() }}
                            className="rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                          >
                            <ChevronRight className={cn('h-4 w-4 transition-transform', expanded && 'rotate-90')} aria-hidden="true" />
                          </button>
                        </td>
                        <td>
                          <span className="flex items-center gap-2.5">
                            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground"><Icon className="h-4 w-4" aria-hidden="true" /></span>
                            <span className="font-mono text-xs">{e.eventType}</span>
                          </span>
                        </td>
                        <td className="whitespace-nowrap">
                          {e.entityType}{' '}
                          {e.entityType === 'INVOICE'
                            ? <Link to={`/invoices/${e.entityId}`} onClick={(ev) => ev.stopPropagation()} className="link num">#{e.entityId}</Link>
                            : <span className="num text-muted-foreground">#{e.entityId}</span>}
                        </td>
                        <td>
                          <span className="flex items-center gap-2">
                            <Avatar name={e.actor} size="sm" />
                            <span className="text-muted-foreground">{e.actor}</span>
                          </span>
                        </td>
                        <td className="whitespace-nowrap text-muted-foreground">
                          <time dateTime={e.occurredAt} title={formatDateTime(e.occurredAt)}>{timeAgo(e.occurredAt)}</time>
                        </td>
                      </tr>
                      {expanded && (
                        <tr className="hover:!bg-transparent">
                          <td colSpan={5} className="bg-muted/40">
                            <p className="mb-2 text-xs text-muted-foreground">
                              <span className="font-mono">{e.eventId}</span> · occurred {formatDateTime(e.occurredAt)} · recorded {formatDateTime(e.recordedAt)}
                            </p>
                            <pre className="max-h-80 overflow-auto rounded-lg border bg-card p-3 font-mono text-xs leading-relaxed">{JSON.stringify(e.payload ?? {}, null, 2)}</pre>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  )
                })}
              </tbody>
            </table>
          )}
        {data && <Pagination page={data.page ?? page} totalPages={data.totalPages ?? 1} totalElements={data.totalElements} onPage={setPage} />}
      </TableCard>
    </PageShell>
  )
}
