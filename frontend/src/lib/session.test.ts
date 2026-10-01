import { beforeEach, describe, expect, it } from 'vitest'
import MockAdapter from 'axios-mock-adapter'
import api from './axios'
import { bootstrapSession, logout } from './session'
import { useAuthStore } from '../store/authStore'

const USER = { id: '1', email: 'a@b.c', role: 'CFO' }
let mock: MockAdapter

beforeEach(() => {
  mock?.restore()
  mock = new MockAdapter(api)
  localStorage.clear()
  useAuthStore.setState({ token: null, refreshToken: 'r1', user: USER, bootstrapped: false })
})

describe('logout', () => {
  it('POSTs /auth/logout with the refresh token, then clears local state', async () => {
    mock.onPost('/auth/logout').reply(204)
    await logout()
    expect(mock.history.post).toHaveLength(1)
    expect(JSON.parse(mock.history.post[0].data)).toEqual({ refreshToken: 'r1' })
    expect(mock.history.post[0].timeout).toBeLessThanOrEqual(5_000)
    expect(useAuthStore.getState()).toMatchObject({ token: null, refreshToken: null, user: null })
  })

  it('still clears local state when the API call fails', async () => {
    mock.onPost('/auth/logout').networkError()
    await expect(logout()).resolves.toBeUndefined()
    expect(useAuthStore.getState().refreshToken).toBeNull()
  })
})

describe('bootstrapSession', () => {
  it('trades the stored refresh token for an in-memory access token (single call) and marks ready', async () => {
    mock.onPost('/auth/refresh').reply(200, { accessToken: 'acc', refreshToken: 'r2', user: USER })
    await Promise.all([bootstrapSession(), bootstrapSession()])
    expect(mock.history.post).toHaveLength(1)
    const s = useAuthStore.getState()
    expect(s).toMatchObject({ token: 'acc', refreshToken: 'r2', bootstrapped: true })
    // the access token is never written to localStorage
    expect(localStorage.getItem('fap-auth') ?? '').not.toContain('acc')
  })

  it('forgets a rejected session but still becomes ready', async () => {
    mock.onPost('/auth/refresh').reply(401)
    await bootstrapSession()
    expect(useAuthStore.getState()).toMatchObject({ token: null, refreshToken: null, bootstrapped: true })
  })
})
