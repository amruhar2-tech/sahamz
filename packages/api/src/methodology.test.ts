import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import {
  BACKTEST_START_BAR, BACKTEST_STEP_BARS, EDGE_CI_MIN_CLUSTERS, EDGE_CI_REPLICATES,
  EVIDENCE_PUBLISH_MIN, FEATURE_KEYS, FEATURE_WEIGHTS_V1, HORIZONS, MODEL_VERSION,
  RANKED_FEATURES, SEARCH_K, SEARCH_MIN_SIMILARITY, Z_95,
} from '@sahamz/core'
import { methodology, METHODOLOGY_SCHEMA } from './methodology.js'

/**
 * API-006, `/methodology`: **live engine params, not hardcoded copies, including the
 * `n_eff` unit per basis.** "Live" is tested two ways: every value is identical to the
 * engine's constant, and the source holds no number of its own to drift.
 */

describe('live parameters, not copies', () => {
  it('serves the engine\'s own constants', () => {
    const m = methodology()
    expect(m.modelVersion).toBe(MODEL_VERSION)
    expect(m.similarity.k).toBe(SEARCH_K)
    expect(m.similarity.minSimilarity).toBe(SEARCH_MIN_SIMILARITY)
    expect(m.horizons).toEqual([...HORIZONS])
    expect(m.interval.z).toBe(Z_95)
    expect(m.evidence.publishMin).toBe(EVIDENCE_PUBLISH_MIN)
    expect(m.backtest).toEqual({ startBar: BACKTEST_START_BAR, stepBars: BACKTEST_STEP_BARS })
    expect(m.edgeInterval.replicates).toBe(EDGE_CI_REPLICATES)
    expect(m.edgeInterval.minBlocks).toBe(EDGE_CI_MIN_CLUSTERS)
  })

  it('serves the shipped weights, all ten features, and which are percentile ranks', () => {
    const m = methodology()
    expect(m.features.map((f) => f.key)).toEqual([...FEATURE_KEYS])
    for (const f of m.features) expect(f.weight).toBe(FEATURE_WEIGHTS_V1[f.key as keyof typeof FEATURE_WEIGHTS_V1])
    expect(m.features.filter((f) => f.percentileRanked).map((f) => f.key)).toEqual([...RANKED_FEATURES])
  })

  it('holds no number of its own — strip comments and strings, and no numeric literal is left', () => {
    const source = readFileSync('packages/api/src/methodology.ts', 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n')
      .replace(/'[^'\n]*'/g, "''")
    // A digit NOT preceded by an identifier character starts a numeric literal. Digits
    // inside names — `Z_95`, `FEATURE_WEIGHTS_V1` — are imports of the engine's constants.
    expect(source).not.toMatch(/(?<![\w$])\d/)
  })
})

describe('the n_eff unit per basis (ADR-020)', () => {
  it('names both units, and the base rate\'s is the disjoint window', () => {
    const units = methodology().nEffUnits
    expect(units).toEqual([
      { basis: 'base_rate', unit: 'disjoint_window', rule: 'floor_n_over_h', decision: 'ADR-020' },
      { basis: 'conditional', unit: 'episode', rule: 'gap_exceeds_h', decision: 'ADR-007' },
    ])
  })

  it('says the claim is the base rate and the direction score is retired', () => {
    const m = methodology()
    expect(m.claim.basis).toBe('base_rate')
    expect(m.directionScore.status).toBe('retired')
  })

  it('says the edge interval is a lower bound (ADR-022)', () => {
    expect(methodology().edgeInterval.uncertainty).toBe('lower_bound')
  })
})

describe('the schema', () => {
  it('declares every field the payload carries, and nothing else', () => {
    expect(Object.keys(METHODOLOGY_SCHEMA.properties).sort()).toEqual(Object.keys(methodology()).sort())
    expect(METHODOLOGY_SCHEMA.additionalProperties).toBe(false)
  })
})
