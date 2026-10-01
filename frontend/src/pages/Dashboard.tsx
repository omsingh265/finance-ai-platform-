import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import api from '../lib/axios'
import { useAuthStore } from '../store/authStore'
import { formatMoney, timeAgo } from '../lib/format'
import type { AuditLog, InvoiceStats, PageResponse, PaymentStats } from '../lib/types'
import AiChat from '../components/AiChat'
import { useAiModel } from '../lib/ai'
import { useCan } from '../lib/permissions'
import { POLL, usePolledQuery } from '../lib/polling'
import { AI_PORT, GATEWAY_PORT, KAFKA_UI_URL, MINIO_URL, SWAGGER_URL } from '../lib/config'
import { StatCard } from '../components/ui'

interface ServiceStatus {
  name: string
  url: string
  port: string
}

const SERVICES: ServiceStatus[] = [
  { name: 'API Gateway', url: '/actuator/health', port: GATEWAY_PORT },
  { name: 'AI Service (via gateway)', url: '/ai/health', port: AI_PORT },
]

function useServiceHealth(url: string) {
  return usePolledQuery<{ status?: string }>({
    queryKey: ['health', url],
    queryFn: () => api.get(url).then(r => r.data),
    retry: 1,
    staleTime: 0,
    pollMs: POLL.slow,
  })
}

function StatusDot({ status }: { status: 'loading' | 'up' | 'down' | 'degraded' }) {
  const colors = {
    loading: 'bg-gray-300 animate-pulse',
    up:      'bg-green-500',
    degraded:'bg-yellow-400',
    down:    'bg-red-500',
  }
  return <span aria-hidden="true" className={`inline-block w-2 h-2 rounded-full ${colors[status]}`} />
}

function ServiceCard({ name, url, port }: ServiceStatus) {
  const { data, isLoading, isError } = useServiceHealth(url)
  const status = isLoading ? 'loading' : isError ? 'down' : ['UP', 'ok', 'OK', 'healthy'].includes(data?.status ?? '') ? 'up' : 'degraded'
  const label = isLoading ? 'Checking…' : isError ? 'Offline' : data?.status ?? 'Unknown'

  return (
    <div className="bg-white rounded-xl border p-4 flex items-center justify-between">
      <div>
        <p className="text-sm font-semibold text-gray-800">{name}</p>
        <p className="text-xs text-gray-400 mt-0.5">:{port}</p>
      </div>
      <div className="flex items-center gap-2">
        <StatusDot status={status} />
        <span className={`text-sm font-medium ${
          status === 'up' ? 'text-green-600' :
          status === 'degraded' ? 'text-yellow-600' :
          status === 'loading' ? 'text-gray-400' : 'text-red-500'
        }`}>{label}</span>
      </div>
    </div>
  )
}

const STATUS_BARS: { key: keyof InvoiceStats; label: string; color: string }[] = [
  { key: 'pending', label: 'Pending', color: 'bg-yellow-400' },
  { key: 'approved', label: 'Approved', color: 'bg-blue-500' },
  { key: 'paid', label: 'Paid', color: 'bg-green-500' },
  { key: 'rejected', label: 'Rejected', color: 'bg-red-500' },
]

function InvoicesByStatus({ stats }: { stats?: InvoiceStats }) {
  const max = Math.max(1, ...STATUS_BARS.map((b) => Number(stats?.[b.key] ?? 0)))
  return (
    <div className="bg-white rounded-xl border p-5">
      <h2 className="text-sm font-semibold text-gray-500 uppercase tracking-wide mb-4">Invoices by status</h2>
      <div className="space-y-3">
        {STATUS_BARS.map((b) => {
          const v = Number(stats?.[b.key] ?? 0)
          return (
            <div key={b.key} className="flex items-center gap-3 text-sm">
              <span className="w-20 text-gray-500">{b.label}</span>
              <div className="flex-1 bg-gray-100 rounded-full h-3 overflow-hidden">
                <div className={`${b.color} h-3 rounded-full`} style={{ width: `${(v / max) * 100}%` }} />
              </div>
              <span className="w-8 text-right font-medium text-gray-800">{stats ? v : '—'}</span>
            </div>
          )
        })}
      </div>
    </div>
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
    <div className="bg-white rounded-xl border p-5">
      <div className="flex items-center justify-between mb-4">
        <h2 className="text-sm font-semibold text-gray-500 uppercase tracking-wide">Recent activity</h2>
        <Link to="/audit" className="text-xs text-blue-600 hover:underline">View all</Link>
      </div>
      {!allowed ? <p className="text-sm text-gray-500">Activity feed is not available for your role.</p>
        : isLoading ? <p className="text-sm text-gray-400">Loading…</p>
        : isError ? <p className="text-sm text-gray-500">Activity feed is not available for your role.</p>
        : rows.length === 0 ? <p className="text-sm text-gray-500">No activity yet.</p>
        : (
          <ul className="space-y-2.5">
            {rows.map((e) => (
              <li key={e.id} className="flex items-start justify-between gap-3 text-sm">
                <div className="min-w-0">
                  <p className="font-mono text-xs text-gray-800">{e.eventType}</p>
                  <p className="text-xs text-gray-400 truncate">{e.entityType} #{e.entityId} · {e.actor}</p>
                </div>
                <span className="text-xs text-gray-400 whitespace-nowrap">{timeAgo(e.occurredAt)}</span>
              </li>
            ))}
          </ul>
        )}
    </div>
  )
}

