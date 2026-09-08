#!/usr/bin/env node
/**
 * Records REAL Tiingo responses as test fixtures.
 *
 * docs/AI_DEVELOPMENT.md §4 rule 9 and TASKS.md FOUND-008 both require fixtures to be
 * real recorded data. A fixture with plausible-looking invented numbers is worse than no
 * fixture: it makes a broken pipeline pass its tests.
 *
 * Re-run with TIINGO_API_TOKEN set to refresh. Requires network; not run in CI.
 */
import { writeFileSync, readFileSync, existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const OUT = join(ROOT, 'packages/providers/src/fixtures')

let token = process.env.TIINGO_API_TOKEN
if (!token && existsSync(join(ROOT, '.env'))) {
  token = readFileSync(join(ROOT, '.env'), 'utf8').match(/TIINGO_API_TOKEN=(\S+)/)?.[1]
}
if (!token) { console.error('TIINGO_API_TOKEN not set'); process.exit(1) }

const SLICES = [
  { file: 'nvda-split-2024.json',  ticker: 'NVDA',  from: '2024-05-01', to: '2024-07-31',
    why: 'Golden fixture: 10:1 split on 2024-06-10. Raw discontinuity, split_adj continuity.' },
  { file: 'aapl-split-2014.json',  ticker: 'AAPL',  from: '2014-05-01', to: '2014-07-31',
    why: 'Golden fixture: splitFactor reported as 7.000007, NOT 7. Guards against rounding.' },
  { file: 'amzn-nodiv-2021.json',  ticker: 'AMZN',  from: '2021-01-01', to: '2026-09-04',
    why: 'AMZN has never paid a dividend and this range runs to the present INCLUDING the 2022-06-06 20:1 split. So derived saClose must equal providerAdjClose to 1e-8 -- two independent computations (ours from splitFactor, Tiingo CRSP) agreeing. The range must reach the present: an adjusted series depends on splits AFTER the bar, so a truncated range cannot match.' },
  { file: 'nvda-pipeline.json',    ticker: 'NVDA',  from: '2025-01-01', to: '2026-09-04',
    why: 'General pipeline fixture: recent, no corporate actions, enough bars for indicators.' },
]

for (const s of SLICES) {
  const url = `https://api.tiingo.com/tiingo/daily/${s.ticker}/prices?startDate=${s.from}&endDate=${s.to}&token=${token}`
  const rows = await (await fetch(url)).json()
  if (!Array.isArray(rows)) { console.error(`FAILED ${s.ticker}:`, rows); process.exit(1) }
  const bars = rows.map((r) => ({
    date: r.date.slice(0, 10),
    open: r.open, high: r.high, low: r.low, close: r.close, volume: r.volume,
    divCash: r.divCash, splitFactor: r.splitFactor,
    providerAdjClose: r.adjClose,
  }))
  writeFileSync(join(OUT, s.file), JSON.stringify({
    _provenance: {
      source: 'Tiingo /tiingo/daily/{ticker}/prices',
      ticker: s.ticker, from: s.from, to: s.to,
      recordedAt: new Date().toISOString(),
      why: s.why,
      note: 'REAL recorded data. Do not hand-edit. Regenerate with scripts/record-fixtures.mjs.',
    },
    bars,
  }, null, 2) + '\n')
  console.log(`${s.file.padEnd(24)} ${String(bars.length).padStart(4)} bars  ${bars[0].date} -> ${bars.at(-1).date}`)
}
