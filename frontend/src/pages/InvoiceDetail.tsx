import { useEffect, useState, type ReactNode } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { AlertTriangle, ArrowLeft, Banknote, CheckCircle2, ChevronDown, Eye, FileSearch, FileText, MessageSquare, PenLine, Receipt, XCircle } from 'lucide-react'
import api from '../lib/axios'
import { useAuthStore } from '../store/authStore'
import { useCan } from '../lib/permissions'
import { POLL, usePolledQuery } from '../lib/polling'
import { formatDate, formatDateTime, formatMoney } from '../lib/format'
import { errorDetail, errorStatus, type Invoice, type Payment } from '../lib/types'
import { cn } from '../lib/utils'
import AiChat from '../components/AiChat'
import {
  Avatar, Button, Card, CardHeader, EmptyState, ErrorNote, PageShell, Skeleton, StatusBadge,
} from '../components/ui'
import ActionModal from './invoices/ActionModal'
import AuditTimeline from './invoices/AuditTimeline'
import RiskPanel from './invoices/RiskPanel'
import Stepper from './invoices/Stepper'
import { isOverdue } from './invoices/logic'

const TWO_MIN = 2 * 60 * 1000
const DOC_URL_TTL_MS = 10 * 60 * 1000 // keep the blob URL alive well beyond the time a tab needs to load it
const CFO_LIMIT = 10000

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">{label}</dt>
      <dd className="mt-1 text-sm font-semibold text-foreground">{children}</dd>
    </div>
  )
}

function Confidence({ value }: { value: number }) {
  const pct = Math.round(value * 100)
  return (
    <div className="flex items-center gap-2">
      <div role="progressbar" aria-label="Extraction confidence" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} className="h-1.5 w-20 overflow-hidden rounded-full bg-muted">
        <div className={cn('h-full rounded-full', pct >= 80 ? 'bg-success' : pct >= 50 ? 'bg-warning' : 'bg-danger')} style={{ width: `${pct}%` }} />
      </div>
      <span className="num">{pct}%</span>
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
    <Card>
      <CardHeader title="Payment" icon={Banknote} action={<StatusBadge status={data.status} />} />
      <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <Fact label="Reference"><span className="font-mono text-xs">{data.reference}</span></Fact>
        <Fact label="Amount"><span className="num">{formatMoney(data.amount, data.currency)}</span></Fact>
        <Fact label="Completed">{formatDateTime(data.completedAt)}</Fact>
        <Fact label="Processed by">{data.processedBy ?? '—'}</Fact>
      </dl>
      {data.failureReason && <p className="mt-3 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{data.failureReason}</p>}
    </Card>
  )
}

