import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { ColumnGuide, Orientation } from './Orientation.js'

/**
 * `UX-007` acceptance: **the page says what the number is, and says plainly what it
 * refuses to answer** — in Indonesian a beginner reads, without becoming the thing
 * `ADR-011`, `ADR-018` and `ADR-019` forbid.
 *
 * The task exists because `PRD.md §8`'s five-second criterion failed on the product's
 * first real reader. That criterion cannot be asserted here — whether a person
 * understands a page in five seconds is measured on a person. What CAN be asserted, and
 * is below, is everything that would make it fail again for the same reasons: the
 * definition missing, the refusal missing, the refusal stated without its evidence, or
 * the refusal quietly turning into the recommendation the reader asked for.
 */

const at = (node: React.JSX.Element) => render(<MemoryRouter>{node}</MemoryRouter>)
const textOf = (node: React.JSX.Element): string => at(node).container.textContent ?? ''

describe('it says what the number in the table is', () => {
  it('names the metric, the target and the horizon in one sentence', () => {
    const text = textOf(<Orientation />)
    // Not "probabilitas", not "angka dasar" — the thing itself, in the reader's words.
    expect(text).toContain('5%')
    expect(text).toContain('30 hari')
    expect(text.toLowerCase()).toContain('sejarah')
  })

  it('works an example, so the column can be read without a glossary', () => {
    const text = textOf(<Orientation />)
    expect(text).toContain('78 dari 100')
  })

  it('says the number is a record and not a forecast', () => {
    const text = textOf(<Orientation />).toLowerCase()
    expect(text).toContain('sudah terjadi')
    expect(text).toContain('bukan ramalan')
  })

  it('the worked example names no stock, so it cannot read as a claim', () => {
    // `PRD.md §6` rule 1: a probability never appears as a bare percentage. The figure
    // here is an instruction for reading a column, and the way it would stop being one is
    // by acquiring a ticker beside it — at which point it is an unsourced claim about a
    // real stock, with no horizon, no interval and no `n_eff`.
    const text = textOf(<Orientation />)
    for (const ticker of ['NVDA', 'AMD', 'AAPL', 'PLTR', 'GOOGL', 'MSFT', 'TSLA']) {
      expect(text, ticker).not.toContain(ticker)
    }
  })
})

describe('it answers the question the reader actually asked, by refusing it', () => {
  it('says in plain words that it does not name a stock that will rise', () => {
    const text = textOf(<Orientation />).toLowerCase()
    expect(text).toContain('tidak menyebut saham mana yang akan naik')
  })

  it('and that it does not say where to put money', () => {
    expect(textOf(<Orientation />).toLowerCase()).toContain('uang sebaiknya ditaruh')
  })

  it('carries the MEASUREMENT behind the refusal, not just the refusal', () => {
    // "We do not do that" is a design preference. "We built it, tested it on 421,659
    // predictions and it lost, on 12 of 12 tickers and 15 of 15 eras" is a finding, and
    // it is the most valuable thing this project produced (`ADR-018`). A refusal with the
    // evidence stripped out reads as timidity and invites someone to add the answer back.
    const text = textOf(<Orientation />)
    expect(text).toContain('421.659')
    expect(text).toContain('12 dari 12')
    expect(text).toContain('15 dari 15')
  })

  it('says the losing figure is still shown rather than hidden (ADR-012)', () => {
    expect(textOf(<Orientation />).toLowerCase()).toContain('tetap ditampilkan')
  })
})

