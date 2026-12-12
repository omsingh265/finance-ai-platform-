import { AlertTriangle, CheckCircle2, Info, XCircle } from 'lucide-react'

export const SEVERITY_ICON = {
  INFO: { icon: Info, tone: 'bg-info-soft text-info' },
  SUCCESS: { icon: CheckCircle2, tone: 'bg-success-soft text-success' },
  WARNING: { icon: AlertTriangle, tone: 'bg-warning-soft text-warning' },
  ERROR: { icon: XCircle, tone: 'bg-danger-soft text-danger' },
} as const