function DetailSkeleton() {
  return (
    <PageShell title="Invoice">
      <div className="space-y-6" aria-busy="true">
        <Skeleton className="h-24 w-full" />
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
          <div className="space-y-6"><Skeleton className="h-40 w-full" /><Skeleton className="h-72 w-full" /></div>
          <div className="space-y-6"><Skeleton className="h-96 w-full" /><Skeleton className="h-48 w-full" /></div>
        </div>
      </div>
    </PageShell>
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
  const [chatOpen, setChatOpen] = useState(false)
  const [chatMounted, setChatMounted] = useState(false)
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

  if (isLoading) return <DetailSkeleton />
  if (error || !inv) {
    const notFound = errorStatus(error) === 404
    return (
      <PageShell title="Invoice">
        <div className="surface">
          {notFound ? (
            <EmptyState icon={FileSearch} title="Invoice not found" hint="It may have been removed, or the link is wrong."
              action={<Link to="/invoices"><Button icon={ArrowLeft}>Back to invoices</Button></Link>} />
          ) : (
            <div className="space-y-4 p-6">
              <ErrorNote>{errorDetail(error, 'Could not load invoice.')}</ErrorNote>
              <Link to="/invoices"><Button icon={ArrowLeft}>Back to invoices</Button></Link>
            </div>
          )}
        </div>
      </PageShell>
    )
  }

  const items = inv.items ?? []
  const role = user?.role ?? ''
  const isPending = inv.status === 'PENDING'
  const needsCfo = Number(inv.totalAmount) > CFO_LIMIT && !canApproveLarge
  const approveDisabled = !isPending || !canDecide || needsCfo
  const rejectDisabled = !isPending || !canDecide
  const why = !isPending
    ? `Only PENDING invoices can be approved or rejected (this one is ${inv.status}).`
    : !canDecide ? `Your role (${role || 'unknown'}) cannot approve or reject invoices.`
    : needsCfo ? `Invoices over ${formatMoney(CFO_LIMIT, inv.currency)} need CFO approval.` : ''
  const uploaded = inv.source === 'UPLOAD'
  const overdue = isOverdue(inv)
  const docName = inv.documentKey?.split('/').pop()

  return (
    <PageShell
      title={inv.invoiceNumber}
      actions={
        <>
          {inv.documentKey && <Button icon={Eye} onClick={viewDocument} loading={docLoading}>{docLoading ? 'Loading…' : 'View document'}</Button>}
          <Button variant="danger" icon={XCircle} onClick={() => setModal('reject')} disabled={rejectDisabled} title={why || undefined}>Reject</Button>
          <Button variant="success" icon={CheckCircle2} onClick={() => setModal('approve')} disabled={approveDisabled} title={why || undefined}>Approve</Button>
        </>
      }
    >
      <div className="-mt-3 mb-5 flex animate-fade-up flex-wrap items-center gap-x-4 gap-y-2">
        <Link to="/invoices" className="inline-flex items-center gap-1.5 rounded-lg text-sm font-medium text-muted-foreground transition-colors hover:text-foreground">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />Back to invoices
        </Link>
        <span className="flex min-w-0 items-center gap-2">
          <Avatar name={inv.vendorName} size="sm" />
          <span className="truncate text-sm font-semibold">{inv.vendorName}</span>
        </span>
        <StatusBadge status={inv.status} />
      </div>
      {why && <p className="-mt-2 mb-4 text-xs text-muted-foreground">{why}</p>}
      {docError && <div className="mb-4"><ErrorNote>{docError}</ErrorNote></div>}

      <Card className="mb-6">
        <Stepper inv={inv} />
        {inv.rejectionReason && (
          <p className="mt-5 flex items-start gap-2 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
            <XCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /><span>Rejected: {inv.rejectionReason}</span>
          </p>
        )}
      </Card>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
        <div className="min-w-0 space-y-6">
          <Card>
            <CardHeader title="Key facts" subtitle={`Created ${formatDateTime(inv.createdAt)} by ${inv.createdBy}`} icon={Receipt} />
            <dl className="grid grid-cols-2 gap-x-4 gap-y-5 sm:grid-cols-3">
              <Fact label="Issue date">{formatDate(inv.issueDate)}</Fact>
              <Fact label="Due date">
                {overdue ? (
                  <span className="inline-flex flex-wrap items-center gap-1.5 text-danger">
                    <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />{formatDate(inv.dueDate)}
                    <span className="rounded bg-danger-soft px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide">Overdue</span>
                  </span>
                ) : formatDate(inv.dueDate)}
              </Fact>
              <Fact label="Currency">{inv.currency}</Fact>
              <Fact label="Source">
                <span className="inline-flex items-center gap-1.5">
                  {uploaded ? <FileText className="h-4 w-4 text-muted-foreground" aria-hidden="true" /> : <PenLine className="h-4 w-4 text-muted-foreground" aria-hidden="true" />}
                  {uploaded ? 'Uploaded' : 'Manual'}
                </span>
              </Fact>
              <Fact label="Approved by">{inv.approvedBy ?? '—'}</Fact>
              {inv.extractionConfidence != null && uploaded && <Fact label="Extraction confidence"><Confidence value={inv.extractionConfidence} /></Fact>}
            </dl>
          </Card>

          <section className="surface animate-fade-up overflow-hidden" aria-labelledby="line-items-h">
            <div className="p-5 pb-3"><h2 id="line-items-h" className="text-sm font-bold tracking-tight">Line items</h2></div>
            {items.length === 0 ? <EmptyState icon={Receipt} title="No line items" /> : (
              <div className="overflow-x-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40" tabIndex={0} role="region" aria-label="Line items table">
                <table className="dt">
                  <thead>
                    <tr>
                      <th>Description</th>
                      <th className="!text-right">Qty</th>
                      <th className="!text-right">Unit price</th>
                      <th className="!text-right">Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((it, i) => (
                      <tr key={it.id ?? i}>
                        <td>{it.description}</td>
                        <td className="r">{it.quantity}</td>
                        <td className="r">{formatMoney(it.unitPrice, inv.currency)}</td>
                        <td className="r font-semibold">{formatMoney(it.lineTotal ?? it.quantity * it.unitPrice, inv.currency)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <dl className="ml-auto w-full max-w-xs space-y-1.5 border-t bg-muted/40 px-5 py-4 text-sm sm:rounded-bl-xl">
              <div className="flex justify-between"><dt className="text-muted-foreground">Subtotal</dt><dd className="num font-medium">{formatMoney(inv.subtotal, inv.currency)}</dd></div>
              <div className="flex justify-between"><dt className="text-muted-foreground">Tax</dt><dd className="num font-medium">{formatMoney(inv.taxAmount, inv.currency)}</dd></div>
              <div className="flex justify-between border-t pt-2"><dt className="font-semibold">Total</dt><dd className="num text-lg font-bold">{formatMoney(inv.totalAmount, inv.currency)}</dd></div>
            </dl>
          </section>

          {inv.paymentId != null && <PaymentInfo paymentId={inv.paymentId} />}

          {inv.documentKey && (
            <Card>
              <CardHeader title="Document" icon={FileText} />
              <div className="flex flex-wrap items-center gap-3 rounded-lg border bg-muted/40 px-3 py-2.5">
                <FileText className="h-5 w-5 shrink-0 text-brand" aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate text-sm font-medium">{docName}</span>
                <Button size="sm" icon={Eye} onClick={viewDocument} loading={docLoading}>View</Button>
              </div>
              {doc && (
                <p className="mt-3 text-sm text-muted-foreground">
                  Document ready:{' '}
                  <a href={doc.url} target="_blank" rel="noopener" className="link">open in new tab</a>
                  {' · '}
                  <a href={doc.url} download={doc.name} className="link">download</a>
                </p>
              )}
            </Card>
          )}

          <section className="surface animate-fade-up">
            <button
              type="button"
              aria-expanded={chatOpen}
              aria-controls="invoice-chat"
              onClick={() => { setChatOpen((o) => !o); setChatMounted(true) }}
              className="flex w-full items-center gap-3 rounded-xl p-5 text-left"
            >
              <span className="grid h-9 w-9 place-items-center rounded-xl bg-muted text-muted-foreground"><MessageSquare className="h-[18px] w-[18px]" aria-hidden="true" /></span>
              <span className="flex-1">
                <span className="block text-sm font-bold tracking-tight">Ask AI about this invoice</span>
                <span className="block text-xs text-muted-foreground">Review it, check policy compliance or pull the audit trail</span>
              </span>
              <ChevronDown className={cn('h-5 w-5 text-muted-foreground transition-transform', chatOpen && 'rotate-180')} aria-hidden="true" />
            </button>
            <div id="invoice-chat" hidden={!chatOpen} className="border-t p-5">
              {chatMounted && (
                <AiChat
                  invoiceId={inv.id}
                  heightClass="h-[420px]"
                  title="Invoice assistant"
                  greeting={`Ask me anything about invoice ${inv.invoiceNumber}.`}
                  suggestions={['Review this invoice', 'Is this invoice compliant with policy?', 'Show the audit trail for this invoice']}
                />
              )}
            </div>
          </section>
        </div>

        <div className="min-w-0 space-y-6 lg:sticky lg:top-20 lg:self-start">
          <RiskPanel inv={inv} refetch={() => refetch()} fetching={isFetching} />
          <AuditTimeline invoiceId={inv.id} />
        </div>
      </div>

      {modal && <ActionModal kind={modal} inv={inv} onClose={() => setModal(null)} />}
    </PageShell>
  )
}
