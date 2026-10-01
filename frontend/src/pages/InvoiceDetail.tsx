import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import api from '../lib/axios'
import { useAuthStore } from '../store/authStore'
import { useCan } from '../lib/permissions'
import { POLL, usePolledQuery } from '../lib/polling'
import { formatDate, formatDateTime, formatMoney } from '../lib/format'
import { errorDetail, errorStatus, type AuditLog, type Invoice, type PageResponse, type Payment, type RiskFlag } from '../lib/types'
import { RISK_STYLES } from '../lib/styles'
import AiChat from '../components/AiChat'
import { EmptyState, ErrorNote, Modal, PageShell, RiskBadge, Spinner, StatusBadge } from '../components/ui'

const TWO_MIN = 2 * 60 * 1000
const DOC_URL_TTL_MS = 10 * 60 * 1000 // keep the blob URL alive well beyond the time a tab needs to load it
const CFO_LIMIT = 10000

const SEVERITY_STYLES: Record<string, string> = {
  HIGH: 'border-red-200 bg-red-50 text-red-800',
  MEDIUM: 'border-yellow-200 bg-yellow-50 text-yellow-800',
  LOW: 'border-gray-200 bg-gray-50 text-gray-700',
}

function ScoreGauge({ score, level }: { score: number; level: string | null }) {
  const pct = Math.max(0, Math.min(100, score))
  const color = level === 'HIGH' ? '#dc2626' : level === 'MEDIUM' ? '#ca8a04' : '#16a34a'
  const r = 34
  const c = 2 * Math.PI * r
  return (
    <svg width="88" height="88" viewBox="0 0 88 88" role="img" aria-label={`Risk score ${pct} of 100`}>
      <circle cx="44" cy="44" r={r} fill="none" stroke="#e5e7eb" strokeWidth="9" />
      <circle cx="44" cy="44" r={r} fill="none" stroke={color} strokeWidth="9" strokeLinecap="round"
        strokeDasharray={`${(pct / 100) * c} ${c}`} transform="rotate(-90 44 44)" />
      <text x="44" y="49" textAnchor="middle" fontSize="20" fontWeight="700" fill="#111827">{pct}</text>
    </svg>
  )
}

function FlagList({ title, items }: { title: string; items: RiskFlag[] }) {
  return (
    <div>
      <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2">{title}</p>
      <ul className="space-y-1.5">
        {items.map((f, i) => (
          <li key={`${f.code}-${i}`} className={`border rounded-lg px-3 py-2 text-sm ${SEVERITY_STYLES[f.severity] ?? SEVERITY_STYLES.LOW}`}>
            <span className="font-mono text-xs font-semibold mr-2">{f.code}</span>
            <span className="text-xs uppercase opacity-70 mr-2">{f.severity}</span>
            {f.message}
          </li>
        ))}
      </ul>
    </div>
  )
}

function RiskPanel({ inv, refetch, fetching }: { inv: Invoice; refetch: () => void; fetching: boolean }) {
  const flags = inv.riskFlags ?? []
  const issues = inv.complianceIssues ?? []
  const fresh = Date.now() - new Date(inv.createdAt).getTime() < TWO_MIN
  return (
    <div className="bg-white rounded-xl border p-5">
      <div className="flex items-center justify-between mb-4">
        <h2 className="text-sm font-semibold text-gray-500 uppercase tracking-wide">AI Risk Review</h2>
        <button onClick={refetch} className="text-xs text-blue-600 hover:underline">{fetching ? 'Refreshing…' : 'Refresh'}</button>
      </div>
      {inv.riskLevel == null || inv.riskScore == null ? (
        <div className="flex items-center gap-3 text-sm text-gray-500">
          {fresh && <Spinner />}
          <span>{fresh ? 'Analysis pending… the AI agents are reviewing this invoice.' : 'No AI analysis yet. The AI service may be offline; use Refresh to check again.'}</span>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex items-center gap-4">
            <ScoreGauge score={inv.riskScore} level={inv.riskLevel} />
            <div>
              <span className={`text-sm font-semibold px-2.5 py-1 rounded-full ${RISK_STYLES[inv.riskLevel] ?? ''}`}>{inv.riskLevel} RISK</span>
              <p className="text-xs text-gray-400 mt-2">
                Compliance:{' '}
                {inv.complianceOk == null ? 'n/a' : inv.complianceOk
                  ? <span className="text-green-600 font-medium">passed</span>
                  : <span className="text-red-600 font-medium">issues found</span>}
              </p>
            </div>
          </div>
          {inv.aiSummary && <p className="text-sm text-gray-700 whitespace-pre-wrap bg-gray-50 rounded-lg p-3">{inv.aiSummary}</p>}
          {flags.length > 0 ? <FlagList title="Risk flags" items={flags} /> : <p className="text-sm text-gray-400">No risk flags raised.</p>}
          {issues.length > 0 && <FlagList title="Compliance issues" items={issues} />}
        </div>
      )}
    </div>
  )
}

