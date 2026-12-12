import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Plus, Trash2 } from 'lucide-react'
import api from '../../lib/axios'
import { formatMoney } from '../../lib/format'
import { errorDetail, type Invoice, type Vendor } from '../../lib/types'
import { Button, ErrorNote, Field, Input, Modal } from '../../components/ui'
import VendorCombobox from '../../components/VendorCombobox'

interface ItemForm { description: string; quantity: string; unitPrice: string }
const blankItem = (): ItemForm => ({ description: '', quantity: '1', unitPrice: '' })

export default function NewInvoiceModal({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const today = new Date().toISOString().slice(0, 10)
  const [vendor, setVendor] = useState<Vendor | null>(null)
  const [form, setForm] = useState({ invoiceNumber: '', vendorName: '', issueDate: today, dueDate: '', currency: 'USD', taxAmount: '0' })
  const [items, setItems] = useState<ItemForm[]>([blankItem()])

  const cur = form.currency || 'USD'
  const lineTotal = (i: ItemForm) => (Number(i.quantity) || 0) * (Number(i.unitPrice) || 0)
  const subtotal = items.reduce((s, i) => s + lineTotal(i), 0)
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

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm((f) => ({ ...f, [k]: e.target.value }))
  const setItem = (idx: number, k: keyof ItemForm, v: string) =>
    setItems((list) => list.map((it, i) => (i === idx ? { ...it, [k]: v } : it)))

  const valid = form.invoiceNumber && form.vendorName && form.issueDate && form.dueDate &&
    items.length > 0 && items.every((i) => i.description && Number(i.quantity) > 0 && i.unitPrice !== '' && Number(i.unitPrice) >= 0)

  return (
    <Modal title="New invoice" onClose={onClose} wide>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Invoice number *">{(id) => <Input id={id} value={form.invoiceNumber} onChange={set('invoiceNumber')} />}</Field>
        <VendorCombobox
          label="Vendor (from master)"
          value={vendor}
          onChange={(v) => { setVendor(v); if (v) setForm((f) => ({ ...f, vendorName: v.name })) }}
        />
        <Field label="Vendor name *" className="sm:col-span-2">{(id) => <Input id={id} value={form.vendorName} onChange={set('vendorName')} />}</Field>
        <Field label="Issue date *">{(id) => <Input id={id} type="date" value={form.issueDate} onChange={set('issueDate')} />}</Field>
        <Field label="Due date *">{(id) => <Input id={id} type="date" value={form.dueDate} onChange={set('dueDate')} />}</Field>
        <Field label="Currency">{(id) => <Input id={id} value={form.currency} maxLength={3} onChange={(e) => setForm((f) => ({ ...f, currency: e.target.value.toUpperCase() }))} />}</Field>
        <Field label="Tax amount">{(id) => <Input id={id} type="number" min="0" step="0.01" value={form.taxAmount} onChange={set('taxAmount')} />}</Field>
      </div>

      <div className="mb-2 mt-6 flex items-center justify-between">
        <h3 className="text-sm font-bold">Line items</h3>
        <Button size="sm" icon={Plus} onClick={() => setItems((l) => [...l, blankItem()])}>Add line</Button>
      </div>
      <div className="space-y-2">
        {items.map((it, idx) => (
          <div key={idx} className="grid grid-cols-12 items-center gap-2">
            <Input aria-label={`Line ${idx + 1} description`} placeholder="Description" className="col-span-12 sm:col-span-5" value={it.description} onChange={(e) => setItem(idx, 'description', e.target.value)} />
            <Input aria-label={`Line ${idx + 1} quantity`} type="number" min="0" step="1" placeholder="Qty" className="num col-span-4 sm:col-span-2" value={it.quantity} onChange={(e) => setItem(idx, 'quantity', e.target.value)} />
            <Input aria-label={`Line ${idx + 1} unit price`} type="number" min="0" step="0.01" placeholder="Unit price" className="num col-span-4 sm:col-span-2" value={it.unitPrice} onChange={(e) => setItem(idx, 'unitPrice', e.target.value)} />
            <span className="num col-span-3 text-right text-sm text-muted-foreground sm:col-span-2">{formatMoney(lineTotal(it), cur)}</span>
            <button type="button" disabled={items.length === 1} onClick={() => setItems((l) => l.filter((_, i) => i !== idx))}
              className="col-span-1 grid h-8 w-8 place-items-center justify-self-end rounded-lg text-muted-foreground hover:bg-danger-soft hover:text-danger disabled:pointer-events-none disabled:opacity-30" aria-label={`Remove line ${idx + 1}`}>
              <Trash2 className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        ))}
      </div>

      <dl className="ml-auto mt-5 w-full max-w-xs space-y-1 rounded-xl bg-muted/60 p-4 text-sm">
        <div className="flex justify-between"><dt className="text-muted-foreground">Subtotal</dt><dd className="num font-medium">{formatMoney(subtotal, cur)}</dd></div>
        <div className="flex justify-between"><dt className="text-muted-foreground">Tax</dt><dd className="num font-medium">{formatMoney(tax, cur)}</dd></div>
        <div className="flex justify-between border-t pt-2"><dt className="font-semibold">Total</dt><dd className="num text-base font-bold">{formatMoney(total, cur)}</dd></div>
      </dl>

      {mutation.isError && <div className="mt-3"><ErrorNote>{errorDetail(mutation.error, 'Failed to create invoice')}</ErrorNote></div>}
      <div className="mt-6 flex justify-end gap-3">
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" onClick={() => mutation.mutate()} disabled={!valid} loading={mutation.isPending}>
          {mutation.isPending ? 'Creating…' : 'Create'}
        </Button>
      </div>
    </Modal>
  )
}
