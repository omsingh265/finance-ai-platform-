import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import api from '../lib/axios'
import { useCan } from '../lib/permissions'
import { errorDetail } from '../lib/types'
import { ErrorNote, Field, Modal } from '../components/ui'

type VendorStatus = 'ACTIVE' | 'INACTIVE' | 'SUSPENDED'

interface Vendor {
  id: number
  name: string
  email: string
  phone?: string
  category?: string
  status: VendorStatus
  createdBy: string
  createdAt: string
}

interface PageResponse {
  content: Vendor[]
  totalElements: number
  totalPages: number
  page: number
  last: boolean
}

const STATUS_COLORS: Record<VendorStatus, string> = {
  ACTIVE:    'bg-green-100 text-green-700',
  INACTIVE:  'bg-gray-100 text-gray-600',
  SUSPENDED: 'bg-red-100 text-red-700',
}

const FIELDS = [
  { key: 'name', label: 'Name *' },
  { key: 'email', label: 'Email *' },
  { key: 'phone', label: 'Phone' },
  { key: 'category', label: 'Category' },
  { key: 'taxId', label: 'Tax ID' },
] as const

function AddVendorModal({ onClose, onCreated }: { onClose: () => void; onCreated: () => void }) {
  const [form, setForm] = useState({ name: '', email: '', phone: '', category: '', taxId: '' })

  const mutation = useMutation({
    mutationFn: (data: typeof form) => api.post('/vendors', data),
    onSuccess: () => { onCreated(); onClose() },
  })

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }))

  return (
    <Modal title="Add Vendor" onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); mutation.mutate(form) }} className="space-y-3">
        {FIELDS.map(({ key, label }) => (
          <Field key={key} label={label}>
            {(id) => (
              <input
                id={id}
                type={key === 'email' ? 'email' : 'text'}
                value={form[key]}
                onChange={set(key)}
                className="w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            )}
          </Field>
        ))}
        {mutation.isError && <ErrorNote>{errorDetail(mutation.error, 'Failed to create vendor')}</ErrorNote>}
        <div className="flex gap-3 pt-2 justify-end">
          <button type="button" onClick={onClose} className="px-4 py-2 text-sm rounded-lg border hover:bg-gray-50">Cancel</button>
          <button
            type="submit"
            disabled={mutation.isPending}
            className="px-4 py-2 text-sm rounded-lg bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50"
          >
            {mutation.isPending ? 'Creating…' : 'Create'}
          </button>
        </div>
      </form>
    </Modal>
  )
}

export default function Vendors() {
  const qc = useQueryClient()
  const [page, setPage] = useState(0)
  const [search, setSearch] = useState('')
  const [showAdd, setShowAdd] = useState(false)
  const canWrite = useCan('vendor:write')

  const { data, isLoading, isError } = useQuery<PageResponse>({
    queryKey: ['vendors', page, search],
    queryFn: () =>
      api.get('/vendors', { params: { page, size: 20, search: search || undefined } })
         .then((r) => r.data),
    staleTime: 30_000,
  })

  const deleteMutation = useMutation({
    mutationFn: (id: number) => api.delete(`/vendors/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['vendors'] }),
  })

  return (
    <div className="min-h-screen bg-gray-50">
      <div className="max-w-6xl mx-auto px-4 py-8">
        <div className="flex items-center justify-between mb-6">
          <div>
            <h1 className="text-2xl font-bold text-gray-900">Vendors</h1>
            <p className="text-sm text-gray-500 mt-0.5">
              {data ? `${data.totalElements} total` : ''}
            </p>
          </div>
          {canWrite && (
            <button
              onClick={() => setShowAdd(true)}
              className="bg-blue-600 text-white px-4 py-2 rounded-lg text-sm font-medium hover:bg-blue-700"
            >
              + Add Vendor
            </button>
          )}
        </div>

        {deleteMutation.isError && <div className="mb-4"><ErrorNote>{errorDetail(deleteMutation.error, 'Could not delete vendor')}</ErrorNote></div>}
        <div className="mb-4">
          <input
            aria-label="Search vendors"
            type="text"
            placeholder="Search by name or email…"
            value={search}
            onChange={(e) => { setSearch(e.target.value); setPage(0) }}
            className="border rounded-lg px-3 py-2 text-sm w-72 focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>

        <div className="bg-white rounded-xl shadow-sm border overflow-hidden">
          {isLoading && (
            <div className="p-8 text-center text-gray-400 text-sm">Loading…</div>
          )}
          {isError && (
            <div className="p-8 text-center text-red-500 text-sm">Failed to load vendors.</div>
          )}
          {data && data.content.length === 0 && (
            <div className="p-8 text-center text-gray-400 text-sm">No vendors found.</div>
          )}
          {data && data.content.length > 0 && (
            <table className="w-full text-sm">
              <thead className="bg-gray-50 border-b">
                <tr>
                  {['Name', 'Email', 'Phone', 'Category', 'Status', 'Created By', canWrite ? 'Actions' : ''].map((h, hi) => (
                    <th key={hi} className="text-left px-4 py-3 text-xs font-semibold text-gray-500 uppercase tracking-wide">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {data.content.map((v) => (
                  <tr key={v.id} className="hover:bg-gray-50">
                    <td className="px-4 py-3 font-medium text-gray-900">{v.name}</td>
                    <td className="px-4 py-3 text-gray-600">{v.email}</td>
                    <td className="px-4 py-3 text-gray-500">{v.phone ?? '—'}</td>
                    <td className="px-4 py-3 text-gray-500">{v.category ?? '—'}</td>
                    <td className="px-4 py-3">
                      <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${STATUS_COLORS[v.status]}`}>
                        {v.status}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-gray-500">{v.createdBy}</td>
                    <td className="px-4 py-3">
                      {canWrite && (
                        <button
                          onClick={() => { if (confirm(`Delete ${v.name}?`)) deleteMutation.mutate(v.id) }}
                          className="text-red-500 hover:text-red-700 text-xs"
                        >
                          Delete
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        {data && data.totalPages > 1 && (
          <div className="flex items-center gap-3 mt-4 justify-end">
            <button
              onClick={() => setPage((p) => p - 1)}
              disabled={page === 0}
              className="px-3 py-1.5 text-sm border rounded-lg disabled:opacity-40 hover:bg-gray-50"
            >
              Previous
            </button>
            <span className="text-sm text-gray-500">
              Page {page + 1} of {data.totalPages}
            </span>
            <button
              onClick={() => setPage((p) => p + 1)}
              disabled={data.last}
              className="px-3 py-1.5 text-sm border rounded-lg disabled:opacity-40 hover:bg-gray-50"
            >
              Next
            </button>
          </div>
        )}
      </div>

      {showAdd && canWrite && (
        <AddVendorModal
          onClose={() => setShowAdd(false)}
          onCreated={() => qc.invalidateQueries({ queryKey: ['vendors'] })}
        />
      )}
    </div>
  )
}
