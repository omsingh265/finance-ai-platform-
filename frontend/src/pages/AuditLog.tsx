import { Fragment, useState } from 'react'
import { keepPreviousData } from '@tanstack/react-query'
import api from '../lib/axios'
import { cleanParams, formatDateTime } from '../lib/format'
import { errorDetail, errorStatus, type AuditLog as AuditEntry, type AuditStats, type PageResponse } from '../lib/types'
import { useCan } from '../lib/permissions'
import { POLL, usePolledQuery } from '../lib/polling'
import { EmptyState, ErrorNote, PageShell, Pagination, Spinner } from '../components/ui'

export default function AuditLog() {
  if (!useCan('audit:read')) {
    return (
      <PageShell title="Audit log" subtitle="Append-only record of every event on the Kafka bus">
        <div className="bg-white rounded-xl border">
          <EmptyState title="Access restricted" hint="The audit log is available to ADMIN, AUDITOR, CFO and FINANCE_MANAGER roles. Ask an administrator if you need access." />
        </div>
      </PageShell>
    )
  }
  return <AuditLogView />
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
  const filterCls = 'border rounded-lg px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-500'
  const reset = (fn: (v: string) => void) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => { fn(e.target.value); setPage(0) }

  return (
    <PageShell title="Audit log" subtitle="Append-only record of every event on the Kafka bus">
      {stats.data && (
        <div className="flex gap-2 flex-wrap mb-5 text-xs">
          <span className="bg-white border rounded-full px-3 py-1"><b>{stats.data.total}</b> total</span>
          <span className="bg-white border rounded-full px-3 py-1"><b>{stats.data.last24h}</b> last 24h</span>
          {Object.entries(stats.data.byEntityType ?? {}).map(([k, v]) => (
            <span key={k} className="bg-blue-50 text-blue-700 rounded-full px-3 py-1">{k}: <b>{v}</b></span>
          ))}
          {Object.entries(stats.data.byEventType ?? {}).map(([k, v]) => (
            <span key={k} className="bg-gray-100 text-gray-700 rounded-full px-3 py-1">{k}: <b>{v}</b></span>
          ))}
        </div>
      )}

      <div className="flex gap-3 mb-4 flex-wrap">
        <select aria-label="Filter by entity" value={entityType} onChange={reset(setEntityType)} className={filterCls}>
          <option value="">All entities</option>
          {['INVOICE', 'PAYMENT', 'VENDOR'].map((s) => <option key={s}>{s}</option>)}
        </select>
        <select aria-label="Filter by event" value={eventType} onChange={reset(setEventType)} className={filterCls}>
          <option value="">All events</option>
          {eventTypes.map((s) => <option key={s}>{s}</option>)}
        </select>
        <input aria-label="Filter by actor" value={actor} onChange={reset(setActor)} placeholder="Actor…" className={`${filterCls} w-48`} />
        <input aria-label="Search audit events" value={search} onChange={reset(setSearch)} placeholder="Search…" className={`${filterCls} w-56`} />
      </div>

      <div className="bg-white rounded-xl border overflow-hidden">
        {isLoading ? <div className="p-10 text-center"><Spinner /></div>
          : errorStatus(error) === 403 ? <EmptyState title="Access denied" hint="The audit log is limited to ADMIN, AUDITOR, CFO and FINANCE_MANAGER roles." />
          : error ? <div className="p-4"><ErrorNote>{errorDetail(error, 'Could not load audit log')}</ErrorNote></div>
          : rows.length === 0 ? <EmptyState title="No audit events match" />
          : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-gray-50 text-xs text-gray-500 uppercase tracking-wide">
                  <tr>
                    {['', 'When', 'Event', 'Entity', 'Actor'].map((h, i) => <th key={i} className="px-4 py-3 font-medium text-left">{h}</th>)}
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {rows.map((e) => (
                    <Fragment key={e.id}>
                      <tr onClick={() => setOpen(open === e.id ? null : e.id)} className="hover:bg-gray-50 cursor-pointer">
                        <td className="px-4 py-3 text-gray-400 w-6">
                          <button type="button" aria-expanded={open === e.id} aria-label={`${open === e.id ? 'Hide' : 'Show'} payload for ${e.eventType}`}
                            onClick={(ev) => { ev.stopPropagation(); setOpen(open === e.id ? null : e.id) }}>{open === e.id ? '▾' : '▸'}</button>
                        </td>
                        <td className="px-4 py-3 text-gray-500 whitespace-nowrap">{formatDateTime(e.occurredAt)}</td>
                        <td className="px-4 py-3 font-mono text-xs">{e.eventType}</td>
                        <td className="px-4 py-3">{e.entityType} <span className="text-gray-400">#{e.entityId}</span></td>
                        <td className="px-4 py-3 text-gray-600">{e.actor}</td>
                      </tr>
                      {open === e.id && (
                        <tr>
                          <td colSpan={5} className="px-4 py-3 bg-gray-50">
                            <p className="text-xs text-gray-400 mb-1">eventId {e.eventId} · recorded {formatDateTime(e.recordedAt)}</p>
                            <pre className="text-xs bg-white border rounded-lg p-3 overflow-x-auto max-h-80">{JSON.stringify(e.payload ?? {}, null, 2)}</pre>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        {data && <Pagination page={data.page ?? page} totalPages={data.totalPages ?? 1} totalElements={data.totalElements} onPage={setPage} />}
      </div>
    </PageShell>
  )
}
