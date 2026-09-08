import pg from 'pg'
import { PgIngestRepository } from '@sahamz/db'
import { MockProvider, TiingoProvider, type MarketDataProvider } from '@sahamz/providers'
import { rederiveStored, runIngestion, type IngestMode } from './ingest.js'
import { MVP_UNIVERSE } from './universe.js'

/** CLI for the data pipeline. Commands: seed | ingest. */

function requireEnv(name: string): string {
  const value = process.env[name]
  if (!value) { console.error(`${name} is not set`); process.exit(1) }
  return value
}

function makeProvider(): MarketDataProvider {
  const kind = process.env['MARKET_DATA_PROVIDER'] ?? 'mock'
  if (kind === 'mock') return new MockProvider()
  if (kind === 'tiingo') return new TiingoProvider({ token: requireEnv('TIINGO_API_TOKEN') })
  console.error(`unknown MARKET_DATA_PROVIDER: ${kind}`)
  process.exit(1)
}

async function seed(pool: pg.Pool): Promise<void> {
  for (const s of MVP_UNIVERSE) {
    await pool.query(
      `INSERT INTO stocks (ticker, exchange, mic, name, currency, timezone, sector, active, status)
       VALUES ($1,'US','XNAS',$2,'USD','America/New_York',$3,TRUE,'PENDING')
       ON CONFLICT (ticker, exchange) DO UPDATE SET name = EXCLUDED.name, sector = EXCLUDED.sector`,
      [s.ticker, s.name, s.sector],
    )
  }
  const { rows } = await pool.query('SELECT count(*)::int AS n FROM stocks')
  console.log(`✔ seeded universe — ${(rows[0] as { n: number }).n} stocks`)
}

async function main(): Promise<void> {
  const [command, ...args] = process.argv.slice(2)
  const pool = new pg.Pool({ connectionString: requireEnv('DATABASE_URL'), max: 4 })

  try {
    if (command === 'seed') { await seed(pool); return }

    if (command === 'ingest') {
      const mode: IngestMode = args.includes('--daily') ? 'daily' : 'full'
      const tickerArg = args.find((a) => a.startsWith('--tickers='))
      const tickers = tickerArg?.slice('--tickers='.length).split(',')
      const provider = makeProvider()
      // Injected rather than read inside the pipeline so runs stay reproducible.
      const today = new Date().toISOString().slice(0, 10)

      console.log(`ingest: provider=${provider.id} mode=${mode} today=${today}`)
      const started = Date.now()
      const result = await runIngestion(provider, new PgIngestRepository(pool), {
        mode, today, log: (m) => { console.log(m) },
        ...(tickers ? { tickers } : {}),
      })

      console.log('')
      console.log('ticker    status    fetched  ins    upd    unchanged  quar  anom  rederived')
      for (const r of result.results) {
        console.log(
          `${r.ticker.padEnd(9)} ${r.status.padEnd(9)} ${String(r.barsFetched).padStart(7)}` +
          ` ${String(r.inserted).padStart(6)} ${String(r.updated).padStart(6)}` +
          ` ${String(r.unchanged).padStart(10)} ${String(r.quarantined).padStart(5)}` +
          ` ${String(r.anomalies).padStart(5)}  ${r.rederived ? 'YES' : '-'}` +
          (r.reason ? `   ${r.reason}` : ''),
        )
      }
      const failed = result.results.filter((r) => r.status === 'failed')
      console.log(`\nrun ${result.runId} · ${result.datasetVersion} · ${((Date.now() - started) / 1000).toFixed(1)}s`)
      console.log(`${result.counts.stocksProcessed} ok, ${failed.length} failed, ` +
        `${result.counts.barsInserted} inserted, ${result.counts.barsUpdated} updated, ` +
        `${result.counts.rowsQuarantined} quarantined`)
      if (failed.length > 0) process.exitCode = 1
      return
    }

    if (command === 'rederive') {
      const tickerArg = args.find((a) => a.startsWith('--tickers='))
      const tickers = tickerArg?.slice('--tickers='.length).split(',')
      const repo = new PgIngestRepository(pool)
      const run = await repo.startRun('rederive', 'full', `rederive-${new Date().toISOString().slice(0, 10)}`)
      console.log('re-deriving from stored raw bars (no provider calls)')
      const results = await rederiveStored(repo, run.id, 'rederive', {
        log: (m) => { console.log(m) }, ...(tickers ? { tickers } : {}),
      })
      const updated = results.reduce((n, r) => n + r.updated, 0)
      const unchanged = results.reduce((n, r) => n + r.unchanged, 0)
      await repo.finishRun(run.id, 'COMPLETED',
        { stocksProcessed: results.length, barsInserted: 0, barsUpdated: updated, rowsQuarantined: 0 })
      console.log(`\n${results.length} stocks · ${updated} updated · ${unchanged} unchanged`)
      return
    }

    console.error('usage: cli.ts seed | ingest [--daily] [--tickers=A,B] | rederive [--tickers=A,B]')
    process.exitCode = 1
  } finally {
    await pool.end()
  }
}

await main()
