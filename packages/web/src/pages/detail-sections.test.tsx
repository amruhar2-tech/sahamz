import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { StockDetail, SECTIONS, type Analysis, type StockHeader } from './StockDetail.js'

/**
 * UI-007 acceptance: **raw analogue dates reachable in two clicks** · **drawer collapsed
 * by default**. Plus `PRD.md §4.2`, which is the one that can make this page dishonest:
 * levels are observations and never instructions.
 *
 * Values are production's, NVDA at 2026-09-04.
 */

const HEADER: StockHeader = {
  ticker: 'NVDA', name: 'NVIDIA Corporation', currency: 'USD', status: 'OK',
  quote: {
    price: 230.36, changePercent: 0.008360691617421865,
    asOf: '2026-09-04', source: 'eod_close', marketState: 'CLOSED',
  },
  lastBar: '2026-09-04', barCount: 6948,
}

const ANALYSIS: Analysis = {
  ticker: 'NVDA', asOf: '2026-09-04',
  signal: {
    basis: 'base_rate',
    probabilities: {
      touch: { value: 0.7831, ci: { low: 0.723, high: 0.8332 }, sampleSize: 6418, effectiveSampleSize: 213 },
      endAbove: { value: 0.4802, ci: { low: 0.4141, high: 0.5471 }, sampleSize: 6418, effectiveSampleSize: 213 },
    },
    nEffUnit: 'disjoint_window', evidence: 'STRONG',
  },
  distribution: {
    horizonDays: 30,
    buckets: [{ key: 'up_5_plus', probability: 0.48, count: 3082 }],
  },
  episodes: [
    { startDate: '2001-05-21', endDate: '2001-06-15', days: 5, successRate: 0.8 },
    { startDate: '2019-03-04', endDate: '2019-03-06', days: 3, successRate: 1 },
  ],
  why: {
    features: [
      { key: 'fMomentum', value: 0.6039, ranked: false, matchQuality: 0.9710 },
      { key: 'fTrendMid', value: 0.6736, ranked: true, matchQuality: 0.9811 },
    ],
  },
  levels: [
    { price: 231.8025, kind: 'resistance', touchCount: 4, firstTouch: '2026-05-14', lastTouch: '2026-08-27', distancePercent: 0.006261 },
    { price: 191.9829, kind: 'support', touchCount: 17, firstTouch: '2025-08-12', lastTouch: '2026-07-29', distancePercent: -0.16659 },
  ],
  honesty: {
    sampleQuality: { sampleSize: 6418, effectiveSampleSize: 213, unit: 'disjoint_window', evidence: 'STRONG' },
  },
}

// In a router since `UI-008`: the header's reconciliation badge is a link to `/data`.
const page = () => render(
  <MemoryRouter><StockDetail header={HEADER} analysis={ANALYSIS} target={0.05} horizonDays={30} /></MemoryRouter>)

describe('episodes are grouped by episode, never by day (API.md §4)', () => {
  it('renders one row per episode with its span and rate', () => {
    page()
    const section = document.getElementById('episodes')!
    expect(section.textContent).toContain('2 yang terpisah')
    const rows = within(section).getAllByRole('row').slice(1)
    expect(rows).toHaveLength(2)
    expect(rows[0]!.textContent).toContain('2001-05-21')
    expect(rows[0]!.textContent).toContain('2001-06-15')
    expect(rows[0]!.textContent).toContain('80,0%')
  })

  it('shows the DAY COUNT, never a list of days', () => {
    // The payload's shape carries the statistics: a client cannot render 250 rows and
    // imply 250 independent observations, because it was never sent 250 rows.
    page()
    const section = document.getElementById('episodes')!
    expect(within(section).getAllByRole('row')).toHaveLength(3)   // header + 2
    expect(section.textContent).toContain('5')
  })

  it('is the SECOND click to the raw analogue dates (UI-007)', () => {
    // Watchlist row -> stock page. The dates are on the page, not behind a further
    // control, so a technical reader reaches them in two clicks.
    page()
    const section = document.getElementById('episodes')!
    expect(section.querySelector('details')).toBeNull()
    expect(section.textContent).toContain('2019-03-04')
  })
})

