import { useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import api from '../lib/axios'
import { cleanParams, formatDate, formatMoney } from '../lib/format'
import { errorDetail, type Invoice, type PageResponse, type Vendor } from '../lib/types'
import { POLL, usePolledQuery } from '../lib/polling'
import { EmptyState, ErrorNote, Field, Modal, PageShell, Pagination, RiskBadge, Spinner, StatusBadge } from '../components/ui'
import VendorCombobox from '../components/VendorCombobox'

const ACCEPT = '.pdf,.png,.jpg,.jpeg,.txt'
const TWO_MIN = 2 * 60 * 1000

function UploadModal({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [file, setFile] = useState<File | null>(null)
  const [vendor, setVendor] = useState<Vendor | null>(null)
  const [dragging, setDragging] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  const mutation = useMutation({
    mutationFn: () => {
      const fd = new FormData()
      fd.append('file', file as File)
      if (vendor) fd.append('vendorId', String(vendor.id))
      return api.post<Invoice>('/invoices/upload', fd, { timeout: 120_000 }).then((r) => r.data)
    },
    onSuccess: (inv) => {
      qc.invalidateQueries({ queryKey: ['invoices'] })
      qc.invalidateQueries({ queryKey: ['invoice-stats'] })
      onClose()
      navigate(`/invoices/${inv.id}`)
    },
  })

  return (
    <Modal title="Upload invoice" onClose={onClose}>
      <div
        role="button"
        tabIndex={0}
        aria-label="Choose an invoice file to upload"
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); inputRef.current?.click() } }}
        onDragOver={(e) => { e.preventDefault(); setDragging(true) }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => { e.preventDefault(); setDragging(false); setFile(e.dataTransfer.files?.[0] ?? null) }}
        onClick={() => inputRef.current?.click()}
        className={`border-2 border-dashed rounded-xl p-8 text-center cursor-pointer text-sm ${dragging ? 'border-blue-500 bg-blue-50' : 'border-gray-300 hover:bg-gray-50'}`}
      >
        <input ref={inputRef} type="file" accept={ACCEPT} aria-label="Invoice file" tabIndex={-1} className="hidden" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        {file ? (
          <p className="text-gray-800 font-medium">{file.name} <span className="text-gray-400 font-normal">({Math.round(file.size / 1024)} KB)</span></p>
        ) : (
          <>
            <p className="text-gray-700">Drag and drop a file here, or click to browse</p>
            <p className="text-xs text-gray-400 mt-1">PDF, PNG, JPG or TXT · max 10 MB</p>
          </>
        )}
      </div>
      <div className="mt-4">
        <VendorCombobox label="Vendor (optional — detected from the document if empty)" value={vendor} onChange={setVendor} />
      </div>
      {mutation.isError && <div className="mt-3"><ErrorNote>{errorDetail(mutation.error, 'Upload failed')}</ErrorNote></div>}
      <div className="flex gap-3 mt-5 justify-end">
        <button onClick={onClose} className="px-4 py-2 text-sm rounded-lg border hover:bg-gray-50">Cancel</button>
        <button onClick={() => mutation.mutate()} disabled={!file || mutation.isPending}
          className="px-4 py-2 text-sm rounded-lg bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50 flex items-center gap-2">
          {mutation.isPending && <Spinner />}{mutation.isPending ? 'Uploading & extracting…' : 'Upload'}
        </button>
      </div>
    </Modal>
  )
}

interface ItemForm { description: string; quantity: string; unitPrice: string }

