import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { AlertCircle, AlertTriangle, BellOff, CheckCheck, CheckCircle2, Info, Mail, type LucideIcon } from 'lucide-react'
import api from '../lib/axios'
import { formatDateTime, timeAgo } from '../lib/format'
import { errorDetail, type Notification, type PageResponse } from '../lib/types'
import { POLL, usePolledQuery } from '../lib/polling'
import { cn } from '../lib/utils'
import { Badge, Button, EmptyState, ErrorNote, PageShell, Pagination, Segmented, Skeleton, type Tone } from '../components/ui'

const SEVERITY: Record<string, { icon: LucideIcon; tone: Tone; chip: string; label: string }> = {
  INFO: { icon: Info, tone: 'info', chip: 'bg-info-soft text-info', label: 'Info' },
  SUCCESS: { icon: CheckCircle2, tone: 'success', chip: 'bg-success-soft text-success', label: 'Success' },
  WARNING: { icon: AlertTriangle, tone: 'warning', chip: 'bg-warning-soft text-warning', label: 'Warning' },
  ERROR: { icon: AlertCircle, tone: 'danger', chip: 'bg-danger-soft text-danger', label: 'Error' },
}

function dayLabel(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return 'Earlier'
  const startOf = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime()
  const diff = Math.round((startOf(new Date()) - startOf(d)) / 86_400_000)
  if (diff === 0) return 'Today'
  if (diff === 1) return 'Yesterday'
  return d.toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric', year: 'numeric' })
}

function groupByDay(items: Notification[]): [string, Notification[]][] {
  const groups = new Map<string, Notification[]>()
  for (const n of items) {
    const key = dayLabel(n.createdAt)
    groups.set(key, [...(groups.get(key) ?? []), n])
  }
  return [...groups]
}

export default function Notifications() {
  const qc = useQueryClient()
  const [page, setPage] = useState(0)
  const [unreadOnly, setUnreadOnly] = useState(false)

  const { data, isLoading, error } = usePolledQuery<PageResponse<Notification>>({
    queryKey: ['notifications', 'list', unreadOnly, page],
    queryFn: () => api.get('/notifications', { params: { unreadOnly, page, size: 20 } }).then((r) => r.data),
    pollMs: POLL.normal,
  })
  const refresh = () => qc.invalidateQueries({ queryKey: ['notifications'] })
  const markRead = useMutation({ mutationFn: (id: number) => api.post(`/notifications/${id}/read`), onSuccess: refresh })
  const markAll = useMutation({ mutationFn: () => api.post('/notifications/read-all'), onSuccess: refresh })
  const rows = data?.content ?? []

  return (
    <PageShell
      title="Notifications"
      subtitle="In-app and email alerts from the platform"
      actions={
        <>
          <Segmented
            label="Show notifications"
            value={unreadOnly ? 'unread' : 'all'}
            onChange={(v) => { setUnreadOnly(v === 'unread'); setPage(0) }}
            options={[{ value: 'all', label: 'All' }, { value: 'unread', label: 'Unread only' }]}
          />
          <Button icon={CheckCheck} onClick={() => markAll.mutate()} loading={markAll.isPending}>Mark all read</Button>
        </>
      }
    >
      <div className="surface overflow-hidden">
        {isLoading ? (
          <ul aria-hidden="true" className="divide-y">
            {Array.from({ length: 5 }, (_, i) => (
              <li key={i} className="flex gap-3 px-5 py-4">
                <Skeleton className="h-9 w-9 rounded-full" />
                <div className="flex-1 space-y-2"><Skeleton className="h-4 w-2/5" /><Skeleton className="h-3 w-4/5" /></div>
              </li>
            ))}
          </ul>
        ) : error ? <div className="p-4"><ErrorNote>{errorDetail(error, 'Could not load notifications')}</ErrorNote></div>
          : rows.length === 0 ? <EmptyState icon={BellOff} title="No notifications" hint={unreadOnly ? 'You are all caught up.' : 'Alerts about invoices and payments will show up here.'} />
          : groupByDay(rows).map(([day, items]) => (
            <section key={day} aria-label={day}>
              <h2 className="border-b bg-muted/60 px-5 py-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{day}</h2>
              <ul className="divide-y">
                {items.map((n) => {
                  const sev = SEVERITY[n.severity] ?? SEVERITY.INFO
                  const Icon = sev.icon
                  const link = n.entityType === 'INVOICE' && n.entityId ? `/invoices/${n.entityId}` : null
                  return (
                    <li key={n.id} className={cn('flex gap-3 px-5 py-4 transition-colors', !n.read && 'bg-info-soft/50')}>
                      <span className={cn('grid h-9 w-9 shrink-0 place-items-center rounded-full', sev.chip)}>
                        <Icon className="h-[18px] w-[18px]" aria-hidden="true" />
                        <span className="sr-only">{n.severity}</span>
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
                          <span className={n.read ? 'text-foreground' : 'font-semibold text-foreground'}>{n.title}</span>
                          {!n.read && <Badge tone="brand">New</Badge>}
                          <Badge tone={sev.tone} dot={false}>{sev.label}</Badge>
                          {n.channel === 'EMAIL' && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[10px] font-semibold uppercase text-muted-foreground">
                              <Mail className="h-3 w-3" aria-hidden="true" />email
                            </span>
                          )}
                        </p>
                        <p className="mt-0.5 text-sm text-muted-foreground">{n.message}</p>
                        <p className="mt-1.5 text-xs text-muted-foreground">
                          <time dateTime={n.createdAt} title={formatDateTime(n.createdAt)}>{timeAgo(n.createdAt)}</time>
                          {link && <> · <Link to={link} className="link">View invoice</Link></>}
                        </p>
                      </div>
                      {!n.read && (
                        <Button variant="ghost" size="sm" className="self-start" onClick={() => markRead.mutate(n.id)} aria-label={`Mark read: ${n.title}`}>Mark read</Button>
                      )}
                    </li>
                  )
                })}
              </ul>
            </section>
          ))}
        {data && <Pagination page={data.page ?? page} totalPages={data.totalPages ?? 1} totalElements={data.totalElements} onPage={setPage} />}
      </div>
    </PageShell>
  )
}
