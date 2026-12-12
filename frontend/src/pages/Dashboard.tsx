import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { AlertTriangle, ArrowRight, Building2, Clock, FileText, History, PartyPopper, ShieldAlert, Sparkles, TrendingUp, Wallet } from 'lucide-react'
import api from '../lib/axios'
import { useAuthStore } from '../store/authStore'
import { formatMoney, timeAgo } from '../lib/format'
import type { AuditLog, Invoice, InvoiceStats, InvoiceTrendPoint, PageResponse, PaymentStats } from '../lib/types'
import AiChat from '../components/AiChat'
import { useCan } from '../lib/permissions'
import { POLL, usePolledQuery } from '../lib/polling'
import { cn } from '../lib/utils'
import { Avatar, Card, CardHeader, EmptyState, ErrorNote, PageShell, RiskBadge, Skeleton, StatCard, type Tone } from '../components/ui'
import { AreaChart, Donut, StackedBar } from '../components/charts'
import { compact } from '../components/charts/util'
import {
  entityLink, eventLook, eventTitle, failedPayments, greeting, riskSegments, statusSlices, summarySentence, trendSeries,
} from './dashboard/logic'

const money = (n: number) => `$${compact.format(n)}`
const delay = (ms: number) => ({ animationDelay: `${ms}ms` })

const TONE_CHIP: Record<Tone, string> = {
  neutral: 'bg-muted text-muted-foreground',
  brand: 'bg-chart-1/15 text-brand',
  success: 'bg-success-soft text-success',
  warning: 'bg-warning-soft text-warning',
  danger: 'bg-danger-soft text-danger',
  info: 'bg-info-soft text-info',
}

function useTrend() {
  return usePolledQuery<InvoiceTrendPoint[]>({
    queryKey: ['invoice-trend', 6],
    queryFn: () => api.get('/invoices/stats/trend', { params: { months: 6 } }).then((r) => r.data),
    pollMs: POLL.slow,
  })
}

function AttentionRow({ to, icon: Icon, tone, title, detail, cta, trailing }: {
  to: string; icon: typeof AlertTriangle; tone: Tone; title: string; detail: string; cta: string; trailing?: React.ReactNode
}) {
  return (
    <li>
      <Link to={to} className="group flex items-center gap-3 rounded-xl px-2 py-2.5 transition-colors hover:bg-muted">
        <span className={cn('grid h-9 w-9 shrink-0 place-items-center rounded-xl', TONE_CHIP[tone])}>
          <Icon className="h-[18px] w-[18px]" aria-hidden="true" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold">{title}</span>
          <span className="block truncate text-xs text-muted-foreground">{detail}</span>
        </span>
        {trailing}
        <span className="hidden shrink-0 items-center gap-1 text-xs font-semibold text-brand sm:inline-flex">
          {cta}<ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
        </span>
      </Link>
    </li>
  )
}

function NeedsAttention({ stats, pay, statsError }: { stats?: InvoiceStats; pay?: PaymentStats; statsError: boolean }) {
  const risky = useQuery<PageResponse<Invoice>>({
    queryKey: ['invoices', 'attention'],
    queryFn: () => api.get('/invoices', { params: { riskLevel: 'HIGH', status: 'PENDING', size: 5 } }).then((r) => r.data),
    refetchInterval: POLL.normal,
  })
  const items = risky.data?.content ?? []
  const failed = failedPayments(pay)
  const stale = stats?.approvedStaleCount ?? 0
  const loading = risky.isLoading
  const nothing = !loading && items.length === 0 && failed === 0 && stale === 0

  return (
    <Card className="lg:col-span-3">
      <CardHeader title="Needs attention" subtitle="High-risk invoices, failed payments and stuck approvals" icon={AlertTriangle} />
      {risky.isError && <ErrorNote>Could not load high-risk invoices.</ErrorNote>}
      {loading ? (
        <div className="space-y-3">{[0, 1, 2].map((k) => <Skeleton key={k} className="h-11 w-full" />)}</div>
      ) : nothing && !risky.isError ? (
        <EmptyState icon={PartyPopper} title="All clear" hint={statsError ? 'Stats are unavailable right now.' : 'No risky invoices, failed payments or stuck approvals. Nice work.'} />
      ) : (
        <ul className="-mx-2 space-y-0.5">
          {items.map((inv) => (
            <li key={inv.id}>
              <Link to={`/invoices/${inv.id}`} className="group flex items-center gap-3 rounded-xl px-2 py-2.5 transition-colors hover:bg-muted">
                <Avatar name={inv.vendorName} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold">{inv.invoiceNumber}</span>
                  <span className="block truncate text-xs text-muted-foreground">{inv.vendorName}</span>
                </span>
                <span className="num text-sm font-semibold">{formatMoney(inv.totalAmount, inv.currency)}</span>
                <RiskBadge level={inv.riskLevel} score={inv.riskScore} />
                <span className="hidden shrink-0 items-center gap-1 text-xs font-semibold text-brand sm:inline-flex">
                  Review<ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
                </span>
              </Link>
            </li>
          ))}
          {failed > 0 && (
            <AttentionRow to="/payments" icon={Wallet} tone="danger" cta="Open payments"
              title={`${failed} failed ${failed === 1 ? 'payment' : 'payments'}`} detail="A CFO or admin can retry them from Payments" />
          )}
          {stale > 0 && (
            <AttentionRow to="/invoices?status=APPROVED" icon={Clock} tone="warning" cta="View invoices"
              title={`${stale} stale ${stale === 1 ? 'approval' : 'approvals'}`} detail="Approved over 10 minutes ago and still unpaid" />
          )}
        </ul>
      )}
    </Card>
  )
}

