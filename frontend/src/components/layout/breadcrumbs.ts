const TITLES: Record<string, string> = {
  '/': 'Dashboard', '/vendors': 'Vendors', '/invoices': 'Invoices', '/payments': 'Payments', '/audit': 'Audit log', '/notifications': 'Notifications',
}

export function breadcrumbs(pathname: string): { label: string; to?: string }[] {
  const detail = pathname.match(/^\/invoices\/(\d+)$/)
  if (detail) return [{ label: 'Invoices', to: '/invoices' }, { label: `Invoice #${detail[1]}` }]
  return [{ label: TITLES[pathname] ?? 'Finance AI' }]
}
