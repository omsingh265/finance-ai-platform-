import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Eye, EyeOff, FileSearch, ScrollText, Workflow, type LucideIcon } from 'lucide-react'
import api from '../lib/axios'
import { useAuthStore } from '../store/authStore'
import { errorDetail, errorStatus } from '../lib/types'
import { Button, ErrorNote, Field, Input } from '../components/ui'
import { Gauge } from '../components/charts'

const MESH = [
  'radial-gradient(60% 50% at 15% 10%, hsl(243 75% 45% / 0.55), transparent 70%)',
  'radial-gradient(50% 45% at 85% 30%, hsl(173 75% 36% / 0.35), transparent 70%)',
  'radial-gradient(55% 50% at 40% 100%, hsl(280 70% 45% / 0.35), transparent 70%)',
  'hsl(226 42% 9%)',
].join(',')

const FEATURES: { icon: LucideIcon; title: string; text: string }[] = [
  { icon: FileSearch, title: 'AI fraud and compliance review', text: 'Every invoice is scored against explainable rules before a human sees it.' },
  { icon: ScrollText, title: 'Approvals with an immutable audit trail', text: 'Role-based sign-off, recorded in an append-only log.' },
  { icon: Workflow, title: 'Event-driven payments', text: 'Approved invoices flow to payment and notifications over Kafka.' },
]

function Logo() {
  return (
    <div className="flex items-center gap-3">
      <span className="grid h-10 w-10 place-items-center rounded-xl bg-gradient-to-br from-chart-1 to-chart-2 text-base font-extrabold text-white shadow-lg shadow-chart-1/30">F</span>
      <span className="text-lg font-bold tracking-tight text-white">Finance AI</span>
    </div>
  )
}

function SampleReview() {
  return (
    <div aria-hidden="true" className="w-full max-w-xs -rotate-1 rounded-2xl border border-white/15 bg-white/10 p-5 shadow-2xl backdrop-blur-md">
      <div className="flex items-center justify-between text-white">
        <p className="text-xs font-semibold uppercase tracking-wider text-white/70">AI risk review</p>
        <span className="rounded-full bg-amber-400/20 px-2 py-0.5 text-[10px] font-bold uppercase text-amber-200">Medium</span>
      </div>
      <div className="my-3 text-white [&_p]:text-white [&_p:last-child]:text-white/60">
        <Gauge score={46} level="MEDIUM" />
      </div>
      <div className="flex flex-wrap gap-2 text-[11px] font-medium">
        <span className="rounded-full bg-white/10 px-2.5 py-1 text-white/90">Duplicate invoice number</span>
        <span className="rounded-full bg-white/10 px-2.5 py-1 text-white/90">Amount above vendor average</span>
      </div>
    </div>
  )
}

export default function Login() {
  const navigate = useNavigate()
  const setAuth = useAuthStore((s) => s.setAuth)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setError('')
    setLoading(true)
    try {
      const { data } = await api.post('/auth/login', { email, password }, { skipAuth: true, timeout: 15_000 })
      setAuth(data.accessToken, data.refreshToken, {
        id: String(data.user.id),
        email: data.user.email,
        role: data.user.role,
      })
      navigate('/')
    } catch (err: unknown) {
      setError(
        errorStatus(err) === 429
          ? 'Too many sign-in attempts. Please wait a moment and try again.'
          : errorStatus(err) === 401 ? 'Invalid credentials' : errorDetail(err, 'Could not sign in'),
      )
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="grid min-h-screen grid-rows-[auto_1fr] bg-background lg:grid-cols-[1.1fr_1fr] lg:grid-rows-1">
      <aside className="relative overflow-hidden px-6 py-6 text-white lg:flex lg:flex-col lg:justify-between lg:p-12" style={{ background: MESH }}>
        <Logo />
        <p className="mt-3 text-sm text-white/75 lg:hidden">AI-reviewed accounts payable.</p>

        <div className="hidden lg:block">
          <h1 className="max-w-md text-4xl font-bold leading-tight tracking-tight">Accounts payable, reviewed by AI before it reaches you.</h1>
          <p className="mt-4 max-w-md text-base text-white/75">Upload an invoice and the platform extracts it, checks it for fraud and policy issues, and routes it for approval and payment.</p>
          <ul className="mt-8 space-y-5">
            {FEATURES.map(({ icon: Icon, title, text }) => (
              <li key={title} className="flex gap-4">
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-white/10 ring-1 ring-white/15"><Icon className="h-5 w-5" aria-hidden="true" /></span>
                <div>
                  <p className="font-semibold">{title}</p>
                  <p className="text-sm text-white/70">{text}</p>
                </div>
              </li>
            ))}
          </ul>
        </div>

        <div className="hidden justify-end lg:flex"><SampleReview /></div>
      </aside>

      <main className="flex items-start justify-center px-4 py-8 sm:px-8 lg:items-center lg:py-10">
        <div className="surface w-full max-w-sm animate-fade-up p-8">
          <h2 className="text-2xl font-bold tracking-tight">Welcome back</h2>
          <p className="mt-1 text-sm text-muted-foreground">Sign in to your account</p>

          <form onSubmit={handleSubmit} className="mt-6 space-y-4">
            <Field label="Email">
              {(id) => (
                <Input id={id} autoFocus autoComplete="username" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required placeholder="admin@financeai.com" />
              )}
            </Field>
            <Field label="Password">
              {(id) => (
                <div className="relative">
                  <Input id={id} autoComplete="current-password" type={showPassword ? 'text' : 'password'} value={password} onChange={(e) => setPassword(e.target.value)} required className="pr-11" />
                  <button
                    type="button"
                    onClick={() => setShowPassword((s) => !s)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    aria-pressed={showPassword}
                    className="absolute right-1.5 top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" aria-hidden="true" /> : <Eye className="h-4 w-4" aria-hidden="true" />}
                  </button>
                </div>
              )}
            </Field>

            {error && <ErrorNote>{error}</ErrorNote>}

            <Button type="submit" variant="primary" size="lg" loading={loading} className="w-full">
              {loading ? 'Signing in…' : 'Sign in'}
            </Button>
          </form>
        </div>
      </main>
    </div>
  )
}
