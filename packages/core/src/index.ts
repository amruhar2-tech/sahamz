/**
 * Pure analytical core. See docs/ARCHITECTURE.md §2.
 *
 * NOTHING in this package may import `pg`, `node:fs`, `fetch`, or read the clock.
 * Enforced by scripts/check-purity.mjs (FOUND-005).
 *
 * Three properties follow, and the methodology depends on all of them:
 *   1. The math is unit-testable with no fixtures, database, or network.
 *   2. Reproducibility is structural — a function that cannot read the clock cannot
 *      accidentally depend on today's date, which is how look-ahead leaks get in.
 *   3. The backtest and the live path run identical code, not equivalent code.
 */
export * from './types.js'
export * from './validation.js'
export * from './adjust.js'
export * from './anomaly.js'
export * from './calendar.js'
export * from './reconcile.js'
export * from './indicators/index.js'
export * from './indicators/compute.js'
export * from './features.js'
export * from './similarity.js'
export * from './episodes.js'
export * from './levels.js'
export * from './wilson.js'
export * from './probability.js'
export * from './score.js'
export * from './edge.js'
export * from './baserate.js'
export * from './evaluation.js'
export * from './metrics.js'
export * from './benchmarks.js'
export * from './edgeinterval.js'
export * from './baserate-dependence.js'
export * from './weights.js'
export * from './neighbourhood.js'
export * from './evidence.js'
export * from './analysis.js'
export * from './walkforward.js'
export const CORE_VERSION = '0.0.0'