function NewInvoiceModal({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const today = new Date().toISOString().slice(0, 10)
  const [vendor, setVendor] = useState<Vendor | null>(null)
  const [form, setForm] = useState({ invoiceNumber: '', vendorName: '', issueDate: today, dueDate: '', currency: 'USD', taxAmount: '0' })
  const [items, setItems] = useState<ItemForm[]>([{ description: '', quantity: '1', unitPrice: '' }])

  const subtotal = items.reduce((s, i) => s + (Number(i.quantity) || 0) * (Number(i.unitPrice) || 0), 0)
  const tax = Number(form.taxAmount) || 0
  const total = subtotal + tax

  const mutation = useMutation({
    mutationFn: () =>
      api.post<Invoice>('/invoices', {
        invoiceNumber: form.invoiceNumber,
        vendorId: vendor?.id,
        vendorName: form.vendorName,
        issueDate: form.issueDate,
        dueDate: form.dueDate,
        currency: form.currency,
        taxAmount: tax,
        items: items.map((i) => ({ description: i.description, quantity: Number(i.quantity), unitPrice: Number(i.unitPrice) })),
      }).then((r) => r.data),
    onSuccess: (inv) => {
      qc.invalidateQueries({ queryKey: ['invoices'] })
      qc.invalidateQueries({ queryKey: ['invoice-stats'] })
      onClose()
      navigate(`/invoices/${inv.id}`)
    },
  })

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }))
  const setItem = (idx: number, k: keyof ItemForm, v: string) =>
    setItems((list) => list.map((it, i) => (i === idx ? { ...it, [k]: v } : it)))

  const valid = form.invoiceNumber && form.vendorName && form.issueDate && form.dueDate &&
    items.length > 0 && items.every((i) => i.description && Number(i.quantity) > 0 && i.unitPrice !== '' && Number(i.unitPrice) >= 0)
  const inputCls = 'w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500'

  return (
    <Modal title="New invoice" onClose={onClose} wide>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Invoice number *">{(id) => <input id={id} className={inputCls} value={form.invoiceNumber} onChange={set('invoiceNumber')} />}</Field>
        <VendorCombobox
          label="Vendor (from master)"
          value={vendor}
          onChange={(v) => { setVendor(v); if (v) setForm((f) => ({ ...f, vendorName: v.name })) }}
        />
        <Field label="Vendor name *" className="col-span-2">{(id) => <input id={id} className={inputCls} value={form.vendorName} onChange={set('vendorName')} />}</Field>
        <Field label="Issue date *">{(id) => <input id={id} type="date" className={inputCls} value={form.issueDate} onChange={set('issueDate')} />}</Field>
        <Field label="Due date *">{(id) => <input id={id} type="date" className={inputCls} value={form.dueDate} onChange={set('dueDate')} />}</Field>
        <Field label="Currency">{(id) => <input id={id} className={inputCls} value={form.currency} maxLength={3} onChange={(e) => setForm((f) => ({ ...f, currency: e.target.value.toUpperCase() }))} />}</Field>
        <Field label="Tax amount">{(id) => <input id={id} type="number" min="0" step="0.01" className={inputCls} value={form.taxAmount} onChange={set('taxAmount')} />}</Field>
      </div>

      <h3 className="text-sm font-semibold text-gray-700 mt-5 mb-2">Line items</h3>
      <div className="space-y-2">
        {items.map((it, idx) => (
          <div key={idx} className="grid grid-cols-12 gap-2 items-center">
            <input aria-label={`Line ${idx + 1} description`} placeholder="Description" className={`${inputCls} col-span-6`} value={it.description} onChange={(e) => setItem(idx, 'description', e.target.value)} />
            <input aria-label={`Line ${idx + 1} quantity`} type="number" min="0" step="1" placeholder="Qty" className={`${inputCls} col-span-2`} value={it.quantity} onChange={(e) => setItem(idx, 'quantity', e.target.value)} />
            <input aria-label={`Line ${idx + 1} unit price`} type="number" min="0" step="0.01" placeholder="Unit price" className={`${inputCls} col-span-2`} value={it.unitPrice} onChange={(e) => setItem(idx, 'unitPrice', e.target.value)} />
            <span className="col-span-1 text-xs text-gray-500 text-right">{formatMoney((Number(it.quantity) || 0) * (Number(it.unitPrice) || 0), form.currency || 'USD')}</span>
            <button type="button" disabled={items.length === 1} onClick={() => setItems((l) => l.filter((_, i) => i !== idx))}
              className="col-span-1 text-gray-400 hover:text-red-600 disabled:opacity-30" aria-label={`Remove line ${idx + 1}`}>✕</button>
          </div>
        ))}
      </div>
      <button onClick={() => setItems((l) => [...l, { description: '', quantity: '1', unitPrice: '' }])} className="mt-2 text-sm text-blue-600 hover:underline">+ Add line</button>

      <div className="mt-4 text-sm text-right space-y-0.5 text-gray-600">
        <p>Subtotal: <span className="font-medium text-gray-900">{formatMoney(subtotal, form.currency || 'USD')}</span></p>
        <p>Tax: <span className="font-medium text-gray-900">{formatMoney(tax, form.currency || 'USD')}</span></p>
        <p>Total: <span className="font-bold text-gray-900">{formatMoney(total, form.currency || 'USD')}</span></p>
      </div>

      {mutation.isError && <div className="mt-3"><ErrorNote>{errorDetail(mutation.error, 'Failed to create invoice')}</ErrorNote></div>}
      <div className="flex gap-3 mt-5 justify-end">
        <button onClick={onClose} className="px-4 py-2 text-sm rounded-lg border hover:bg-gray-50">Cancel</button>
        <button onClick={() => mutation.mutate()} disabled={!valid || mutation.isPending}
          className="px-4 py-2 text-sm rounded-lg bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50">
          {mutation.isPending ? 'Creating…' : 'Create'}
        </button>
      </div>
    </Modal>
  )
}

