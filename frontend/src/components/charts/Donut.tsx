export interface Slice { label: string; value: number; color: string }

const R = 54
const C = 2 * Math.PI * R

/** Ring chart with the total in the centre and a legend. Zero-value slices are hidden from the ring, not the legend. */
export function Donut({ slices, centerLabel, name }: { slices: Slice[]; centerLabel: string; name: string }) {
  const total = slices.reduce((a, s) => a + s.value, 0)
  const GAP = total > 0 && slices.filter((s) => s.value > 0).length > 1 ? 3 : 0
  let offset = 0
  return (
    <div className="flex flex-col items-center gap-5 sm:flex-row sm:items-center">
      <div className="relative shrink-0">
        <svg width="148" height="148" viewBox="0 0 148 148" role="img" aria-label={`${name}: ${slices.map((s) => `${s.label} ${s.value}`).join(', ')}`}>
          <circle cx="74" cy="74" r={R} fill="none" stroke="hsl(var(--muted))" strokeWidth="14" />
          {total > 0 && slices.filter((s) => s.value > 0).map((s) => {
            const len = (s.value / total) * C
            const dash = Math.max(len - GAP, 0.5)
            const el = (
              <circle key={s.label} cx="74" cy="74" r={R} fill="none" stroke={`hsl(${s.color})`} strokeWidth="14" strokeLinecap="butt"
                strokeDasharray={`${dash} ${C - dash}`} strokeDashoffset={-offset} transform="rotate(-90 74 74)" className="transition-all duration-700" />
            )
            offset += len
            return el
          })}
        </svg>
        <div className="pointer-events-none absolute inset-0 grid place-items-center text-center">
          <div>
            <p className="num text-3xl font-bold leading-none tracking-tight">{total}</p>
            <p className="mt-1 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">{centerLabel}</p>
          </div>
        </div>
      </div>
      <ul className="w-full min-w-0 flex-1 space-y-2.5 text-sm">
        {slices.map((s) => (
          <li key={s.label} className="flex items-center justify-between gap-3">
            <span className="flex items-center gap-2.5 text-muted-foreground">
              <span aria-hidden="true" className="h-2.5 w-2.5 rounded-full" style={{ background: `hsl(${s.color})` }} />{s.label}
            </span>
            <span className="num font-semibold">
              {s.value}
              <span className="ml-2 text-xs font-medium text-muted-foreground">{total ? Math.round((s.value / total) * 100) : 0}%</span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}
