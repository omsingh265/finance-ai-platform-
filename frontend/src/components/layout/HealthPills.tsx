import api from '../../lib/axios'
import { POLL, usePolledQuery } from '../../lib/polling'
import { cn } from '../../lib/utils'

type Level = 'loading' | 'up' | 'degraded' | 'down'
const DOT: Record<Level, string> = { loading: 'bg-muted-foreground/40 animate-pulse', up: 'bg-emerald-500', degraded: 'bg-amber-500', down: 'bg-rose-500' }

interface Health { status?: string; checks?: Record<string, string> }

function useHealth(url: string): { level: Level; data?: Health } {
  const { data, isLoading, isError } = usePolledQuery<Health>({
    queryKey: ['health', url],
    queryFn: () => api.get(url).then((r) => r.data),
    pollMs: POLL.slow,
    retry: 0,
    staleTime: 0,
  })
  if (isLoading) return { level: 'loading' }
  if (isError) return { level: 'down' }
  const s = String(data?.status ?? '').toLowerCase()
  return { level: s === 'up' || s === 'ok' ? 'up' : 'degraded', data }
}

function Pill({ label, level, detail }: { label: string; level: Level; detail?: string }) {
  const text = { loading: 'checking', up: 'online', degraded: 'degraded', down: 'offline' }[level]
  return (
    <span title={detail} className="inline-flex items-center gap-2 rounded-full border bg-card px-3 py-1 text-xs font-medium text-muted-foreground">
      <span aria-hidden="true" className={cn('h-2 w-2 rounded-full', DOT[level])} />
      <span className="text-foreground">{label}</span>
      <span className="sr-only">{text}</span>
    </span>
  )
}

/** Gateway and AI service status. The AI pill also names the language model in use. */
export default function HealthPills() {
  const gateway = useHealth('/actuator/health')
  const ai = useHealth('/ai/health')
  const model = ai.data?.checks?.llm_provider
  return (
    <div className="hidden items-center gap-2 md:flex" aria-label="Service status">
      <Pill label="Gateway" level={gateway.level} detail={`API gateway: ${gateway.level}`} />
      <Pill label={model ? `AI · ${model.replace('ollama:', '')}` : 'AI'} level={ai.level} detail={`AI service: ${ai.level}${model ? `, model ${model}` : ''}`} />
    </div>
  )
}
