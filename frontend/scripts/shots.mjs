// Visual QA: logs in through the real UI and screenshots every page in light/dark and desktop/mobile,
// running axe-core accessibility checks on each. Needs the backend running (make demo).
//   node scripts/shots.mjs [--out DIR] [--themes light,dark] [--views desktop,mobile] [--pages /,/invoices] [--port 3100] [--full false]
import { spawn } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import AxeBuilder from '@axe-core/playwright'

const here = dirname(fileURLToPath(import.meta.url))
const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`)
  return i > -1 ? process.argv[i + 1] : fallback
}
const OUT = resolve(arg('out', join(here, '../.shots')))
const THEMES = arg('themes', 'light,dark').split(',')
const VIEWS = arg('views', 'desktop,mobile').split(',')
const PORT = Number(arg('port', 3100)) // give concurrent runs different ports
const BASE = `http://localhost:${PORT}`
const VIEWPORTS = { desktop: { width: 1440, height: 900 }, mobile: { width: 390, height: 844 } }

function env() {
  const out = {}
  for (const line of readFileSync(resolve(here, '../../.env'), 'utf8').split('\n')) {
    const m = line.match(/^([A-Z_]+)=(.*)$/)
    if (m) out[m[1]] = m[2]
  }
  return out
}

async function waitForServer(url, ms = 60000) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    try { if ((await fetch(url)).ok) return } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 500))
  }
  throw new Error(`dev server did not start at ${url}`)
}

async function api(path, token, init = {}) {
  const r = await fetch(`http://localhost:8080/api${path}`, { ...init, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...init.headers } })
  return r.json()
}

const { ADMIN_EMAIL, ADMIN_PASSWORD } = env()
mkdirSync(OUT, { recursive: true })

const server = spawn('npx', ['vite', '--port', String(PORT), '--strictPort'], { cwd: resolve(here, '..'), stdio: 'ignore' })
const stop = () => { try { server.kill('SIGTERM') } catch { /* already gone */ } }
process.on('exit', stop)

const results = []
try {
  await waitForServer(BASE)
  const login = await api('/auth/login', null, { method: 'POST', body: JSON.stringify({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD }) })
  const invoices = await api('/invoices?size=50', login.accessToken)
  const sample = invoices.content.find((i) => i.riskLevel === 'HIGH' && i.status === 'PENDING') ?? invoices.content[0]
  const pages = arg('pages', `/,/invoices,/invoices/${sample.id},/payments,/audit,/notifications,/vendors`).split(',')

  const browser = await chromium.launch()
  for (const theme of THEMES) {
    for (const view of VIEWS) {
      const context = await browser.newContext({ viewport: VIEWPORTS[view], deviceScaleFactor: 1, colorScheme: theme })
      await context.addInitScript((t) => localStorage.setItem('fap-theme', JSON.stringify({ state: { mode: t }, version: 0 })), theme)
      const page = await context.newPage()
      page.on('pageerror', (e) => results.push({ theme, view, page: 'js-error', error: String(e) }))

      await page.goto(`${BASE}/login`)
      await page.waitForLoadState('networkidle')
      await page.screenshot({ path: join(OUT, `${theme}-${view}-login.png`) })
      await page.locator('input[type=email]').fill(ADMIN_EMAIL)
      await page.locator('input[type=password]').fill(ADMIN_PASSWORD)
      await page.locator('button[type=submit]').click()
      await page.waitForURL(`${BASE}/`, { timeout: 20000 })

      for (const path of pages) {
        await page.goto(`${BASE}${path}`)
        await page.waitForLoadState('networkidle')
        await page.waitForTimeout(1400) // count-up and chart animations
        await page.evaluate(() => window.scrollTo(0, 0))
        await page.waitForTimeout(300)
        const name = path === '/' ? 'dashboard' : path.slice(1).replace(/\//g, '-')
        await page.screenshot({ path: join(OUT, `${theme}-${view}-${name}.png`), fullPage: arg('full', 'true') !== 'false' })
        const axe = await new AxeBuilder({ page }).analyze()
        const bad = axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')
        results.push({ theme, view, page: path, violations: bad.map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.length, help: v.help, sample: v.nodes[0]?.html?.slice(0, 120) })) })
      }
      await context.close()
    }
  }
  await browser.close()
} finally {
  stop()
}

writeFileSync(join(OUT, 'axe.json'), JSON.stringify(results, null, 2))
const failing = results.filter((r) => r.error || r.violations?.length)
console.log(`screenshots in ${OUT}`)
console.log(failing.length ? `${failing.length} page(s) with serious/critical accessibility issues or JS errors:` : 'axe: no serious or critical violations')
for (const r of failing) {
  console.log(`- [${r.theme}/${r.view}] ${r.page}`, r.error ?? '')
  for (const v of r.violations ?? []) console.log(`    ${v.impact} ${v.id} x${v.nodes}: ${v.help}  e.g. ${v.sample}`)
}