export default function Invoices() {
  const [page, setPage] = useState(0)
  const [status, setStatus] = useState('')
  const [riskLevel, setRiskLevel] = useState('')
  const [search, setSearch] = useState('')
  const [modal, setModal] = useState<'upload' | 'new' | null>(null)

  const params = cleanParams({ status, riskLevel, search, page, size: 20 })
  const { data, isLoading, isError, error, isFetching, refetch } = usePolledQuery<PageResponse<Invoice>>({
    queryKey: ['invoices', 'list', params],
    queryFn: () => api.get('/invoices', { params }).then((r) => r.data),
    // While the AI is still analysing a fresh invoice, keep polling.
    pollMs: (q) => {
      const rows = q.state.data?.content ?? []
      const waiting = rows.some((i) => !i.riskLevel && Date.now() - new Date(i.createdAt).getTime() < TWO_MIN)
      return waiting ? POLL.fast : false
    },
  })

  const rows = data?.content ?? []
  const filterCls = 'border rounded-lg px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-500'

  return (
    <PageShell
      title="Invoices"
      subtitle="Upload, review and approve vendor invoices"
      actions={
        <>
          <button onClick={() => refetch()} className="px-3 py-2 text-sm rounded-lg border bg-white hover:bg-gray-50">{isFetching ? 'Refreshing…' : 'Refresh'}</button>
          <button onClick={() => setModal('new')} className="px-4 py-2 text-sm rounded-lg border bg-white hover:bg-gray-50">New invoice</button>
          <button onClick={() => setModal('upload')} className="px-4 py-2 text-sm rounded-lg bg-blue-600 text-white hover:bg-blue-700">Upload invoice</button>
        </>
      }
    >
      <div className="flex gap-3 mb-4 flex-wrap">
        <input aria-label="Search invoices" value={search} onChange={(e) => { setSearch(e.target.value); setPage(0) }} placeholder="Search invoice # or vendor…" className={`${filterCls} w-64`} />
        <select aria-label="Filter by status" value={status} onChange={(e) => { setStatus(e.target.value); setPage(0) }} className={filterCls}>
          <option value="">All statuses</option>
          {['PENDING', 'APPROVED', 'REJECTED', 'PAID'].map((s) => <option key={s}>{s}</option>)}
        </select>
        <select aria-label="Filter by risk level" value={riskLevel} onChange={(e) => { setRiskLevel(e.target.value); setPage(0) }} className={filterCls}>
          <option value="">All risk levels</option>
          {['LOW', 'MEDIUM', 'HIGH'].map((s) => <option key={s}>{s}</option>)}
        </select>
      </div>

      <div className="bg-white rounded-xl border overflow-hidden">
        {isLoading ? (
          <div className="p-10 text-center"><Spinner /></div>
        ) : isError ? (
          <div className="p-4"><ErrorNote>{errorDetail(error, 'Could not load invoices')}</ErrorNote></div>
        ) : rows.length === 0 ? (
          <EmptyState title="No invoices found" hint="Upload a document or create one manually." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 text-xs text-gray-500 uppercase tracking-wide">
                <tr>
                  {['Invoice #', 'Vendor', 'Issued', 'Due', 'Total', 'Status', 'AI risk'].map((h) => (
                    <th key={h} className={`px-4 py-3 font-medium ${h === 'Total' ? 'text-right' : 'text-left'}`}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y">
                {rows.map((inv) => (
                  <tr key={inv.id} className="hover:bg-gray-50">
                    <td className="px-4 py-3 font-medium"><Link to={`/invoices/${inv.id}`} className="text-blue-600 hover:underline">{inv.invoiceNumber}</Link></td>
                    <td className="px-4 py-3 text-gray-700">{inv.vendorName}</td>
                    <td className="px-4 py-3 text-gray-500">{formatDate(inv.issueDate)}</td>
                    <td className="px-4 py-3 text-gray-500">{formatDate(inv.dueDate)}</td>
                    <td className="px-4 py-3 text-right font-medium">{formatMoney(inv.totalAmount, inv.currency)}</td>
                    <td className="px-4 py-3"><StatusBadge status={inv.status} /></td>
                    <td className="px-4 py-3"><RiskBadge level={inv.riskLevel} score={inv.riskScore} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {data && <Pagination page={data.page ?? page} totalPages={data.totalPages ?? 1} totalElements={data.totalElements} onPage={setPage} />}
      </div>

      {modal === 'upload' && <UploadModal onClose={() => setModal(null)} />}
      {modal === 'new' && <NewInvoiceModal onClose={() => setModal(null)} />}
    </PageShell>
  )
}
