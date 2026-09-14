import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { render } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { Methodology, METHODOLOGY_SECTIONS, type MethodologyData, type MethodologyFinding } from './Methodology.js'
import { METHODOLOGY } from '../test-fixtures/methodology.js'
import { PERFORMANCE } from '../test-fixtures/performance.js'

/**
 * UX-001 acceptance: **a translation of `METHODOLOGY.md`, including §11's limitations** —
 * and, from `API.md §5`, the page reads the engine's parameters live, so "if someone changes
 * `k` and forgets the docs, the page updates anyway". Also `PRD.md §5.3`: the `G3` result.
 *
 * Fixtures are production's `/api/methodology` and `/api/performance` of 2026-09-11.
 */

const FINDING: MethodologyFinding = { ...PERFORMANCE.finding, n: PERFORMANCE.overall.n }

// An options object, not a defaulted parameter: passing `undefined` to a defaulted
// parameter silently substitutes the default, so "no finding" would have rendered one.
const page = (
  data: MethodologyData = METHODOLOGY,
  opts: { finding?: MethodologyFinding; findingError?: string } = { finding: FINDING },
) => render(<MemoryRouter><Methodology data={data} finding={opts.finding} findingError={opts.findingError} /></MemoryRouter>)

const text = (id: string): string => document.getElementById(id)?.textContent ?? ''

