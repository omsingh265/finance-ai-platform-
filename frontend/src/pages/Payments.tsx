import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, CheckCircle2, CreditCard, RotateCw, Wallet, XCircle } from 'lucide-react'
import api from '../lib/axios'
import { cleanParams, formatDateTime, formatMoney, timeAgo } from '../lib/format'
import { errorDetail, type PageResponse, type Payment, type PaymentStats } from '../lib/types'
import { useCan } from '../lib/permissions'
import { POLL, usePolledQuery } from '../lib/polling'
import { Avatar, Button, EmptyState, ErrorNote, Modal, PageShell, Pagination, Segmented, SkeletonRows, StatCard, StatusBadge, TableCard } from '../components/ui'

const STATUSES = ['PROCESSING', 'COMPLETED', 'FAILED']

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
      <p className="text-sm text-muted-foreground">
        Manually override and complete payment <span className="font-mono text-foreground">{payment.reference}</span> for{' '}
        <span className="num font-semibold text-foreground">{formatMoney(payment.amount, payment.currency)}</span> to {payment.vendorName}?
      </p>
      {payment.failureReason && (
        <p className="mt-3 flex items-start gap-2 rounded-lg bg-danger-soft px-3 py-2 text-xs text-danger">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>Previous failure: {payment.failureReason}</span>
        </p>
      )}
      {mutation.isError && <div className="mt-3"><ErrorNote>{errorDetail(mutation.error, 'Retry failed')}</ErrorNote></div>}
      <div className="mt-5 flex justify-end gap-3">
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" onClick={() => mutation.mutate()} loading={mutation.isPending}>
          {mutation.isPending ? 'Retrying…' : 'Confirm retry'}
        </Button>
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
  const s = stats.data
  const processing = s ? Math.max(s.total - s.completed - s.failed, 0) : undefined
  const counts: Record<string, number | undefined> = { '': s?.total, COMPLETED: s?.completed, FAILED: s?.failed, PROCESSING: processing }

  return (
    <PageShell title="Payments" subtitle="Simulated bank payments for approved invoices">
      <div className="mb-6 grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard label="Total payments" value={s?.total ?? '—'} icon={CreditCard} loading={stats.isLoading} />
        <StatCard label="Completed" value={s?.completed ?? '—'} icon={CheckCircle2} tone="success" loading={stats.isLoading} />
        <StatCard label="Failed" value={s?.failed ?? '—'} icon={XCircle} tone="danger" sub={s?.failed ? 'Needs CFO override' : undefined} loading={stats.isLoading} />
        <StatCard label="Total paid" value={s ? formatMoney(s.totalPaid) : '—'} icon={Wallet} tone="warning" loading={stats.isLoading} />
      </div>

      <div className="mb-4">
        <Segmented
          label="Filter by status"
          value={status}
          onChange={(v) => { setStatus(v); setPage(0) }}
          options={[{ value: '', label: 'All', count: counts[''] }, ...STATUSES.map((v) => ({ value: v, label: v.charAt(0) + v.slice(1).toLowerCase(), count: counts[v] }))]}
        />
      </div>

      <TableCard>
        {isError ? <div className="p-4"><ErrorNote>{errorDetail(error, 'Could not load payments')}</ErrorNote></div>
          : !isLoading && rows.length === 0 ? <EmptyState icon={CreditCard} title="No payments yet" hint="Payments appear after an invoice is approved." />
          : (
            <table className="dt">
              <thead>
                <tr>
                  <th>Invoice</th><th>Vendor</th><th className="r">Amount</th><th>Reference</th><th>Status</th><th>Processed</th><th><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {isLoading ? <SkeletonRows cols={7} /> : rows.map((p) => (
                  <tr key={p.id}>
                    <td className="whitespace-nowrap"><Link to={`/invoices/${p.invoiceId}`} className="link">{p.invoiceNumber}</Link></td>
                    <td>
                      <span className="flex items-center gap-2.5">
                        <Avatar name={p.vendorName} size="sm" />
                        <span className="whitespace-nowrap font-medium">{p.vendorName}</span>
                      </span>
                    </td>
                    <td className="r num font-semibold">{formatMoney(p.amount, p.currency)}</td>
                    <td className="whitespace-nowrap font-mono text-xs text-muted-foreground">{p.reference}</td>
                    <td>
                      <StatusBadge status={p.status} />
                      {p.failureReason && (
                        <p className="mt-1.5 flex max-w-xs items-start gap-1.5 text-xs text-danger">
                          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          <span>{p.failureReason}</span>
                        </p>
                      )}
                    </td>
                    <td className="whitespace-nowrap text-muted-foreground">
                      <span title={formatDateTime(p.completedAt ?? p.createdAt)}>{timeAgo(p.completedAt ?? p.createdAt)}</span>
                      {p.processedBy && <span className="block text-xs">by {p.processedBy}</span>}
                    </td>
                    <td className="r">
                      {p.status === 'FAILED' && canRetry && (
                        <Button size="sm" icon={RotateCw} onClick={() => setRetrying(p)}>Retry</Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        {data && <Pagination page={data.page ?? page} totalPages={data.totalPages ?? 1} totalElements={data.totalElements} onPage={setPage} />}
      </TableCard>
      {retrying && <RetryModal payment={retrying} onClose={() => setRetrying(null)} />}
    </PageShell>
  )
}
