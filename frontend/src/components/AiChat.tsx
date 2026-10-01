import { useEffect, useRef, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import api from '../lib/axios'
import { errorDetail, errorStatus, type ChatResponse } from '../lib/types'
import { AI_MODEL_KEY, SUGGESTIONS, useAiModel } from '../lib/ai'
import Markdown from './Markdown'

interface ChatMessage {
  role: 'user' | 'assistant'
  content: string
  meta?: ChatResponse
  error?: boolean
}

function MetaBlock({ meta }: { meta: ChatResponse }) {
  const [open, setOpen] = useState(false)
  const tools = meta.tools_used ?? []
  const trace = meta.trace ?? []
  return (
    <div className="mt-2 text-xs text-gray-500">
      <div className="flex items-center gap-2 flex-wrap">
        {meta.agent && <span className="bg-violet-100 text-violet-700 px-2 py-0.5 rounded-full font-medium">{meta.agent}</span>}
        {(meta.agents_used ?? []).filter((a) => a !== meta.agent).map((a) => (
          <span key={a} className="bg-gray-200 text-gray-600 px-2 py-0.5 rounded-full">{a}</span>
        ))}
        {meta.model && <span className="text-gray-400">{meta.model}</span>}
        {(tools.length > 0 || trace.length > 0) && (
          <button onClick={() => setOpen((o) => !o)} className="text-blue-600 hover:underline">
            {open ? 'Hide' : 'Show'} tools / trace ({tools.length})
          </button>
        )}
      </div>
      {open && (
        <div className="mt-2 bg-white rounded-lg border p-2 space-y-2">
          {tools.length > 0 && (
            <ul className="space-y-1">
              {tools.map((t, i) => (
                <li key={i} className="flex gap-2 items-start">
                  <span className={t.ok ? 'text-green-600' : 'text-red-600'}>{t.ok ? '✓' : '✗'}</span>
                  <span className="font-mono">{t.tool}</span>
                  {t.args != null && <span className="font-mono text-gray-400 break-all">{JSON.stringify(t.args)}</span>}
                </li>
              ))}
            </ul>
          )}
          {trace.length > 0 && (
            <ol className="list-decimal pl-5 space-y-0.5">
              {trace.map((s, i) => (
                <li key={i}>
                  <span className="font-medium">{String(s.step)}</span>
                  {s.agent ? ` · ${s.agent}` : ''}{s.detail ? ` — ${s.detail}` : ''}
                </li>
              ))}
            </ol>
          )}
        </div>
      )}
    </div>
  )
}

interface Props {
  invoiceId?: number
  heightClass?: string
  title?: string
  greeting?: string
  suggestions?: string[]
}

export default function AiChat({
  invoiceId, heightClass = 'h-[480px]', title = 'FinanceAI Assistant',
  greeting = "Hello! I'm FinanceAI. Ask me about invoices, vendors, payments, audit history or policy.",
  suggestions = SUGGESTIONS,
}: Props) {
  const qc = useQueryClient()
  const { data: model } = useAiModel()
  const [messages, setMessages] = useState<ChatMessage[]>([{ role: 'assistant', content: greeting }])
  const [input, setInput] = useState('')
  const [sessionId, setSessionId] = useState<string | undefined>()
  const bottomRef = useRef<HTMLDivElement>(null)

  const mutation = useMutation({
    mutationFn: (message: string) =>
      api.post<ChatResponse>('/ai/chat', { message, session_id: sessionId, ...(invoiceId != null ? { invoice_id: invoiceId } : {}) }, { timeout: 120_000 }).then((r) => r.data),
    onSuccess: (data) => {
      if (data.session_id) setSessionId(data.session_id)
      if (data.model) qc.setQueryData(AI_MODEL_KEY, data.model)
      setMessages((m) => [...m, { role: 'assistant', content: data.reply ?? '(empty reply)', meta: data }])
    },
    onError: (err: unknown) => {
      const status = errorStatus(err)
      const text = !status || status >= 500
        ? 'The AI service is unavailable right now. Check that ai-service is running (make up) and try again.'
        : errorDetail(err, 'The AI request failed.')
      setMessages((m) => [...m, { role: 'assistant', content: text, error: true }])
    },
  })

  useEffect(() => {
    // scrollIntoView may be missing in non-browser environments
    bottomRef.current?.scrollIntoView?.({ behavior: 'smooth' })
  }, [messages, mutation.isPending])

  function send(text?: string) {
    const msg = (text ?? input).trim()
    if (!msg || mutation.isPending) return
    setMessages((m) => [...m, { role: 'user', content: msg }])
    setInput('')
    mutation.mutate(msg)
  }

  return (
    <div className={`bg-white rounded-xl border flex flex-col ${heightClass}`}>
      <div className="px-5 py-4 border-b flex items-center gap-2">
        <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-blue-500 to-violet-600 flex items-center justify-center text-white text-xs font-bold">AI</div>
        <div>
          <p className="text-sm font-semibold text-gray-900">{title}</p>
          <p className="text-xs text-gray-400">
            {model ?? 'mock:rules'} · LangGraph supervisor{invoiceId != null ? ` · invoice #${invoiceId}` : ''}
          </p>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-4 py-4 space-y-3">
        {messages.map((m, i) => (
          <div key={i} className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
            <div className={`max-w-[85%] rounded-2xl px-4 py-2.5 text-sm leading-relaxed ${
              m.role === 'user' ? 'bg-blue-600 text-white rounded-br-sm whitespace-pre-wrap'
                : m.error ? 'bg-red-50 text-red-700 rounded-bl-sm' : 'bg-gray-100 text-gray-800 rounded-bl-sm'
            }`}>
              {m.role === 'user' ? m.content : <Markdown text={m.content} />}
              {m.meta && <MetaBlock meta={m.meta} />}
            </div>
          </div>
        ))}
        {mutation.isPending && (
          <div className="flex justify-start">
            <div className="bg-gray-100 rounded-2xl rounded-bl-sm px-4 py-2.5 flex gap-1 items-center">
              {[0, 150, 300].map((d) => (
                <span key={d} className="w-1.5 h-1.5 rounded-full bg-gray-400 animate-bounce" style={{ animationDelay: `${d}ms` }} />
              ))}
            </div>
          </div>
        )}
        <div ref={bottomRef} />
      </div>

      <div className="px-4 pt-2 flex gap-2 flex-wrap">
        {suggestions.map((s) => (
          <button key={s} onClick={() => send(s)} disabled={mutation.isPending}
            className="text-xs px-2.5 py-1 rounded-full border text-gray-600 hover:bg-gray-50 disabled:opacity-40">
            {s}
          </button>
        ))}
      </div>
      <div className="px-4 py-3 flex gap-2">
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && send()}
          aria-label="Message to the AI assistant"
          placeholder={invoiceId != null ? 'Ask about this invoice…' : 'Ask about invoices, vendors, payments, policy…'}
          className="flex-1 border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
        />
        <button onClick={() => send()} disabled={!input.trim() || mutation.isPending}
          className="bg-blue-600 text-white px-4 py-2 rounded-lg text-sm font-medium hover:bg-blue-700 disabled:opacity-40 transition-colors">
          Send
        </button>
      </div>
    </div>
  )
}