export default function Dashboard() {
  const user = useAuthStore((s) => s.user)
  const { data: model } = useAiModel()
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

  const i = inv.data
  const p = pay.data
  const metrics = [
    { label: 'Vendors', value: vendors.data?.totalElements ?? '—', sub: 'In vendor master' },
    { label: 'Invoices', value: i?.total ?? '—', sub: i ? `${i.pending} pending · ${formatMoney(i.pendingAmount)} awaiting approval` : undefined },
    { label: 'Paid', value: p ? formatMoney(p.totalPaid) : i ? formatMoney(i.paidAmount) : '—', sub: p ? `${p.completed} completed · ${p.failed} failed` : undefined },
    { label: 'High-risk invoices', value: i?.highRisk ?? '—', sub: 'Flagged by AI review' },
  ]

  return (
    <div className="min-h-screen bg-gray-50">
      <div className="max-w-7xl mx-auto px-6 py-8">
        <div className="mb-8">
          <h1 className="text-2xl font-bold text-gray-900">Welcome back, {user?.email?.split('@')[0] ?? 'Admin'}</h1>
          <p className="text-sm text-gray-500 mt-1">Finance AI Platform · Enterprise Automation</p>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
          {metrics.map((m) => <StatCard key={m.label} label={m.label} value={m.value} sub={m.sub} />)}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 mb-8">
          <InvoicesByStatus stats={i} />
          <RecentActivity />
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2">
            <h2 className="text-sm font-semibold text-gray-500 uppercase tracking-wide mb-3">AI Assistant</h2>
            <AiChat />
          </div>

          <div className="space-y-6">
            <div>
              <h2 className="text-sm font-semibold text-gray-500 uppercase tracking-wide mb-3">Service Health</h2>
              <div className="space-y-2">
                {SERVICES.map((s) => <ServiceCard key={s.name} {...s} />)}
              </div>
            </div>

            <div className="bg-white rounded-xl border p-5">
              <h2 className="text-sm font-semibold text-gray-500 uppercase tracking-wide mb-4">Platform</h2>
              <div className="space-y-2 text-sm">
                {[
                  ['Stack', 'Java 21 · Spring Boot 3.3'],
                  ['AI', `${model ?? 'mock:rules'} · LangGraph`],
                  ['Vector DB', 'Qdrant'],
                  ['Auth', 'JWT · Redis'],
                  ['Build', 'Demo build'],
                ].map(([k, v]) => (
                  <div key={k} className="flex justify-between">
                    <span className="text-gray-500">{k}</span>
                    <span className="text-gray-800 font-medium text-right">{v}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="bg-white rounded-xl border p-5">
              <h2 className="text-sm font-semibold text-gray-500 uppercase tracking-wide mb-4">Quick Actions</h2>
              <div className="space-y-2">
                {[
                  { label: 'Invoices', href: '/invoices', color: 'bg-blue-50 text-blue-700 hover:bg-blue-100' },
                  { label: 'Manage Vendors', href: '/vendors', color: 'bg-blue-50 text-blue-700 hover:bg-blue-100' },
                  { label: 'AI Docs (Swagger)', href: SWAGGER_URL, color: 'bg-violet-50 text-violet-700 hover:bg-violet-100', external: true },
                  { label: 'Kafka UI', href: KAFKA_UI_URL, color: 'bg-orange-50 text-orange-700 hover:bg-orange-100', external: true },
                  { label: 'MinIO console', href: MINIO_URL, color: 'bg-rose-50 text-rose-700 hover:bg-rose-100', external: true },
                ].map((a) =>
                  a.external ? (
                    <a key={a.label} href={a.href} target="_blank" rel="noopener noreferrer"
                      className={`block rounded-lg px-4 py-2.5 text-sm font-medium transition-colors ${a.color}`}>{a.label} ↗</a>
                  ) : (
                    <Link key={a.label} to={a.href} className={`block rounded-lg px-4 py-2.5 text-sm font-medium transition-colors ${a.color}`}>{a.label}</Link>
                  ),
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
