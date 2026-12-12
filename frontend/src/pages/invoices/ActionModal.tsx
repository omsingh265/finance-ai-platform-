import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import api from '../../lib/axios'
import { formatMoney } from '../../lib/format'
import { errorDetail, type Invoice } from '../../lib/types'
import { Button, ErrorNote, Field, Modal, Textarea } from '../../components/ui'

export default function ActionModal({ kind, inv, onClose }: { kind: 'approve' | 'reject'; inv: Invoice; onClose: () => void }) {
  const qc = useQueryClient()
  const [reason, setReason] = useState('')
  const mutation = useMutation({
    mutationFn: () => api.post(`/invoices/${inv.id}/${kind}`, kind === 'reject' ? { reason } : undefined),
    onSuccess: () => {
      for (const k of ['invoices', 'invoice-stats', 'audit', 'payments', 'notifications']) qc.invalidateQueries({ queryKey: [k] })
      qc.invalidateQueries({ queryKey: ['invoice', inv.id] })
      onClose()
    },
  })
  return (
    <Modal title={kind === 'approve' ? 'Approve invoice' : 'Reject invoice'} onClose={onClose}>
      <p className="mb-4 text-sm text-muted-foreground">
        {kind === 'approve'
          ? `Approve ${inv.invoiceNumber} for ${formatMoney(inv.totalAmount, inv.currency)}? This triggers payment processing.`
          : `Reject ${inv.invoiceNumber}? Please provide a reason.`}
      </p>
      {kind === 'reject' && (
        <Field label="Reason for rejection">
          {(id) => <Textarea id={id} value={reason} onChange={(e) => setReason(e.target.value)} rows={3} placeholder="Reason for rejection" />}
        </Field>
      )}
      {mutation.isError && <div className="mt-3"><ErrorNote>{errorDetail(mutation.error, `Could not ${kind} invoice`)}</ErrorNote></div>}
      <div className="mt-6 flex justify-end gap-3">
        <Button onClick={onClose}>Cancel</Button>
        <Button
          variant={kind === 'approve' ? 'success' : 'danger'}
          onClick={() => mutation.mutate()}
          disabled={kind === 'reject' && !reason.trim()}
          loading={mutation.isPending}
        >
          {mutation.isPending ? 'Working…' : kind === 'approve' ? 'Approve' : 'Reject'}
        </Button>
      </div>
    </Modal>
  )
}
