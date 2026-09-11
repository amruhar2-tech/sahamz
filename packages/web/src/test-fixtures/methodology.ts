import type { MethodologyData } from '../pages/Methodology.js'

/**
 * `GET /api/methodology` as production served it on 2026-09-11 (`model-v1` /
 * `features-v1`). Captured from the running API, not written by hand. Every value is an
 * engine constant the API imports from `@sahamz/core`; regenerate this if one changes.
 */
export const METHODOLOGY: MethodologyData = {
  "modelVersion": "model-v1",
  "featureVersion": "features-v1",
  "claim": {
    "basis": "base_rate",
    "decision": "ADR-018"
  },
  "nEffUnits": [
    {
      "basis": "base_rate",
      "unit": "disjoint_window",
      "rule": "floor_n_over_h",
      "decision": "ADR-020"
    },
    {
      "basis": "conditional",
      "unit": "episode",
      "rule": "gap_exceeds_h",
      "decision": "ADR-007"
    }
  ],
  "features": [
    {
      "key": "fMomentum",
      "weight": 1,
      "percentileRanked": false
    },
    {
      "key": "fTrendMid",
      "weight": 1,
      "percentileRanked": true
    },
    {
      "key": "fTrendLong",
      "weight": 1,
      "percentileRanked": true
    },
    {
      "key": "fTrendStruct",
      "weight": 1,
      "percentileRanked": true
    },
    {
      "key": "fRetShort",
      "weight": 1,
      "percentileRanked": true
    },
    {
      "key": "fRetMid",
      "weight": 1,
      "percentileRanked": true
    },
    {
      "key": "fVolume",
      "weight": 1,
      "percentileRanked": true
    },
    {
      "key": "fVolatility",
      "weight": 1,
      "percentileRanked": true
    },
    {
      "key": "fPos52w",
      "weight": 1,
      "percentileRanked": false
    },
    {
      "key": "fBbPos",
      "weight": 1,
      "percentileRanked": false
    }
  ],
  "similarity": {
    "k": 250,
    "minSimilarity": 0.8,
    "minBarIndex": 500
  },
  "horizons": [
    7,
    14,
    30,
    60
  ],
  "targets": {
    "touch": [
      0.05,
      0.1,
      -0.05,
      -0.1
    ],
    "endAbove": [
      0,
      0.05,
      0.1,
      -0.05,
      -0.1
    ]
  },
  "interval": {
    "method": "wilson",
    "z": 1.96,
    "on": "n_eff"
  },
  "evidence": {
    "publishMin": 10,
    "strongMin": 30
  },
  "backtest": {
    "startBar": 1000,
    "stepBars": 5
  },
  "edgeInterval": {
    "method": "cluster_bootstrap_percentile",
    "replicates": 10000,
    "level": 0.95,
    "minBlocks": 10,
    "blockLength": "longest_horizon_in_partition",
    "blocksSharedAcrossTickers": true,
    "uncertainty": "lower_bound",
    "decision": "ADR-022"
  },
  "directionScore": {
    "status": "retired",
    "decision": "ADR-019"
  }
}