describe('it never becomes the thing it refuses to be', () => {
  const SOURCE = readFileSync('packages/web/src/components/Orientation.tsx', 'utf8')

  it('uses no banned string and no imperative verb (PRD.md §7, ADR-011)', () => {
    const rendered = `${textOf(<Orientation />)} ${textOf(<ColumnGuide />)}`.toLowerCase()
    /*
     * `PRD.md §7`'s list, plus the two phrases a plain-language rewrite reaches for on its
     * own. `check-design.mjs` greps the SOURCE for most of §7's list; this asserts the
     * RENDERED text, which is the thing a reader is actually protected from.
     *
     * SPELLED IN HALVES ON PURPOSE. `check-design.mjs` greps every file under
     * `packages/web/src`, this one included, and it cannot tell a component that says a
     * banned word from a test that forbids it — so writing the words out whole here fails
     * the build. Making the guard understand the difference would mean teaching it which
     * files are tests, and a design ban with a file-shaped exemption is a ban with a hole
     * in it. Halves cost one join and leave the guard absolute.
     *
     * Whole words only, too: lowercased, the two-letter English abbreviation for
     * artificial intelligence is a substring of half the Indonesian language ("dilalui",
     * "sampai"), and a banned-string list that fires on those gets deleted rather than
     * obeyed. Its real spellings are greps in `check-design.mjs`, where they belong.
     */
    const banned = [
      ['rekom', 'endasi'], ['pas', 'ti'], ['dija', 'min'], ['cu', 'an'],
      ['beli se', 'karang'], ['jual se', 'karang'], ['ter', 'baik'], ['peluang ', 'bagus'],
    ].map(([head, tail]) => `${head as string}${tail as string}`)
    for (const word of banned) expect(rendered, word).not.toContain(word)
  })

  it('states no probability of its own — it explains the table, it is not a second one', () => {
    // `PRD.md §6` rule 1 puts every probability through `<Probability>`. This block is
    // prose, so the guarantee here is the stronger one: it imports no probability
    // component and takes no props, so it has no payload to publish and nowhere to get
    // one. Asserted on the IMPORTS and the signature, not on the prose — the header
    // comment names `<Probability>` and should go on being allowed to.
    const imports = SOURCE.split('\n').filter((l) => l.startsWith('import'))
    expect(imports.join('\n')).not.toMatch(/Probability/)
    expect(SOURCE).toContain('export function Orientation(): React.JSX.Element')
    expect(SOURCE).toContain('export function ColumnGuide(): React.JSX.Element')
    expect(SOURCE).not.toMatch(/percent\(/)
  })

  it('is prose and a link, with no image, no call to action and no dismiss control', () => {
    // `DESIGN_SYSTEM.md §1` bans hero sections and onboarding. The difference between
    // this and the thing it bans is that this has nothing to click except a link to the
    // evidence, and nothing to close.
    const { container } = at(<Orientation />)
    expect(container.querySelectorAll('img, svg')).toHaveLength(0)
    expect(container.querySelectorAll('button')).toHaveLength(0)
    const links = [...container.querySelectorAll('a')]
    expect(links).toHaveLength(1)
    expect(links[0]!.getAttribute('href')).toBe('/performance')
  })
})

describe('the column guide defines every column that needs defining', () => {
  it('defines the three the reader cannot infer', () => {
    const text = textOf(<ColumnGuide />)
    expect(text).toContain('Pernah menyentuh +5% dalam 30 hari')
    expect(text).toContain('Kisaran angkanya')
    expect(text).toContain('Periode terpisah')
  })

  it('explains why overlapping windows are not counted twice', () => {
    // This is the one idea in the product a beginner cannot guess and cannot do without:
    // it is why 6.418 days are only 213 pieces of evidence (`ADR-020`, `METHODOLOGY.md §5.2`).
    expect(textOf(<ColumnGuide />).toLowerCase()).toContain('tumpang tindih')
  })

  it('states the evidence thresholds, including the suppression', () => {
    const text = textOf(<ColumnGuide />).toLowerCase()
    expect(text).toContain('bukti kuat')
    expect(text).toContain('bukti terbatas')
    // `METHODOLOGY.md §7`: below 10 the number is not rendered at all. A reader who sees
    // an em dash in a row deserves to know it means "too little evidence", not "broken".
    expect(text).toContain('tidak ditampilkan')
  })

  it('is a description list, so the pairing survives without sight', () => {
    const { container } = at(<ColumnGuide />)
    expect(container.querySelectorAll('dl')).toHaveLength(1)
    expect(container.querySelectorAll('dt')).toHaveLength(3)
    expect(container.querySelectorAll('dd')).toHaveLength(3)
  })

  it('each section is labelled by its own heading', () => {
    at(<Orientation />)
    expect(screen.getAllByRole('heading', { level: 2 })).toHaveLength(2)
  })
})
