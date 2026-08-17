import { useState, useRef, useEffect } from 'react'
import { useQuery, useMutation } from '@tanstack/react-query'
import api from '../lib/axios'
import { useAuthStore } from '../store/authStore'

interface ServiceStatus {
  name: string
  url: string
  port: string
}

const SERVICES: ServiceStatus[] = [
  { name: 'API Gateway', url: '/api/actuator/health', port: '8080' },
  { name: 'AI Service', url: '/api/ai/health', port: '8000' },
]

function useServiceHealth(url: string) {
  return useQuery({
    queryKey: ['health', url],
    queryFn: () => api.get(url).then(r => r.data),
    retry: 1,
    staleTime: 0,
    refetchInterval: 30_000,
  })
}

function StatusDot({ status }: { status: 'loading' | 'up' | 'down' | 'degraded' }) {
  const colors = {
    loading: 'bg-gray-300 animate-pulse',
    up:      'bg-green-500',
    degraded:'bg-yellow-400',
    down:    'bg-red-500',
  }
  return <span className={`inline-block w-2 h-2 rounded-full ${colors[status]}`} />
}

function ServiceCard({ name, url, port }: ServiceStatus) {
  const { data, isLoading, isError } = useServiceHealth(url)
  const status = isLoading ? 'loading' : isError ? 'down' : data?.status === 'UP' || data?.status === 'ok' ? 'up' : 'degraded'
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

interface VendorStats {
  totalElements: number
}

function useVendorStats() {
  return useQuery<VendorStats>({
    queryKey: ['vendor-stats'],
    queryFn: () => api.get('/vendors?size=1').then(r => r.data),
    staleTime: 60_000,
  })
}

interface ChatMessage {
  role: 'user' | 'assistant'
  content: string
}

function AiChatPanel() {
  const [messages, setMessages] = useState<ChatMessage[]>([
    { role: 'assistant', content: 'Hello! I\'m FinanceAI. Ask me about invoices, vendors, cash flow, compliance, or anything finance-related.' }
  ])
  const [input, setInput] = useState('')
  const bottomRef = useRef<HTMLDivElement>(null)

  const mutation = useMutation({
    mutationFn: (message: string) =>
      api.post('/ai/chat', { message }).then(r => r.data),
    onSuccess: (data) => {
      setMessages(m => [...m, { role: 'assistant', content: data.reply }])
    },
    onError: (err: any) => {
      const detail = err.response?.data?.detail ?? 'AI service unavailable. Configure OPENAI_API_KEY to enable.'
      setMessages(m => [...m, { role: 'assistant', content: `⚠️ ${detail}` }])
    },
  })

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages])

  function send() {
    const msg = input.trim()
    if (!msg || mutation.isPending) return
    setMessages(m => [...m, { role: 'user', content: msg }])
    setInput('')
    mutation.mutate(msg)
  }

  return (
    <div className="bg-white rounded-xl border flex flex-col h-[480px]">
      <div className="px-5 py-4 border-b flex items-center gap-2">
        <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-blue-500 to-violet-600 flex items-center justify-center text-white text-xs font-bold">AI</div>
        <div>
          <p className="text-sm font-semibold text-gray-900">FinanceAI Assistant</p>
          <p className="text-xs text-gray-400">Powered by GPT-4o-mini · LangGraph</p>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-4 py-4 space-y-3">
        {messages.map((m, i) => (
          <div key={i} className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
            <div className={`max-w-[80%] rounded-2xl px-4 py-2.5 text-sm leading-relaxed ${
              m.role === 'user'
                ? 'bg-blue-600 text-white rounded-br-sm'
                : 'bg-gray-100 text-gray-800 rounded-bl-sm'
            }`}>
              {m.content}
            </div>
          </div>
        ))}
        {mutation.isPending && (
          <div className="flex justify-start">
            <div className="bg-gray-100 rounded-2xl rounded-bl-sm px-4 py-2.5">
              <div className="flex gap-1 items-center">
                <span className="w-1.5 h-1.5 rounded-full bg-gray-400 animate-bounce" style={{ animationDelay: '0ms' }} />
                <span className="w-1.5 h-1.5 rounded-full bg-gray-400 animate-bounce" style={{ animationDelay: '150ms' }} />
                <span className="w-1.5 h-1.5 rounded-full bg-gray-400 animate-bounce" style={{ animationDelay: '300ms' }} />
              </div>
            </div>
          </div>
        )}
        <div ref={bottomRef} />
      </div>

      <div className="px-4 py-3 border-t flex gap-2">
        <input
          type="text"
          value={input}
          onChange={e => setInput(e.target.value)}
          onKeyDown={e => e.key === 'Enter' && send()}
          placeholder="Ask about invoices, vendors, cash flow…"
          className="flex-1 border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
        />
        <button
          onClick={send}
          disabled={!input.trim() || mutation.isPending}
          className="bg-blue-600 text-white px-4 py-2 rounded-lg text-sm font-medium hover:bg-blue-700 disabled:opacity-40 transition-colors"
        >
          Send
        </button>
      </div>
    </div>
  )
}

