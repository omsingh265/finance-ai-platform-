import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import api from '../lib/axios'
import { formatDateTime } from '../lib/format'
import { errorDetail, type Notification, type PageResponse } from '../lib/types'
import { POLL, usePolledQuery } from '../lib/polling'
import { EmptyState, ErrorNote, PageShell, Pagination, Spinner } from '../components/ui'

const SEVERITY: Record<string, { icon: string; cls: string }> = {
  INFO: { icon: 'i', cls: 'bg-blue-100 text-blue-700' },
  SUCCESS: { icon: '✓', cls: 'bg-green-100 text-green-700' },
  WARNING: { icon: '!', cls: 'bg-yellow-100 text-yellow-700' },
  ERROR: { icon: '✕', cls: 'bg-red-100 text-red-700' },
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
          <label className="flex items-center gap-2 text-sm text-gray-600 px-2">
            <input type="checkbox" checked={unreadOnly} onChange={(e) => { setUnreadOnly(e.target.checked); setPage(0) }} /> Unread only
          </label>
          <button onClick={() => markAll.mutate()} disabled={markAll.isPending} className="px-4 py-2 text-sm rounded-lg border bg-white hover:bg-gray-50 disabled:opacity-50">Mark all read</button>
        </>
      }
    >
      <div className="bg-white rounded-xl border overflow-hidden">
        {isLoading ? <div className="p-10 text-center"><Spinner /></div>
          : error ? <div className="p-4"><ErrorNote>{errorDetail(error, 'Could not load notifications')}</ErrorNote></div>
          : rows.length === 0 ? <EmptyState title="No notifications" hint={unreadOnly ? 'You are all caught up.' : undefined} />
          : (
            <ul className="divide-y">
              {rows.map((n) => {
                const sev = SEVERITY[n.severity] ?? SEVERITY.INFO
                const link = n.entityType === 'INVOICE' && n.entityId ? `/invoices/${n.entityId}` : null
                return (
                  <li key={n.id} className={`flex gap-3 px-5 py-4 ${n.read ? '' : 'bg-blue-50/60'}`}>
                    <span className={`w-7 h-7 shrink-0 rounded-full flex items-center justify-center text-xs font-bold ${sev.cls}`}><span aria-hidden="true">{sev.icon}</span><span className="sr-only">{n.severity}</span></span>
                    <div className="flex-1 min-w-0">
                      <p className={`text-sm ${n.read ? 'text-gray-700' : 'font-semibold text-gray-900'}`}>
                        {n.title}
                        {n.channel === 'EMAIL' && <span className="ml-2 text-[10px] uppercase bg-gray-200 text-gray-600 rounded px-1.5 py-0.5 align-middle">email</span>}
                      </p>
                      <p className="text-sm text-gray-500 mt-0.5">{n.message}</p>
                      <p className="text-xs text-gray-400 mt-1">
                        {formatDateTime(n.createdAt)}
                        {link && <> · <Link to={link} className="text-blue-600 hover:underline">View invoice</Link></>}
                      </p>
                    </div>
                    {!n.read && (
                      <button onClick={() => markRead.mutate(n.id)} className="text-xs text-blue-600 hover:underline self-start whitespace-nowrap">Mark read</button>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
        {data && <Pagination page={data.page ?? page} totalPages={data.totalPages ?? 1} totalElements={data.totalElements} onPage={setPage} />}
      </div>
    </PageShell>
  )
}
