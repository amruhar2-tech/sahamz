import { describe, expect, it } from 'vitest'
import { render } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { Watchlist, type WatchlistRow } from './pages/Watchlist.js'
import { Performance } from './pages/Performance.js'
import { Methodology } from './pages/Methodology.js'
import { DataStatus } from './pages/DataStatus.js'
import { StockDetail, type Analysis, type StockHeader } from './pages/StockDetail.js'
import { PERFORMANCE } from './test-fixtures/performance.js'
import { METHODOLOGY } from './test-fixtures/methodology.js'
import { DATA_STATUS } from './test-fixtures/datastatus.js'

/**
 * UX-005, the structural half. `DESIGN_SYSTEM.md §9`: on a phone "tables become stacked
 * label/value rows". The stacking is one CSS rule (`.stack-md`, `app.css`), and the label each
 * value shows comes from its cell's `data-label`. A table without the class stays a squeezed
 * table on a phone. A cell without a label shows a number with nothing saying what it is.
 * Both are asserted for every table on every page. `fold.test.ts` measures the result in
 * Chromium.
 */

function everyTableStacks(container: HTMLElement): void {
  const tables = [...container.querySelectorAll('table')]
  expect(tables.length).toBeGreaterThan(0)
  for (const table of tables) {
    expect(table.classList.contains('stack-md'), table.querySelector('caption')?.textContent ?? '').toBe(true)
    for (const cell of table.querySelectorAll('tbody td')) {
      expect(cell.getAttribute('data-label'), `unlabelled cell: ${cell.textContent ?? ''}`).toBeTruthy()
    }
  }
}

const inRouter = (node: React.ReactNode) => render(<MemoryRouter>{node}</MemoryRouter>).container

const ROWS: readonly WatchlistRow[] = [
  {
    ticker: 'NVDA', name: 'NVIDIA Corporation', status: 'OK',
    quote: { price: 230.36, changePercent: 0.0084, asOf: '2026-09-04' },
    signal: {
      evidence: 'STRONG',
      probability: {
        value: 0.7831, target: 0.05, horizonDays: 30, metric: 'touch', sampleSize: 6418,
        effectiveSampleSize: 213, nEffUnit: 'disjoint_window', ci: { low: 0.723, high: 0.8332 }, basis: 'base_rate',
      },
    },
  },
  { ticker: 'WDC', name: 'Western Digital', status: 'INCOMPLETE' },
]

describe('every table on every page stacks on a phone, and every value is labelled', () => {
  it('the watchlist — including a row with nothing to publish', () => {
    everyTableStacks(inRouter(<Watchlist rows={ROWS} />))
  })

  it('the watchlist says the whole claim beside the number', () => {
    const container = inRouter(<Watchlist rows={ROWS} />)
    // On a phone there is no column header above the value, so the label carries the
    // target and the horizon itself — never a bare percentage (`PRD.md §6` rule 1).
    //
    // It is word-for-word the desktop column header (`UX-007`): below 768px this label
    // REPLACES that header, and two spellings of one column reads as two different
    // measurements. Asserted against `COLUMNS` rather than spelled out, so the two cannot
    // drift apart again.
    const cell = [...container.querySelectorAll('td')].find((td) => td.textContent === '78,3%')!
    expect(cell.getAttribute('data-label')).toBe('Pernah menyentuh +5% dalam 30 hari')
    const headers = [...container.querySelectorAll('th[scope="col"]')].map((th) => th.textContent ?? '')
    expect(headers.join(' ')).toContain(cell.getAttribute('data-label'))
  })

  it('the performance page', () => {
    everyTableStacks(inRouter(<Performance data={PERFORMANCE} />))
  })

  it('the methodology', () => {
    everyTableStacks(inRouter(<Methodology data={METHODOLOGY} />))
  })

  it('the data status page', () => {
    everyTableStacks(inRouter(<DataStatus data={DATA_STATUS} datasetVersion="v" />))
  })

  it('the stock page — and its tables sit in scroll containers', () => {
    const header: StockHeader = { ticker: 'NVDA', name: 'NVIDIA Corporation', currency: 'USD', status: 'OK', barCount: 6948 }
    const cell = { value: 0.7831, ci: { low: 0.723, high: 0.8332 }, sampleSize: 6418, effectiveSampleSize: 213 }
    const analysis: Analysis = {
      ticker: 'NVDA', asOf: '2026-09-04',
      signal: { basis: 'base_rate', probabilities: { touch: cell, endAbove: cell }, nEffUnit: 'disjoint_window', evidence: 'STRONG' },
      distribution: { horizonDays: 30, buckets: [] },
      episodes: [{ startDate: '2019-03-04', endDate: '2019-03-06', days: 3, successRate: 1 }],
      why: { features: [{ key: 'fMomentum', value: 0.6, ranked: false, matchQuality: 0.97 }] },
      levels: [{ price: 191.98, kind: 'support', touchCount: 17, firstTouch: '2025-08-12', lastTouch: '2026-07-29', distancePercent: -0.1666 }],
      honesty: { sampleQuality: { sampleSize: 6418, effectiveSampleSize: 213, unit: 'disjoint_window', evidence: 'STRONG' } },
    }
    const container = inRouter(<StockDetail header={header} analysis={analysis} target={0.05} horizonDays={30} />)
    everyTableStacks(container)
    // Without a scroll container the levels table pushed the whole page 67px sideways.
    for (const table of container.querySelectorAll('table')) {
      expect(table.parentElement?.className).toContain('overflow-x-auto')
    }
  })
})