export default function Dashboard() {
  const user = useAuthStore(s => s.user)
  const { data: vendorStats } = useVendorStats()

  const metrics = [
    { label: 'Total Vendors', value: vendorStats?.totalElements ?? '—', sub: 'Active in system' },
    { label: 'Invoices', value: '—', sub: 'Coming in M4' },
    { label: 'Payments', value: '—', sub: 'Coming in M5' },
    { label: 'AI Queries', value: '—', sub: 'This month' },
  ]

  return (
    <div className="min-h-screen bg-gray-50">
      <div className="max-w-7xl mx-auto px-6 py-8">

        {/* Header */}
        <div className="mb-8">
          <h1 className="text-2xl font-bold text-gray-900">
            Welcome back, {user?.email?.split('@')[0] ?? 'Admin'}
          </h1>
          <p className="text-sm text-gray-500 mt-1">Finance AI Platform · Enterprise Automation</p>
        </div>

        {/* Metric Cards */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-8">
          {metrics.map(m => (
            <div key={m.label} className="bg-white rounded-xl border p-5">
              <p className="text-xs text-gray-500 font-medium uppercase tracking-wide">{m.label}</p>
              <p className="text-3xl font-bold text-gray-900 mt-1">{m.value}</p>
              <p className="text-xs text-gray-400 mt-1">{m.sub}</p>
            </div>
          ))}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* AI Chat — takes 2/3 width */}
          <div className="lg:col-span-2">
            <h2 className="text-sm font-semibold text-gray-500 uppercase tracking-wide mb-3">AI Assistant</h2>
            <AiChatPanel />
          </div>

          {/* Right column */}
          <div className="space-y-6">
            {/* Service Status */}
            <div>
              <h2 className="text-sm font-semibold text-gray-500 uppercase tracking-wide mb-3">Service Health</h2>
              <div className="space-y-2">
                {SERVICES.map(s => <ServiceCard key={s.name} {...s} />)}
              </div>
            </div>

            {/* Platform Info */}
            <div className="bg-white rounded-xl border p-5">
              <h2 className="text-sm font-semibold text-gray-500 uppercase tracking-wide mb-4">Platform</h2>
              <div className="space-y-2 text-sm">
                {[
                  ['Stack', 'Java 21 · Spring Boot 3.3'],
                  ['AI', 'GPT-4o-mini · LangGraph'],
                  ['Vector DB', 'Qdrant'],
                  ['Auth', 'JWT · Redis'],
                  ['Milestone', 'M3 — Vendor Management'],
                ].map(([k, v]) => (
                  <div key={k} className="flex justify-between">
                    <span className="text-gray-500">{k}</span>
                    <span className="text-gray-800 font-medium text-right">{v}</span>
                  </div>
                ))}
              </div>
            </div>

            {/* Quick Actions */}
            <div className="bg-white rounded-xl border p-5">
              <h2 className="text-sm font-semibold text-gray-500 uppercase tracking-wide mb-4">Quick Actions</h2>
              <div className="space-y-2">
                {[
                  { label: 'Manage Vendors', href: '/vendors', color: 'bg-blue-50 text-blue-700 hover:bg-blue-100' },
                  { label: 'AI Docs (Swagger)', href: 'http://localhost:8000/docs', color: 'bg-violet-50 text-violet-700 hover:bg-violet-100', external: true },
                  { label: 'Kafka UI', href: 'http://localhost:8090', color: 'bg-orange-50 text-orange-700 hover:bg-orange-100', external: true },
                ].map(a => (
                  <a
                    key={a.label}
                    href={a.href}
                    target={a.external ? '_blank' : undefined}
                    rel={a.external ? 'noreferrer' : undefined}
                    className={`block rounded-lg px-4 py-2.5 text-sm font-medium transition-colors ${a.color}`}
                  >
                    {a.label} {a.external && '↗'}
                  </a>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
