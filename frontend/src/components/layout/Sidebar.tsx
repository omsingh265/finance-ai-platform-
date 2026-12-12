import { useEffect } from 'react'
import { NavLink } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { Activity, BookOpen, Building2, CreditCard, FileText, HardDrive, LayoutDashboard, LogOut, PanelLeftClose, PanelLeftOpen, ScrollText, Bell, X, type LucideIcon } from 'lucide-react'
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { logout as serverLogout } from '../../lib/session'
import { useAuthStore } from '../../store/authStore'
import { useCan } from '../../lib/permissions'
import { useShellStore } from '../../lib/shell'
import { useUnreadCount } from '../../lib/notifications'
import { KAFKA_UI_URL, MINIO_URL, SWAGGER_URL } from '../../lib/config'
import { cn } from '../../lib/utils'
import { Avatar } from '../ui'

interface NavItem { to: string; label: string; icon: LucideIcon; end?: boolean; audit?: boolean; badge?: boolean }

const NAV: NavItem[] = [
  { to: '/', label: 'Dashboard', icon: LayoutDashboard, end: true },
  { to: '/vendors', label: 'Vendors', icon: Building2 },
  { to: '/invoices', label: 'Invoices', icon: FileText },
  { to: '/payments', label: 'Payments', icon: CreditCard },
  { to: '/audit', label: 'Audit', icon: ScrollText, audit: true },
  { to: '/notifications', label: 'Notifications', icon: Bell, badge: true },
]

const TOOLS = [
  { href: SWAGGER_URL, label: 'API docs', icon: BookOpen },
  { href: KAFKA_UI_URL, label: 'Kafka UI', icon: Activity },
  { href: MINIO_URL, label: 'Storage', icon: HardDrive },
]

const ITEM = 'group relative flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors'

