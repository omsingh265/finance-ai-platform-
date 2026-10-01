import axios, { type AxiosRequestConfig } from 'axios'
import { useAuthStore } from '../store/authStore'

declare module 'axios' {
  interface AxiosRequestConfig {
    /** Internal: request was already retried once after a token refresh. */
    _retry?: boolean
    /** Do not attach the bearer token (used by the refresh call itself). */
    skipAuth?: boolean
  }
}

const api = axios.create({ baseURL: '/api', timeout: 30_000 })

const REFRESH_TIMEOUT_MS = 10_000
const AUTH_PATHS = ['/auth/login', '/auth/refresh', '/auth/logout']
const isAuthEndpoint = (url?: string) => !!url && AUTH_PATHS.some((p) => url.includes(p))

let onSessionExpired = () => {
  if (window.location.pathname !== '/login') window.location.assign('/login')
}
/** Override the redirect (tests). */
export function setSessionExpiredHandler(fn: () => void) { onSessionExpired = fn }

let expiring = false
useAuthStore.subscribe((s) => { if (s.token) expiring = false }) // a new login re-arms the guard
/** Clear auth and redirect to /login exactly once per session. */
function expireSession() {
  if (expiring) return
  expiring = true
  useAuthStore.getState().clearAuth()
  onSessionExpired()
}

api.interceptors.request.use((config) => {
  const token = useAuthStore.getState().token
  if (token && !config.skipAuth) config.headers.Authorization = `Bearer ${token}`
  return config
})

let inflight: Promise<string> | null = null

/**
 * Single-flight refresh. Refresh tokens are single-use (rotated), so concurrent callers must
 * share one POST /auth/refresh and all persist the same rotated token.
 */
export function refreshAccessToken(): Promise<string> {
  if (!inflight) {
    inflight = doRefresh().finally(() => { inflight = null })
  }
  return inflight
}

async function doRefresh(): Promise<string> {
  const { refreshToken, user } = useAuthStore.getState()
  if (!refreshToken) throw new Error('No refresh token')
  const { data } = await api.post<{
    accessToken: string
    refreshToken: string
    user?: { id: string | number; email: string; role: string }
  }>('/auth/refresh', { refreshToken }, { timeout: REFRESH_TIMEOUT_MS, skipAuth: true })
  useAuthStore.getState().setAuth(
    data.accessToken,
    data.refreshToken,
    data.user ? { id: String(data.user.id), email: data.user.email, role: data.user.role } : user,
  )
  return data.accessToken
}

/** True when the server definitively rejected the refresh token (vs. a network blip / 5xx / rate limit). */
function isAuthRejection(err: unknown): boolean {
  if (!axios.isAxiosError(err)) return true // e.g. no refresh token stored
  const s = err.response?.status
  return s != null && s >= 400 && s < 500 && s !== 408 && s !== 429
}

api.interceptors.response.use(
  (res) => res,
  async (error: unknown) => {
    if (!axios.isAxiosError(error)) throw error
    const cfg = error.config as (AxiosRequestConfig & { headers: Record<string, unknown> }) | undefined
    if (error.response?.status !== 401 || !cfg || cfg._retry || isAuthEndpoint(cfg.url)) throw error
    cfg._retry = true // each request is retried at most once

    // Another request may already have refreshed while this one was in flight.
    const current = useAuthStore.getState().token
    let token = current && cfg.headers?.Authorization !== `Bearer ${current}` ? current : null
    if (!token) {
      try {
        token = await refreshAccessToken()
      } catch (refreshErr) {
        if (isAuthRejection(refreshErr)) expireSession()
        throw error
      }
    }
    cfg.headers.Authorization = `Bearer ${token}`
    return api(cfg)
  },
)

export default api
