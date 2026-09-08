import pg from 'pg'
import { reconcile, selectSample } from '@sahamz/core'
import type { RawBar } from '@sahamz/core'
import { YahooReferenceSource } from '@sahamz/providers'

const ticker = process.argv[2] ?? 'MSFT'
const pool = new pg.Pool({ connectionString: process.env['DATABASE_URL']! })
const { rows: st } = await pool.query<{ id: number }>(`SELECT id FROM stocks WHERE ticker=$1`, [ticker])
const { rows } = await pool.query<RawBar & { volume: string }>(
  `SELECT to_char(date,'YYYY-MM-DD') AS date, sa_open::float8 AS open, sa_high::float8 AS high,
          sa_low::float8 AS low, sa_close::float8 AS close, sa_volume::bigint AS volume,
          div_cash::float8 AS "divCash", split_factor::float8 AS "splitFactor",
          ta_close::float8 AS "providerAdjClose"
     FROM price_bars WHERE stock_id=$1 ORDER BY date`, [st[0]!.id])
const ours: RawBar[] = rows.map((r) => ({ ...r, volume: Number(r.volume) }))
const sample = selectSample(ours.map((b) => b.date), new Date(Date.now() - 730 * 86400000).toISOString().slice(0, 10))
const theirs = await new YahooReferenceSource().getDailyBars({ ticker, exchange: 'US' }, sample[0]!, sample.at(-1)!)
const r = reconcile(ticker, ours, theirs, sample)

const closes = r.divergences.filter((d) => d.field === 'close')
console.log(`${ticker}: ${closes.length} close divergences of ${r.comparedDates} compared`)
console.log(`date range of divergences: ${closes[0]?.date} .. ${closes.at(-1)?.date}`)
const byDecade = new Map<string, number>()
for (const d of closes) {
  const k = d.date.slice(0, 3) + '0s'
  byDecade.set(k, (byDecade.get(k) ?? 0) + 1)
}
console.log('by decade:', [...byDecade].map(([k, v]) => `${k}=${v}`).join(' '))
console.log('\nsample of divergences:')
for (const d of closes.slice(0, 6)) {
  console.log(`  ${d.date}  ours=${d.ours.toFixed(6)}  yahoo=${d.theirs.toFixed(6)}  ratio=${(d.ours / d.theirs).toFixed(6)}`)
}
const ratios = closes.map((d) => d.ours / d.theirs)
console.log(`\nratio ours/theirs: min=${Math.min(...ratios).toFixed(6)} max=${Math.max(...ratios).toFixed(6)}`)
await pool.end()
