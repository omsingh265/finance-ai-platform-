import api, { refreshAccessToken } from './axios'
import { useAuthStore } from '../store/authStore'

let booting: Promise<void> | null = null

/** On page load: trade the stored refresh token for an in-memory access token (same single-flight path). */
export function bootstrapSession(): Promise<void> {
  if (!booting) {
    booting = (async () => {
      const { refreshToken, token } = useAuthStore.getState()
      try {
        if (refreshToken && !token) await refreshAccessToken()
      } catch (err) {
        // Definitive rejection => forget the dead session; network/5xx => keep it so a reload can retry.
        const status = (err as { response?: { status?: number } })?.response?.status
        if (status != null && status >= 400 && status < 500 && status !== 429 && status !== 408) {
          useAuthStore.getState().clearAuth()
        }
      } finally {
        useAuthStore.getState().setBootstrapped()
        booting = null
      }
    })()
  }
  return booting
}

/** Best-effort server-side revoke of the refresh token, then always clear local state. */
export async function logout(): Promise<void> {
  const { refreshToken, clearAuth } = useAuthStore.getState()
  try {
    if (refreshToken) await api.post('/auth/logout', { refreshToken }, { timeout: 3_000 })
  } catch {
    // ignore: the user is leaving anyway
  } finally {
    clearAuth()
  }
}
