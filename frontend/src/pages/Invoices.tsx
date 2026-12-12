import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { AlertTriangle, FileText, FilePlus2, PenLine, RefreshCw, Search, UploadCloud, X } from 'lucide-react'
import api from '../lib/axios'
import { formatDate, formatMoney } from '../lib/format'
import { errorDetail, type Invoice, type InvoiceStats, type PageResponse } from '../lib/types'
import { POLL, usePolledQuery } from '../lib/polling'
import { useDebouncedValue } from '../lib/useDebouncedValue'
import { cn } from '../lib/utils'
import {
  Avatar, Button, EmptyState, ErrorNote, Input, PageShell, Pagination, RiskBadge, Segmented, Select, SkeletonRows, StatusBadge, TableCard,
} from '../components/ui'
import UploadModal from './invoices/UploadModal'
import NewInvoiceModal from './invoices/NewInvoiceModal'
import { buildInvoiceQuery, hasActiveFilters, isOverdue } from './invoices/logic'

const TWO_MIN = 2 * 60 * 1000
const SEARCH_DEBOUNCE_MS = 300
const BAR_TONE: Record<string, string> = { LOW: 'bg-success', MEDIUM: 'bg-warning', HIGH: 'bg-danger' }
const COLUMNS = ['Invoice', 'Issued', 'Due', 'Amount', 'Status', 'AI risk', 'Source']

function RiskCell({ inv }: { inv: Invoice }) {
  const score = inv.riskScore
  return (
    <div className="flex min-w-[96px] flex-col gap-1.5">
      <RiskBadge level={inv.riskLevel} score={score} />
      {inv.riskLevel && score != null && (
        <div className="h-1 w-full overflow-hidden rounded-full bg-muted" aria-hidden="true">
          <div className={cn('h-full rounded-full', BAR_TONE[inv.riskLevel] ?? 'bg-muted-foreground')} style={{ width: `${Math.max(4, Math.min(100, score))}%` }} />
        </div>
      )}
    </div>
  )
}

function InvoiceRow({ inv }: { inv: Invoice }) {
  const navigate = useNavigate()
  const overdue = isOverdue(inv)
  const uploaded = inv.source === 'UPLOAD'
  return (
    <tr
      className="cursor-pointer"
      onClick={(e) => { if (!(e.target as HTMLElement).closest('a,button')) navigate(`/invoices/${inv.id}`) }}
    >
      <td>
        <div className="flex items-center gap-3">
          <Avatar name={inv.vendorName} />
          <div className="min-w-0">
            <p className="truncate font-semibold text-foreground">{inv.vendorName}</p>
            <Link to={`/invoices/${inv.id}`} className="num text-xs font-medium text-brand hover:underline">{inv.invoiceNumber}</Link>
            <div className="mt-1 flex items-center gap-2 sm:hidden">
              <StatusBadge status={inv.status} />
              <span className="num text-xs font-semibold">{formatMoney(inv.totalAmount, inv.currency)}</span>
            </div>
          </div>
        </div>
      </td>
      <td className="whitespace-nowrap text-muted-foreground">{formatDate(inv.issueDate)}</td>
      <td className="whitespace-nowrap">
        {overdue ? (
          <span className="inline-flex items-center gap-1.5 font-medium text-danger">
            <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
            {formatDate(inv.dueDate)}
            <span className="rounded bg-danger-soft px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide">Overdue</span>
          </span>
        ) : (
          <span className="text-muted-foreground">{formatDate(inv.dueDate)}</span>
        )}
      </td>
      <td className="r whitespace-nowrap font-semibold">{formatMoney(inv.totalAmount, inv.currency)}</td>
      <td><StatusBadge status={inv.status} /></td>
      <td><RiskCell inv={inv} /></td>
      <td>
        <span className="relative inline-flex items-center text-muted-foreground" title={uploaded ? 'Uploaded document' : 'Entered manually'}>
          {uploaded ? <FileText className="h-4 w-4" aria-hidden="true" /> : <PenLine className="h-4 w-4" aria-hidden="true" />}
          <span className="sr-only">{uploaded ? 'Uploaded document' : 'Entered manually'}</span>
        </span>
      </td>
    </tr>
  )
}

