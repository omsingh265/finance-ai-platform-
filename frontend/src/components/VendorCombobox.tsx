import { useId, useState, type KeyboardEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Building2, Check } from 'lucide-react'
import api from '../lib/axios'
import { useDebouncedValue } from '../lib/useDebouncedValue'
import type { PageResponse, Vendor } from '../lib/types'
import { cn } from '../lib/utils'

const PAGE_SIZE = 20
export const VENDOR_SEARCH_DEBOUNCE_MS = 250

interface Props {
  label: string
  value: Vendor | null
  onChange: (vendor: Vendor | null) => void
  placeholder?: string
}

/** Search-as-you-type vendor picker (server-side search, so vendors beyond the first page are reachable). */
export default function VendorCombobox({ label, value, onChange, placeholder = 'Type to search vendors…' }: Props) {
  const uid = useId()
  const inputId = `${uid}-input`
  const listId = `${uid}-list`
  const [text, setText] = useState(value?.name ?? '')
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)

  // Don't search by the selected vendor's own name: show the default first page instead.
  const term = value && text === value.name ? '' : text.trim()
  const debounced = useDebouncedValue(term, VENDOR_SEARCH_DEBOUNCE_MS)

  const { data, isFetching, isError } = useQuery<PageResponse<Vendor>>({
    queryKey: ['vendors', 'search', debounced],
    queryFn: ({ signal }) =>
      api.get('/vendors', { params: { search: debounced || undefined, size: PAGE_SIZE }, signal }).then((r) => r.data),
    enabled: open,
    staleTime: 30_000,
  })
  const options = data?.content ?? []
  const settling = term !== debounced || isFetching
  const activeIndex = Math.min(active, Math.max(options.length - 1, 0))

  function choose(v: Vendor) {
    onChange(v)
    setText(v.name)
    setOpen(false)
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault()
        if (!open) setOpen(true)
        else setActive(Math.min(activeIndex + 1, options.length - 1))
        break
      case 'ArrowUp':
        e.preventDefault()
        if (!open) setOpen(true)
        else setActive(Math.max(activeIndex - 1, 0))
        break
      case 'Enter':
        if (open && options[activeIndex]) { e.preventDefault(); choose(options[activeIndex]) }
        break
      case 'Escape':
        if (open) { e.stopPropagation(); setOpen(false) } // keep an enclosing modal open
        break
    }
  }

  const showList = open
  return (
    <div className="relative">
      <label htmlFor={inputId} className="mb-1.5 block text-sm font-medium text-foreground">{label}</label>
      <Building2 className="pointer-events-none absolute bottom-[11px] left-3 h-4 w-4 text-muted-foreground" aria-hidden="true" />
      <input
        id={inputId}
        role="combobox"
        aria-expanded={showList}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={showList && options[activeIndex] ? `${uid}-opt-${options[activeIndex].id}` : undefined}
        autoComplete="off"
        value={text}
        placeholder={placeholder}
        onChange={(e) => { setText(e.target.value); setActive(0); setOpen(true); if (value) onChange(null) }}
        onFocus={() => setOpen(true)}
        onBlur={() => { setOpen(false); setText(value?.name ?? '') }}
        onKeyDown={onKeyDown}
        className="field pl-9"
      />
      {showList && (
        <div className="surface absolute z-20 mt-1.5 max-h-60 w-full animate-pop overflow-y-auto p-1 shadow-pop">
          <ul id={listId} role="listbox" aria-label={`${label} suggestions`}>
            {options.map((v, i) => (
              <li
                key={v.id}
                id={`${uid}-opt-${v.id}`}
                role="option"
                aria-selected={value?.id === v.id}
                onMouseDown={(e) => { e.preventDefault(); choose(v) }}
                onMouseEnter={() => setActive(i)}
                className={cn('flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-sm', i === activeIndex ? 'bg-info-soft text-brand' : 'text-foreground')}
              >
                <span className="min-w-0 flex-1 truncate">
                  {v.name}
                  {v.status && v.status !== 'ACTIVE' && <span className="ml-2 text-xs text-muted-foreground">({v.status})</span>}
                </span>
                {value?.id === v.id && <Check className="h-4 w-4 shrink-0" aria-hidden="true" />}
              </li>
            ))}
          </ul>
          <div role="status" className="px-2.5 py-1.5 text-xs text-muted-foreground empty:hidden">
            {isError ? 'Could not load vendors.'
              : settling && options.length === 0 ? 'Searching…'
              : options.length === 0 ? 'No vendors found.'
              : data && !data.last ? `Showing first ${options.length} of ${data.totalElements} — keep typing to narrow down.`
              : ''}
          </div>
        </div>
      )}
    </div>
  )
}
