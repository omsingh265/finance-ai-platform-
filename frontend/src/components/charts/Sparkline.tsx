import { useId } from 'react'
import { smoothPath } from './util'

/** Tiny decorative trend line with a soft gradient fill. The numbers it shows are always printed next to it. */
export function Sparkline({ data, color = 'var(--chart-1)', width = 96, height = 32 }: { data: number[]; color?: string; width?: number; height?: number }) {
  const id = useId()
  const values = data.length > 1 ? data : [0, 0]
  const max = Math.max(...values)
  const min = Math.min(...values)
  const span = max - min || 1
  const pad = 3
  const points: [number, number][] = values.map((v, i) => [
    pad + (i / (values.length - 1)) * (width - pad * 2),
    height - pad - ((v - min) / span) * (height - pad * 2) * (max === min ? 0.3 : 1),
  ])
  const line = smoothPath(points)
  const last = points[points.length - 1]
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true" className="overflow-visible">
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={`hsl(${color} / 0.28)`} />
          <stop offset="100%" stopColor={`hsl(${color} / 0)`} />
        </linearGradient>
      </defs>
      <path d={`${line} L${last[0]},${height} L${points[0][0]},${height} Z`} fill={`url(#${id})`} />
      <path d={line} fill="none" stroke={`hsl(${color})`} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx={last[0]} cy={last[1]} r="2.75" fill={`hsl(${color})`} />
    </svg>
  )
}
