import { cn } from '../../lib/utils'

export interface SegmentedOption<T extends string> { value: T; label: string; count?: number }

/** Pill-style filter: one active option, optional counts. Buttons expose aria-pressed. */
export function Segmented<T extends string>({
  value, onChange, options, label,
}: { value: T; onChange: (v: T) => void; options: SegmentedOption<T>[]; label: string }) {
  return (
    <div role="group" aria-label={label} className="inline-flex flex-wrap gap-1 rounded-xl bg-muted p-1">
      {options.map((o) => {
        const active = o.value === value
        return (
          <button
            key={o.value}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(o.value)}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-all',
              active ? 'bg-card text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {o.label}
            {o.count != null && (
              <span className={cn('num rounded-full px-1.5 text-[10px]', active ? 'bg-primary/10 text-brand' : 'bg-foreground/5')}>{o.count}</span>
            )}
          </button>
        )
      })}
    </div>
  )
}
