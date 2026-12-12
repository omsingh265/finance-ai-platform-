import { beforeEach, describe, expect, it } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import MockAdapter from 'axios-mock-adapter'
import api from '../../lib/axios'
import { useAuthStore } from '../../store/authStore'
import { useShellStore } from '../../lib/shell'
import { useThemeStore } from '../../lib/theme'
import { breadcrumbs } from './breadcrumbs'
import Header from './Header'
import Sidebar from './Sidebar'

let mock: MockAdapter

function renderChrome(path = '/') {
  useAuthStore.setState({ token: 't', refreshToken: 'r', user: { id: '1', email: 'ada@corp.test', role: 'ADMIN' }, bootstrapped: true })
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}><Sidebar /><Header /></MemoryRouter>
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  mock?.restore()
  mock = new MockAdapter(api)
  mock.onGet('/notifications/unread-count').reply(200, { count: 3 })
  mock.onGet('/actuator/health').reply(200, { status: 'UP' })
  mock.onGet('/ai/health').reply(200, { status: 'ok', checks: { llm_provider: 'ollama:qwen3.5:4b' } })
  mock.onGet('/notifications').reply(200, { content: [{ id: 1, channel: 'IN_APP', recipient: 'ALL', title: 'Invoice paid', message: 'INV-1 paid', severity: 'SUCCESS', entityType: 'INVOICE', entityId: '1', read: false, createdAt: new Date().toISOString() }], page: 0, size: 5, totalElements: 1, totalPages: 1, last: true })
  localStorage.clear()
  useShellStore.setState({ collapsed: false, mobileOpen: false })
  useThemeStore.setState({ mode: 'system' })
})

describe('breadcrumbs', () => {
  it('names top-level pages and nests invoice detail under Invoices', () => {
    expect(breadcrumbs('/payments')).toEqual([{ label: 'Payments' }])
    expect(breadcrumbs('/invoices/42')).toEqual([{ label: 'Invoices', to: '/invoices' }, { label: 'Invoice #42' }])
    expect(breadcrumbs('/nope')).toEqual([{ label: 'Finance AI' }])
  })
})

describe('app chrome', () => {
  it('shows the unread count on the Notifications link and in the bell label', async () => {
    renderChrome()
    expect(await screen.findByRole('button', { name: 'Notifications, 3 unread' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Notifications/ })).toHaveTextContent('3')
  })

  it('the bell opens a preview of the latest notifications and closes on Escape', async () => {
    renderChrome()
    await userEvent.click(await screen.findByRole('button', { name: /Notifications, 3 unread/ }))
    expect(await screen.findByText('Invoice paid')).toBeInTheDocument()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByText('Invoice paid')).toBeNull())
  })

  it('collapsing the sidebar is remembered and keeps every link reachable by name', async () => {
    renderChrome()
    await userEvent.click(screen.getByRole('button', { name: 'Collapse sidebar' }))
    expect(useShellStore.getState().collapsed).toBe(true)
    expect(JSON.parse(localStorage.getItem('fap-sidebar') ?? '{}').state.collapsed).toBe(true)
    expect(screen.getByRole('button', { name: 'Expand sidebar' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Invoices' })).toBeInTheDocument()
  })

  it('the theme toggle cycles modes and names the next one', async () => {
    renderChrome()
    await userEvent.click(screen.getByRole('button', { name: 'Theme: system. Switch to light.' }))
    expect(useThemeStore.getState().mode).toBe('light')
    await userEvent.click(screen.getByRole('button', { name: 'Theme: light. Switch to dark.' }))
    expect(useThemeStore.getState().mode).toBe('dark')
  })

  it('the AI pill names the language model reported by the service', async () => {
    renderChrome()
    expect(await screen.findByText('AI · qwen3.5:4b')).toBeInTheDocument()
  })

  it('shows the breadcrumb for the current route', () => {
    renderChrome('/invoices/7')
    expect(screen.getByRole('navigation', { name: 'Breadcrumb' })).toHaveTextContent('Invoice #7')
  })
})
