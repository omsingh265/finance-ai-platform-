import { useQuery } from '@tanstack/react-query'
import api from './axios'

export const AI_MODEL_KEY = ['ai-model']
const FALLBACK_MODEL = 'mock:rules'

/** Model in use: seeded from /ai/health, then replaced by the model string of each /ai/chat answer. */
export function useAiModel() {
  return useQuery<string>({
    queryKey: AI_MODEL_KEY,
    queryFn: () =>
      api.get<{ checks?: Record<string, string> }>('/ai/health')
        .then((r) => r.data?.checks?.llm_provider || FALLBACK_MODEL)
        .catch(() => FALLBACK_MODEL),
    staleTime: Infinity,
    retry: false,
  })
}

export const SUGGESTIONS = [
  'Review the riskiest pending invoice',
  'Spend by vendor',
  'Which approved invoices have no completed payment?',
  'What is our approval threshold policy?',
  'Show the audit trail for invoice 1',
]