const code = (path: string): string => readFileSync(path, 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n')

describe('it is the whole document, in its order', () => {
  it('renders every section of METHODOLOGY.md, headed by the result, each with a heading', () => {
    const { container } = page()
    const ids = [...container.querySelectorAll('article > section')].map((s) => s.id)
    expect(ids).toEqual(METHODOLOGY_SECTIONS.map((s) => s.id))
    expect(ids).toHaveLength(13)   // the result, then §1 to §12
    for (const id of ids) expect(document.getElementById(id)!.querySelector('h2'), id).not.toBeNull()
    expect(container.querySelectorAll('h1')).toHaveLength(1)
  })

  it('has a table of contents whose every link lands on this page', () => {
    const { container } = page()
    const links = [...container.querySelectorAll('nav[aria-label="Daftar isi"] a')]
    expect(links).toHaveLength(METHODOLOGY_SECTIONS.length)
    for (const a of links) {
      expect(document.getElementById(a.getAttribute('href')!.slice(1)), a.getAttribute('href')!).not.toBeNull()
    }
  })
})

describe("the engine's parameters are read live, never copied (API.md §5)", () => {
  it('moves when the engine moves', () => {
    // A copied number would stay put. Every value here is one no production payload has.
    page({
      ...METHODOLOGY,
      similarity: { k: 123, minSimilarity: 0.77, minBarIndex: 499 },
      horizons: [5, 10],
      interval: { ...METHODOLOGY.interval, z: 2.01 },
      evidence: { publishMin: 11, strongMin: 31 },
      backtest: { startBar: 999, stepBars: 4 },
      edgeInterval: { ...METHODOLOGY.edgeInterval, replicates: 9999, minBlocks: 12 },
    })
    expect(text('kemiripan')).toContain('123')
    expect(text('kemiripan')).toContain('77%')
    expect(text('kemiripan')).toContain('499')
    expect(text('hasil-hitung')).toContain('5, 10')
    expect(text('hasil-hitung')).toContain('2,01')
    expect(text('gerbang')).toContain('≥ 31')
    expect(text('gerbang')).toContain('11–30')
    expect(text('gerbang')).toContain('< 11')
    expect(text('backtest')).toContain('999')
    expect(text('evaluasi')).toContain('9.999')
    expect(text('evaluasi')).toContain('12')
  })

  it("shows production's values from production's payload", () => {
    page()
    expect(text('kemiripan')).toContain('250')
    expect(text('kemiripan')).toContain('80%')
    expect(text('hasil-hitung')).toContain('1,96')
    expect(text('hasil-hitung')).toContain('7, 14, 30, 60')
    expect(text('hasil-hitung')).toContain('harga awal')
    expect(text('gerbang')).toContain('10–29')
  })

  it('holds no copy of an engine parameter in its source', () => {
    const source = code('packages/web/src/pages/Methodology.tsx')
    for (const copy of ['250', '1.96', '1,96', '0.8', '10000', '10.000', '1000']) {
      expect(source, copy).not.toContain(copy)
    }
  })

  it('lists the features the engine actually uses, and says which are ranks', () => {
    page()
    const rows = document.getElementById('fitur')!.querySelectorAll('tbody tr')
    expect(rows).toHaveLength(METHODOLOGY.features.length)
    const ranked = METHODOLOGY.features.filter((f) => f.percentileRanked).length
    expect(text('fitur').match(/peringkat historis/g)!.length).toBeGreaterThanOrEqual(ranked)
    expect(text('fitur').match(/skala langsung/g)).toHaveLength(METHODOLOGY.features.length - ranked)
  })

  it('explains both n_eff units, each against the figure it belongs to (ADR-020)', () => {
    page()
    const section = text('hasil-hitung')
    // Both spellings, plain one first (`UX-007`): this document keeps the technical name,
    // and a reader arriving from the dashboard has only ever seen the plain one. Landing
    // on a word they have never met is the same failure as never explaining it.
    expect(section).toContain('Angka dasar — periode terpisah (jendela independen)')
    expect(section).toContain('Angka kondisional — masa serupa yang terpisah (episode)')
    expect(section).toContain('⌊N / H⌋')
  })
})

describe('the result is quoted from /api/performance (PRD.md §5.3)', () => {
  it('states the finding with its live figures, and links the performance page', () => {
    const { container } = page()
    expect(text('hasil')).toContain('tidak membantu')
    expect(text('hasil')).toContain('−5,09%')
    expect(text('hasil')).toContain('421.659')
    expect(text('hasil')).toMatch(/0\s*dari\s*12/)
    expect(container.querySelector('#hasil a[href="/performance"]')).not.toBeNull()
  })

  it('without it, explains the method and prints no remembered figure', () => {
    const { container } = page(METHODOLOGY, { findingError: 'HTTP 503.' })
    expect(text('hasil')).toContain('tidak dapat dimuat')
    expect(text('hasil')).toContain('HTTP 503.')
    expect(container.textContent).not.toContain('5,09')
    expect(container.textContent).not.toContain('421.659')
    // Everything else still renders.
    expect(container.querySelectorAll('article > section')).toHaveLength(13)
  })
})

describe('§11 limitations are all here (METHODOLOGY.md: "verbatim on /methodology")', () => {
  it('lists items 0 to 8', () => {
    page()
    const items = document.getElementById('batasan')!.querySelectorAll('ol > li')
    expect(items).toHaveLength(9)
    expect(document.getElementById('batasan')!.querySelector('ol')!.getAttribute('start')).toBe('0')
  })

  it('item 0 is the finding, with its live figures', () => {
    page()
    const item = document.getElementById('batasan-0')!.textContent ?? ''
    expect(item).toContain('Mengondisikan tidak berhasil')
    expect(item).toContain('−5,09%')
  })

  it("item 8 carries the owner's downside-tail caveat in full (ADR-023)", () => {
    page()
    const item = document.getElementById('batasan-8')!.textContent ?? ''
    expect(item).toContain('AMZN dan NVDA')
    expect(item).toContain('7 dan 14 hari bursa')
    expect(item).toContain('11–24%')
    expect(item).toContain('lebih sempit daripada kenyataan')
  })
})

describe('it says what was retired, and speaks as the product must (PRD.md §7)', () => {
  it('explains the direction score is retired, and prints no score', () => {
    page()
    expect(text('skor-arah')).toContain('Tidak ada skor arah')
    expect(text('skor-arah')).toContain(METHODOLOGY.directionScore.decision)
  })

  it('carries none of the banned words', () => {
    const { container } = page()
    const all = (container.textContent ?? '').toLowerCase()
    // Assembled from pieces: the design guard scans test sources too, and flags a file
    // that merely names a banned word (HANDOFF.md).
    const words = [['pas', 'ti'], ['di', 'jamin'], ['rekomen', 'dasi'], ['cu', 'an'], ['beli ', 'sekarang'], ['jual ', 'sekarang']]
    for (const [head, tail] of words) {
      expect(all).not.toMatch(new RegExp(`\\b${head!}${tail!}\\b`))
    }
  })

  it('never colours a number like a price move', () => {
    const { container } = page()
    expect(container.innerHTML).not.toMatch(/\b(text|bg|border)-(up|down)\b/)
  })
})

describe('a beginner can get into the document at all (UX-007)', () => {
  it('opens with a plain summary that uses no term the dashboard has not used', () => {
    const { container } = page()
    const aside = container.querySelector('aside')
    expect(aside, 'the plain summary is missing').not.toBeNull()
    const text = (aside!.textContent ?? '').toLowerCase()
    // The claim, in the same words the dashboard uses.
    expect(text).toContain('30 hari')
    expect(text).toContain('5%')
    // The finding, in plain words rather than as a skill score.
    expect(text).toContain('kalah')
    expect(text).toContain('tetap ditampilkan')
    // And no vocabulary from the document below it.
    for (const term of ['n_eff', '⌊', 'brier', 'wilson', 'kalibrasi', 'kondisional']) {
      expect(text, term).not.toContain(term)
    }
  })

  it('is complementary to the document, not one of its sections', () => {
    /*
     * `PRD.md §5.3` makes this page the FULL technical explanation, and the two tests that
     * pin `article > section` to exactly the thirteen sections of `METHODOLOGY.md` are what
     * keep that true. A summary that quietly joined the section list would make "every
     * section is here" stop meaning anything — so it is an `<aside>`.
     */
    const { container } = page()
    expect(container.querySelectorAll('article > section')).toHaveLength(13)
    expect(container.querySelector('article > aside')).not.toBeNull()
  })
})
