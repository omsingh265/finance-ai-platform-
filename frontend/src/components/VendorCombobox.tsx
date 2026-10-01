import { useId, useState, type KeyboardEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import api from '../lib/axios'
import { useDebouncedValue } from '../lib/useDebouncedValue'
import type { PageResponse, Vendor } from '../lib/types'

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
      <label htmlFor={inputId} className="block text-sm font-medium text-gray-700 mb-1">{label}</label>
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
        className="w-full border rounded-lg px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
      />
      {showList && (
        <div className="absolute z-10 mt-1 w-full bg-white border rounded-lg shadow-lg max-h-60 overflow-y-auto">
          <ul id={listId} role="listbox" aria-label={`${label} suggestions`}>
            {options.map((v, i) => (
              <li
                key={v.id}
                id={`${uid}-opt-${v.id}`}
                role="option"
                aria-selected={value?.id === v.id}
                onMouseDown={(e) => { e.preventDefault(); choose(v) }}
                onMouseEnter={() => setActive(i)}
                className={`px-3 py-2 text-sm cursor-pointer ${i === activeIndex ? 'bg-blue-50 text-blue-800' : 'text-gray-800'}`}
              >
                {v.name}
                {v.status && v.status !== 'ACTIVE' && <span className="ml-2 text-xs text-gray-500">({v.status})</span>}
              </li>
            ))}
          </ul>
          <div role="status" className="px-3 py-2 text-xs text-gray-500">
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
