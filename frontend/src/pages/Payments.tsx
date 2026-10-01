import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import api from '../lib/axios'
import { cleanParams, formatDateTime, formatMoney } from '../lib/format'
import { errorDetail, type PageResponse, type Payment, type PaymentStats } from '../lib/types'
import { useCan } from '../lib/permissions'
import { POLL, usePolledQuery } from '../lib/polling'
import { EmptyState, ErrorNote, Modal, PageShell, Pagination, Spinner, StatCard, StatusBadge } from '../components/ui'

function RetryModal({ payment, onClose }: { payment: Payment; onClose: () => void }) {
  const qc = useQueryClient()
  const mutation = useMutation({
    mutationFn: () => api.post(`/payments/${payment.id}/retry`),
    onSuccess: () => {
      for (const k of ['payments', 'payment-stats', 'invoices', 'invoice', 'invoice-stats', 'audit', 'notifications']) {
        qc.invalidateQueries({ queryKey: [k] })
      }
      onClose()
    },
  })
  return (
    <Modal title="Retry payment" onClose={onClose}>
      <p className="text-sm text-gray-600">
        Manually override and complete payment <span className="font-mono">{payment.reference}</span> for{' '}
        {formatMoney(payment.amount, payment.currency)} to {payment.vendorName}?
      </p>
      {payment.failureReason && <p className="text-xs text-red-600 mt-2">Previous failure: {payment.failureReason}</p>}
      {mutation.isError && <div className="mt-3"><ErrorNote>{errorDetail(mutation.error, 'Retry failed')}</ErrorNote></div>}
      <div className="flex gap-3 mt-5 justify-end">
        <button onClick={onClose} className="px-4 py-2 text-sm rounded-lg border hover:bg-gray-50">Cancel</button>
        <button onClick={() => mutation.mutate()} disabled={mutation.isPending}
          className="px-4 py-2 text-sm rounded-lg bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50">
          {mutation.isPending ? 'Retrying…' : 'Confirm retry'}
        </button>
      </div>
    </Modal>
  )
}

export default function Payments() {
  const [page, setPage] = useState(0)
  const [status, setStatus] = useState('')
  const [retrying, setRetrying] = useState<Payment | null>(null)

  const canRetry = useCan('payment:retry')
  const stats = usePolledQuery<PaymentStats>({
    queryKey: ['payment-stats'],
    queryFn: () => api.get('/payments/stats').then((r) => r.data),
    pollMs: POLL.normal,
  })
  const params = cleanParams({ status, page, size: 20 })
  const { data, isLoading, isError, error } = usePolledQuery<PageResponse<Payment>>({
    queryKey: ['payments', 'list', params],
    queryFn: () => api.get('/payments', { params }).then((r) => r.data),
    pollMs: POLL.normal,
  })
  const rows = data?.content ?? []

  return (
    <PageShell title="Payments" subtitle="Simulated bank payments for approved invoices">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
        <StatCard label="Total payments" value={stats.data?.total ?? '—'} />
        <StatCard label="Completed" value={stats.data?.completed ?? '—'} />
        <StatCard label="Failed" value={stats.data?.failed ?? '—'} sub={stats.data?.failed ? 'Needs CFO override' : undefined} />
        <StatCard label="Total paid" value={stats.data ? formatMoney(stats.data.totalPaid) : '—'} />
      </div>

      <div className="mb-4">
        <select aria-label="Filter by status" value={status} onChange={(e) => { setStatus(e.target.value); setPage(0) }} className="border rounded-lg px-3 py-2 text-sm bg-white">
          <option value="">All statuses</option>
          {['PROCESSING', 'COMPLETED', 'FAILED'].map((s) => <option key={s}>{s}</option>)}
        </select>
      </div>

      <div className="bg-white rounded-xl border overflow-hidden">
        {isLoading ? <div className="p-10 text-center"><Spinner /></div>
          : isError ? <div className="p-4"><ErrorNote>{errorDetail(error, 'Could not load payments')}</ErrorNote></div>
          : rows.length === 0 ? <EmptyState title="No payments yet" hint="Payments appear after an invoice is approved." />
          : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-gray-50 text-xs text-gray-500 uppercase tracking-wide">
                  <tr>
                    {['Reference', 'Invoice', 'Vendor', 'Amount', 'Status', 'Created', ''].map((h) => (
                      <th key={h} className={`px-4 py-3 font-medium ${h === 'Amount' ? 'text-right' : 'text-left'}`}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {rows.map((p) => (
                    <tr key={p.id} className="hover:bg-gray-50 align-top">
                      <td className="px-4 py-3 font-mono text-xs">{p.reference}</td>
                      <td className="px-4 py-3"><Link to={`/invoices/${p.invoiceId}`} className="text-blue-600 hover:underline">{p.invoiceNumber}</Link></td>
                      <td className="px-4 py-3 text-gray-700">{p.vendorName}</td>
                      <td className="px-4 py-3 text-right font-medium">{formatMoney(p.amount, p.currency)}</td>
                      <td className="px-4 py-3">
                        <StatusBadge status={p.status} />
                        {p.failureReason && <p className="text-xs text-red-600 mt-1 max-w-xs">{p.failureReason}</p>}
                      </td>
                      <td className="px-4 py-3 text-gray-500">{formatDateTime(p.createdAt)}</td>
                      <td className="px-4 py-3 text-right">
                        {p.status === 'FAILED' && canRetry && (
                          <button onClick={() => setRetrying(p)} className="text-xs px-3 py-1 rounded-lg border border-blue-300 text-blue-700 hover:bg-blue-50">Retry</button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        {data && <Pagination page={data.page ?? page} totalPages={data.totalPages ?? 1} totalElements={data.totalElements} onPage={setPage} />}
      </div>
      {retrying && <RetryModal payment={retrying} onClose={() => setRetrying(null)} />}
    </PageShell>
  )
}
