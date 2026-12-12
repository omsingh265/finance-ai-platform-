import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Bot, Check, ChevronDown, SendHorizontal, Wrench, X } from 'lucide-react'
import api from '../lib/axios'
import { errorDetail, errorStatus, type ChatResponse } from '../lib/types'
import { AI_MODEL_KEY, SUGGESTIONS, useAiModel } from '../lib/ai'
import { cn } from '../lib/utils'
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
    <div className="mt-2.5 text-xs text-muted-foreground">
      <div className="flex flex-wrap items-center gap-1.5">
        {meta.agent && <span className="rounded-full bg-info-soft px-2 py-0.5 font-semibold text-brand">{meta.agent}</span>}
        {(meta.agents_used ?? []).filter((a) => a !== meta.agent).map((a) => (
          <span key={a} className="rounded-full bg-background px-2 py-0.5">{a}</span>
        ))}
        {meta.model && <span className="font-mono">{meta.model}</span>}
        {(tools.length > 0 || trace.length > 0) && (
          <button
            type="button"
            onClick={() => setOpen((o) => !o)}
            aria-expanded={open}
            className="inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 font-medium text-brand hover:bg-background"
          >
            <Wrench className="h-3 w-3" aria-hidden="true" />
            {open ? 'Hide' : 'Show'} tools / trace ({tools.length})
            <ChevronDown className={cn('h-3 w-3 transition-transform', open && 'rotate-180')} aria-hidden="true" />
          </button>
        )}
      </div>
      {open && (
        <div className="mt-2 space-y-2 rounded-lg border bg-background p-2.5">
          {tools.length > 0 && (
            <ul className="flex flex-wrap gap-1.5">
              {tools.map((t, i) => (
                <li
                  key={i}
                  title={t.args != null ? JSON.stringify(t.args) : undefined}
                  className={cn('inline-flex max-w-full items-center gap-1 rounded-md px-2 py-1 font-mono', t.ok ? 'bg-success-soft text-success' : 'bg-danger-soft text-danger')}
                >
                  {t.ok ? <Check className="h-3 w-3 shrink-0" aria-hidden="true" /> : <X className="h-3 w-3 shrink-0" aria-hidden="true" />}
                  <span className="sr-only">{t.ok ? 'succeeded:' : 'failed:'}</span>
                  <span className="truncate">{t.tool}</span>
                  {t.args != null && <span className="truncate opacity-70">{JSON.stringify(t.args)}</span>}
                </li>
              ))}
            </ul>
          )}
          {trace.length > 0 && (
            <ol className="list-decimal space-y-0.5 pl-5">
              {trace.map((s, i) => (
                <li key={i}>
                  <span className="font-medium text-foreground">{String(s.step)}</span>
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

function Typing() {
  return (
    <div className="flex items-end gap-2" role="status" aria-label="The assistant is typing">
      <Avatar />
      <div className="flex items-center gap-1 rounded-2xl rounded-bl-md bg-muted px-4 py-3">
        {[0, 150, 300].map((d) => (
          <span key={d} aria-hidden="true" className="h-1.5 w-1.5 animate-bounce rounded-full bg-muted-foreground" style={{ animationDelay: `${d}ms` }} />
        ))}
      </div>
    </div>
  )
}

function Avatar() {
  return (
    <span aria-hidden="true" className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-gradient-to-br from-indigo-500 to-violet-600 text-white">
      <Bot className="h-4 w-4" />
    </span>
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
  const scrollRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const mounted = useRef(false)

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

  // Scroll only the message list (never the page), and not on the first render.
  useEffect(() => {
    if (!mounted.current) { mounted.current = true; return }
    const el = scrollRef.current
    if (!el || typeof el.scrollTo !== 'function') return
    const calm = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    el.scrollTo({ top: el.scrollHeight, behavior: calm ? 'auto' : 'smooth' })
  }, [messages, mutation.isPending])

  useEffect(() => {
    const el = inputRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 128)}px`
  }, [input])

  function send(text?: string) {
    const msg = (text ?? input).trim()
    if (!msg || mutation.isPending) return
    setMessages((m) => [...m, { role: 'user', content: msg }])
    setInput('')
    mutation.mutate(msg)
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      send()
    }
  }

  const started = messages.length > 1

  return (
    <div className={cn('surface flex flex-col overflow-hidden', heightClass)}>
      <div className="flex items-center gap-3 border-b px-5 py-3.5">
        <span aria-hidden="true" className="grid h-9 w-9 place-items-center rounded-xl bg-gradient-to-br from-indigo-500 to-violet-600 text-white shadow-sm">
          <Bot className="h-5 w-5" />
        </span>
        <div className="min-w-0">
          <p className="truncate text-sm font-bold tracking-tight">{title}</p>
          <p className="truncate text-xs text-muted-foreground">
            <span className="font-mono">{model ?? '…'}</span> · LangGraph supervisor{invoiceId != null ? ` · invoice #${invoiceId}` : ''}
          </p>
        </div>
      </div>

      <div ref={scrollRef} className="flex-1 space-y-3 overflow-y-auto px-4 py-4">
        {messages.map((m, i) => (
          <div key={i} className={cn('flex items-end gap-2', m.role === 'user' ? 'justify-end' : 'justify-start')}>
            {m.role === 'assistant' && <Avatar />}
            <div className={cn(
              'max-w-[85%] rounded-2xl px-4 py-2.5 text-sm leading-relaxed',
              m.role === 'user' ? 'whitespace-pre-wrap rounded-br-md bg-primary text-primary-foreground'
                : m.error ? 'rounded-bl-md border border-danger/20 bg-danger-soft text-danger' : 'rounded-bl-md bg-muted text-foreground',
            )}>
              {m.role === 'user' ? m.content : <Markdown text={m.content} />}
              {m.meta && <MetaBlock meta={m.meta} />}
            </div>
          </div>
        ))}
        {mutation.isPending && <Typing />}
      </div>

      {!started && (
        <div className="flex flex-wrap gap-2 px-4 pb-2">
          {suggestions.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => send(s)}
              disabled={mutation.isPending}
              className="rounded-full border bg-card px-3 py-1.5 text-xs font-medium text-muted-foreground shadow-sm transition-colors hover:border-ring hover:text-foreground disabled:opacity-40"
            >
              {s}
            </button>
          ))}
        </div>
      )}
      <div className="flex items-end gap-2 border-t px-4 py-3">
        <textarea
          ref={inputRef}
          rows={1}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={onKeyDown}
          aria-label="Message to the AI assistant"
          placeholder={invoiceId != null ? 'Ask about this invoice…' : 'Ask about invoices, vendors, payments, policy…'}
          className="field max-h-32 resize-none py-2.5 leading-5"
        />
        <button
          type="button"
          onClick={() => send()}
          disabled={!input.trim() || mutation.isPending}
          aria-label="Send message"
          className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground shadow-sm transition-all hover:brightness-110 active:scale-95 disabled:opacity-40"
        >
          <SendHorizontal className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    </div>
  )
}
