import { Fragment } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { ChevronRight, Menu } from 'lucide-react'
import { useAuthStore } from '../../store/authStore'
import { useShellStore } from '../../lib/shell'
import { Avatar, Badge } from '../ui'
import { breadcrumbs } from './breadcrumbs'
import HealthPills from './HealthPills'
import NotificationBell from './NotificationBell'
import ThemeToggle from './ThemeToggle'

export default function Header() {
  const { pathname } = useLocation()
  const user = useAuthStore((s) => s.user)
  const setMobileOpen = useShellStore((s) => s.setMobileOpen)
  const crumbs = breadcrumbs(pathname)
  return (
    <header className="sticky top-0 z-30 flex h-16 items-center gap-3 border-b bg-background/80 px-4 backdrop-blur-md sm:px-6 lg:px-8">
      <button type="button" onClick={() => setMobileOpen(true)} aria-label="Open menu" className="-ml-2 grid h-9 w-9 place-items-center rounded-xl text-muted-foreground hover:bg-muted hover:text-foreground lg:hidden">
        <Menu className="h-5 w-5" aria-hidden="true" />
      </button>
      <nav aria-label="Breadcrumb" className="min-w-0">
        <ol className="flex items-center gap-1.5 text-sm">
          {crumbs.map((c, i) => (
            <Fragment key={c.label}>
              {i > 0 && <ChevronRight className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />}
              <li className="truncate">
                {c.to ? <Link to={c.to} className="text-muted-foreground transition-colors hover:text-foreground">{c.label}</Link>
                  : <span aria-current="page" className="font-semibold text-foreground">{c.label}</span>}
              </li>
            </Fragment>
          ))}
        </ol>
      </nav>
      <div className="ml-auto flex items-center gap-2">
        <HealthPills />
        <ThemeToggle />
        <NotificationBell />
        {user && (
          <div className="ml-1 hidden items-center gap-2.5 border-l pl-4 sm:flex">
            <Avatar name={user.email} size="sm" />
            <div className="leading-tight">
              <p className="max-w-[160px] truncate text-xs font-semibold">{user.email}</p>
              <Badge tone="brand" dot={false} className="mt-0.5 !px-1.5 !py-0 !text-[9px]">{user.role}</Badge>
            </div>
          </div>
        )}
      </div>
    </header>
  )
}
