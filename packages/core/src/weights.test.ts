import { describe, expect, it } from 'vitest'
import {
  assertUsableWeights, FEATURE_GROUPS, WEIGHT_CANDIDATES,
} from './weights.js'
import { FEATURE_KEYS } from './features.js'
import { FEATURE_WEIGHTS_V1, featureDistance, type FeatureVector } from './similarity.js'

/**
 * BACK-007. The candidate set is a hypothesis fixed in source before any result was seen,
 * and these tests pin the properties that make it one — chiefly that it is enumerable,
 * that `v1` is in it unmodified, and that no candidate is degenerate.
 */

describe('the candidate set is small, enumerated and pre-registered', () => {
  it('is v1, ten leave-one-outs and five group emphases — sixteen in total', () => {
    expect(WEIGHT_CANDIDATES).toHaveLength(1 + FEATURE_KEYS.length + Object.keys(FEATURE_GROUPS).length)
    expect(WEIGHT_CANDIDATES).toHaveLength(16)
  })

  it('has unique names, so results cannot be attributed to the wrong vector', () => {
    expect(new Set(WEIGHT_CANDIDATES.map((c) => c.name)).size).toBe(WEIGHT_CANDIDATES.length)
  })

  it('includes features-v1 BY IDENTITY, not by a re-derivation of it', () => {
    // The comparison must be against the shipped model. A second "all ones" object would
    // be equal today and is one edit away from not being.
    const v1 = WEIGHT_CANDIDATES.find((c) => c.name === 'v1-equal')!
    expect(v1.weights).toBe(FEATURE_WEIGHTS_V1)
  })

  it('gives every candidate a rationale — the set reads as a hypothesis', () => {
    for (const candidate of WEIGHT_CANDIDATES) {
      expect(candidate.rationale.length).toBeGreaterThan(20)
    }
  })

  it('covers every feature exactly once in the leave-one-out family', () => {
    const dropped = WEIGHT_CANDIDATES
      .filter((c) => c.name.startsWith('drop-'))
      .map((c) => FEATURE_KEYS.filter((k) => c.weights[k] === 0))
    expect(dropped.map((d) => d.length)).toEqual(FEATURE_KEYS.map(() => 1))
    expect(dropped.flat().sort()).toEqual([...FEATURE_KEYS].sort())
  })

  it('groups the ten features into five disjoint, complete groups', () => {
    const all = Object.values(FEATURE_GROUPS).flat()
    expect(all).toHaveLength(FEATURE_KEYS.length)
    expect(new Set(all).size).toBe(FEATURE_KEYS.length)
    expect([...all].sort()).toEqual([...FEATURE_KEYS].sort())
  })

  it('doubles exactly its own group and leaves the rest at 1', () => {
    for (const [group, keys] of Object.entries(FEATURE_GROUPS)) {
      const candidate = WEIGHT_CANDIDATES.find((c) => c.name === `double-${group}`)!
      for (const key of FEATURE_KEYS) {
        expect(candidate.weights[key], `${group}/${key}`).toBe(keys.includes(key) ? 2 : 1)
      }
    }
  })

  it('is frozen, so a candidate cannot be edited once a result is known', () => {
    expect(Object.isFrozen(WEIGHT_CANDIDATES)).toBe(true)
    for (const candidate of WEIGHT_CANDIDATES) expect(Object.isFrozen(candidate.weights)).toBe(true)
  })
})

describe('every candidate is a usable search', () => {
  it('accepts all sixteen', () => {
    for (const candidate of WEIGHT_CANDIDATES) {
      expect(() => assertUsableWeights(candidate.weights, candidate.name)).not.toThrow()
    }
  })

  it('refuses all-zero weights, which is a search that has stopped searching', () => {
    const zero = Object.fromEntries(FEATURE_KEYS.map((k) => [k, 0])) as Record<string, number>
    expect(() => assertUsableWeights(zero as never, 'zero')).toThrow(/not a search/)
  })

  it('refuses a negative or non-finite weight', () => {
    const bad = (value: number) =>
      ({ ...FEATURE_WEIGHTS_V1, fMomentum: value }) as never
    expect(() => assertUsableWeights(bad(-1), 'negative')).toThrow(/finite and non-negative/)
    expect(() => assertUsableWeights(bad(Number.NaN), 'nan')).toThrow(/finite and non-negative/)
    expect(() => assertUsableWeights(bad(Infinity), 'inf')).toThrow(/finite and non-negative/)
  })

  it('actually changes the distance metric — the candidates are not cosmetic', () => {
    const a = Object.fromEntries(FEATURE_KEYS.map((k) => [k, 0.5])) as FeatureVector
    const b = { ...a, fMomentum: 0.9, fVolatility: 0.1 } as FeatureVector
    const base = featureDistance(a, b, FEATURE_WEIGHTS_V1)
    const dropMomentum = WEIGHT_CANDIDATES.find((c) => c.name === 'drop-fMomentum')!
    const doubleRegime = WEIGHT_CANDIDATES.find((c) => c.name === 'double-regime')!
    expect(featureDistance(a, b, dropMomentum.weights)).toBeLessThan(base)
    expect(featureDistance(a, b, doubleRegime.weights)).toBeGreaterThan(base)
  })

  it('leaves featureDistance unchanged for v1 — the baseline really is the shipped one', () => {
    const a = Object.fromEntries(FEATURE_KEYS.map((k, i) => [k, i / 10])) as FeatureVector
    const b = Object.fromEntries(FEATURE_KEYS.map((k, i) => [k, 1 - i / 10])) as FeatureVector
    const v1 = WEIGHT_CANDIDATES.find((c) => c.name === 'v1-equal')!
    expect(featureDistance(a, b, v1.weights)).toBe(featureDistance(a, b))
  })
})
