import { describe, expect, it } from 'vitest'
import {
  analysisQueryOf, ANALYSIS_SCHEMA, ANALYSIS_REQUEST_SCHEMA,
  HORIZONS_ALLOWED, TARGETS_ALLOWED, METRICS_ALLOWED,
} from './analysis.js'

/**
 * API-004 acceptance: **matches `API.md §4` v2.0 exactly** · **returns both `touch` and
 * `endAbove`** · **`episodes` grouped by episode, never by day** · **`signal` and
 * `conditional` are separate objects, each carrying a required `basis`** ·
 * **`conditional.edge` ships with no `ci` while `BACK-010` is open — absent, never null**.
 *
 * The shape IS the guarantee here. `ADR-018` retired the conditional claim, and the way
 * it survives into a shipped product is a payload where the two figures are
 * interchangeable — so most of this file is about the schema rather than about values.
 */

const props = ANALYSIS_SCHEMA.properties

describe('signal and conditional are separate objects (ADR-018, PRD.md §6 rule 6)', () => {
  it('are not two entries in one map keyed by a flag', () => {
    expect(props.signal.type).toBe('object')
    expect(props.conditional.type).toBe('object')
    // Different required fields: neither can be serialised into the other's slot.
    expect(props.signal.required).not.toEqual(props.conditional.required)
  })

  it('each declares `basis` as an enum of exactly one value', () => {
    expect(props.signal.properties.basis.enum).toEqual(['base_rate'])
    expect(props.conditional.properties.basis.enum).toEqual(['conditional'])
    expect(props.signal.required).toContain('basis')
    expect(props.conditional.required).toContain('basis')
  })

  it('`signal` is REQUIRED and `conditional` is not — the answer is never optional', () => {
    expect(ANALYSIS_SCHEMA.required).toContain('signal')
    expect(ANALYSIS_SCHEMA.required).not.toContain('conditional')
  })

  it('names the n_eff unit on both, because they count different things', () => {
    // Base rate: disjoint windows (ADR-020). Conditional: episodes (METHODOLOGY §5.2).
    expect(props.signal.properties.nEffUnit.enum).toEqual(['disjoint_window'])
    expect(props.conditional.properties.nEffUnit.enum).toEqual(['episode'])
  })

  it('gives the retired fields nowhere to land (ADR-019)', () => {
    expect(ANALYSIS_SCHEMA.additionalProperties).toBe(false)
    expect(props.signal.additionalProperties).toBe(false)
    expect(props.conditional.additionalProperties).toBe(false)
    const json = JSON.stringify(ANALYSIS_SCHEMA)
    expect(json).not.toContain('directionScore')
    expect(json).not.toContain('headline')
  })
})

describe('both metrics are always returned, under distinct keys (METHODOLOGY.md §5.1)', () => {
  it('`touch` and `endAbove` are both required on `signal`', () => {
    const p = props.signal.properties.probabilities
    expect(p.required).toEqual(['touch', 'endAbove'])
    expect(p.additionalProperties).toBe(false)
  })

  it('there is no merged `probability` field for a caller to read undecided', () => {
    expect(Object.keys(props.signal.properties.probabilities.properties).sort())
      .toEqual(['endAbove', 'touch'])
  })

  it('every probability carries its interval and both sample sizes', () => {
    const touch = props.signal.properties.probabilities.properties.touch
    expect([...touch.required].sort())
      .toEqual(['ci', 'effectiveSampleSize', 'sampleSize', 'value'])
  })
})

describe('today\'s edge has no interval — edge_ci_* bounds the backtest mean, a different quantity (ADR-022)', () => {
  it('declares only `value` and `vsBaseRate` — absent, never null', () => {
    const edge = props.conditional.properties.edge
    expect([...edge.required].sort()).toEqual(['value', 'vsBaseRate'])
    expect(edge.additionalProperties).toBe(false)
    expect('ci' in edge.properties).toBe(false)
  })

  it('`measuredSkill` is optional — never invented when the run has no row', () => {
    expect(props.conditional.required).not.toContain('measuredSkill')
    expect(props.conditional.properties.measuredSkill.properties.verdict.enum)
      .toEqual(['no_skill', 'positive_skill'])
  })

  it('`verdict` is a key, not prose (API.md §2)', () => {
    const verdict = props.conditional.properties.measuredSkill.properties.verdict
    expect(verdict.type).toBe('string')
    expect(verdict.enum).toHaveLength(2)
  })
})

