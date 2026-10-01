import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useState } from 'react'
import MockAdapter from 'axios-mock-adapter'
import api from '../lib/axios'
import VendorCombobox from './VendorCombobox'
import type { Vendor } from '../lib/types'

const ALL: Vendor[] = ['Acme Office Supplies', 'Globex Cloud Services', 'Initech Consulting'].map((name, i) => ({ id: i + 1, name }))
let mock: MockAdapter
const picked = vi.fn()

function Harness() {
  const [v, setV] = useState<Vendor | null>(null)
  return <VendorCombobox label="Vendor" value={v} onChange={(x) => { picked(x); setV(x) }} />
}

function setup() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(<QueryClientProvider client={qc}><Harness /></QueryClientProvider>)
  return screen.getByRole('combobox', { name: 'Vendor' })
}

beforeEach(() => {
  mock?.restore()
  picked.mockReset()
  mock = new MockAdapter(api)
  mock.onGet('/vendors').reply((cfg) => {
    const term = String(cfg.params?.search ?? '').toLowerCase()
    const content = ALL.filter((v) => v.name.toLowerCase().includes(term))
    return [200, { content, page: 0, size: 20, totalElements: content.length, totalPages: 1, last: true }]
  })
})

describe('VendorCombobox', () => {
  it('has a label, combobox role and searches server-side with size=20 after a 250ms debounce', async () => {
    const input = setup()
    expect(input).toHaveAttribute('aria-autocomplete', 'list')
    fireEvent.focus(input)
    await screen.findByRole('option', { name: /Acme/ }) // default first page
    mock.resetHistory()

    fireEvent.change(input, { target: { value: 'g' } })
    fireEvent.change(input, { target: { value: 'glo' } })
    await new Promise((r) => setTimeout(r, 100))
    expect(mock.history.get).toHaveLength(0) // still debouncing
    await waitFor(() => expect(screen.queryByRole('option', { name: /Acme/ })).toBeNull())
    expect(await screen.findByRole('option', { name: /Globex/ })).toBeInTheDocument()
    expect(mock.history.get).toHaveLength(1)
    expect(mock.history.get[0].params).toEqual({ search: 'glo', size: 20 })
    expect(screen.queryByRole('option', { name: /Acme/ })).toBeNull()
  })

  it('supports arrow keys, Enter to select', async () => {
    const input = setup()
    fireEvent.focus(input)
    await screen.findAllByRole('option')
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    expect(input).toHaveAttribute('aria-activedescendant', screen.getAllByRole('option')[2].id)
    fireEvent.keyDown(input, { key: 'ArrowUp' })
    expect(input).toHaveAttribute('aria-activedescendant', screen.getAllByRole('option')[1].id)
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(picked).toHaveBeenLastCalledWith(ALL[1])
    expect(input).toHaveValue('Globex Cloud Services')
    expect(screen.queryByRole('listbox')).toBeNull()
  })

  it('Escape closes the list and does not bubble (so an enclosing modal stays open)', async () => {
    const onKey = vi.fn()
    const qc = new QueryClient()
    render(
      <QueryClientProvider client={qc}>
        <div onKeyDown={onKey}><Harness /></div>
      </QueryClientProvider>,
    )
    const input = screen.getByRole('combobox')
    fireEvent.focus(input)
    await screen.findAllByRole('option')
    fireEvent.keyDown(input, { key: 'Escape' })
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(input).toHaveAttribute('aria-expanded', 'false')
    expect(onKey).not.toHaveBeenCalled()
  })

  it('shows "No vendors found" for an empty result', async () => {
    const input = setup()
    fireEvent.focus(input)
    fireEvent.change(input, { target: { value: 'zzz' } })
    expect(await screen.findByText('No vendors found.')).toBeInTheDocument()
  })

  it('tells the user when results go beyond the first page', async () => {
    mock.reset()
    mock.onGet('/vendors').reply(200, { content: ALL, page: 0, size: 20, totalElements: 150, totalPages: 8, last: false })
    const input = setup()
    fireEvent.focus(input)
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Showing first 3 of 150'))
  })

  it('clears the selection when the user edits the text', async () => {
    const input = setup()
    fireEvent.focus(input)
    await screen.findAllByRole('option')
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(picked).toHaveBeenLastCalledWith(ALL[0])
    fireEvent.change(input, { target: { value: 'Acm' } })
    expect(picked).toHaveBeenLastCalledWith(null)
  })
})
