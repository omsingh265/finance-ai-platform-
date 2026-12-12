import { Suspense } from 'react'
import { Outlet } from 'react-router-dom'
import { useShellStore } from '../../lib/shell'
import { cn } from '../../lib/utils'
import { Spinner } from '../ui'
import Header from './Header'
import Sidebar from './Sidebar'

/** Dark sidebar + sticky header + page outlet. Every signed-in route renders inside this. */
export default function AppShell() {
  const collapsed = useShellStore((s) => s.collapsed)
  return (
    <div className="min-h-screen bg-background">
      <a href="#main" className="sr-only z-[60] rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground focus:not-sr-only focus:fixed focus:left-4 focus:top-4">
        Skip to content
      </a>
      <Sidebar />
      <div className={cn('transition-[padding] duration-200', collapsed ? 'lg:pl-[76px]' : 'lg:pl-[264px]')}>
        <Header />
        <main id="main" tabIndex={-1} className="focus:outline-none">
          <Suspense fallback={<div className="grid min-h-[50vh] place-items-center"><Spinner className="h-6 w-6" /></div>}>
            <Outlet />
          </Suspense>
        </main>
      </div>
    </div>
  )
}
