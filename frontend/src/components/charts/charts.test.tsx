import { describe, expect, it } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { AreaChart, Donut, Gauge, Sparkline, StackedBar } from './index'
import { niceScale, smoothPath } from './util'

describe('chart helpers', () => {
  it('niceScale rounds the maximum up to a tidy limit with evenly spaced ticks', () => {
    expect(niceScale(0)).toEqual({ limit: 1, ticks: [0, 1] })
    const { limit, ticks } = niceScale(87_000)
    expect(limit).toBeGreaterThanOrEqual(87_000)
    expect(ticks[0]).toBe(0)
    expect(ticks[ticks.length - 1]).toBe(limit)
    expect(new Set(ticks.slice(1).map((t, i) => t - ticks[i])).size).toBe(1)
  })

  it('smoothPath starts at the first point and ends at the last', () => {
    const d = smoothPath([[0, 10], [50, 40], [100, 20]])
    expect(d.startsWith('M0,10')).toBe(true)
    expect(d.endsWith('100,20')).toBe(true)
    expect(smoothPath([])).toBe('')
  })
})

describe('charts', () => {
  it('Sparkline never crashes on empty or single-point data', () => {
    expect(() => render(<Sparkline data={[]} />)).not.toThrow()
    expect(() => render(<Sparkline data={[5]} />)).not.toThrow()
  })

  it('Donut shows the total, every legend row with percentages, and an accessible summary', () => {
    render(<Donut name="Invoices by status" centerLabel="invoices" slices={[
      { label: 'Paid', value: 3, color: 'var(--chart-2)' }, { label: 'Pending', value: 1, color: 'var(--chart-3)' }, { label: 'Rejected', value: 0, color: 'var(--chart-4)' },
    ]} />)
    expect(screen.getByText('4')).toBeInTheDocument()
    expect(screen.getByRole('img', { name: /Invoices by status: Paid 3, Pending 1, Rejected 0/ })).toBeInTheDocument()
    expect(screen.getByText('75%')).toBeInTheDocument()
    expect(screen.getByText('Rejected')).toBeInTheDocument()
  })

  it('Donut copes with all-zero data', () => {
    render(<Donut name="Empty" centerLabel="invoices" slices={[{ label: 'Paid', value: 0, color: 'var(--chart-2)' }]} />)
    expect(screen.getAllByText('0').length).toBeGreaterThan(0)
  })

  it('Gauge clamps the score and exposes level in its label', () => {
    render(<Gauge score={140} level="HIGH" />)
    expect(screen.getByRole('img', { name: 'Risk score 100 of 100, high risk' })).toBeInTheDocument()
  })

  it('StackedBar labels every segment', () => {
    render(<StackedBar name="Risk" segments={[{ label: 'LOW', value: 2, color: 'var(--chart-2)' }, { label: 'HIGH', value: 1, color: 'var(--chart-4)' }]} />)
    expect(screen.getByRole('img', { name: 'Risk: LOW 2, HIGH 1' })).toBeInTheDocument()
  })

  it('AreaChart has a screen-reader table and keyboard-driven tooltip', () => {
    render(<AreaChart name="Spend" labels={['Aug', 'Sep', 'Oct']} format={(n) => `$${n}`}
      series={[{ key: 'total', label: 'Invoiced', color: 'var(--chart-1)', values: [10, 40, 25] }, { key: 'paid', label: 'Paid', color: 'var(--chart-2)', values: [5, 30, 20] }]} />)
    expect(screen.getByRole('table', { hidden: true })).toBeInTheDocument()
    const group = screen.getByRole('group', { name: /Spend/ })
    fireEvent.keyDown(group, { key: 'ArrowRight' })
    expect(screen.getByRole('status')).toHaveTextContent('Aug')
    fireEvent.keyDown(group, { key: 'ArrowRight' })
    expect(screen.getByRole('status')).toHaveTextContent('Sep')
    expect(screen.getByRole('status')).toHaveTextContent('$40')
    fireEvent.keyDown(group, { key: 'Escape' })
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('AreaChart renders with no data without crashing', () => {
    expect(() => render(<AreaChart name="Spend" labels={[]} series={[]} />)).not.toThrow()
  })
})
