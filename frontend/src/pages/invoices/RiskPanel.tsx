import { Bot, CheckCircle2, RefreshCw, ShieldAlert, ShieldCheck } from 'lucide-react'
import type { Invoice, RiskFlag } from '../../lib/types'
import { cn } from '../../lib/utils'
import { Button, Card, CardHeader, RiskBadge, SeverityBadge, Skeleton } from '../../components/ui'
import { Gauge } from '../../components/charts'

const TWO_MIN = 2 * 60 * 1000
const EDGE: Record<string, string> = { HIGH: 'border-l-danger', MEDIUM: 'border-l-warning', LOW: 'border-l-success' }

function FlagList({ title, items }: { title: string; items: RiskFlag[] }) {
  return (
    <div>
      <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">{title}</p>
      <ul className="space-y-2">
        {items.map((f, i) => (
          <li key={`${f.code}-${i}`} className={cn('rounded-lg border border-l-4 bg-card px-3 py-2', EDGE[f.severity] ?? 'border-l-muted-foreground')}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-mono text-xs font-semibold text-foreground">{f.code}</span>
              <SeverityBadge severity={f.severity} />
            </div>
            <p className="mt-1 text-sm text-muted-foreground">{f.message}</p>
          </li>
        ))}
      </ul>
    </div>
  )
}

export default function RiskPanel({ inv, refetch, fetching }: { inv: Invoice; refetch: () => void; fetching: boolean }) {
  const flags = inv.riskFlags ?? []
  const issues = inv.complianceIssues ?? []
  const fresh = Date.now() - new Date(inv.createdAt).getTime() < TWO_MIN
  const pending = inv.riskLevel == null || inv.riskScore == null
  return (
    <Card>
      <CardHeader
        title="AI risk review"
        subtitle="Rules and SQL decide the score; the model writes the summary"
        icon={Bot}
        action={<Button variant="ghost" size="sm" icon={RefreshCw} onClick={refetch} loading={fetching}>{fetching ? 'Refreshing' : 'Refresh'}</Button>}
      />
      {pending ? (
        <div>
          <div className="grid h-[104px] place-items-center rounded-xl bg-muted/50">
            <p className="px-4 text-center text-sm text-muted-foreground">
              {fresh ? 'Analysis pending. The AI agents are reviewing this invoice.' : 'No AI analysis yet. The AI service may be offline; use Refresh to check again.'}
            </p>
          </div>
          {fresh && <div className="mt-4 space-y-2" aria-hidden="true"><Skeleton className="h-4 w-full" /><Skeleton className="h-4 w-5/6" /><Skeleton className="h-12 w-full" /></div>}
        </div>
      ) : (
        <div className="space-y-5">
          <div>
            <Gauge score={inv.riskScore as number} level={inv.riskLevel as string} />
            <div className="mt-3 flex flex-wrap items-center justify-center gap-3">
              <RiskBadge level={inv.riskLevel} />
              <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                {inv.complianceOk == null ? 'Compliance n/a' : inv.complianceOk ? (
                  <><ShieldCheck className="h-4 w-4 text-success" aria-hidden="true" /><span className="font-medium text-success">Compliance passed</span></>
                ) : (
                  <><ShieldAlert className="h-4 w-4 text-danger" aria-hidden="true" /><span className="font-medium text-danger">Compliance issues found</span></>
                )}
              </span>
            </div>
          </div>
          {inv.aiSummary && <p className="whitespace-pre-wrap rounded-lg bg-muted/60 p-3 text-sm leading-relaxed text-foreground">{inv.aiSummary}</p>}
          {flags.length > 0 ? <FlagList title="Risk flags" items={flags} /> : (
            <p className="flex items-center gap-2 text-sm text-muted-foreground"><CheckCircle2 className="h-4 w-4 text-success" aria-hidden="true" />No risk flags raised.</p>
          )}
          {issues.length > 0 && <FlagList title="Compliance issues" items={issues} />}
        </div>
      )}
    </Card>
  )
}
