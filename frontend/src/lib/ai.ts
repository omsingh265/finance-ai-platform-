import { useQuery } from '@tanstack/react-query'

export const AI_MODEL_KEY = ['ai-model']

/** Last model string returned by /ai/chat (shared so the dashboard can display it). */
export function useAiModel() {
  return useQuery<string>({ queryKey: AI_MODEL_KEY, queryFn: () => 'mock:rules', staleTime: Infinity })
}

export const SUGGESTIONS = [
  'Review the riskiest pending invoice',
  'Spend by vendor',
  'Which approved invoices have no completed payment?',
  'What is our approval threshold policy?',
  'Show the audit trail for invoice 1',
]
