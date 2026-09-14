import { describe, expect, it } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { ReconciliationBadge } from './ReconciliationBadge.js'
import { Watchlist, type WatchlistRow } from '../pages/Watchlist.js'
import { StockDetail, type Analysis, type StockHeader } from '../pages/StockDetail.js'

/**
 * UI-008 acceptance: **a badge beside the ticker on the watchlist and in the detail header
 * when the status is not `PASSED`, linking to the data status page** · it **describes and
 * never instructs** (`ADR-011`) · it **does not suppress the base rate** (`ADR-014`) ·
 * design tokens only.
 *
 * GOOGL's values are production's: latest reconciliation `FAILED` on 2026-09-08, status
 * `OK`, base rate 65,7%.
 */

const FAILED = { status: 'FAILED', runAt: '2026-09-08T18:38:35Z' }
const PASSED = { status: 'PASSED', runAt: '2026-09-08T18:38:39Z' }

const inRouter = (node: React.ReactNode) => render(<MemoryRouter>{node}</MemoryRouter>)

const googl = (reconciliation?: { status: string; runAt: string }): WatchlistRow => ({
  ticker: 'GOOGL', name: 'Alphabet Inc.', status: 'OK',
  ...(reconciliation === undefined ? {} : { reconciliation }),
  quote: { price: 338.46, changePercent: 0, asOf: '2026-09-04' },
  signal: {
    evidence: 'STRONG',
    probability: {
      value: 0.6572, target: 0.05, horizonDays: 30, metric: 'touch',
      sampleSize: 5018, effectiveSampleSize: 167, nEffUnit: 'disjoint_window',
      ci: { low: 0.582, high: 0.725 }, basis: 'base_rate',
    },
  },
})

describe('the badge itself', () => {
  it('renders nothing for PASSED, and nothing for a stock never reconciled', () => {
    expect(inRouter(<ReconciliationBadge reconciliation={PASSED} />).container.innerHTML).toBe('')
    expect(inRouter(<ReconciliationBadge />).container.innerHTML).toBe('')
  })

  it('says the prices did not match, in words, dates it, and links to the data page', () => {
    inRouter(<ReconciliationBadge reconciliation={FAILED} />)
    const link = screen.getByRole('link')
    // `UX-007`: it read "Rekonsiliasi gagal", which the reader this product is for could
    // neither understand nor act on. A word nobody knows does not warn anybody.
    expect(link.textContent).toContain('Harga tidak cocok')
    expect(link.textContent).not.toContain('Rekonsiliasi')
    expect(link.textContent).toContain('sumber kedua')
    expect(link.textContent).toContain('2026-09-08')
    expect(link.getAttribute('href')).toBe('/data')
    expect(link.getAttribute('data-reconciliation')).toBe('FAILED')
  })

  it('carries the same sentence to a mouse as to a screen reader', () => {
    // Three words cannot carry this on their own, and a sighted reader gets no `sr-only`.
    inRouter(<ReconciliationBadge reconciliation={FAILED} />)
    const title = screen.getByRole('link').getAttribute('title') ?? ''
    expect(title).toContain('sumber kedua')
    expect(title).toContain('2026-09-08')
  })

  it('CLAIMS NOTHING DATA-012 HAS NOT ESTABLISHED', () => {
    /*
     * The badge appears on exactly one production stock, GOOGL, and it is very tempting to
     * write what everyone assumes: that the difference is small, that it is confined to old
     * bars, that the cause is understood. `DATA-012` measured that the cause is a strong
     * SUSPECT and is not proven, and that the stored divergence figure is a fraction taken
     * over every compared field — volume included — without recording which. Two of those
     * three sentences were written here before being measured, and both were wrong.
     *
     * So this asserts the ABSENCE of reassurance, which is the thing that will creep back.
     */
    const text = (inRouter(<ReconciliationBadge reconciliation={FAILED} />).container.textContent ?? '').toLowerCase()
    // WHOLE WORDS. `aman` is inside `halaman`, and a banned-word list that fires on the
    // link to the data page is a list that gets deleted rather than obeyed — the same trap
    // `orientation.test.tsx` hit with the two-letter abbreviation for machine learning.
    for (const claim of ['tipis', 'kecil', 'sedikit saja', 'sudah diketahui', 'lama saja', '2014', 'aman']) {
      expect(text, claim).not.toMatch(new RegExp(`\\b${claim}\\b`))
    }
    // And it says the honest thing in its place.
    expect(text).toContain('belum diketahui')
  })

  it('names any other non-passing status as stored, rather than guessing', () => {
    inRouter(<ReconciliationBadge reconciliation={{ status: 'PENDING', runAt: '2026-09-08T00:00:00Z' }} />)
    expect(screen.getByRole('link').textContent).toContain('Pencocokan harga: pending')
  })

  it('describes and never instructs (ADR-011)', () => {
    const { container } = inRouter(<ReconciliationBadge reconciliation={FAILED} />)
    const text = (container.textContent ?? '').toLowerCase()
    for (const word of ['jangan', 'hindari', 'sebaiknya', 'harus', 'jual', 'beli', 'rekomendasi']) {
      expect(text, word).not.toContain(word)
    }
  })

  it('uses the warning token and never the price-move colours', () => {
    const { container } = inRouter(<ReconciliationBadge reconciliation={FAILED} />)
    expect(container.innerHTML).toContain('text-warning')
    expect(container.innerHTML).not.toMatch(/\b(text|bg|border)-(up|down)\b/)
    // A border, no fill: a filled chip reads as a status light (`<EvidenceBadge>`).
    expect(container.innerHTML).not.toMatch(/\bbg-/)
  })
})

