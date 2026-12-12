import { useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { FileText, UploadCloud, X } from 'lucide-react'
import api from '../../lib/axios'
import { errorDetail, type Invoice, type Vendor } from '../../lib/types'
import { cn } from '../../lib/utils'
import { Button, ErrorNote, Modal } from '../../components/ui'
import VendorCombobox from '../../components/VendorCombobox'

const ACCEPT = '.pdf,.png,.jpg,.jpeg,.txt'

export default function UploadModal({ onClose }: { onClose: () => void }) {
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
        className={cn(
          'cursor-pointer rounded-xl border-2 border-dashed px-6 py-8 text-center transition-colors',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40',
          dragging ? 'border-primary bg-info-soft' : 'border-input bg-muted/40 hover:border-primary/50 hover:bg-muted',
        )}
      >
        <input ref={inputRef} type="file" accept={ACCEPT} aria-label="Invoice file" tabIndex={-1} className="hidden" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        <span className={cn('mx-auto grid h-12 w-12 place-items-center rounded-2xl', dragging ? 'bg-primary text-primary-foreground' : 'bg-card text-brand shadow-sm')}>
          <UploadCloud className="h-6 w-6" aria-hidden="true" />
        </span>
        <p className="mt-3 text-sm font-semibold text-foreground">{dragging ? 'Drop the file to attach it' : 'Drag and drop a file here, or click to browse'}</p>
        <p className="mt-1 text-xs text-muted-foreground">PDF, PNG, JPG or TXT · max 10 MB</p>
      </div>

      {file && (
        <div className="mt-3 flex items-center gap-3 rounded-lg border bg-card px-3 py-2">
          <FileText className="h-4 w-4 shrink-0 text-brand" aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate text-sm font-medium">{file.name}</span>
          <span className="num shrink-0 text-xs text-muted-foreground">{Math.max(1, Math.round(file.size / 1024))} KB</span>
          {!mutation.isPending && (
            <button type="button" aria-label="Remove file" onClick={() => setFile(null)} className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground">
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          )}
        </div>
      )}

      {mutation.isPending && (
        <div className="mt-3" role="status">
          <div className="h-1.5 overflow-hidden rounded-full bg-muted"><div className="skeleton h-full w-full !bg-primary/40" /></div>
          <p className="mt-1.5 text-xs text-muted-foreground">Uploading and extracting the document. This can take a moment.</p>
        </div>
      )}

      <div className="mt-4">
        <VendorCombobox label="Vendor (optional, detected from the document if empty)" value={vendor} onChange={setVendor} />
      </div>
      {mutation.isError && <div className="mt-3"><ErrorNote>{errorDetail(mutation.error, 'Upload failed')}</ErrorNote></div>}
      <div className="mt-6 flex justify-end gap-3">
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" onClick={() => mutation.mutate()} disabled={!file} loading={mutation.isPending}>
          {mutation.isPending ? 'Uploading & extracting…' : 'Upload'}
        </Button>
      </div>
    </Modal>
  )
}
