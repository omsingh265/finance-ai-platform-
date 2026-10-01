export function formatMoney(value: number | null | undefined, currency = 'USD'): string {
  if (value == null || Number.isNaN(Number(value))) return '—'
  try {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(Number(value))
  } catch {
    return `${currency} ${Number(value).toFixed(2)}`
  }
}

export function formatDate(value: string | null | undefined): string {
  if (!value) return '—'
  const d = new Date(value.length === 10 ? `${value}T00:00:00` : value)
  return Number.isNaN(d.getTime()) ? value : d.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' })
}

export function formatDateTime(value: string | null | undefined): string {
  if (!value) return '—'
  const d = new Date(value)
  return Number.isNaN(d.getTime()) ? value : d.toLocaleString()
}

export function timeAgo(value: string | null | undefined): string {
  if (!value) return ''
  const secs = Math.round((Date.now() - new Date(value).getTime()) / 1000)
  if (Number.isNaN(secs)) return ''
  if (secs < 60) return 'just now'
  if (secs < 3600) return `${Math.floor(secs / 60)}m ago`
  if (secs < 86400) return `${Math.floor(secs / 3600)}h ago`
  return `${Math.floor(secs / 86400)}d ago`
}

/** Pick only non-empty params so the URL stays clean. */
export function cleanParams(p: Record<string, string | number | boolean | undefined | null>) {
  const out: Record<string, string | number | boolean> = {}
  for (const [k, v] of Object.entries(p)) if (v !== '' && v != null) out[k] = v
  return out
}