function RecentActivity() {
  const allowed = useCan('audit:read')
  const { data, isLoading, isError } = usePolledQuery<PageResponse<AuditLog>>({
    queryKey: ['audit', 'recent'],
    queryFn: () => api.get('/audit', { params: { size: 8 } }).then((r) => r.data),
    retry: false,
    enabled: allowed,
    pollMs: POLL.normal,
  })
  const rows = data?.content ?? []
  return (
    <Card className="lg:col-span-3">
      <CardHeader title="Recent activity" subtitle="Latest events across the platform" icon={History}
        action={allowed ? <Link to="/audit" className="link text-xs font-semibold">View all</Link> : undefined} />
      {!allowed || isError ? (
        <EmptyState icon={History} title="Activity feed unavailable" hint="Activity feed is not available for your role." />
      ) : isLoading ? (
        <div className="space-y-4">{[0, 1, 2, 3].map((k) => <Skeleton key={k} className="h-10 w-full" />)}</div>
      ) : rows.length === 0 ? (
        <EmptyState icon={History} title="No activity yet" hint="Events appear here as invoices and payments move through the platform." />
      ) : (
        <ol className="relative">
          {rows.map((e, idx) => {
            const { icon: Icon, tone } = eventLook(e.eventType)
            return (
              <li key={e.id} className="relative flex gap-3 pb-4 last:pb-0">
                {idx < rows.length - 1 && <span aria-hidden="true" className="absolute left-[17px] top-9 bottom-0 w-px bg-border" />}
                <span className={cn('relative z-10 grid h-9 w-9 shrink-0 place-items-center rounded-full', TONE_CHIP[tone])}>
                  <Icon className="h-4 w-4" aria-hidden="true" />
                </span>
                <div className="min-w-0 flex-1 pt-0.5">
                  <div className="flex items-start justify-between gap-3">
                    <p className="truncate text-sm font-semibold">{eventTitle(e.eventType)}</p>
                    <time dateTime={e.occurredAt} className="shrink-0 text-xs text-muted-foreground">{timeAgo(e.occurredAt)}</time>
                  </div>
                  <p className="truncate text-xs text-muted-foreground">
                    <Link to={entityLink(e.entityType, e.entityId)} className="link font-medium">{e.entityType.toLowerCase()} #{e.entityId}</Link>
                    {' · '}{e.actor}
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

export default function Dashboard() {
  const user = useAuthStore((s) => s.user)
  const name = user?.email?.split('@')[0] ?? 'there'
  const vendors = useQuery<{ totalElements: number }>({
    queryKey: ['vendor-stats'],
    queryFn: () => api.get('/vendors', { params: { size: 1 } }).then((r) => r.data),
    staleTime: 60_000,
  })
  const inv = usePolledQuery<InvoiceStats>({
    queryKey: ['invoice-stats'],
    queryFn: () => api.get('/invoices/stats').then((r) => r.data),
    pollMs: POLL.normal,
  })
  const pay = usePolledQuery<PaymentStats>({
    queryKey: ['payment-stats'],
    queryFn: () => api.get('/payments/stats').then((r) => r.data),
    pollMs: POLL.normal,
  })
  const trend = useTrend()

  const i = inv.data
  const p = pay.data
  const series = trendSeries(trend.data)
  const now = new Date()
  const dash = (v: number | undefined, isError: boolean) => (isError ? '—' : v ?? '—')

  return (
    <PageShell
      title={`${greeting(now.getHours())}, ${name}`}
      subtitle={`${now.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })} · ${summarySentence(i, p?.failed)}`}
    >
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Vendors" icon={Building2} tone="brand" loading={vendors.isLoading}
          value={dash(vendors.data?.totalElements, vendors.isError)} sub="In vendor master" />
        <div style={delay(60)} className="animate-fade-up">
          <StatCard label="Invoices" icon={FileText} tone="brand" loading={inv.isLoading}
            value={dash(i?.total, inv.isError)} spark={series.counts}
            sub={i ? `${i.pending} pending · $${compact.format(i.pendingAmount)} due` : undefined} />
        </div>
        <div style={delay(120)} className="animate-fade-up">
          <StatCard label="Paid" icon={Wallet} tone="success" loading={pay.isLoading && inv.isLoading}
            value={p ? p.totalPaid : i ? i.paidAmount : '—'} format={(n) => (n >= 10_000 ? `$${Math.round(n / 1000).toLocaleString('en-US')}K` : formatMoney(n))} spark={series.paid}
            sub={p ? `${p.completed} done · ${p.failed} failed` : undefined} />
        </div>
        <div style={delay(180)} className="animate-fade-up">
          <StatCard label="High-risk" icon={ShieldAlert} tone={(i?.highRisk ?? 0) > 0 ? 'danger' : 'success'} loading={inv.isLoading}
            value={dash(i?.highRisk, inv.isError)} sub="Flagged by AI review" />
        </div>
      </div>

      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-5">
        <Card className="lg:col-span-3">
          <CardHeader title="Spend trend" subtitle="Invoiced vs paid, last 6 months" icon={TrendingUp} />
          {trend.isLoading ? <Skeleton className="h-60 w-full" />
            : trend.isError ? <ErrorNote>Could not load the spend trend.</ErrorNote>
            : !series.hasData ? <EmptyState icon={TrendingUp} title="No invoices yet" hint="Spend appears here once invoices are issued." />
            : (
              <>
                <AreaChart name="Spend trend, invoiced versus paid" labels={series.labels} format={money} series={[
                  { key: 'invoiced', label: 'Invoiced', color: 'var(--chart-1)', values: series.invoiced },
                  { key: 'paid', label: 'Paid', color: 'var(--chart-2)', values: series.paid },
                ]} />
              </>
            )}
        </Card>
        <Card className="flex flex-col lg:col-span-2">
          <CardHeader title="Invoices by status" subtitle="All invoices on record" icon={FileText} />
          <div className="flex flex-1 items-center justify-center">
            {inv.isLoading ? <Skeleton className="h-40 w-full" />
              : inv.isError ? <ErrorNote>Could not load invoice stats.</ErrorNote>
              : <Donut name="Invoices by status" centerLabel="invoices" slices={statusSlices(i)} />}
          </div>
        </Card>
      </div>

      <div className="mt-6 grid grid-cols-1 items-start gap-6 lg:grid-cols-5">
        <Card className="lg:col-span-2">
          <CardHeader title="Risk breakdown" subtitle="AI fraud score per invoice" icon={ShieldAlert} />
          {inv.isLoading ? <Skeleton className="h-16 w-full" />
            : inv.isError || !i?.riskCounts ? <ErrorNote>Risk data is unavailable.</ErrorNote>
            : <StackedBar name="Risk breakdown" segments={riskSegments(i.riskCounts)} />}
        </Card>
        <NeedsAttention stats={i} pay={p} statsError={inv.isError} />
      </div>

      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-5">
        <RecentActivity />
        <section className="animate-fade-up lg:col-span-2" style={delay(80)} aria-labelledby="ai-heading">
          <h2 id="ai-heading" className="mb-3 flex items-center gap-2 text-sm font-bold tracking-tight">
            <Sparkles className="h-4 w-4 text-brand" aria-hidden="true" />AI assistant
          </h2>
          <AiChat />
        </section>
      </div>
    </PageShell>
  )
}