describe('episodes are grouped by episode, never by day (API.md §4)', () => {
  it('an episode carries a span and a rate, not a list of days', () => {
    const item = props.episodes.items
    expect([...item.required].sort()).toEqual(['days', 'endDate', 'startDate', 'successRate'])
    expect(item.additionalProperties).toBe(false)
    // `days` is a COUNT. A `dates` array would let a client render 250 rows and imply
    // 250 independent observations — the shape carries the statistics.
    expect(item.properties.days.type).toBe('integer')
    expect('dates' in item.properties).toBe(false)
  })
})

describe('calibration says what it is the calibration OF', () => {
  it('carries `basis: conditional` as a required field', () => {
    const cal = props.honesty.properties.calibration
    expect(cal.required).toContain('basis')
    expect(cal.properties.basis.enum).toEqual(['conditional'])
  })

  it('is optional, while sampleQuality is not', () => {
    // The curve is the backtest's; a stock with no stored run has none, and inventing
    // one would attach a measurement of the retired claim to the published number.
    expect(props.honesty.required).toEqual(['sampleQuality'])
  })

  it('sampleQuality names its n_eff unit', () => {
    expect(props.honesty.properties.sampleQuality.properties.unit.enum)
      .toEqual(['disjoint_window'])
  })
})

describe('`why` describes what matched, and claims no percentile it does not have', () => {
  it('carries `value` and `ranked`, not `percentile`', () => {
    const item = props.why.properties.features.items
    expect([...item.required].sort()).toEqual(['key', 'matchQuality', 'ranked', 'value'])
    // Only seven of the ten features are percentile ranks; `fMomentum` is RSI/100 and
    // `fPos52w` / `fBbPos` are positions in a range. A `percentile` field would label
    // those as a rank they are not.
    expect('percentile' in item.properties).toBe(false)
    expect('raw' in item.properties).toBe(false)
  })
})

describe('the request contract (API.md §4)', () => {
  it('allows exactly the documented horizons, targets and metrics', () => {
    expect([...HORIZONS_ALLOWED]).toEqual([7, 14, 30, 60])
    expect([...TARGETS_ALLOWED]).toEqual([0.05, 0.10, -0.05, -0.10])
    expect([...METRICS_ALLOWED]).toEqual(['touch', 'end_above'])
    expect(ANALYSIS_REQUEST_SCHEMA.querystring.properties.horizon.enum).toEqual([7, 14, 30, 60])
  })

  it('validates the ticker at the boundary, never interpolating it (API.md §7)', () => {
    expect(ANALYSIS_REQUEST_SCHEMA.params.properties.ticker.pattern).toBe('^[A-Z]{1,6}$')
  })

  it('rejects an unknown query parameter rather than ignoring it', () => {
    // An ignored parameter is a request the client thinks it made and did not.
    expect(ANALYSIS_REQUEST_SCHEMA.querystring.additionalProperties).toBe(false)
  })

  it('applies API.md §4 defaults in one place', () => {
    expect(analysisQueryOf({ ticker: 'NVDA' }, {}))
      .toEqual({ ticker: 'NVDA', horizon: 30, target: 0.05, metric: 'touch' })
  })

  it('passes an explicit cell through unchanged', () => {
    expect(analysisQueryOf({ ticker: 'AMD' }, { horizon: 60, target: -0.10, metric: 'end_above' }))
      .toEqual({ ticker: 'AMD', horizon: 60, target: -0.10, metric: 'end_above' })
  })
})

describe('the payload is dated (PRD.md §6 rule 4)', () => {
  it('requires `asOf` — the analysis renders, dated, even when data is behind', () => {
    expect(ANALYSIS_SCHEMA.required).toContain('asOf')
  })
})
