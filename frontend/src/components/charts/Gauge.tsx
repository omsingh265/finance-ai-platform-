const R = 70
const ARC = Math.PI * R

const LEVEL_COLOR: Record<string, string> = { LOW: 'var(--chart-2)', MEDIUM: 'var(--chart-3)', HIGH: 'var(--chart-4)' }

/** Semicircle risk gauge (0 to 100). Zones: below 30 low, 30 to 59 medium, 60 and up high. */
export function Gauge({ score, level }: { score: number; level: string }) {
  const value = Math.max(0, Math.min(100, score))
  const color = LEVEL_COLOR[level] ?? 'var(--chart-5)'
  const arc = `M 20 90 A ${R} ${R} 0 0 1 160 90`
  const mark = (pct: number) => {
    const a = Math.PI * (1 - pct / 100)
    return { x1: 90 + (R - 9) * Math.cos(a), y1: 90 - (R - 9) * Math.sin(a), x2: 90 + (R + 9) * Math.cos(a), y2: 90 - (R + 9) * Math.sin(a) }
  }
  return (
    <div className="relative mx-auto w-[180px]" role="img" aria-label={`Risk score ${value} of 100, ${level.toLowerCase()} risk`}>
      <svg width="180" height="104" viewBox="0 0 180 104">
        <path d={arc} fill="none" stroke="hsl(var(--muted))" strokeWidth="14" strokeLinecap="round" />
        <path d={arc} fill="none" stroke={`hsl(${color})`} strokeWidth="14" strokeLinecap="round"
          strokeDasharray={`${(value / 100) * ARC} ${ARC}`} className="transition-all duration-1000 ease-out" />
        {[30, 60].map((p) => <line key={p} {...mark(p)} stroke="hsl(var(--card))" strokeWidth="2.5" />)}
      </svg>
      <div className="absolute inset-x-0 bottom-0 text-center">
        <p className="num text-4xl font-bold leading-none tracking-tight">{value}</p>
        <p className="mt-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">of 100</p>
      </div>
    </div>
  )
}