export default function Sidebar() {
  const user = useAuthStore((s) => s.user)
  const navigate = useNavigate()
  const qc = useQueryClient()
  const canAudit = useCan('audit:read')
  const unread = useUnreadCount()
  const { collapsed, mobileOpen, toggleCollapsed, setMobileOpen } = useShellStore()
  const [signingOut, setSigningOut] = useState(false)
  const hide = collapsed ? 'lg:sr-only' : ''

  useEffect(() => {
    if (!mobileOpen) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setMobileOpen(false) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [mobileOpen, setMobileOpen])

  async function logout() {
    if (signingOut) return
    setSigningOut(true)
    await serverLogout() // revokes the refresh token server-side (best effort), then clears local state
    qc.clear() // don't leave the previous user's data in the cache
    setMobileOpen(false)
    navigate('/login', { replace: true })
  }

  return (
    <>
      {mobileOpen && <div className="fixed inset-0 z-40 animate-fade-in bg-black/50 backdrop-blur-sm lg:hidden" onClick={() => setMobileOpen(false)} aria-hidden="true" />}
      <aside
        className={cn(
          'fixed inset-y-0 left-0 z-50 flex w-[264px] flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground transition-[transform,width] duration-200',
          mobileOpen ? 'translate-x-0 animate-slide-in-left' : '-translate-x-full lg:translate-x-0',
          collapsed ? 'lg:w-[76px]' : 'lg:w-[264px]',
        )}
      >
        <div className={cn('flex h-16 items-center gap-3 border-b border-sidebar-border px-5', collapsed && 'lg:justify-center lg:px-0')}>
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-chart-1 to-chart-2 text-sm font-extrabold text-white shadow-lg shadow-chart-1/30">F</span>
          <div className={cn('min-w-0 leading-tight', hide)}>
            <p className="truncate text-[15px] font-bold tracking-tight text-white">Finance AI</p>
            <p className="truncate text-[11px] text-sidebar-muted">Accounts payable</p>
          </div>
          <button type="button" onClick={() => setMobileOpen(false)} aria-label="Close menu" className="ml-auto rounded-lg p-1.5 text-sidebar-muted hover:bg-sidebar-hover hover:text-white lg:hidden">
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <nav aria-label="Main" className="flex-1 space-y-1 overflow-y-auto px-3 py-4">
          <p className={cn('px-3 pb-2 text-[10px] font-bold uppercase tracking-[0.14em] text-sidebar-muted', hide)}>Workspace</p>
          {NAV.filter((l) => !l.audit || canAudit).map((l) => (
            <NavLink
              key={l.to}
              to={l.to}
              end={l.end}
              title={collapsed ? l.label : undefined}
              onClick={() => setMobileOpen(false)}
              className={({ isActive }) => cn(ITEM, collapsed && 'lg:justify-center', isActive ? 'bg-sidebar-active text-white shadow-sm' : 'hover:bg-sidebar-hover hover:text-white')}
            >
              {({ isActive }) => (
                <>
                  {isActive && <span aria-hidden="true" className="absolute -left-3 top-2 bottom-2 w-1 rounded-r-full bg-chart-2" />}
                  <l.icon className="h-[19px] w-[19px] shrink-0" aria-hidden="true" />
                  <span className={cn('truncate', hide)}>{l.label}</span>
                  {l.badge && unread > 0 && (
                    <span className={cn('num ml-auto rounded-full bg-rose-700 px-2 py-0.5 text-[10px] font-bold leading-none text-white', collapsed && 'lg:absolute lg:right-1.5 lg:top-1.5 lg:px-1.5')}>
                      {unread > 99 ? '99+' : unread}
                    </span>
                  )}
                </>
              )}
            </NavLink>
          ))}

          <p className={cn('px-3 pb-2 pt-6 text-[10px] font-bold uppercase tracking-[0.14em] text-sidebar-muted', hide)}>Developer tools</p>
          {TOOLS.map((t) => (
            <a key={t.label} href={t.href} target="_blank" rel="noopener noreferrer" title={collapsed ? t.label : undefined}
              className={cn(ITEM, 'text-sidebar-muted hover:bg-sidebar-hover hover:text-white', collapsed && 'lg:justify-center')}>
              <t.icon className="h-[19px] w-[19px] shrink-0" aria-hidden="true" />
              <span className={cn('truncate', hide)}>{t.label}<span className="sr-only"> (opens in a new tab)</span></span>
            </a>
          ))}
        </nav>

        <div className="border-t border-sidebar-border p-3">
          {user && (
            <div className={cn('mb-2 flex items-center gap-3 rounded-xl px-2 py-2', collapsed && 'lg:justify-center')}>
              <Avatar name={user.email} />
              <div className={cn('min-w-0 leading-tight', hide)}>
                <p className="truncate text-sm font-semibold text-white">{user.email.split('@')[0]}</p>
                <p className="truncate text-[11px] text-sidebar-muted">{user.role.replace('_', ' ')}</p>
              </div>
            </div>
          )}
          <button type="button" onClick={logout} disabled={signingOut} title={collapsed ? 'Sign out' : undefined}
            className={cn(ITEM, 'w-full text-sidebar-muted hover:bg-sidebar-hover hover:text-white disabled:opacity-60', collapsed && 'lg:justify-center')}>
            <LogOut className="h-[19px] w-[19px] shrink-0" aria-hidden="true" />
            <span className={hide}>Sign out</span>
          </button>
          <button type="button" onClick={toggleCollapsed} aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className={cn(ITEM, 'hidden w-full text-sidebar-muted hover:bg-sidebar-hover hover:text-white lg:flex', collapsed && 'lg:justify-center')}>
            {collapsed ? <PanelLeftOpen className="h-[19px] w-[19px]" aria-hidden="true" /> : <PanelLeftClose className="h-[19px] w-[19px]" aria-hidden="true" />}
            <span className={hide}>Collapse</span>
          </button>
        </div>
      </aside>
    </>
  )
}
