export interface Segment { label: string; value: number; color: string }

/** One horizontal bar split into proportional segments, with a legend. */
export function StackedBar({ segments, name }: { segments: Segment[]; name: string }) {
  const total = segments.reduce((a, s) => a + s.value, 0)
  return (
    <div>
      <div className="flex h-3 w-full overflow-hidden rounded-full bg-muted" role="img"
        aria-label={`${name}: ${segments.map((s) => `${s.label} ${s.value}`).join(', ')}`}>
        {total > 0 && segments.filter((s) => s.value > 0).map((s) => (
          <div key={s.label} className="h-full transition-all duration-700 first:rounded-l-full last:rounded-r-full"
            style={{ width: `${(s.value / total) * 100}%`, background: `hsl(${s.color})` }} />
        ))}
      </div>
      <ul className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1.5 text-xs sm:grid-cols-4">
        {segments.map((s) => (
          <li key={s.label} className="flex items-center gap-2 text-muted-foreground">
            <span aria-hidden="true" className="h-2 w-2 rounded-full" style={{ background: `hsl(${s.color})` }} />
            {s.label} <span className="num font-semibold text-foreground">{s.value}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}
