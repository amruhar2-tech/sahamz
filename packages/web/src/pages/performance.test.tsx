import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { render, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { Performance, PERFORMANCE_SECTIONS, type PerformanceData } from './Performance.js'
import { PERFORMANCE } from '../test-fixtures/performance.js'
import { count } from '../format.js'

/**
 * PERF-003 acceptance: **`/performance` opens with the finding** — skill, 0 of 12 tickers,
 * 0 of 15 eras, links to `ADR-016`/`017`/`018` · **skill beside edge, never edge alone** ·
 * **per-ticker and per-era breakdowns in full, with their `n`** · the edge interval as a
 * **lower bound** (`ADR-022`), never the naive one.
 *
 * Values are production's, run 2 (`test-fixtures/performance.ts`). "Above the fold" is a
 * geometry claim and jsdom has no layout, so it is measured in `fold.test.ts` in Chromium.
 */

const page = (data: PerformanceData = PERFORMANCE) =>
  render(<MemoryRouter><Performance data={data} /></MemoryRouter>)

const section = (id: string): HTMLElement => {
  const el = document.getElementById(id)
  if (el === null) throw new Error(`#${id} is missing`)
  return el
}

const bodyRows = (id: string): HTMLElement[] =>
  within(section(id)).getAllByRole('row').filter((row) => row.closest('tbody') !== null)

/** Source with comments removed, so a rule about code is not tripped by its own explanation. */
const code = (path: string): string => readFileSync(path, 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n')

describe('the page opens with the negative finding (PERF-003)', () => {
  it('puts the finding first, and the sections in the order the argument runs', () => {
    const { container } = page()
    const ids = [...container.querySelectorAll('article > section')].map((s) => s.id)
    expect(ids).toEqual([...PERFORMANCE_SECTIONS])
    expect(ids[0]).toBe('finding')
  })

  it('states the verdict, the skill and the partition counts', () => {
    page()
    const finding = section('finding')
    expect(finding.textContent).toContain('tidak membantu')
    expect(finding.textContent).toContain('−5,09%')
    expect(finding.textContent).toContain('0 dari 12')
    expect(finding.textContent).toContain('0 dari 15')
    expect(finding.textContent).toContain('2 dari 36')
    expect(finding.textContent).toContain('421.659')
  })

  it('links ADR-016, ADR-017 and ADR-018 — and every link lands on this page', () => {
    // The repository is private, so a link out to docs/DECISIONS.md would be dead for
    // every reader. The links resolve to the decisions section instead, and this checks
    // that each one does rather than trusting the ids to match.
    const { container } = page()
    for (const id of ['ADR-016', 'ADR-017', 'ADR-018']) {
      const link = section('finding').querySelector(`a[href="#${id.toLowerCase()}"]`)
      expect(link, id).not.toBeNull()
      expect(link!.textContent).toContain(id)
    }
    for (const link of container.querySelectorAll('a[href^="#"]')) {
      const target = link.getAttribute('href')!.slice(1)
      expect(document.getElementById(target), `#${target}`).not.toBeNull()
      expect(section('decisions').contains(document.getElementById(target))).toBe(true)
    }
  })

  it('is rendered from the verdict, not assumed', () => {
    // If a future run measured positive skill, the page must say so rather than keep
    // printing the sentence it was written with.
    page({
      ...PERFORMANCE,
      finding: { ...PERFORMANCE.finding, brierSkillScore: 0.012, verdict: 'positive_skill' },
    })
    const finding = section('finding')
    expect(finding.textContent).not.toContain('tidak membantu')
    expect(finding.textContent).toContain('+1,20%')
  })
})

describe('skill is shown beside edge, never edge alone (METHODOLOGY.md §10)', () => {
  it('every edge has a skill in the same block or row, and skill comes first', () => {
    const { container } = page()
    const edges = [...container.querySelectorAll('[data-q="edge"]')]
    // The pooled row plus every partition: 1 + 12 + 15 + 36.
    expect(edges).toHaveLength(1 + PERFORMANCE.byTicker.length + PERFORMANCE.byEra.length + PERFORMANCE.cells.length)
    for (const edge of edges) {
      const host = edge.closest('tr') ?? edge.parentElement!
      const skill = host.querySelector('[data-q="skill"]')
      expect(skill, host.textContent ?? '').not.toBeNull()
      // DOCUMENT_POSITION_FOLLOWING: the edge comes after its skill.
      expect(skill!.compareDocumentPosition(edge) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    }
  })

  it('and no skill is shown without its edge either', () => {
    const { container } = page()
    expect(container.querySelectorAll('[data-q="skill"]'))
      .toHaveLength(container.querySelectorAll('[data-q="edge"]').length)
  })

  it('neither is coloured like a price move', () => {
    // `--up` / `--down` belong to `<Delta>` and mean the price moved. A negative skill is
    // not a falling price (`DESIGN_SYSTEM.md §5`).
    const { container } = page()
    expect(container.innerHTML).not.toMatch(/\b(text|fill|stroke|bg)-(up|down)\b/)
  })
})

describe('the edge interval is a LOWER BOUND, never the naive one (ADR-022)', () => {
  it('labels the pooled interval as a lower bound and links the decision', () => {
    page()
    const edge = section('finding').querySelector('[data-q="edge"]')!
    expect(edge.textContent).toContain('−0,67 hingga +0,08 poin')
    expect(edge.textContent).toContain('batas bawah ketidakpastian')
    expect(edge.querySelector('a[href="#adr-022"]')).not.toBeNull()
    expect(document.getElementById('adr-022')?.textContent).toContain('naif')
  })

  it('labels the interval column of every partition table the same way', () => {
    page()
    for (const id of ['by-ticker', 'by-era', 'by-cell']) {
      const headers = within(section(id)).getAllByRole('columnheader').map((h) => h.textContent)
      expect(headers.some((h) => h?.includes('batas bawah ketidakpastian')), id).toBe(true)
    }
  })

  it('says why an interval is missing, and puts no number in its place', () => {
    // Era 2025–2027 has 8 blocks, under the gate of 10, and the API omits `edgeCi`.
    page()
    const row = bodyRows('by-era').find((r) => r.textContent?.includes('2025–2027'))!
    expect(row.textContent).toContain('tidak dihitung')
    expect(row.querySelectorAll('td')[3]!.textContent).not.toMatch(/\d,\d/)
  })

  it('never computes an interval of its own', () => {
    // The page renders the stored bound. An interval computed here — from `n`, with a
    // z-score — would be the naive one by construction.
    const source = code('packages/web/src/pages/Performance.tsx')
    expect(source).not.toMatch(/1\.96|Math\.sqrt|wilson/i)
  })
})

describe('every partition is shown, with its n (BACK-008)', () => {
  it('twelve tickers, fifteen eras, thirty-six cells — none filtered', () => {
    page()
    expect(bodyRows('by-ticker')).toHaveLength(PERFORMANCE.byTicker.length)
    expect(bodyRows('by-era')).toHaveLength(PERFORMANCE.byEra.length)
    expect(bodyRows('by-cell')).toHaveLength(PERFORMANCE.cells.length)
    expect(PERFORMANCE.byTicker).toHaveLength(12)
    expect(PERFORMANCE.byEra).toHaveLength(15)
    expect(PERFORMANCE.cells).toHaveLength(36)
  })

  it('including the smallest: PLTR with 333 predictions', () => {
    page()
    const pltr = bodyRows('by-ticker').find((r) => r.textContent?.includes('PLTR'))!
    expect(pltr.textContent).toContain('333')
  })

  it('each row carries its own n, in the order the payload sent', () => {
    page()
    const pairs = [
      ['by-ticker', PERFORMANCE.byTicker], ['by-era', PERFORMANCE.byEra], ['by-cell', PERFORMANCE.cells],
    ] as const
    for (const [id, rows] of pairs) {
      bodyRows(id).forEach((tr, i) => {
        expect(tr.querySelectorAll('td')[0]!.textContent, `${id} ${i}`).toBe(count(rows[i]!.n))
      })
    }
  })

  it('the pooled ECE is put in its place beside the cells', () => {
    // It is better than 34 of the 36 cells; quoted alone it flatters (`BACK-005`).
    page()
    expect(section('by-cell').textContent).toMatch(/lebih\s+rendah daripada 34 dari 36 sel/)
  })

  it('labels cells in the past tense, with a formatted target', () => {
    page()
    const text = section('by-cell').textContent ?? ''
    expect(text).toContain('30 hari · pernah menyentuh +5%')
    expect(text).toContain('7 hari · ditutup di atas harga awal')
    expect(text).toContain('60 hari · ditutup di atas −10%')
    expect(text.toLowerCase()).not.toContain('kemungkinan')
  })
})

describe('the benchmarks name the bar (METHODOLOGY.md §10)', () => {
  it('shows the model against the base rate, random and always-reached on one scale', () => {
    page()
    const table = within(section('benchmarks')).getByRole('table')
    expect(table.textContent).toContain('0,1987')
    expect(table.textContent).toContain('0,1890')
    expect(table.textContent).toContain('batas yang harus dilampaui')
    expect(table.textContent).toContain('Selalu menebak tercapai')
  })

  it('keeps buy & hold out of the Brier table — it is a return, not a score', () => {
    page()
    const table = within(section('benchmarks')).getByRole('table')
    expect(table.textContent).not.toContain('+2,90%')
    expect(section('benchmarks').textContent).toContain('+2,90%')
  })
})

describe("the calibration curve is labelled as the engine's (API.md §4)", () => {
  it('says whose curve it is and that its shape is not evidence of skill', () => {
    page()
    const calibration = section('calibration')
    expect(calibration.textContent).toContain('mesin kondisional')
    expect(calibration.textContent).toContain('bukan bukti kemampuan')
    // The top band, read from the data: says 93,2%, happened 80,9%.
    expect(calibration.textContent).toContain('93,2%')
    expect(calibration.textContent).toContain('80,9%')
  })

  it('carries every point in a table, so the chart is not the only carrier', () => {
    page()
    const rows = bodyRows('calibration')
    expect(rows).toHaveLength(PERFORMANCE.calibration.bins.length)
    expect(section('calibration').querySelector('svg')?.getAttribute('aria-hidden')).toBe('true')
    expect(section('calibration').querySelector('figcaption')?.textContent).toContain('pita tertinggi')
  })

  it('an unused decile says so in words, never as zero', () => {
    const bins = PERFORMANCE.calibration.bins.map((b) => b.bin === 9 ? { ...b, pred: null, obs: null, n: 0 } : b)
    page({ ...PERFORMANCE, calibration: { basis: 'conditional', bins } })
    const last = bodyRows('calibration').at(-1)!
    expect(last.textContent).toContain('tidak dipakai')
  })
})

describe('no figure on this page is written in its source (PRD.md rule 1)', () => {
  it('has no decimal literal and no copy of the finding', () => {
    const source = code('packages/web/src/pages/Performance.tsx')
    expect(source).not.toMatch(/\d\.\d/)
    for (const copy of ['5,09', '5.09', '421', '0,1987', '0.1987']) {
      expect(source, copy).not.toContain(copy)
    }
  })

  it('has exactly one h1 and a heading for every section', () => {
    page()
    expect(document.querySelectorAll('h1')).toHaveLength(1)
    for (const id of PERFORMANCE_SECTIONS) {
      expect(section(id).querySelector('h2'), id).not.toBeNull()
    }
  })
})
