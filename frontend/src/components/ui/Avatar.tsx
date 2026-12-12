import { cn } from '../../lib/utils'
import { initials } from './initials'

const PALETTE = [
  'bg-chart-1/15 text-brand', 'bg-chart-2/15 text-success', 'bg-chart-3/20 text-warning',
  'bg-chart-4/15 text-danger', 'bg-chart-5/20 text-muted-foreground',
]

function hash(s: string): number {
  let h = 0
  for (const ch of s) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  return h
}

export function Avatar({ name, size = 'md', className }: { name: string | null | undefined; size?: 'sm' | 'md' | 'lg'; className?: string }) {
  const dims = { sm: 'h-7 w-7 text-[10px]', md: 'h-9 w-9 text-xs', lg: 'h-11 w-11 text-sm' }[size]
  return (
    <span aria-hidden="true" className={cn('grid shrink-0 place-items-center rounded-full font-bold', dims, PALETTE[hash(name ?? '') % PALETTE.length], className)}>
      {initials(name)}
    </span>
  )
}
