import { create } from 'zustand'
import { persist } from 'zustand/middleware'

export interface AuthUser { id: string; email: string; role: string }

interface AuthState {
  /** Access token lives in memory only, so an XSS/localStorage dump cannot read a live bearer token. */
  token: string | null
  refreshToken: string | null
  user: AuthUser | null
  /** False until the silent refresh on page load has finished (see lib/session.ts). Never persisted. */
  bootstrapped: boolean
  setAuth: (token: string, refreshToken: string, user: AuthUser | null) => void
  clearAuth: () => void
  setBootstrapped: () => void
}

// Only refreshToken + user are persisted (httpOnly cookies would be safer, but need backend support).
export const useAuthStore = create<AuthState>()(
  persist(
    (set) => ({
      token: null,
      refreshToken: null,
      user: null,
      bootstrapped: false,
      setAuth: (token, refreshToken, user) => set((s) => ({ token, refreshToken, user: user ?? s.user })),
      clearAuth: () => set({ token: null, refreshToken: null, user: null }),
      setBootstrapped: () => set({ bootstrapped: true }),
    }),
    {
      name: 'fap-auth',
      partialize: (s) => ({ refreshToken: s.refreshToken, user: s.user }),
      // Ignore any legacy persisted `token`; keep the in-memory one unless another tab logged out.
      merge: (persisted, current) => {
        const p = (persisted ?? {}) as Partial<Pick<AuthState, 'refreshToken' | 'user'>>
        const loggedOut = !p.refreshToken
        return { ...current, refreshToken: p.refreshToken ?? null, user: p.user ?? null, token: loggedOut ? null : current.token }
      },
    },
  ),
)

// Refresh tokens rotate, so keep every tab on the newest one (and log out together).
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key === 'fap-auth') void useAuthStore.persist.rehydrate()
  })
}
