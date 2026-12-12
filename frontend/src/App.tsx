import { lazy, useEffect } from 'react'
import { Routes, Route, Navigate } from 'react-router-dom'
import { useAuthStore } from './store/authStore'
import { bootstrapSession } from './lib/session'
import AppShell from './components/layout/AppShell'
import { useThemeSync } from './lib/theme'
import Login from './pages/Login'
import { Spinner } from './components/ui'

// Route-level code splitting keeps the initial bundle small.
const Dashboard = lazy(() => import('./pages/Dashboard'))
const Vendors = lazy(() => import('./pages/Vendors'))
const Invoices = lazy(() => import('./pages/Invoices'))
const InvoiceDetail = lazy(() => import('./pages/InvoiceDetail'))
const Payments = lazy(() => import('./pages/Payments'))
const AuditLog = lazy(() => import('./pages/AuditLog'))
const Notifications = lazy(() => import('./pages/Notifications'))

function FullPageSpinner() {
  return <div className="min-h-screen flex items-center justify-center"><Spinner className="w-6 h-6" /></div>
}

function ProtectedLayout() {
  const token = useAuthStore((s) => s.token)
  const bootstrapped = useAuthStore((s) => s.bootstrapped)

  // The access token is memory-only: after a reload, silently trade the stored refresh token for one.
  useEffect(() => { void bootstrapSession() }, [])

  if (!bootstrapped) return <FullPageSpinner />
  if (!token) return <Navigate to="/login" replace />
  return <AppShell />
}

export default function App() {
  useThemeSync()
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route element={<ProtectedLayout />}>
        <Route path="/" element={<Dashboard />} />
        <Route path="/vendors" element={<Vendors />} />
        <Route path="/invoices" element={<Invoices />} />
        <Route path="/invoices/:id" element={<InvoiceDetail />} />
        <Route path="/payments" element={<Payments />} />
        <Route path="/audit" element={<AuditLog />} />
        <Route path="/notifications" element={<Notifications />} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}
