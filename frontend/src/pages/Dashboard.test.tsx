import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import MockAdapter from 'axios-mock-adapter'
import api from '../lib/axios'
import { useAuthStore } from '../store/authStore'
import Dashboard from './Dashboard'

const invoice = {
  id: 9, invoiceNumber: 'INV-900', vendorName: 'Acme Corp', currency: 'USD', totalAmount: 5000,
  status: 'PENDING', riskLevel: 'HIGH', riskScore: 72,
}

describe('Dashboard', () => {
  it('renders greeting, stats, charts and the attention list from the API', async () => {
    useAuthStore.setState({ user: { email: 'ada@example.com', role: 'ADMIN' } } as never)
    const mock = new MockAdapter(api)
    mock.onGet('/vendors').reply(200, { totalElements: 4 })
    mock.onGet('/invoices/stats/trend').reply(200, [
      { month: '2026-09', count: 2, totalAmount: 900, paidAmount: 300 },
      { month: '2026-10', count: 1, totalAmount: 100, paidAmount: 0 },
    ])
    mock.onGet('/invoices/stats').reply(200, {
      total: 7, pending: 3, approved: 0, rejected: 1, paid: 3, totalAmount: 1, paidAmount: 1, pendingAmount: 2, highRisk: 1,
      approvedStaleCount: 0, riskCounts: { LOW: 4, MEDIUM: 2, HIGH: 1, UNSCORED: 0 },
    })
    mock.onGet('/payments/stats').reply(200, { total: 3, completed: 2, failed: 1, totalPaid: 1000 })
    mock.onGet('/invoices').reply(200, { content: [invoice], page: 0, size: 5, totalElements: 1, totalPages: 1, last: true })
    mock.onGet('/audit').reply(200, { content: [], page: 0, size: 8, totalElements: 0, totalPages: 0, last: true })
    mock.onAny().reply(200, {})

    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter><Dashboard /></MemoryRouter>
      </QueryClientProvider>,
    )

    expect(await screen.findByRole('heading', { level: 1, name: /ada/ })).toBeInTheDocument()
    expect(await screen.findByText('INV-900')).toBeInTheDocument()
    expect(screen.getByText(/3 invoices await approval, 1 is high risk, 1 payment has failed/)).toBeInTheDocument()
    expect(screen.getByText('1 failed payment')).toBeInTheDocument()
    expect(await screen.findByRole('img', { name: /Risk breakdown: Low 4, Medium 2, High 1, Unscored 0/ })).toBeInTheDocument()
    expect(screen.getByRole('img', { name: /Invoices by status: Pending 3/ })).toBeInTheDocument()
    expect(screen.getByText('Recent activity')).toBeInTheDocument()
    mock.restore()
  })
})
