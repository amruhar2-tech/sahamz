import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { render } from '@testing-library/react'
import { ConditionalDisclosure, type ConditionalDisclosureProps } from './ConditionalDisclosure.js'

/**
 * UI-005 acceptance: **edge shown including when negative** · **the measured skill renders
 * beside the edge, never edge alone** · **the block is visually quieter than the headline**
 * · **`<Delta>` is NOT used for edge**.
 *
 * Values are production's, NVDA at 2026-09-04 from `/api/stocks/NVDA/analysis`.
 */

const NVDA: ConditionalDisclosureProps = {
  probability: { value: 0.6874281609195404, sampleSize: 250, effectiveSampleSize: 28 },
  target: 0.05, metric: 'touch', horizonDays: 30,
  edge: { value: -0.09568184219669518, vsBaseRate: 0.7831100031162356 },
  measuredSkill: { brierSkillScore: -0.04234404373539613, n: 11227, verdict: 'no_skill' },
}

const text = (props = NVDA): string =>
  render(<ConditionalDisclosure {...props} />).container.textContent ?? ''

describe('edge is shown, including when it is negative (ADR-012)', () => {
  it('states the conditional figure, the base rate it is measured against, and the gap', () => {
    const out = text()
    expect(out).toContain('68,7%')                    // the conditional figure
    expect(out).toContain('78,3%')                    // the base rate it is against
    expect(out).toContain('−9,6 poin')                // the gap, explicit sign
  })

  it('uses a true minus sign, and never hides a negative', () => {
    expect(text()).toContain('−')
    expect(text()).not.toContain('-9,6')
  })

  it('shows a positive edge with an explicit plus', () => {
    const out = text({ ...NVDA, edge: { value: 0.031, vsBaseRate: 0.5 } })
    expect(out).toContain('+3,1 poin')
  })
})

describe('<Delta> is NOT used for edge, and that is the point (DESIGN_SYSTEM.md §5)', () => {
  /**
   * `<Delta>` owns `--up` / `--down` because they mean *the price moved that way*. A
   * negative edge is not a price falling — it means this conditioning does not work — and
   * colouring it red would read as a bearish signal about the stock.
   */
  it('imports no Delta and uses no up/down colour', () => {
    const source = readFileSync('packages/web/src/components/ConditionalDisclosure.tsx', 'utf8')
    expect(source).not.toContain("from './Delta.js'")
    expect(source).not.toMatch(/text-(up|down)\b/)
  })

  it('renders the edge in --text-secondary, with no directional glyph', () => {
    const { container } = render(<ConditionalDisclosure {...NVDA} />)
    const edge = [...container.querySelectorAll('p')]
      .find((p) => p.textContent?.includes('selisih'))
    expect(edge?.className).toContain('text-text-secondary')
    expect(edge?.textContent).not.toContain('▼')
    expect(edge?.textContent).not.toContain('▲')
  })
})

describe('skill renders beside edge, never edge alone (METHODOLOGY.md §10)', () => {
  it('states the measurement, its sample and its verdict', () => {
    const out = text()
    // Edge is a first moment and skill a second; they disagree in sign on 9 of 15 eras,
    // and skill is the honest one. An edge near zero shown alone reads as "no effect"
    // when the measured answer is worse than that.
    expect(out).toContain('11.227 prediksi')
    expect(out).toContain('−4,2%')
    expect(out).toContain('tidak membantu')
  })

  it('formats skill as a RATIO and edge as POINTS — different quantities', () => {
    const out = text()
    expect(out).toContain('−4,2%')        // skill: 1 - brier/base, a relative improvement
    expect(out).toContain('−9,6 poin')    // edge: a difference of two probabilities
    expect(out).not.toContain('−4,2 poin')
  })

  it('says so plainly when the backtest has no row, rather than inventing one', () => {
    const out = text({ ...NVDA, measuredSkill: undefined })
    expect(out).toContain('Belum ada pengukuran backtest')
    expect(out).not.toMatch(/skor/)
  })

  it('reports a positive result honestly too', () => {
    const out = text({
      ...NVDA,
      measuredSkill: { brierSkillScore: 0.021, n: 5000, verdict: 'positive_skill' },
    })
    expect(out).toContain('+2,1%')
    expect(out).toContain('membantu')
  })
})

describe('the block is quieter than the headline (DESIGN_SYSTEM.md §5)', () => {
  it('uses --text-base for the figure, never --text-lg', () => {
    const { container } = render(<ConditionalDisclosure {...NVDA} />)
    const figure = [...container.querySelectorAll('p')]
      .find((p) => p.textContent?.includes('68,7%'))
    // `--text-lg` is the answer's size. A layout where the reader must work out which of
    // two percentages is the claim has reintroduced what `ADR-018` retired.
    expect(figure?.className).toContain('text-base')
    expect(figure?.className).not.toContain('text-lg')
  })

  it('puts no accent colour on the number', () => {
    const { container } = render(<ConditionalDisclosure {...NVDA} />)
    expect(container.innerHTML).not.toMatch(/text-accent/)
    // The skill line is the one warning-coloured thing, because it is the finding.
    expect(container.innerHTML).toContain('text-warning')
  })

  it('labels itself as conditional, so it cannot be read as the answer', () => {
    expect(text().toLowerCase()).toContain('jika dikondisikan')
  })

  it('names its own target and horizon — a probability never appears without them (G4)', () => {
    // `PRD.md §6` rule 1. The first version leaned on the answer above it for these.
    const out = text().toLowerCase()
    expect(out).toContain('pernah menyentuh +5%')
    expect(out).toContain('30 hari bursa')
    expect(text({ ...NVDA, metric: 'end_above', target: -0.1, horizonDays: 60 }).toLowerCase())
      .toContain('pernah ditutup di −10% dalam 60 hari bursa')
  })
})