describe('levels are observations, never instructions (PRD.md §4.2, ADR-011)', () => {
  it('renders price, position, touches and dates', () => {
    page()
    const section = document.getElementById('levels')!
    expect(section.textContent).toContain('231,80')
    expect(section.textContent).toContain('17')
    expect(section.textContent).toContain('2025-08-12')
    expect(section.textContent).toContain('−16,7%')
  })

  it('says "di bawah harga" and "di atas harga", not entry or target', () => {
    page()
    const section = document.getElementById('levels')!
    expect(section.textContent).toContain('di bawah harga')
    expect(section.textContent).toContain('di atas harga')
  })

  it('contains no instruction anywhere on the page', () => {
    // `ADR-011` kept the information and dropped the instruction. This is the section
    // where an entry zone or a stop-loss would be added without anyone noticing.
    const { container } = page()
    const text = (container.textContent ?? '').toLowerCase()
    for (const banned of ['entry', 'masuk di', 'target', 'stop', 'risk', 'reward', 'rekomendasi']) {
      expect(text, banned).not.toContain(banned)
    }
  })
})

describe('why explains the match without inventing a weight (METHODOLOGY.md §3.2)', () => {
  it('shows the feature value and how closely the analogues matched it', () => {
    page()
    const section = document.getElementById('why')!
    expect(section.textContent).toContain('fMomentum')
    expect(section.textContent).toContain('97,1%')
  })

  it('says which features are percentile RANKS and which are not', () => {
    // Only seven of the ten are point-in-time ranks; `fMomentum` is RSI/100. Labelling a
    // scaled reading as a rank would be a claim the engine does not make.
    page()
    const section = document.getElementById('why')!
    expect(section.textContent).toContain('skala langsung')     // fMomentum
    expect(section.textContent).toContain('peringkat historis') // fTrendMid
  })

  it('attributes no contribution weight to any feature', () => {
    // `ADR-008`: there are no weights in this product to attribute.
    page()
    const section = document.getElementById('why')!
    expect(section.textContent?.toLowerCase()).not.toContain('bobot')
    expect(section.textContent?.toLowerCase()).not.toContain('kontribusi')
  })
})

describe('the technical drawer is collapsed by default (UI-007)', () => {
  it('is a native <details> and starts closed', () => {
    page()
    const drawer = document.getElementById('technical')!.querySelector('details')
    expect(drawer).not.toBeNull()
    // Keyboard operable, announced as a disclosure, and works with CSS disabled — none
    // of which a div with an onClick gives you.
    expect(drawer!.hasAttribute('open')).toBe(false)
  })

  it('carries the versions and parameters, not another copy of the answer', () => {
    page()
    const drawer = document.getElementById('technical')!
    expect(drawer.textContent).toContain('base_rate')
    expect(drawer.textContent).toContain('disjoint_window')
    expect(drawer.textContent).toContain('6.418')
  })
})

describe('all nine sections are present and in order', () => {
  it('renders every one, with nothing left saying "belum dibangun"', () => {
    const { container } = page()
    for (const section of SECTIONS) {
      expect(document.getElementById(section.id), section.id).not.toBeNull()
      expect(section.task, `${section.id} still has an owning task`).toBeNull()
    }
    expect(container.textContent).not.toContain('Belum dibangun')
  })

  it('has exactly one h1 and a heading for every section', () => {
    page()
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
    expect(screen.getAllByRole('heading', { level: 2 }).length).toBeGreaterThanOrEqual(7)
  })
})

describe('one quantity has one name on the page (UX-007)', () => {
  const SOURCE = readFileSync('packages/web/src/pages/StockDetail.tsx', 'utf8')

  it('the sample-quality box takes its words from <Probability>, never its own', () => {
    /*
     * Section 2 renders `n_eff` through `<Probability>`; section 4's sample-quality box
     * names the SAME `n_eff` a few hundred pixels below it. It used to spell the unit out
     * itself, so after `UX-007` reworded one of them the page read "213 periode terpisah"
     * above and "213 jendela independen" below — one number, two names, both on screen at
     * once. That is precisely the confusion this task exists to remove, and it came back
     * the moment the words lived in two files.
     *
     * `UNIT_LABEL` and `UNIT_TOTAL` are exported for this. Asserted on the source rather
     * than the render because the defect is a SECOND COPY, and a render test passes
     * happily while two copies agree.
     */
    expect(SOURCE).toContain('UNIT_LABEL[analysis.honesty.sampleQuality.unit]')
    expect(SOURCE).toContain('UNIT_TOTAL[analysis.honesty.sampleQuality.unit]')
    for (const spelled of ['jendela independen', 'episode independen', 'hari layak']) {
      expect(SOURCE, spelled).not.toContain(spelled)
    }
  })

  it('and the rendered page really does say it once, the same way', () => {
    render(<MemoryRouter><StockDetail header={HEADER} analysis={ANALYSIS} target={0.05} horizonDays={30} /></MemoryRouter>)
    const text = document.body.textContent ?? ''
    // Both places name the unit, and they name it identically.
    expect(text.match(/periode terpisah/g)?.length ?? 0).toBeGreaterThanOrEqual(2)
    expect(text).not.toContain('jendela independen')
  })
})
