import type { ReactNode } from 'react'
import { Button } from './Button'
import { Skeleton } from './Feedback'

export function Pagination({
  page, totalPages, totalElements, onPage,
}: { page: number; totalPages: number; totalElements?: number; onPage: (p: number) => void }) {
  if (totalPages <= 1 && totalElements == null) return null
  return (
    <div className="flex items-center justify-between gap-3 border-t px-4 py-3 text-sm text-muted-foreground">
      <span className="num">{totalElements != null ? `${totalElements} total · ` : ''}Page {page + 1} of {Math.max(totalPages, 1)}</span>
      <div className="flex gap-2">
        <Button size="sm" disabled={page <= 0} onClick={() => onPage(page - 1)}>Previous</Button>
        <Button size="sm" disabled={page + 1 >= totalPages} onClick={() => onPage(page + 1)}>Next</Button>
      </div>
    </div>
  )
}

/** Card that scrolls its table horizontally on narrow screens. */
export function TableCard({ children, className = '', label = 'Data table' }: { children: ReactNode; className?: string; label?: string }) {
  return (
    <div className={`surface overflow-hidden ${className}`}>
      {/* focusable + labelled so keyboard users can scroll a wide table (axe: scrollable-region-focusable) */}
      <div className="overflow-x-auto focus-visible:outline-offset-[-2px]" tabIndex={0} role="region" aria-label={label}>{children}</div>
    </div>
  )
}

export function SkeletonRows({ cols, rows = 6 }: { cols: number; rows?: number }) {
  return (
    <>
      {Array.from({ length: rows }, (_, r) => (
        <tr key={r}>
          {Array.from({ length: cols }, (_, c) => (
            <td key={c}><Skeleton className={`h-4 ${c === 0 ? 'w-40' : 'w-20'}`} /></td>
          ))}
        </tr>
      ))}
    </>
  )
}
