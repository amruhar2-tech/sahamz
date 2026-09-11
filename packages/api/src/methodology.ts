import {
  BACKTEST_START_BAR, BACKTEST_STEP_BARS, EDGE_CI_LEVEL, EDGE_CI_MIN_CLUSTERS,
  EDGE_CI_REPLICATES, END_ABOVE_CELLS, EVIDENCE_PUBLISH_MIN, EVIDENCE_STRONG_MIN,
  FEATURE_KEYS, FEATURE_VERSION, FEATURE_WEIGHTS_V1, HORIZONS, MODEL_VERSION,
  RANKED_FEATURES, SEARCH_K, SEARCH_MIN_BAR_INDEX, SEARCH_MIN_SIMILARITY, TOUCH_CELLS, Z_95,
} from '@sahamz/core'

/**
 * `GET /api/methodology` (API-006). `API.md §5`.
 *
 * **EVERY VALUE IS THE ENGINE'S OWN CONSTANT, IMPORTED, NEVER A COPY.** `API.md §5`: "If
 * someone changes `k` and forgets the docs, the page updates anyway." That only holds if
 * this file cannot hold a number of its own, so it holds none — `methodology.test.ts`
 * strips the comments and string literals from this source and fails on any digit left.
 *
 * **`nEffUnits` IS THE FIELD `/methodology` MOST NEEDS** (`ADR-020`). Since the pivot the
 * product publishes two quantities whose `n_eff` count different things: disjoint
 * outcome windows `⌊N/H⌋` for the base rate, and episodes for the conditional figure.
 * A reader who sees "213 independent windows" on one page and "28 episodes" on another
 * has to be able to find out why.
 *
 * `edgeInterval` states the block rule rather than a per-row block count, because
 * `backtest_metrics` stores the bounds only (`ADR-022`), and says the width is a lower
 * bound. `directionScore` is listed as retired so its absence is explained, not silent.
 */

export interface Methodology {
  readonly modelVersion: string
  readonly featureVersion: string
  readonly claim: { readonly basis: 'base_rate'; readonly decision: string }
  readonly nEffUnits: readonly {
    readonly basis: 'base_rate' | 'conditional'
    readonly unit: 'disjoint_window' | 'episode'
    readonly rule: 'floor_n_over_h' | 'gap_exceeds_h'
    readonly decision: string
  }[]
  readonly features: readonly { readonly key: string; readonly weight: number; readonly percentileRanked: boolean }[]
  readonly similarity: { readonly k: number; readonly minSimilarity: number; readonly minBarIndex: number }
  readonly horizons: readonly number[]
  readonly targets: { readonly touch: readonly number[]; readonly endAbove: readonly number[] }
  readonly interval: { readonly method: 'wilson'; readonly z: number; readonly on: 'n_eff' }
  readonly evidence: { readonly publishMin: number; readonly strongMin: number }
  readonly backtest: { readonly startBar: number; readonly stepBars: number }
  readonly edgeInterval: {
    readonly method: 'cluster_bootstrap_percentile'
    readonly replicates: number
    readonly level: number
    readonly minBlocks: number
    readonly blockLength: 'longest_horizon_in_partition'
    readonly blocksSharedAcrossTickers: boolean
    readonly uncertainty: 'lower_bound'
    readonly decision: string
  }
  readonly directionScore: { readonly status: 'retired'; readonly decision: string }
}

