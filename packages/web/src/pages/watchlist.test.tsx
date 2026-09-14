import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { Watchlist, sortRows, type WatchlistRow } from './Watchlist.js'

/**
 * UI-003 acceptance: **sortable with real `aria-sort`** · **keyboard navigable** ·
 * **no zebra striping** · **numbers monospaced and right-aligned** · **every probability
 * row carries its CI and `n_eff`** · **no score column, no headline column, no
 * conditional figure**.
 *
 * Values are production's, from `/api/stocks` on 2026-09-04.
 */

const row = (
  ticker: string, name: string, price: number, change: number,
  value: number, low: number, high: number, n: number, nEff: number,
): WatchlistRow => ({
  ticker, name, status: 'OK',
  quote: { price, changePercent: change, asOf: '2026-09-04' },
  signal: {
    evidence: nEff >= 30 ? 'STRONG' : nEff >= 10 ? 'LIMITED' : 'INSUFFICIENT',
    probability: {
      value, target: 0.05, horizonDays: 30, metric: 'touch',
      sampleSize: n, effectiveSampleSize: nEff, nEffUnit: 'disjoint_window',
      ci: { low, high }, basis: 'base_rate',
    },
  },
})

const ROWS: readonly WatchlistRow[] = [
  row('NVDA', 'NVIDIA Corporation', 230.36, 0.0241, 0.7831, 0.7230, 0.8332, 6418, 213),
  row('AMD', 'Advanced Micro Devices', 477.57, -0.0108, 0.7707, 0.7240, 0.8120, 10423, 347),
  row('GOOGL', 'Alphabet Inc.', 338.46, 0, 0.6572, 0.5820, 0.7250, 5018, 167),
]

const table = () => render(<MemoryRouter><Watchlist rows={ROWS} /></MemoryRouter>)

describe('the columns are fixed, and the retired claim is not among them', () => {
  it('renders exactly the PRD.md §5.1 columns', () => {
    table()
    const headers = screen.getAllByRole('columnheader').map((h) => h.textContent ?? '')
    expect(headers).toHaveLength(8)
    // The COLUMNS are `PRD.md §5.1`'s; the WORDS are the reader's (`UX-007`). Every
    // column §5.1 names is still here — the interval and `n_eff` most of all, since
    // "a probability never appears alone, in a table least of all" is what they are for.
    expect(headers[0]).toContain('Kode')
    expect(headers[1]).toContain('Nama')
    expect(headers.join(' ')).toContain('Kisaran angkanya')
    expect(headers.join(' ')).toContain('Periode terpisah')
    expect(headers.join(' ')).toContain('Bukti')
  })

  it('requires `basis: base_rate` on the row type (PRD.md §6 rule 6)', () => {
    // Narrowed to one literal, so a conditional figure served into this slot would stop
    // matching the type the table renders.
    const source = readFileSync('packages/web/src/pages/Watchlist.tsx', 'utf8')
    expect(source).toContain("readonly basis: 'base_rate'")
  })

  it('has no score column, no headline column and no conditional figure', () => {
    const { container } = table()
    const text = container.textContent ?? ''
    // `ADR-018` retired the conditional claim; a dashboard column is the likeliest place
    // for it to come back (`PRD.md §6` rule 6).
    expect(text.toLowerCase()).not.toContain('skor')
    expect(text.toLowerCase()).not.toContain('cenderung')
    expect(text.toLowerCase()).not.toContain('kondisi')
    expect(text.toLowerCase()).not.toContain('edge')
    expect(text.toLowerCase()).not.toContain('episode')
  })
})

