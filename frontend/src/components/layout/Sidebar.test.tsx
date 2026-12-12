import { beforeEach, describe, expect, it } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import MockAdapter from 'axios-mock-adapter'
import api from '../../lib/axios'
import Sidebar from './Sidebar'
import { useAuthStore } from '../../store/authStore'

let mock: MockAdapter

function renderNav(role: string) {
  useAuthStore.setState({ token: 'acc', refreshToken: 'r1', user: { id: '1', email: 'u@x.y', role }, bootstrapped: true })
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter><Sidebar /></MemoryRouter>
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  mock?.restore()
  mock = new MockAdapter(api)
  mock.onGet('/notifications/unread-count').reply(200, { count: 0 })
})

describe('Sidebar', () => {
  it('Sign out calls POST /auth/logout with the refresh token before clearing state', async () => {
    mock.onPost('/auth/logout').reply(204)
    renderNav('ADMIN')
    await userEvent.click(screen.getByText('Sign out'))
    await waitFor(() => expect(useAuthStore.getState().user).toBeNull())
    expect(mock.history.post).toHaveLength(1)
    expect(JSON.parse(mock.history.post[0].data)).toEqual({ refreshToken: 'r1' })
  })

  it('hides the Audit link from roles that cannot read the audit log', () => {
    renderNav('EMPLOYEE')
    expect(screen.queryByRole('link', { name: 'Audit' })).toBeNull()
  })

  it('shows the Audit link for AUDITOR', () => {
    renderNav('AUDITOR')
    expect(screen.getByRole('link', { name: 'Audit' })).toBeInTheDocument()
  })
})
