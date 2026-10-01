import { beforeEach, describe, expect, it, vi } from 'vitest'
import MockAdapter from 'axios-mock-adapter'
import api, { setSessionExpiredHandler } from './axios'
import { useAuthStore } from '../store/authStore'

const USER = { id: '1', email: 'a@b.c', role: 'ADMIN' }
let mock: MockAdapter
let refreshCalls: number
const expired = vi.fn()

function signIn(token = 'old', refreshToken = 'r1') {
  useAuthStore.setState({ token, refreshToken, user: USER, bootstrapped: true })
}

beforeEach(() => {
  mock?.restore()
  mock = new MockAdapter(api, { delayResponse: 15 })
  refreshCalls = 0
  expired.mockReset()
  setSessionExpiredHandler(expired)
  localStorage.clear()
  signIn()
})

describe('single-flight token refresh', () => {
  it('5 parallel 401s trigger exactly one refresh and all 5 are retried with the new token', async () => {
    mock.onGet('/data').reply((cfg) => (cfg.headers?.Authorization === 'Bearer new' ? [200, { ok: true }] : [401]))
    mock.onPost('/auth/refresh').reply(() => {
      refreshCalls++
      return [200, { accessToken: 'new', refreshToken: 'r2', tokenType: 'Bearer', expiresIn: 900, user: USER }]
    })

    const results = await Promise.all(Array.from({ length: 5 }, () => api.get('/data')))

    expect(results.map((r) => r.status)).toEqual([200, 200, 200, 200, 200])
    expect(refreshCalls).toBe(1)
    expect(mock.history.get.length).toBe(10) // 5 originals + 5 retries
    // the ROTATED refresh token is what gets persisted
    expect(useAuthStore.getState().refreshToken).toBe('r2')
    expect(JSON.parse(localStorage.getItem('fap-auth') ?? '{}').state).toEqual({ refreshToken: 'r2', user: USER })
    expect(expired).not.toHaveBeenCalled()
  })

  it('sends the current refresh token with a 10s timeout and without a bearer header', async () => {
    mock.onGet('/data').reply((cfg) => (cfg.headers?.Authorization === 'Bearer new' ? [200] : [401]))
    mock.onPost('/auth/refresh').reply(200, { accessToken: 'new', refreshToken: 'r2', user: USER })
    await api.get('/data')
    const req = mock.history.post[0]
    expect(JSON.parse(req.data)).toEqual({ refreshToken: 'r1' })
    expect(req.timeout).toBe(10_000)
    expect(req.headers?.Authorization).toBeUndefined()
  })

  it('on refresh failure clears auth and redirects exactly once; every waiting request rejects', async () => {
    mock.onGet('/data').reply(401)
    mock.onPost('/auth/refresh').reply(() => {
      refreshCalls++
      return [401, { detail: 'reused' }]
    })

    const results = await Promise.allSettled(Array.from({ length: 5 }, () => api.get('/data')))

    expect(results.every((r) => r.status === 'rejected')).toBe(true)
    expect(refreshCalls).toBe(1)
    expect(expired).toHaveBeenCalledTimes(1)
    expect(useAuthStore.getState()).toMatchObject({ token: null, refreshToken: null, user: null })
  })

  it('does not log the user out when the refresh fails for a transient reason (5xx)', async () => {
    mock.onGet('/data').reply(401)
    mock.onPost('/auth/refresh').reply(503)
    await expect(api.get('/data')).rejects.toBeTruthy()
    expect(expired).not.toHaveBeenCalled()
    expect(useAuthStore.getState().refreshToken).toBe('r1')
  })

  it('retries each request at most once (no refresh loop when the retry also 401s)', async () => {
    mock.onGet('/data').reply(401)
    mock.onPost('/auth/refresh').reply(() => {
      refreshCalls++
      return [200, { accessToken: 'new', refreshToken: 'r2', user: USER }]
    })
    await expect(api.get('/data')).rejects.toMatchObject({ response: { status: 401 } })
    expect(refreshCalls).toBe(1)
    expect(mock.history.get.length).toBe(2)
  })

  it('never refreshes for the auth endpoints themselves', async () => {
    mock.onPost('/auth/login').reply(401)
    mock.onPost('/auth/logout').reply(401)
    await expect(api.post('/auth/login', {})).rejects.toBeTruthy()
    await expect(api.post('/auth/logout', {})).rejects.toBeTruthy()
    expect(mock.history.post.filter((r) => r.url === '/auth/refresh')).toHaveLength(0)
    expect(expired).not.toHaveBeenCalled()
  })

  it('reuses a token that another request already refreshed instead of rotating again', async () => {
    // request is sent with "old", but by the time its 401 arrives the store holds a newer token
    mock.onGet('/data').reply((cfg) => {
      if (cfg.headers?.Authorization === 'Bearer newer') return [200, { ok: true }]
      signIn('newer', 'r9')
      return [401]
    })
    mock.onPost('/auth/refresh').reply(() => { refreshCalls++; return [200, {}] })
    const res = await api.get('/data')
    expect(res.status).toBe(200)
    expect(refreshCalls).toBe(0)
  })
})
