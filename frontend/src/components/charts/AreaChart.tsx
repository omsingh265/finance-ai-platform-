import { useId, useState, type KeyboardEvent } from 'react'
import { compact, niceScale, smoothPath, useElementWidth } from './util'

export interface AreaSeries { key: string; label: string; color: string; values: number[] }

const H = 240
const PAD = { top: 16, right: 16, bottom: 28, left: 46 }

/** Multi-series area chart with gradient fills, hover/keyboard tooltip and a hidden data table for screen readers. */
export function AreaChart({
  labels, series, format = (n: number) => compact.format(n), name,
}: { labels: string[]; series: AreaSeries[]; format?: (n: number) => string; name: string }) {
  const uid = useId()
  const [ref, width] = useElementWidth<HTMLDivElement>()
  const [active, setActive] = useState<number | null>(null)

  const n = labels.length
  const max = Math.max(0, ...series.flatMap((s) => s.values))
  const { limit, ticks } = niceScale(max)
  const innerW = width - PAD.left - PAD.right
  const innerH = H - PAD.top - PAD.bottom
  const x = (i: number) => PAD.left + (n <= 1 ? innerW / 2 : (i / (n - 1)) * innerW)
  const y = (v: number) => PAD.top + innerH - (v / limit) * innerH

  function onKey(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === 'ArrowRight') { e.preventDefault(); setActive((a) => Math.min(n - 1, (a ?? -1) + 1)) }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); setActive((a) => Math.max(0, (a ?? n) - 1)) }
    else if (e.key === 'Escape') setActive(null)
  }

  const tipLeft = active == null ? 0 : Math.min(Math.max(x(active), 90), width - 90)

  return (
    <div ref={ref} className="relative" tabIndex={0} role="group" aria-label={`${name}. Use the left and right arrow keys to inspect each month.`}
      onKeyDown={onKey} onBlur={() => setActive(null)} onMouseLeave={() => setActive(null)}>
      <svg width={width} height={H} viewBox={`0 0 ${width} ${H}`} aria-hidden="true" className="block">
        <defs>
          {series.map((s) => (
            <linearGradient key={s.key} id={`${uid}-${s.key}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={`hsl(${s.color} / 0.30)`} />
              <stop offset="100%" stopColor={`hsl(${s.color} / 0.02)`} />
            </linearGradient>
          ))}
        </defs>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={PAD.left} x2={width - PAD.right} y1={y(t)} y2={y(t)} stroke="hsl(var(--border))" strokeDasharray={t === 0 ? undefined : '3 5'} />
            <text x={PAD.left - 8} y={y(t) + 4} textAnchor="end" fontSize="11" fill="hsl(var(--muted-foreground))" className="num">{format(t)}</text>
          </g>
        ))}
        {labels.map((l, i) => (
          <text key={l} x={x(i)} y={H - 8} textAnchor="middle" fontSize="11" fill="hsl(var(--muted-foreground))">{l}</text>
        ))}
        {series.map((s) => {
          const pts: [number, number][] = s.values.map((v, i) => [x(i), y(v)])
          const line = smoothPath(pts)
          return (
            <g key={s.key}>
              {pts.length > 1 && <path d={`${line} L${pts[pts.length - 1][0]},${y(0)} L${pts[0][0]},${y(0)} Z`} fill={`url(#${uid}-${s.key})`} />}
              <path d={line} fill="none" stroke={`hsl(${s.color})`} strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round" />
            </g>
          )
        })}
        {active != null && (
          <g>
            <line x1={x(active)} x2={x(active)} y1={PAD.top} y2={y(0)} stroke="hsl(var(--muted-foreground))" strokeOpacity="0.4" />
            {series.map((s) => <circle key={s.key} cx={x(active)} cy={y(s.values[active] ?? 0)} r="4.5" fill="hsl(var(--card))" stroke={`hsl(${s.color})`} strokeWidth="2.5" />)}
          </g>
        )}
        {labels.map((l, i) => (
          <rect key={l} x={x(i) - innerW / Math.max(n - 1, 1) / 2} y={PAD.top} width={innerW / Math.max(n - 1, 1)} height={innerH}
            fill="transparent" onMouseEnter={() => setActive(i)} onMouseMove={() => setActive(i)} />
        ))}
      </svg>

      {active != null && (
        <div role="status" className="surface pointer-events-none absolute top-2 z-10 -translate-x-1/2 px-3 py-2 text-xs shadow-pop" style={{ left: tipLeft }}>
          <p className="mb-1 font-bold">{labels[active]}</p>
          {series.map((s) => (
            <p key={s.key} className="flex items-center gap-2 text-muted-foreground">
              <span aria-hidden="true" className="h-2 w-2 rounded-full" style={{ background: `hsl(${s.color})` }} />
              {s.label}: <span className="num font-semibold text-foreground">{format(s.values[active] ?? 0)}</span>
            </p>
          ))}
        </div>
      )}

      <ul className="mt-2 flex flex-wrap gap-4 text-xs text-muted-foreground" aria-hidden="true">
        {series.map((s) => (
          <li key={s.key} className="flex items-center gap-2">
            <span className="h-2 w-2 rounded-full" style={{ background: `hsl(${s.color})` }} />{s.label}
          </li>
        ))}
      </ul>

      <table className="sr-only">
        <caption>{name}</caption>
        <thead><tr><th>Month</th>{series.map((s) => <th key={s.key}>{s.label}</th>)}</tr></thead>
        <tbody>{labels.map((l, i) => <tr key={l}><th>{l}</th>{series.map((s) => <td key={s.key}>{format(s.values[i] ?? 0)}</td>)}</tr>)}</tbody>
      </table>
    </div>
  )
}
