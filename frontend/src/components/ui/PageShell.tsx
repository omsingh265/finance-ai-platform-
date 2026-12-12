import type { ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'
import { useCountUp } from '../../lib/useCountUp'
import { cn } from '../../lib/utils'
import { Sparkline } from '../charts/Sparkline'
import { Skeleton } from './Feedback'

/** Page body inside AppShell: title row plus content. The shell provides the background, sidebar and header. */
export function PageShell({ title, subtitle, actions, children }: { title: string; subtitle?: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <div className="mx-auto w-full max-w-[1400px] px-4 py-6 sm:px-6 lg:px-8">
      <div className="mb-6 flex animate-fade-up flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
          {subtitle && <p className="mt-1 text-sm text-muted-foreground">{subtitle}</p>}
        </div>
        {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
      </div>
      {children}
    </div>
  )
}

type StatTone = 'brand' | 'success' | 'warning' | 'danger'
const TONE: Record<StatTone, { chip: string; chart: string }> = {
  brand: { chip: 'bg-chart-1/15 text-brand', chart: 'var(--chart-1)' },
  success: { chip: 'bg-chart-2/15 text-success', chart: 'var(--chart-2)' },
  warning: { chip: 'bg-chart-3/20 text-warning', chart: 'var(--chart-3)' },
  danger: { chip: 'bg-chart-4/15 text-danger', chart: 'var(--chart-4)' },
}

export function StatCard({
  label, value, sub, icon: Icon, tone = 'brand', spark, loading, format,
}: {
  label: string
  /** A number is animated (count-up) through `format`; anything else is rendered as given. */
  value: ReactNode
  sub?: string
  icon?: LucideIcon
  tone?: StatTone
  spark?: number[]
  loading?: boolean
  format?: (n: number) => string
}) {
  const numeric = typeof value === 'number' ? value : null
  const animated = useCountUp(numeric)
  const shown = numeric != null ? (format ? format(animated ?? numeric) : Math.round(animated ?? numeric).toLocaleString('en-US')) : value
  const t = TONE[tone]
  return (
    <div className="surface animate-fade-up p-5">
      <div className="flex items-start justify-between gap-3">
        <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">{label}</p>
        {Icon && <span className={cn('grid h-9 w-9 shrink-0 place-items-center rounded-xl', t.chip)}><Icon className="h-[18px] w-[18px]" aria-hidden="true" /></span>}
      </div>
      {loading ? (
        <div className="mt-3 space-y-2"><Skeleton className="h-8 w-28" /><Skeleton className="h-3 w-40" /></div>
      ) : (
        <div className="mt-2 flex items-end justify-between gap-3">
          <div className="min-w-0">
            <p className="num truncate text-3xl font-bold tracking-tight">{shown}</p>
            {sub && <p className="mt-1 truncate text-xs text-muted-foreground">{sub}</p>}
          </div>
          {spark && spark.length > 1 && <Sparkline data={spark} color={t.chart} />}
        </div>
      )}
    </div>
  )
}
