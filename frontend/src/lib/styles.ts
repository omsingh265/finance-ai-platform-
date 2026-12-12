// Token-based so it follows light/dark mode. Prefer <RiskBadge/> from components/ui for new code.
export const RISK_STYLES: Record<string, string> = {
  LOW: 'bg-success-soft text-success',
  MEDIUM: 'bg-warning-soft text-warning',
  HIGH: 'bg-danger-soft text-danger',
}
