import { beforeEach, describe, expect, it } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import MockAdapter from 'axios-mock-adapter'
import api from '../lib/axios'
import Invoices from './Invoices'
import type { Invoice } from '../lib/types'

const inv = (over: Partial<Invoice>): Invoice => ({
  id: 1, invoiceNumber: 'INV-001', vendorId: 1, vendorName: 'Acme Office Supplies', issueDate: '2024-01-01', dueDate: '2024-02-01',
  currency: 'USD', subtotal: 100, taxAmount: 10, totalAmount: 110, status: 'PENDING', source: 'UPLOAD', documentKey: null,
  extractionConfidence: 0.9, riskScore: 72, riskLevel: 'HIGH', aiSummary: null, riskFlags: null, complianceOk: null,
  complianceIssues: null, rejectionReason: null, approvedBy: null, approvedAt: null, paidAt: null, paymentId: null, items: null,
  createdBy: 'admin', createdAt: '2024-01-01T00:00:00Z', updatedAt: '2024-01-01T00:00:00Z', ...over,
})

const page = (content: Invoice[]) => ({ content, page: 0, size: 20, totalElements: content.length, totalPages: 1, last: true })
const stats = { total: 5, pending: 2, approved: 1, rejected: 1, paid: 1, totalAmount: 0, paidAmount: 0, pendingAmount: 0, highRisk: 1 }
let mock: MockAdapter

function setup() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(<QueryClientProvider client={qc}><MemoryRouter><Invoices /></MemoryRouter></QueryClientProvider>)
}

beforeEach(() => {
  mock?.restore()
  mock = new MockAdapter(api)
  mock.onGet('/invoices/stats').reply(200, stats)
})

describe('Invoices list', () => {
  it('renders rows with vendor, invoice link, overdue marker, status and risk, plus live status counts', async () => {
    mock.onGet('/invoices').reply(200, page([inv({}), inv({ id: 2, invoiceNumber: 'INV-002', status: 'PAID', riskLevel: 'LOW', riskScore: 5, source: 'MANUAL' })]))
    setup()
    expect(await screen.findByRole('link', { name: 'INV-001' })).toHaveAttribute('href', '/invoices/1')
    expect(screen.getAllByText('Acme Office Supplies')).toHaveLength(2)
    expect(screen.getAllByText('Overdue')).toHaveLength(1) // the paid one is not overdue
    expect(screen.getByText('Uploaded document')).toBeInTheDocument()
    expect(screen.getByText('Entered manually')).toBeInTheDocument()
    expect(await screen.findByRole('button', { name: /Pending/ })).toHaveTextContent('2')
  })

  it('sends status and risk filters to the API and offers to clear them', async () => {
    mock.onGet('/invoices').reply(200, page([]))
    setup()
    expect(await screen.findByText('No invoices found')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /^Paid/ }))
    await waitFor(() => expect(mock.history.get.some((r) => r.url === '/invoices' && r.params?.status === 'PAID')).toBe(true))
    fireEvent.change(screen.getByLabelText('Filter by risk level'), { target: { value: 'HIGH' } })
    await waitFor(() => expect(mock.history.get.some((r) => r.params?.status === 'PAID' && r.params?.riskLevel === 'HIGH')).toBe(true))
    expect(await screen.findByText('No invoices match these filters')).toBeInTheDocument()
    fireEvent.click(screen.getAllByRole('button', { name: 'Clear filters' })[0])
    expect(await screen.findByText('No invoices found')).toBeInTheDocument()
  })

  it('shows an error note when loading fails', async () => {
    mock.onGet('/invoices').reply(500, { detail: 'boom' })
    setup()
    expect(await screen.findByRole('alert')).toHaveTextContent('boom')
  })
})
