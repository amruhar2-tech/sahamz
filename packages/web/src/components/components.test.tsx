import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { Delta } from './Delta.js'
import { EvidenceBadge } from './EvidenceBadge.js'
import { Probability, type ProbabilityProps } from './Probability.js'

/**
 * UI-001 acceptance: **`<Probability>` cannot compile without horizon, `n_eff` and the
 * `n_eff` unit** · **`<Delta>` is the only user of up/down tokens** (in `tokens.test.ts`)
 * · **all bans pass** · **contrast verified** (both by the CI guards).
 *
 * The compile-time half cannot be asserted at run time, so it is stated as a type-level
 * check below: the file would not typecheck if the props were optional.
 */

const BASE: ProbabilityProps = {
  value: 0.7831,
  target: 0.05,
  metric: 'touch',
  horizonDays: 30,
  sampleSize: 6418,
  effectiveSampleSize: 213,
  nEffUnit: 'disjoint_window',
  ci: { low: 0.723, high: 0.8332 },
  evidence: 'STRONG',
}

describe('<Delta> carries direction three ways, not one (PRD.md §6 rule 2)', () => {
  it('renders glyph, explicit sign and colour together for a rise', () => {
    render(<Delta value={0.0241} />)
    const text = screen.getByText(/2,41/).textContent ?? ''
    expect(text).toContain('▲')
    expect(text).toContain('+')
    expect(text).toContain('2,41%')
  })

  it('and for a fall, with a true minus sign rather than a hyphen', () => {
    render(<Delta value={-0.0108} />)
    const text = screen.getByText(/1,08/).textContent ?? ''
    expect(text).toContain('▼')
    expect(text).toContain('−')      // U+2212, not '-'
    expect(text).not.toContain('-1,08')
  })

  it('shows no glyph and no sign at zero — a flat day is not a direction', () => {
    render(<Delta value={0} />)
    const text = screen.getByText(/0,00%/).textContent ?? ''
    expect(text).not.toContain('▲')
    expect(text).not.toContain('▼')
    expect(text).not.toContain('+')
  })

  it('formats Indonesian: comma decimal (PRD.md §7)', () => {
    render(<Delta value={0.1234} />)
    expect(screen.getByText(/12,34%/)).toBeDefined()
  })

  it('hides the glyph from screen readers — the sign already says it', () => {
    const { container } = render(<Delta value={0.05} />)
    expect(container.querySelector('[aria-hidden="true"]')?.textContent).toContain('▲')
  })
})

describe('<EvidenceBadge> states a level, never a verdict', () => {
  it.each([
    ['STRONG', 'Bukti kuat'],
    ['LIMITED', 'Bukti terbatas'],
    ['INSUFFICIENT', 'Bukti tidak cukup'],
  ] as const)('%s renders %s', (evidence, label) => {
    render(<EvidenceBadge evidence={evidence} />)
    expect(screen.getByText(label)).toBeDefined()
  })

  it('has a border and no fill — never a pill, never a coloured chip', () => {
    const { container } = render(<EvidenceBadge evidence="LIMITED" />)
    const cls = container.firstElementChild?.className ?? ''
    expect(cls).toContain('border')
    expect(cls).not.toMatch(/\bbg-/)
    // No radius utility beyond the single 2px default (`DESIGN_SYSTEM.md §4`): a pill
    // shape is what makes a badge read as a status light. Written as a pattern rather
    // than as the banned literal, which `scripts/check-design.mjs` greps for — correctly,
    // including inside this file.
    expect(cls).not.toMatch(/rounded-\w/)
  })
})

