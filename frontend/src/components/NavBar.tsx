import { useState } from 'react'
import { NavLink, Link, useNavigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import api from '../lib/axios'
import { useAuthStore } from '../store/authStore'
import { logout as serverLogout } from '../lib/session'
import { useCan } from '../lib/permissions'
import { POLL, usePolledQuery } from '../lib/polling'

const LINKS: { to: string; label: string; end?: boolean; audit?: boolean }[] = [
  { to: '/', label: 'Dashboard', end: true },
  { to: '/vendors', label: 'Vendors' },
  { to: '/invoices', label: 'Invoices' },
  { to: '/payments', label: 'Payments' },
  { to: '/audit', label: 'Audit', audit: true },
  { to: '/notifications', label: 'Notifications' },
]

export default function NavBar() {
  const user = useAuthStore((s) => s.user)
  const navigate = useNavigate()
  const qc = useQueryClient()
  const canAudit = useCan('audit:read')
  const [signingOut, setSigningOut] = useState(false)

  const { data: unread } = usePolledQuery<{ count: number }>({
    queryKey: ['notifications', 'unread-count'],
    queryFn: () => api.get('/notifications/unread-count').then((r) => r.data),
    pollMs: POLL.normal,
    retry: false,
    enabled: !!user,
  })
  const count = unread?.count ?? 0

  async function logout() {
    if (signingOut) return
    setSigningOut(true)
    await serverLogout() // revokes the refresh token server-side (best effort), then clears local state
    qc.clear() // don't leave the previous user's data in the cache
    navigate('/login', { replace: true })
  }

  return (
    <nav aria-label="Main" className="bg-white border-b px-6 py-3 flex items-center justify-between">
      <div className="flex items-center gap-6">
        <span className="font-bold text-gray-900 text-sm">Finance AI</span>
        {LINKS.filter((l) => !l.audit || canAudit).map((l) => (
          <NavLink
            key={l.to}
            to={l.to}
            end={l.end}
            className={({ isActive }) =>
              `text-sm ${isActive ? 'text-blue-600 font-semibold' : 'text-gray-600 hover:text-gray-900'}`
            }
          >
            {l.label}
          </NavLink>
        ))}
      </div>
      {user && (
        <div className="flex items-center gap-3">
          <Link to="/notifications" className="relative text-gray-500 hover:text-gray-800" aria-label={count > 0 ? `Notifications (${count} unread)` : 'Notifications'}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
              <path d="M13.7 21a2 2 0 0 1-3.4 0" />
            </svg>
            {count > 0 && (
              <span className="absolute -top-1.5 -right-2 bg-red-500 text-white text-[10px] leading-none rounded-full px-1.5 py-0.5 font-medium">
                {count > 99 ? '99+' : count}
              </span>
            )}
          </Link>
          <span className="text-xs text-gray-500">{user.email}</span>
          <span className="text-xs bg-blue-100 text-blue-700 px-2 py-0.5 rounded-full font-medium">{user.role}</span>
          <button onClick={logout} disabled={signingOut} className="text-xs text-gray-500 hover:text-gray-800">Sign out</button>
        </div>
      )}
    </nav>
  )
}