export function methodology(): Methodology {
  const ranked: readonly string[] = RANKED_FEATURES
  return {
    modelVersion: MODEL_VERSION,
    featureVersion: FEATURE_VERSION,
    claim: { basis: 'base_rate', decision: 'ADR-018' },
    nEffUnits: [
      { basis: 'base_rate', unit: 'disjoint_window', rule: 'floor_n_over_h', decision: 'ADR-020' },
      { basis: 'conditional', unit: 'episode', rule: 'gap_exceeds_h', decision: 'ADR-007' },
    ],
    features: FEATURE_KEYS.map((key) => ({
      key, weight: FEATURE_WEIGHTS_V1[key], percentileRanked: ranked.includes(key),
    })),
    similarity: { k: SEARCH_K, minSimilarity: SEARCH_MIN_SIMILARITY, minBarIndex: SEARCH_MIN_BAR_INDEX },
    horizons: [...HORIZONS],
    targets: {
      touch: TOUCH_CELLS.map((c) => c.target),
      endAbove: END_ABOVE_CELLS.map((c) => c.target),
    },
    interval: { method: 'wilson', z: Z_95, on: 'n_eff' },
    evidence: { publishMin: EVIDENCE_PUBLISH_MIN, strongMin: EVIDENCE_STRONG_MIN },
    backtest: { startBar: BACKTEST_START_BAR, stepBars: BACKTEST_STEP_BARS },
    edgeInterval: {
      method: 'cluster_bootstrap_percentile',
      replicates: EDGE_CI_REPLICATES,
      level: EDGE_CI_LEVEL,
      minBlocks: EDGE_CI_MIN_CLUSTERS,
      blockLength: 'longest_horizon_in_partition',
      blocksSharedAcrossTickers: true,
      uncertainty: 'lower_bound',
      decision: 'ADR-022',
    },
    directionScore: { status: 'retired', decision: 'ADR-019' },
  }
}

const obj = (required: readonly string[], properties: Record<string, unknown>) =>
  ({ type: 'object', additionalProperties: false, required, properties }) as const
const str = { type: 'string' } as const
const num = { type: 'number' } as const
const int = { type: 'integer' } as const
const oneOf = (values: readonly string[]) => ({ type: 'string', enum: values }) as const

export const METHODOLOGY_SCHEMA = obj(
  ['modelVersion', 'featureVersion', 'claim', 'nEffUnits', 'features', 'similarity', 'horizons',
    'targets', 'interval', 'evidence', 'backtest', 'edgeInterval', 'directionScore'],
  {
    modelVersion: str,
    featureVersion: str,
    claim: obj(['basis', 'decision'], { basis: oneOf(['base_rate']), decision: str }),
    nEffUnits: {
      type: 'array',
      items: obj(['basis', 'unit', 'rule', 'decision'], {
        basis: oneOf(['base_rate', 'conditional']),
        unit: oneOf(['disjoint_window', 'episode']),
        rule: oneOf(['floor_n_over_h', 'gap_exceeds_h']),
        decision: str,
      }),
    },
    features: {
      type: 'array',
      items: obj(['key', 'weight', 'percentileRanked'], { key: str, weight: num, percentileRanked: { type: 'boolean' } }),
    },
    similarity: obj(['k', 'minSimilarity', 'minBarIndex'], { k: int, minSimilarity: num, minBarIndex: int }),
    horizons: { type: 'array', items: int },
    targets: obj(['touch', 'endAbove'], {
      touch: { type: 'array', items: num }, endAbove: { type: 'array', items: num },
    }),
    interval: obj(['method', 'z', 'on'], { method: oneOf(['wilson']), z: num, on: oneOf(['n_eff']) }),
    evidence: obj(['publishMin', 'strongMin'], { publishMin: int, strongMin: int }),
    backtest: obj(['startBar', 'stepBars'], { startBar: int, stepBars: int }),
    edgeInterval: obj(
      ['method', 'replicates', 'level', 'minBlocks', 'blockLength', 'blocksSharedAcrossTickers',
        'uncertainty', 'decision'],
      {
        method: oneOf(['cluster_bootstrap_percentile']),
        replicates: int,
        level: num,
        minBlocks: int,
        blockLength: oneOf(['longest_horizon_in_partition']),
        blocksSharedAcrossTickers: { type: 'boolean' },
        uncertainty: oneOf(['lower_bound']),
        decision: str,
      }),
    directionScore: obj(['status', 'decision'], { status: oneOf(['retired']), decision: str }),
  })
