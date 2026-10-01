import { useQuery, type UseQueryOptions } from '@tanstack/react-query'

export const POLL = { fast: 5_000, normal: 15_000, slow: 30_000 } as const

type PolledOptions<T> = Omit<UseQueryOptions<T>, 'refetchInterval' | 'refetchIntervalInBackground'> & {
  /** ms, false to stop, or a function of the query (e.g. poll only while waiting for the AI). */
  pollMs: UseQueryOptions<T>['refetchInterval']
}

/** The one place polling is configured: it pauses while the tab is hidden and refetches on return. */
export function usePolledQuery<T>({ pollMs, ...options }: PolledOptions<T>) {
  return useQuery<T>({ ...options, refetchInterval: pollMs, refetchIntervalInBackground: false })
}