function ActionModal({ kind, inv, onClose }: { kind: 'approve' | 'reject'; inv: Invoice; onClose: () => void }) {
  const qc = useQueryClient()
  const [reason, setReason] = useState('')
  const mutation = useMutation({
    mutationFn: () => api.post(`/invoices/${inv.id}/${kind}`, kind === 'reject' ? { reason } : undefined),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['invoices'] })
      qc.invalidateQueries({ queryKey: ['invoice', inv.id] })
      qc.invalidateQueries({ queryKey: ['invoice-stats'] })
      qc.invalidateQueries({ queryKey: ['audit'] })
      qc.invalidateQueries({ queryKey: ['payments'] })
      qc.invalidateQueries({ queryKey: ['notifications'] })
      onClose()
    },
  })
  return (
    <Modal title={kind === 'approve' ? 'Approve invoice' : 'Reject invoice'} onClose={onClose}>
      <p className="text-sm text-gray-600 mb-3">
        {kind === 'approve'
          ? `Approve ${inv.invoiceNumber} for ${formatMoney(inv.totalAmount, inv.currency)}? This triggers payment processing.`
          : `Reject ${inv.invoiceNumber}? Please provide a reason.`}
      </p>
      {kind === 'reject' && (
        <textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={3} placeholder="Reason for rejection"
          className="w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
      )}
      {mutation.isError && <div className="mt-3"><ErrorNote>{errorDetail(mutation.error, `Could not ${kind} invoice`)}</ErrorNote></div>}
      <div className="flex gap-3 mt-5 justify-end">
        <button onClick={onClose} className="px-4 py-2 text-sm rounded-lg border hover:bg-gray-50">Cancel</button>
        <button onClick={() => mutation.mutate()} disabled={mutation.isPending || (kind === 'reject' && !reason.trim())}
          className={`px-4 py-2 text-sm rounded-lg text-white disabled:opacity-50 ${kind === 'approve' ? 'bg-green-600 hover:bg-green-700' : 'bg-red-600 hover:bg-red-700'}`}>
          {mutation.isPending ? 'Working…' : kind === 'approve' ? 'Approve' : 'Reject'}
        </button>
      </div>
    </Modal>
  )
}

function AuditTimeline({ invoiceId }: { invoiceId: number }) {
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
    <div className="bg-white rounded-xl border p-5">
      <h2 className="text-sm font-semibold text-gray-500 uppercase tracking-wide mb-4">Audit timeline</h2>
      {!allowed || errorStatus(error) === 403 ? (
        <p className="text-sm text-gray-500">Your role does not have access to the audit trail.</p>
      ) : isLoading ? <Spinner /> : error ? (
        <p className="text-sm text-gray-500">Audit trail is unavailable right now.</p>
      ) : rows.length === 0 ? (
        <p className="text-sm text-gray-500">No audit events recorded yet.</p>
      ) : (
        <ol className="border-l-2 border-gray-200 ml-2 space-y-4">
          {rows.map((e) => (
            <li key={e.id} className="pl-4 relative">
              <span className="absolute -left-[7px] top-1.5 w-3 h-3 rounded-full bg-blue-500 border-2 border-white" />
              <p className="text-sm font-medium text-gray-800">{e.eventType}</p>
              <p className="text-xs text-gray-400">{e.actor} · {formatDateTime(e.occurredAt)}</p>
            </li>
          ))}
        </ol>
      )}
    </div>
  )
}

function PaymentInfo({ paymentId }: { paymentId: number }) {
  const { data } = useQuery<Payment>({
    queryKey: ['payments', 'one', paymentId],
    queryFn: () => api.get(`/payments/${paymentId}`).then((r) => r.data),
    retry: false,
  })
  if (!data) return null
  return (
    <div className="bg-white rounded-xl border p-5">
      <h2 className="text-sm font-semibold text-gray-500 uppercase tracking-wide mb-3">Payment</h2>
      <div className="grid grid-cols-2 gap-2 text-sm">
        <span className="text-gray-500">Reference</span><span className="font-mono">{data.reference}</span>
        <span className="text-gray-500">Status</span><span><StatusBadge status={data.status} /></span>
        <span className="text-gray-500">Amount</span><span>{formatMoney(data.amount, data.currency)}</span>
        <span className="text-gray-500">Completed</span><span>{formatDateTime(data.completedAt)}</span>
        <span className="text-gray-500">Processed by</span><span>{data.processedBy ?? '—'}</span>
      </div>
      {data.failureReason && <p className="text-sm text-red-600 mt-2">{data.failureReason}</p>}
    </div>
  )
}

