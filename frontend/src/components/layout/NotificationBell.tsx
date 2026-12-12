import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Bell } from 'lucide-react'
import api from '../../lib/axios'
import { useUnreadCount } from '../../lib/notifications'
import { timeAgo } from '../../lib/format'
import { cn } from '../../lib/utils'
import type { Notification, PageResponse } from '../../lib/types'
import { Skeleton } from '../ui'
import { SEVERITY_ICON } from './severity'

export default function NotificationBell() {
  const unread = useUnreadCount()
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false) }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey) }
  }, [open])

  const { data, isLoading } = useQuery<PageResponse<Notification>>({
    queryKey: ['notifications', 'preview'],
    queryFn: () => api.get('/notifications', { params: { size: 5, channel: 'IN_APP' } }).then((r) => r.data),
    enabled: open,
  })

  return (
    <div ref={box} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-haspopup="true"
        aria-label={unread > 0 ? `Notifications, ${unread} unread` : 'Notifications'}
        className="relative grid h-9 w-9 place-items-center rounded-xl text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
      >
        <Bell className="h-[18px] w-[18px]" aria-hidden="true" />
        {unread > 0 && (
          <span aria-hidden="true" className="num absolute -right-0.5 -top-0.5 grid min-w-[18px] place-items-center rounded-full bg-rose-700 px-1 text-[10px] font-bold leading-[18px] text-white ring-2 ring-background">
            {unread > 99 ? '99+' : unread}
          </span>
        )}
      </button>
      {open && (
        <div className="surface absolute right-0 z-30 mt-2 w-[min(380px,calc(100vw-2rem))] animate-pop overflow-hidden shadow-pop">
          <div className="flex items-center justify-between border-b px-4 py-3">
            <p className="text-sm font-bold">Notifications</p>
            <Link to="/notifications" onClick={() => setOpen(false)} className="link text-xs">View all</Link>
          </div>
          <ul className="max-h-[360px] divide-y overflow-y-auto">
            {isLoading && Array.from({ length: 3 }, (_, i) => <li key={i} className="p-4"><Skeleton className="h-4 w-full" /></li>)}
            {!isLoading && (data?.content ?? []).length === 0 && <li className="p-6 text-center text-sm text-muted-foreground">You are all caught up.</li>}
            {(data?.content ?? []).map((n) => {
              const { icon: Icon, tone } = SEVERITY_ICON[n.severity] ?? SEVERITY_ICON.INFO
              return (
                <li key={n.id} className={cn('flex gap-3 px-4 py-3', !n.read && 'bg-info-soft/40')}>
                  <span className={cn('mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-lg', tone)}><Icon className="h-4 w-4" aria-hidden="true" /></span>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold">{n.title}</p>
                    <p className="line-clamp-2 text-xs text-muted-foreground">{n.message}</p>
                    <p className="mt-0.5 text-[11px] text-muted-foreground">{timeAgo(n.createdAt)}</p>
                  </div>
                </li>
              )
            })}
          </ul>
        </div>
      )}
    </div>
  )
}