export default function Invoices() {
  const [page, setPage] = useState(0)
  const [status, setStatus] = useState('')
  const [riskLevel, setRiskLevel] = useState('')
  const [search, setSearch] = useState('')
  const [modal, setModal] = useState<'upload' | 'new' | null>(null)
  const debouncedSearch = useDebouncedValue(search, SEARCH_DEBOUNCE_MS)

  const params = buildInvoiceQuery({ status, riskLevel, search: debouncedSearch, page })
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
  const stats = usePolledQuery<InvoiceStats>({
    queryKey: ['invoice-stats'],
    queryFn: () => api.get('/invoices/stats').then((r) => r.data),
    pollMs: POLL.normal,
  })

  const rows = data?.content ?? []
  const s = stats.data
  const filtersActive = hasActiveFilters({ status, riskLevel, search })
  const clearFilters = () => { setStatus(''); setRiskLevel(''); setSearch(''); setPage(0) }

  return (
    <PageShell
      title="Invoices"
      subtitle="Upload, review and approve vendor invoices"
      actions={
        <>
          <Button variant="primary" icon={UploadCloud} onClick={() => setModal('upload')}>Upload invoice</Button>
          <Button icon={FilePlus2} onClick={() => setModal('new')}>New invoice</Button>
        </>
      }
    >
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="relative w-full sm:w-72">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input aria-label="Search invoices" type="search" value={search} onChange={(e) => { setSearch(e.target.value); setPage(0) }} placeholder="Search invoice # or vendor…" className="pl-9" />
        </div>
        <Segmented
          label="Filter by status"
          value={status}
          onChange={(v) => { setStatus(v); setPage(0) }}
          options={[
            { value: '', label: 'All', count: s?.total },
            { value: 'PENDING', label: 'Pending', count: s?.pending },
            { value: 'APPROVED', label: 'Approved', count: s?.approved },
            { value: 'PAID', label: 'Paid', count: s?.paid },
            { value: 'REJECTED', label: 'Rejected', count: s?.rejected },
          ]}
        />
        <Select aria-label="Filter by risk level" value={riskLevel} onChange={(e) => { setRiskLevel(e.target.value); setPage(0) }} className="w-auto">
          <option value="">All risk levels</option>
          {['LOW', 'MEDIUM', 'HIGH'].map((l) => <option key={l} value={l}>{l.charAt(0) + l.slice(1).toLowerCase()} risk</option>)}
        </Select>
        {filtersActive && <Button variant="ghost" size="sm" icon={X} onClick={clearFilters}>Clear filters</Button>}
        <Button variant="ghost" size="sm" icon={RefreshCw} onClick={() => refetch()} className="ml-auto" aria-label="Refresh invoices">
          {isFetching && !isLoading ? 'Refreshing…' : 'Refresh'}
        </Button>
      </div>

      <TableCard>
        {isError ? (
          <div className="p-4"><ErrorNote>{errorDetail(error, 'Could not load invoices')}</ErrorNote></div>
        ) : !isLoading && rows.length === 0 ? (
          filtersActive ? (
            <EmptyState icon={Search} title="No invoices match these filters" hint="Try a different search term or clear the filters."
              action={<Button icon={X} onClick={clearFilters}>Clear filters</Button>} />
          ) : (
            <EmptyState icon={FileText} title="No invoices found" hint="Upload a document and the AI will extract and review it, or create one manually."
              action={<Button variant="primary" icon={UploadCloud} onClick={() => setModal('upload')}>Upload invoice</Button>} />
          )
        ) : (
          <table className="dt">
            <thead>
              <tr>{COLUMNS.map((h) => <th key={h} className={h === 'Amount' ? '!text-right' : undefined}>{h}</th>)}</tr>
            </thead>
            <tbody>
              {isLoading ? <SkeletonRows cols={COLUMNS.length} rows={8} /> : rows.map((inv) => <InvoiceRow key={inv.id} inv={inv} />)}
            </tbody>
          </table>
        )}
        {data && !isError && <Pagination page={data.page ?? page} totalPages={data.totalPages ?? 1} totalElements={data.totalElements} onPage={setPage} />}
      </TableCard>

      {modal === 'upload' && <UploadModal onClose={() => setModal(null)} />}
      {modal === 'new' && <NewInvoiceModal onClose={() => setModal(null)} />}
    </PageShell>
  )
}