export default function InvoiceDetail() {
  const { id } = useParams()
  const invoiceId = Number(id)
  const user = useAuthStore((s) => s.user)
  const [modal, setModal] = useState<'approve' | 'reject' | null>(null)
  const [docError, setDocError] = useState('')
  const [docLoading, setDocLoading] = useState(false)
  const [doc, setDoc] = useState<{ url: string; name: string } | null>(null)
  const canDecide = useCan('invoice:decide')
  const canApproveLarge = useCan('invoice:approve-large')

  // One owner for the blob URL: revoked when replaced, on unmount, or after the TTL (no leak).
  useEffect(() => {
    if (!doc) return
    const timer = setTimeout(() => setDoc(null), DOC_URL_TTL_MS)
    return () => { clearTimeout(timer); URL.revokeObjectURL(doc.url) }
  }, [doc])

  const { data: inv, isLoading, error, refetch, isFetching } = usePolledQuery<Invoice>({
    queryKey: ['invoice', invoiceId],
    queryFn: () => api.get(`/invoices/${invoiceId}`).then((r) => r.data),
    enabled: Number.isFinite(invoiceId),
    pollMs: (q) => {
      const d = q.state.data
      return d && !d.riskLevel && Date.now() - new Date(d.createdAt).getTime() < TWO_MIN ? POLL.fast : false
    },
  })

  // Fetch first, then open through a real <a target="_blank"> click (no pre-opened blank tab to race the popup
  // blocker). The persistent links below are the fallback if the browser blocks the programmatic click.
  async function viewDocument() {
    setDocError('')
    setDocLoading(true)
    try {
      const res = await api.get(`/invoices/${invoiceId}/document`, { responseType: 'blob' })
      const blob = res.data as Blob
      const name = inv?.documentKey?.split('/').pop() ?? `invoice-${invoiceId}`
      const url = URL.createObjectURL(blob)
      setDoc({ url, name })
      const a = document.createElement('a')
      a.href = url
      a.target = '_blank'
      a.rel = 'noopener'
      a.click()
    } catch (err) {
      setDocError(errorStatus(err) === 404 ? 'No document is stored for this invoice.' : 'Could not load the document.')
    } finally {
      setDocLoading(false)
    }
  }

  if (isLoading) return <PageShell title="Invoice"><Spinner /></PageShell>
  if (error || !inv) {
    return (
      <PageShell title="Invoice">
        <ErrorNote>{errorStatus(error) === 404 ? 'Invoice not found.' : errorDetail(error, 'Could not load invoice.')}</ErrorNote>
        <Link to="/invoices" className="text-sm text-blue-600 hover:underline mt-3 inline-block">← Back to invoices</Link>
      </PageShell>
    )
  }

  const items = inv.items ?? []
  const role = user?.role ?? ''
  const isPending = inv.status === 'PENDING'
  const canAct = canDecide
  const needsCfo = Number(inv.totalAmount) > CFO_LIMIT && !canApproveLarge
  const approveDisabled = !isPending || !canAct || needsCfo
  const rejectDisabled = !isPending || !canAct
  const why = !isPending
    ? `Only PENDING invoices can be approved or rejected (this one is ${inv.status}).`
    : !canAct ? `Your role (${role || 'unknown'}) cannot approve or reject invoices.`
    : needsCfo ? `Invoices over ${formatMoney(CFO_LIMIT, inv.currency)} need CFO approval.` : ''

  return (
    <PageShell
      title={inv.invoiceNumber}
      subtitle={`${inv.vendorName} · ${inv.source === 'UPLOAD' ? 'Uploaded' : 'Manual'} · created ${formatDateTime(inv.createdAt)} by ${inv.createdBy}`}
      actions={
        <>
          <Link to="/invoices" className="px-3 py-2 text-sm rounded-lg border bg-white hover:bg-gray-50">← Back</Link>
          {inv.documentKey && <button onClick={viewDocument} disabled={docLoading} className="px-3 py-2 text-sm rounded-lg border bg-white hover:bg-gray-50 disabled:opacity-50">{docLoading ? 'Loading…' : 'View document'}</button>}
          <button onClick={() => setModal('reject')} disabled={rejectDisabled} className="px-4 py-2 text-sm rounded-lg border border-red-300 text-red-700 bg-white hover:bg-red-50 disabled:opacity-40">Reject</button>
          <button onClick={() => setModal('approve')} disabled={approveDisabled} className="px-4 py-2 text-sm rounded-lg bg-green-600 text-white hover:bg-green-700 disabled:opacity-40">Approve</button>
        </>
      }
    >
      {why && <p className="text-xs text-gray-500 mb-3 -mt-3 text-right">{why}</p>}
      {docError && <div className="mb-4"><ErrorNote>{docError}</ErrorNote></div>}
      {doc && (
        <p className="text-sm text-gray-600 mb-4">
          Document ready:{' '}
          <a href={doc.url} target="_blank" rel="noopener" className="text-blue-600 hover:underline">open in new tab</a>
          {' · '}
          <a href={doc.url} download={doc.name} className="text-blue-600 hover:underline">download</a>
        </p>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 space-y-6">
          <div className="bg-white rounded-xl border p-5">
            <div className="flex flex-wrap items-center gap-3 mb-4">
              <StatusBadge status={inv.status} />
              <RiskBadge level={inv.riskLevel} score={inv.riskScore} />
              {inv.extractionConfidence != null && inv.source === 'UPLOAD' && (
                <span className="text-xs text-gray-500">Extraction confidence {Math.round(inv.extractionConfidence * 100)}%</span>
              )}
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-sm">
              <div><p className="text-xs text-gray-500">Issue date</p><p className="font-medium">{formatDate(inv.issueDate)}</p></div>
              <div><p className="text-xs text-gray-500">Due date</p><p className="font-medium">{formatDate(inv.dueDate)}</p></div>
              <div><p className="text-xs text-gray-500">Currency</p><p className="font-medium">{inv.currency}</p></div>
              <div><p className="text-xs text-gray-500">Approved by</p><p className="font-medium">{inv.approvedBy ?? '—'}</p></div>
            </div>
            {inv.rejectionReason && <p className="text-sm text-red-700 bg-red-50 rounded-lg px-3 py-2 mt-4">Rejected: {inv.rejectionReason}</p>}
          </div>

          <div className="bg-white rounded-xl border overflow-hidden">
            <h2 className="text-sm font-semibold text-gray-500 uppercase tracking-wide px-5 pt-5 pb-3">Line items</h2>
            {items.length === 0 ? <EmptyState title="No line items" /> : (
              <table className="w-full text-sm">
                <thead className="bg-gray-50 text-xs text-gray-500 uppercase">
                  <tr>
                    <th className="text-left px-5 py-2 font-medium">Description</th>
                    <th className="text-right px-3 py-2 font-medium">Qty</th>
                    <th className="text-right px-3 py-2 font-medium">Unit price</th>
                    <th className="text-right px-5 py-2 font-medium">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {items.map((it, i) => (
                    <tr key={it.id ?? i}>
                      <td className="px-5 py-2">{it.description}</td>
                      <td className="px-3 py-2 text-right">{it.quantity}</td>
                      <td className="px-3 py-2 text-right">{formatMoney(it.unitPrice, inv.currency)}</td>
                      <td className="px-5 py-2 text-right">{formatMoney(it.lineTotal ?? it.quantity * it.unitPrice, inv.currency)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <div className="px-5 py-4 border-t text-sm text-right space-y-0.5">
              <p className="text-gray-500">Subtotal <span className="text-gray-900 font-medium ml-2">{formatMoney(inv.subtotal, inv.currency)}</span></p>
              <p className="text-gray-500">Tax <span className="text-gray-900 font-medium ml-2">{formatMoney(inv.taxAmount, inv.currency)}</span></p>
              <p className="text-gray-500">Total <span className="text-gray-900 font-bold text-base ml-2">{formatMoney(inv.totalAmount, inv.currency)}</span></p>
            </div>
          </div>

          <RiskPanel inv={inv} refetch={() => refetch()} fetching={isFetching} />

          <div>
            <h2 className="text-sm font-semibold text-gray-500 uppercase tracking-wide mb-3">Ask AI about this invoice</h2>
            <AiChat
              invoiceId={inv.id}
              heightClass="h-[420px]"
              title="Invoice assistant"
              greeting={`Ask me anything about invoice ${inv.invoiceNumber}.`}
              suggestions={['Review this invoice', 'Is this invoice compliant with policy?', 'Show the audit trail for this invoice']}
            />
          </div>
        </div>

        <div className="space-y-6">
          {inv.paymentId != null && <PaymentInfo paymentId={inv.paymentId} />}
          {inv.paidAt && <p className="text-sm text-green-700 bg-green-50 rounded-xl border border-green-200 px-4 py-3">Paid on {formatDateTime(inv.paidAt)}</p>}
          <AuditTimeline invoiceId={inv.id} />
        </div>
      </div>

      {modal && <ActionModal kind={modal} inv={inv} onClose={() => setModal(null)} />}
    </PageShell>
  )
}
