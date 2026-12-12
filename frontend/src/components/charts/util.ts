import { useEffect, useRef, useState } from 'react'

export const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 })

/** Smooth path through points using horizontal-midpoint cubic curves (no overshoot). */
export function smoothPath(points: [number, number][]): string {
  if (points.length === 0) return ''
  let d = `M${points[0][0]},${points[0][1]}`
  for (let i = 1; i < points.length; i++) {
    const [x0, y0] = points[i - 1]
    const [x1, y1] = points[i]
    const mid = (x0 + x1) / 2
    d += ` C${mid},${y0} ${mid},${y1} ${x1},${y1}`
  }
  return d
}

/** Round a maximum up to a "nice" axis limit (1, 2, 2.5, 5 x 10^n) and return evenly spaced ticks. */
export function niceScale(max: number, tickCount = 4): { limit: number; ticks: number[] } {
  if (!Number.isFinite(max) || max <= 0) return { limit: 1, ticks: [0, 1] }
  const raw = max / tickCount
  const mag = Math.pow(10, Math.floor(Math.log10(raw)))
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw
  const limit = step * tickCount
  return { limit, ticks: Array.from({ length: tickCount + 1 }, (_, i) => i * step) }
}

/** Width of an element, kept in sync with ResizeObserver (falls back to `initial` where unsupported, e.g. jsdom). */
export function useElementWidth<T extends HTMLElement>(initial = 600) {
  const ref = useRef<T>(null)
  const [width, setWidth] = useState(initial)
  useEffect(() => {
    const el = ref.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(([entry]) => setWidth(Math.max(240, Math.round(entry.contentRect.width))))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return [ref, width] as const
}