describe('on the watchlist', () => {
  it('sits beside the ticker of a stock whose reconciliation failed', () => {
    inRouter(<Watchlist rows={[googl(FAILED)]} />)
    const header = within(screen.getByRole('row', { name: /GOOGL/ })).getByRole('rowheader')
    expect(header.textContent).toContain('Harga tidak cocok')
    expect(within(header).getAllByRole('link').map((l) => l.getAttribute('href')))
      .toEqual(['/stocks/GOOGL', '/data'])
  })

  it('does NOT suppress the base rate beside it (ADR-014)', () => {
    inRouter(<Watchlist rows={[googl(FAILED)]} />)
    const cells = within(screen.getByRole('row', { name: /GOOGL/ })).getAllByRole('cell')
      .map((c) => c.textContent ?? '').join(' ')
    expect(cells).toContain('65,7%')
    expect(cells).toContain('58,2%–72,5%')
    expect(cells).toContain('167')
  })

  it('is absent for a passing stock and for one never reconciled', () => {
    const { container } = inRouter(<Watchlist rows={[googl(PASSED), { ...googl(), ticker: 'NVDA' }]} />)
    expect(container.querySelector('[data-reconciliation]')).toBeNull()
  })
})

describe('in the detail header', () => {
  const HEADER: StockHeader = {
    ticker: 'GOOGL', name: 'Alphabet Inc.', currency: 'USD', status: 'OK', reconciliation: FAILED,
    quote: { price: 338.46, changePercent: 0, asOf: '2026-09-04', source: 'eod_close', marketState: 'CLOSED' },
    lastBar: '2026-09-04', barCount: 5518,
  }
  const cell = { value: 0.6572, ci: { low: 0.582, high: 0.725 }, sampleSize: 5018, effectiveSampleSize: 167 }
  const ANALYSIS: Analysis = {
    ticker: 'GOOGL', asOf: '2026-09-04',
    signal: { basis: 'base_rate', probabilities: { touch: cell, endAbove: cell }, nEffUnit: 'disjoint_window', evidence: 'STRONG' },
    distribution: { horizonDays: 30, buckets: [] },
    honesty: { sampleQuality: { sampleSize: 5018, effectiveSampleSize: 167, unit: 'disjoint_window', evidence: 'STRONG' } },
  }

  it('appears in the identity section, and the answer still renders', () => {
    inRouter(<StockDetail header={HEADER} analysis={ANALYSIS} target={0.05} horizonDays={30} />)
    const identity = document.getElementById('identity')!
    expect(identity.querySelector('[data-reconciliation="FAILED"]')?.getAttribute('href')).toBe('/data')
    expect(document.getElementById('answer')!.textContent).toContain('65,7%')
  })
})
