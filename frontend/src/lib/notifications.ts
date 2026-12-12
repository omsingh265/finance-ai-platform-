import api from './axios'
import { useAuthStore } from '../store/authStore'
import { POLL, usePolledQuery } from './polling'

/** Unread in-app notification count for the signed-in user, refreshed while the tab is visible. */
export function useUnreadCount(): number {
  const signedIn = useAuthStore((s) => !!s.user)
  const { data } = usePolledQuery<{ count: number }>({
    queryKey: ['notifications', 'unread-count'],
    queryFn: () => api.get('/notifications/unread-count').then((r) => r.data),
    pollMs: POLL.normal,
    retry: false,
    enabled: signedIn,
  })
  return data?.count ?? 0
}