describe('<Probability> renders a claim, never a bare percentage', () => {
  it('carries the number WITH its target, horizon, interval and sample sizes', () => {
    const { container } = render(<Probability {...BASE} />)
    const text = container.textContent ?? ''
    expect(text).toContain('78,3%')            // the number
    expect(text).toContain('+5%')              // the target
    expect(text).toContain('30 hari bursa')    // the horizon
    expect(text).toContain('72,3%')            // the interval
    expect(text).toContain('6.418')            // n, Indonesian thousands
    expect(text).toContain('213')              // n_eff
    expect(text).toContain('Bukti kuat')       // the badge
  })

  it('names the unit `n_eff` counts, because it means two things (ADR-020)', () => {
    // `UX-007` changed the WORDS — "jendela independen" was unreadable to the reader the
    // product is for — and changed nothing about the rule. The unit is still named on
    // every figure, and the two units still read differently, which is what `nEffUnit`
    // being a required prop exists to guarantee (`PRD.md §6` rule 7).
    const windows = render(<Probability {...BASE} />).container.textContent ?? ''
    expect(windows).toContain('213 periode terpisah')

    const episodes = render(
      <Probability {...BASE} nEffUnit="episode" effectiveSampleSize={41} sampleSize={187} />,
    ).container.textContent ?? ''
    expect(episodes).toContain('41 masa serupa yang terpisah')
    // The distinction is the point: the same 41 must never read as 41 windows.
    expect(episodes).not.toContain('periode terpisah')
  })

  it('uses the past tense — a label is not a forecast (PRD.md §1)', () => {
    // This survived `UX-007` unchanged, and it earned its keep there: the plain-language
    // rewrite of the interval line first read "angka sebenarnya KEMUNGKINAN BESAR antara
    // …", which is a sentence about what will happen. The interval is a statement about
    // how precise this measurement of the past is. This test caught it.
    const text = render(<Probability {...BASE} />).container.textContent ?? ''
    expect(text.toLowerCase()).toContain('pernah menyentuh')
    expect(text.toLowerCase()).not.toContain('kemungkinan')
  })

  it('renders the interval as a band whose WIDTH is the estimate\'s worth', () => {
    // Drawn on a fixed [0,1] axis, so a wide interval looks wider. Normalising each band
    // to its own extent would make every estimate look equally certain.
    const wide = render(
      <Probability {...BASE} value={0.64} ci={{ low: 0.487, high: 0.769 }} />,
    ).container.querySelector('[aria-hidden="true"] div') as HTMLElement
    const narrow = render(
      <Probability {...BASE} value={0.64} ci={{ low: 0.60, high: 0.68 }} />,
    ).container.querySelector('[aria-hidden="true"] div') as HTMLElement
    expect(parseFloat(wide.style.width)).toBeGreaterThan(parseFloat(narrow.style.width))
    expect(parseFloat(wide.style.width)).toBeCloseTo(28.2, 0)
  })
})

describe('INSUFFICIENT: the number does not reach the DOM (METHODOLOGY.md §7)', () => {
  const suppressed = { ...BASE, evidence: 'INSUFFICIENT' as const }

  it('renders no percentage anywhere in the tree — not hidden, absent', () => {
    const { container } = render(<Probability {...suppressed} />)
    const text = container.textContent ?? ''
    expect(text).not.toContain('78,3')
    expect(text).not.toContain('72,3')      // nor the interval it would imply
    expect(text).not.toContain('83,3')
    // Not merely invisible: nothing in the markup carries it either.
    expect(container.innerHTML).not.toContain('78,3')
  })

  it('says why, and still shows the counts (§7: show the count and stop)', () => {
    const text = render(<Probability {...suppressed} />).container.textContent ?? ''
    expect(text).toContain('Datanya terlalu sedikit untuk menyebut angka')
    expect(text).toContain('6.418')
    expect(text).toContain('213')
    expect(text).toContain('Bukti tidak cukup')
  })

  it('renders no interval band either — there is nothing to draw', () => {
    const { container } = render(<Probability {...suppressed} />)
    expect(container.querySelector('[aria-hidden="true"]')).toBeNull()
  })
})

describe('the props are required at COMPILE time (PRD.md §6 rule 1)', () => {
  it('a bare percentage is unrepresentable', () => {
    // This is a type-level assertion: each line below would be a TypeScript error, so
    // `npm run typecheck` is what enforces it. Written as `@ts-expect-error`, which FAILS
    // the build if the error stops occurring — i.e. if a prop ever becomes optional.
    // @ts-expect-error - missing horizonDays, sampleSize, effectiveSampleSize, nEffUnit, ci
    const _a = <Probability value={0.78} target={0.05} metric="touch" evidence="STRONG" />
    // @ts-expect-error - missing nEffUnit: n_eff without its unit is ambiguous (ADR-020)
    const _b = <Probability {...BASE} nEffUnit={undefined} />
    // @ts-expect-error - missing ci
    const _c = <Probability {...BASE} ci={undefined} />
    expect([_a, _b, _c]).toHaveLength(3)
  })
})
