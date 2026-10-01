import { useEffect, useId, useRef, type KeyboardEvent, type ReactNode } from 'react'
import type { InvoiceStatus, PaymentStatus, RiskLevel } from '../lib/types'
import { RISK_STYLES } from '../lib/styles'

const STATUS_STYLES: Record<string, string> = {
  PENDING: 'bg-yellow-100 text-yellow-700',
  APPROVED: 'bg-blue-100 text-blue-700',
  REJECTED: 'bg-red-100 text-red-700',
  PAID: 'bg-green-100 text-green-700',
  PROCESSING: 'bg-yellow-100 text-yellow-700',
  COMPLETED: 'bg-green-100 text-green-700',
  FAILED: 'bg-red-100 text-red-700',
}

export function StatusBadge({ status }: { status: InvoiceStatus | PaymentStatus | string }) {
  return (
    <span className={`text-xs font-medium px-2 py-0.5 rounded-full ${STATUS_STYLES[status] ?? 'bg-gray-100 text-gray-600'}`}>
      {status}
    </span>
  )
}

export function RiskBadge({ level, score }: { level: RiskLevel | string | null | undefined; score?: number | null }) {
  if (!level) return <span className="text-xs text-gray-400">pending…</span>
  return (
    <span className={`text-xs font-medium px-2 py-0.5 rounded-full ${RISK_STYLES[level] ?? 'bg-gray-100 text-gray-600'}`}>
      {level}{score != null ? ` · ${score}` : ''}
    </span>
  )
}

export function Spinner({ className = '' }: { className?: string }) {
  return (
    <span
      className={`inline-block w-4 h-4 border-2 border-gray-300 border-t-blue-600 rounded-full animate-spin ${className}`}
      role="status"
      aria-label="Loading"
    />
  )
}

export function EmptyState({ title, hint, action }: { title: string; hint?: string; action?: ReactNode }) {
  return (
    <div className="text-center py-12 px-4">
      <p className="text-sm font-medium text-gray-700">{title}</p>
      {hint && <p className="text-xs text-gray-400 mt-1">{hint}</p>}
      {action && <div className="mt-3">{action}</div>}
    </div>
  )
}

export function Pagination({
  page, totalPages, totalElements, onPage,
}: { page: number; totalPages: number; totalElements?: number; onPage: (p: number) => void }) {
  if (totalPages <= 1 && totalElements == null) return null
  return (
    <div className="flex items-center justify-between px-4 py-3 border-t text-sm text-gray-500">
      <span>{totalElements != null ? `${totalElements} total · ` : ''}Page {page + 1} of {Math.max(totalPages, 1)}</span>
      <div className="flex gap-2">
        <button disabled={page <= 0} onClick={() => onPage(page - 1)} className="px-3 py-1 border rounded-lg hover:bg-gray-50 disabled:opacity-40">Prev</button>
        <button disabled={page + 1 >= totalPages} onClick={() => onPage(page + 1)} className="px-3 py-1 border rounded-lg hover:bg-gray-50 disabled:opacity-40">Next</button>
      </div>
    </div>
  )
}

const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])'

/** Accessible modal: labelled dialog, focus moves in, Tab is trapped, Escape closes, focus returns to the opener. */
export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const titleId = useId()
  const dialogRef = useRef<HTMLDivElement>(null)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null
    const dialog = dialogRef.current
    const first = dialog?.querySelector<HTMLElement>(FOCUSABLE)
    ;(first ?? dialog)?.focus()
    return () => { if (opener?.isConnected) opener.focus() }
  }, [])

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === 'Escape') {
      e.stopPropagation()
      onCloseRef.current()
      return
    }
    if (e.key !== 'Tab' || !dialogRef.current) return
    const items = Array.from(dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE))
    if (items.length === 0) { e.preventDefault(); return }
    const firstEl = items[0]
    const lastEl = items[items.length - 1]
    const active = document.activeElement
    if (e.shiftKey && (active === firstEl || active === dialogRef.current)) { e.preventDefault(); lastEl.focus() }
    else if (!e.shiftKey && active === lastEl) { e.preventDefault(); firstEl.focus() }
  }

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onKeyDown={onKeyDown}
        className={`bg-white rounded-xl shadow-lg p-6 w-full max-h-[90vh] overflow-y-auto focus:outline-none ${wide ? 'max-w-3xl' : 'max-w-md'}`}
      >
        <div className="flex items-start justify-between mb-4">
          <h2 id={titleId} className="text-lg font-semibold">{title}</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="text-gray-400 hover:text-gray-700">✕</button>
        </div>
        {children}
      </div>
    </div>
  )
}

/** Label + control wired together with a generated id. */
export function Field({ label, className = '', children }: { label: string; className?: string; children: (id: string) => ReactNode }) {
  const id = useId()
  return (
    <div className={className}>
      <label htmlFor={id} className="block text-sm font-medium text-gray-700 mb-1">{label}</label>
      {children(id)}
    </div>
  )
}

export function ErrorNote({ children }: { children: ReactNode }) {
  return <p className="text-sm text-red-600 bg-red-50 rounded px-3 py-2">{children}</p>
}

export function PageShell({ title, subtitle, actions, children }: { title: string; subtitle?: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <div className="min-h-screen bg-gray-50">
      <div className="max-w-7xl mx-auto px-6 py-8">
        <div className="flex items-center justify-between mb-6 gap-3 flex-wrap">
          <div>
            <h1 className="text-2xl font-bold text-gray-900">{title}</h1>
            {subtitle && <p className="text-sm text-gray-500 mt-1">{subtitle}</p>}
          </div>
          {actions && <div className="flex gap-2">{actions}</div>}
        </div>
        {children}
      </div>
    </div>
  )
}

export function StatCard({ label, value, sub }: { label: string; value: ReactNode; sub?: string }) {
  return (
    <div className="bg-white rounded-xl border p-5">
      <p className="text-xs text-gray-500 font-medium uppercase tracking-wide">{label}</p>
      <p className="text-2xl font-bold text-gray-900 mt-1">{value}</p>
      {sub && <p className="text-xs text-gray-400 mt-1">{sub}</p>}
    </div>
  )
}
