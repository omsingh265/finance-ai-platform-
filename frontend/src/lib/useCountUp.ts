import { useEffect, useRef, useState } from 'react'

const reduced = () => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

/** Animates a number towards `target` (ease-out). Jumps straight there when the user prefers reduced motion. */
export function useCountUp(target: number | null | undefined, durationMs = 900): number | null {
  const [value, setValue] = useState<number | null>(target == null || !Number.isFinite(target) ? null : reduced() ? target : 0)
  const from = useRef(0)

  useEffect(() => {
    if (target == null || !Number.isFinite(target)) { setValue(null); return }
    if (reduced() || durationMs <= 0) { from.current = target; setValue(target); return }
    const start = performance.now()
    const begin = from.current
    let raf = 0
    const tick = () => {
      // performance.now() rather than the rAF timestamp, which can predate `start` and make progress negative.
      const t = Math.max(0, Math.min(1, (performance.now() - start) / durationMs))
      const eased = 1 - Math.pow(1 - t, 3)
      const next = begin + (target - begin) * eased
      from.current = next
      setValue(next)
      if (t < 1) raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [target, durationMs])

  return value
}
