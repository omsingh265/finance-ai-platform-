import { useState } from 'react'
import { keepPreviousData, useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { Building2, Mail, Phone, Plus, Search, Trash2 } from 'lucide-react'
import api from '../lib/axios'
import { formatDate } from '../lib/format'
import { useCan } from '../lib/permissions'
import { errorDetail } from '../lib/types'
import { Avatar, Badge, Button, EmptyState, ErrorNote, Field, Input, Modal, PageShell, Pagination, Segmented, SkeletonRows, TableCard, type Tone } from '../components/ui'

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

const STATUS_TONE: Record<VendorStatus, Tone> = { ACTIVE: 'success', INACTIVE: 'neutral', SUSPENDED: 'danger' }
const STATUS_OPTIONS = [
  { value: '', label: 'All' },
  { value: 'ACTIVE', label: 'Active' },
  { value: 'INACTIVE', label: 'Inactive' },
  { value: 'SUSPENDED', label: 'Suspended' },
]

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
            {(id) => <Input id={id} type={key === 'email' ? 'email' : 'text'} value={form[key]} onChange={set(key)} />}
          </Field>
        ))}
        {mutation.isError && <ErrorNote>{errorDetail(mutation.error, 'Failed to create vendor')}</ErrorNote>}
        <div className="flex justify-end gap-3 pt-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" loading={mutation.isPending}>{mutation.isPending ? 'Creating…' : 'Create'}</Button>
        </div>
      </form>
    </Modal>
  )
}

function DeleteVendorModal({ vendor, onClose, onConfirm, pending }: { vendor: Vendor; onClose: () => void; onConfirm: () => void; pending: boolean }) {
  return (
    <Modal title="Delete vendor" onClose={onClose}>
      <p className="text-sm text-muted-foreground">Delete <span className="font-semibold text-foreground">{vendor.name}</span>? This cannot be undone.</p>
      <div className="mt-5 flex justify-end gap-3">
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="danger" icon={Trash2} loading={pending} onClick={onConfirm}>Delete</Button>
      </div>
    </Modal>
  )
}

export default function Vendors() {
  const qc = useQueryClient()
  const [page, setPage] = useState(0)
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState('')
  const [showAdd, setShowAdd] = useState(false)
  const [deleting, setDeleting] = useState<Vendor | null>(null)
  const canWrite = useCan('vendor:write')

  const { data, isLoading, isError } = useQuery<PageResponse>({
    queryKey: ['vendors', page, search, status],
    queryFn: () =>
      api.get('/vendors', { params: { page, size: 20, search: search || undefined, status: status || undefined } })
         .then((r) => r.data),
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  })

  const deleteMutation = useMutation({
    mutationFn: (id: number) => api.delete(`/vendors/${id}`),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['vendors'] }); setDeleting(null) },
    onError: () => setDeleting(null),
  })

  const rows = data?.content ?? []

  return (
    <PageShell
      title="Vendors"
      subtitle={data ? `${data.totalElements} total` : 'Suppliers you pay'}
      actions={canWrite && <Button variant="primary" icon={Plus} onClick={() => setShowAdd(true)}>Add Vendor</Button>}
    >
      {deleteMutation.isError && <div className="mb-4"><ErrorNote>{errorDetail(deleteMutation.error, 'Could not delete vendor')}</ErrorNote></div>}
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="relative w-full sm:w-80">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input aria-label="Search vendors" type="text" placeholder="Search by name or email…" value={search}
            onChange={(e) => { setSearch(e.target.value); setPage(0) }} className="pl-9" />
        </div>
        <Segmented label="Filter by status" value={status} onChange={(v) => { setStatus(v); setPage(0) }} options={STATUS_OPTIONS} />
      </div>

      <TableCard>
        {isError ? <div className="p-4"><ErrorNote>Failed to load vendors.</ErrorNote></div>
          : !isLoading && rows.length === 0 ? <EmptyState icon={Building2} title="No vendors found" hint={search || status ? 'Try a different search or status.' : 'Add your first vendor to start receiving invoices.'} />
          : (
            <table className="dt">
              <thead>
                <tr><th>Vendor</th><th>Contact</th><th>Category</th><th>Status</th><th>Added</th>{canWrite && <th><span className="sr-only">Actions</span></th>}</tr>
              </thead>
              <tbody>
                {isLoading ? <SkeletonRows cols={canWrite ? 6 : 5} /> : rows.map((v) => (
                  <tr key={v.id}>
                    <td>
                      <span className="flex items-center gap-3">
                        <Avatar name={v.name} />
                        <span className="font-semibold">{v.name}</span>
                      </span>
                    </td>
                    <td className="text-muted-foreground">
                      <span className="flex items-center gap-1.5"><Mail className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />{v.email}</span>
                      {v.phone && <span className="mt-0.5 flex items-center gap-1.5 text-xs"><Phone className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />{v.phone}</span>}
                    </td>
                    <td>{v.category ? <Badge dot={false}>{v.category}</Badge> : <span className="text-muted-foreground">—</span>}</td>
                    <td><Badge tone={STATUS_TONE[v.status] ?? 'neutral'}>{v.status}</Badge></td>
                    <td className="whitespace-nowrap text-muted-foreground">
                      {formatDate(v.createdAt)}
                      <span className="block text-xs">by {v.createdBy}</span>
                    </td>
                    {canWrite && (
                      <td className="r">
                        <Button variant="ghost" size="sm" icon={Trash2} aria-label={`Delete ${v.name}`} onClick={() => setDeleting(v)}>Delete</Button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        {data && <Pagination page={page} totalPages={data.totalPages} totalElements={data.totalElements} onPage={setPage} />}
      </TableCard>

      {showAdd && canWrite && (
        <AddVendorModal onClose={() => setShowAdd(false)} onCreated={() => qc.invalidateQueries({ queryKey: ['vendors'] })} />
      )}
      {deleting && canWrite && (
        <DeleteVendorModal vendor={deleting} pending={deleteMutation.isPending} onClose={() => setDeleting(null)} onConfirm={() => deleteMutation.mutate(deleting.id)} />
      )}
    </PageShell>
  )
}