describe('a probability never appears alone (PRD.md §5.1)', () => {
  it('every row carries its interval and its n_eff beside the number', () => {
    table()
    const nvda = screen.getByRole('row', { name: /NVDA/ })
    const cells = within(nvda).getAllByRole('cell').map((c) => c.textContent ?? '')
    expect(cells.join(' ')).toContain('78,3%')          // the number
    expect(cells.join(' ')).toContain('72,3%–83,3%')    // its interval
    expect(cells.join(' ')).toContain('213')            // n_eff
    expect(cells.join(' ')).toContain('Bukti kuat')     // the badge
  })

  it('renders through the same component as the block form, so props stay required', () => {
    // `ProbabilityCells` takes `ProbabilityProps` — not a subset. A hand-written
    // `<td>{percent(x)}</td>` in this page would be the bare percentage rule 1 bans.
    const source = readFileSync('packages/web/src/pages/Watchlist.tsx', 'utf8')
    expect(source).toContain('ProbabilityCells')
    expect(source).not.toMatch(/percent\(/)
  })

  it('suppresses the number but keeps the count when evidence is insufficient', () => {
    const thin = row('PLTR', 'Palantir', 174.33, 0.01, 0.42, 0.1, 0.8, 31, 5)
    const { container } = render(<MemoryRouter><Watchlist rows={[thin]} /></MemoryRouter>)
    expect(container.innerHTML).not.toContain('42,0')
    expect(container.textContent).toContain('5')             // n_eff survives
    expect(container.textContent).toContain('Bukti tidak cukup')
  })

  it('shows an em dash and a reason for a stock with no signal at all', () => {
    const broken: WatchlistRow = { ticker: 'WDC', name: 'Western Digital', status: 'INCOMPLETE' }
    const { container } = render(<MemoryRouter><Watchlist rows={[broken]} /></MemoryRouter>)
    // Never `0`, never a spinner that never resolves (`PRD.md §6` rule 5).
    expect(container.textContent).toContain('—')
    expect(container.textContent).toContain('Status INCOMPLETE')
    expect(container.textContent).not.toMatch(/0,0%/)
  })
})

describe('sorting is real, and announced (UI-003 acceptance)', () => {
  it('marks the sorted column with aria-sort and the others with none', () => {
    table()
    const headers = screen.getAllByRole('columnheader')
    const sorted = headers.filter((h) => {
      const v = h.getAttribute('aria-sort')
      return v !== null && v !== 'none'
    })
    expect(sorted).toHaveLength(1)
    expect(sorted[0]!.textContent).toContain('Kode')
    expect(sorted[0]!.getAttribute('aria-sort')).toBe('ascending')
  })

  it('sorts by keyboard — the header is a real button', async () => {
    const user = userEvent.setup()
    table()
    const button = screen.getByRole('button', { name: /Pernah menyentuh/ })
    // A <th> with onClick is not focusable and does not respond to Space. This does.
    button.focus()
    expect(document.activeElement).toBe(button)
    await user.keyboard('{Enter}')

    const rows = screen.getAllByRole('row').slice(1)
    expect(rows[0]!.textContent).toContain('NVDA')     // 78,3% highest, descending first
    const header = screen.getByRole('columnheader', { name: /Pernah menyentuh/ })
    expect(header.getAttribute('aria-sort')).toBe('descending')
  })

  it('reverses on a second activation', async () => {
    const user = userEvent.setup()
    table()
    const button = screen.getByRole('button', { name: /Pernah menyentuh/ })
    await user.click(button)
    await user.click(button)
    expect(screen.getAllByRole('row')[1]!.textContent).toContain('GOOGL')   // 65,7% lowest
  })

  it('sinks rows with nothing to rank, in BOTH directions', () => {
    // A missing claim is not a low one, so it must not sort as zero.
    const missing: WatchlistRow = { ticker: 'ZZZZ', name: 'No data', status: 'PENDING' }
    const rows = [...ROWS, missing]
    for (const direction of ['ascending', 'descending'] as const) {
      const out = sortRows(rows, 'probability', direction)
      expect(out[out.length - 1]!.ticker, direction).toBe('ZZZZ')
    }
  })

  it('breaks ties by ticker, so a re-render cannot reshuffle rows', () => {
    const a = row('BBB', 'B', 1, 0, 0.5, 0.4, 0.6, 100, 50)
    const b = row('AAA', 'A', 1, 0, 0.5, 0.4, 0.6, 100, 50)
    expect(sortRows([a, b], 'probability', 'descending').map((r) => r.ticker))
      .toEqual(['AAA', 'BBB'])
  })
})

describe('the table looks like a table (DESIGN_SYSTEM.md §5)', () => {
  it('has no zebra striping — a border between rows and a hover is enough', () => {
    const { container } = table()
    for (const tr of container.querySelectorAll('tbody tr')) {
      expect(tr.className).not.toMatch(/odd:|even:|nth-child/)
      expect(tr.className).toContain('border-b')
    }
  })

  it('right-aligns and monospaces every number', () => {
    const { container } = table()
    const nvda = screen.getByRole('row', { name: /NVDA/ })
    for (const cell of within(nvda).getAllByRole('cell')) {
      const text = cell.textContent ?? ''
      if (!/\d/.test(text)) continue
      expect(cell.className, text).toContain('text-right')
      // The mono class sits on whichever element holds the digits: the cell itself, or
      // the `<Delta>` inside it. Asserting only on the cell would have failed the Δ%
      // column for a rendering that is correct.
      const mono = cell.className.includes('font-num') || cell.querySelector('.font-num') !== null
      expect(mono, text).toBe(true)
    }
    expect(container.querySelectorAll('.tabular-nums').length).toBeGreaterThan(0)
  })

  it('gives each row a row header and a link to its stock', () => {
    table()
    const nvda = screen.getByRole('row', { name: /NVDA/ })
    expect(within(nvda).getByRole('rowheader')).toBeDefined()
    expect(within(nvda).getByRole('link').getAttribute('href')).toBe('/stocks/NVDA')
  })

  it('captions the table for a screen reader', () => {
    const { container } = table()
    expect(container.querySelector('caption')?.textContent).toContain('kisaran angka itu')
  })
})
