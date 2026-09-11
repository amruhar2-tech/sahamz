import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import pg from 'pg'
import { PgIngestRepository } from '@sahamz/db'
import { MockProvider, TiingoProvider, YahooReferenceSource, type MarketDataProvider } from '@sahamz/providers'
import { assessCoverage, formatCoverage } from './coverage.js'
import { runCompute } from './compute.js'
import { formatAnalogues, formatSurface, searchAnalogues, searchAnalogueSurface } from './analogues.js'
import { computeLevels, formatLevels, storeLevels } from './levels-job.js'
import { formatBacktest, runBacktest, POINT_IN_TIME_BASE_RATES } from './backtest.js'
import { formatEvaluation, runEvaluation, type EvaluateMode } from './evaluate.js'
import { formatMetrics, runMetrics } from './metrics-job.js'
import { formatWeights, validateWeights } from './weights.js'
import { formatNeighbourhood, validateNeighbourhood } from './neighbourhood.js'
import { checkBaseRateDependence, formatBaseRateDependence } from './baserate-dependence.js'
import { formatReconciliation, runReconciliation } from './reconcile.js'
import { rederiveStored, runIngestion, type IngestMode } from './ingest.js'
import { MVP_UNIVERSE } from './universe.js'
import { assertFreshBuild } from './build-guard.js'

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
  // FOUND-009. Before anything touches the database: these jobs import @sahamz/* from
  // dist/, so an unbuilt edit to packages/core would compute with the old code and
  // write the result to production. Checked here rather than in an npm `pre` script,
  // because a direct `npx tsx .../cli.ts` walks past those.
  try {
    assertFreshBuild(resolve(dirname(fileURLToPath(import.meta.url)), '../../'))
  } catch (error) {
    // The message is the whole point of this failure; a stack trace pointing at the
    // guard tells the reader nothing about what they need to do.
    console.error((error as Error).message)
    process.exit(1)
  }

  const [command, ...args] = process.argv.slice(2)
  // `keepAlive` is load-bearing, not a default worth copying blindly. The analytical jobs
  // hold a connection open while computing in JS for minutes at a time — one query, then
  // a long silence — and an idle socket through the SSH tunnel gets reaped. Without TCP
  // keepalive that surfaces as "Connection terminated unexpectedly" tens of minutes into
  // a run, losing all of it. It killed BACK-009's first pass at 46 of 48 ticker-horizons.
  const pool = new pg.Pool({
    connectionString: requireEnv('DATABASE_URL'), max: 4,
    keepAlive: true, keepAliveInitialDelayMillis: 10_000,
  })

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

    if (command === 'coverage') {
      const { rows } = await pool.query<{ ticker: string; dates: string[] }>(
        `SELECT s.ticker, array_agg(to_char(b.date,'YYYY-MM-DD') ORDER BY b.date) AS dates
           FROM stocks s JOIN price_bars b ON b.stock_id = s.id
          GROUP BY s.ticker ORDER BY s.ticker`,
      )
      const report = assessCoverage(rows.map((r) => ({ ticker: r.ticker, dates: r.dates })))
      console.log(formatCoverage(report))

      // Persist the verdict: analysis filters on status='OK', so a ticker with holes
      // stops being analysed automatically.
      for (const c of report.coverage) {
        await pool.query(`UPDATE stocks SET status = $2, updated_at = now() WHERE ticker = $1`,
          [c.ticker, c.status])
      }
      const incomplete = report.coverage.filter((c) => c.status === 'INCOMPLETE')
      console.log(`\n${report.coverage.length - incomplete.length} OK, ${incomplete.length} INCOMPLETE`)
      if (incomplete.length > 0) process.exitCode = 1
      return
    }

    if (command === 'reconcile') {
      const tickerArg = args.find((a) => a.startsWith('--tickers='))
      const tickers = tickerArg?.slice('--tickers='.length).split(',')
      // 24 months of daily comparison plus a seeded sample of older history.
      const recentFrom = new Date(Date.now() - 730 * 86_400_000).toISOString().slice(0, 10)
      console.log(`reconcile against yahoo · daily from ${recentFrom} + 200 seeded older dates\n`)
      const results = await runReconciliation(pool, new YahooReferenceSource(), {
        recentFrom, log: (m) => { console.log(m) }, ...(tickers ? { tickers } : {}),
      })
      console.log(formatReconciliation(results))
      const failed = results.filter((r) => r.status === 'FAILED')
      const skipped = results.filter((r) => r.status === 'SKIPPED')
      console.log(`\n${results.length - failed.length - skipped.length} passed, ${failed.length} failed, ${skipped.length} skipped`)
      if (failed.length > 0) process.exitCode = 1
      return
    }

    if (command === 'compute') {
      const tickerArg = args.find((a) => a.startsWith('--tickers='))
      const tickers = tickerArg?.slice('--tickers='.length).split(',')
      console.log('computing indicators, forward outcomes and features\n')
      const started = Date.now()
      const results = await runCompute(pool, { log: (m) => { console.log(m) }, ...(tickers ? { tickers } : {}) })
      const ind = results.reduce((n, r) => n + r.indicatorRows, 0)
      const out = results.reduce((n, r) => n + r.outcomeRows, 0)
      const feat = results.reduce((n, r) => n + r.featureRows, 0)
      console.log(`\n${results.length} stocks · ${ind} indicator rows · ${out} outcome rows · ${feat} feature rows · ${((Date.now() - started) / 1000).toFixed(1)}s`)
      await pool.query('REFRESH MATERIALIZED VIEW CONCURRENTLY base_rates')
      console.log('base_rates refreshed')
      return
    }

    if (command === 'analogues') {
      const get = (name: string) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3)
      const ticker = get('ticker'), date = get('date')
      const horizonArg = get('horizon')
      if (!ticker || !date) {
        console.error('usage: analogues --ticker=NVDA --date=2026-09-04 [--horizon=30]')
        process.exitCode = 1
        return
      }
      // Not "no matches" — the date itself is not analysable. Different failure,
      // different message (docs/PRD.md §7: never render a blank where a reason exists).
      const unanalysable = `${ticker} ${date}: no feature vector — not an eligible date, or unknown ticker`

      // No --horizon means the whole surface: four horizons, four searches, four
      // candidate pools (PROB-001). One horizon is still available, because a single
      // cell is what you want when you are checking one number by hand.
      if (horizonArg === undefined) {
        const surface = await searchAnalogueSurface(pool, { ticker, queryDate: date })
        if (!surface) { console.error(unanalysable); process.exitCode = 1; return }
        console.log(formatSurface(surface))
        return
      }

      const lookup = await searchAnalogues(pool, { ticker, queryDate: date, horizon: Number(horizonArg) })
      if (!lookup) { console.error(unanalysable); process.exitCode = 1; return }
      console.log(formatAnalogues(lookup))
      return
    }

    if (command === 'backtest') {
      const get = (name: string) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3)
      const tickers = get('tickers')?.split(',')
      const horizons = get('horizons')?.split(',').map(Number)
      const maxDates = get('max-dates')
      const startBar = get('start-bar')
      const step = get('step')

      // `--store` appends to `predictions`, which is append-only: the application role
      // has no UPDATE and no DELETE, and the unique key does not include the run, so a
      // second store run at the same model and feature version fails rather than
      // overwriting. It is not undoable, so it is not the default.
      const mode = args.includes('--store') ? 'store'
        : args.includes('--rehearse') ? 'rehearse'
        : args.includes('--dry-run') ? 'dry-run'
        : null
      if (mode === null) {
        console.error('backtest: pass one of\n' +
          '  --dry-run   computes and reports; touches no write path\n' +
          '  --rehearse  runs the real insert and rolls it back; nothing survives\n' +
          '  --store     the same, committed. predictions is append-only: not undoable')
        process.exitCode = 1
        return
      }

      console.log({
        'store': 'walk-forward run — APPENDS to predictions (append-only, not undoable)\n',
        'rehearse': 'walk-forward rehearsal — real inserts, every transaction rolled back\n',
        'dry-run': 'walk-forward dry run — computes and reports, writes nothing\n',
      }[mode])
      const started = Date.now()
      const summary = await runBacktest(pool, {
        mode,
        // BACK-004. The eligible pool at each prediction date, unconditioned — never the
        // `base_rates` view, which spans all history (DATA_MODEL.md §8).
        baseRates: POINT_IN_TIME_BASE_RATES,
        log: (m) => { console.log(m) },
        ...(tickers ? { tickers } : {}),
        ...(horizons ? { horizons } : {}),
        ...(maxDates ? { maxDatesPerTicker: Number(maxDates) } : {}),
        ...(startBar ? { startBar: Number(startBar) } : {}),
        ...(step ? { step: Number(step) } : {}),
      })
      console.log('')
      console.log(formatBacktest(summary))
      console.log(`  ${((Date.now() - started) / 1000).toFixed(1)}s`)
      return
    }

    if (command === 'evaluate') {
      const get = (name: string) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3)
      const mode: EvaluateMode | null = args.includes('--store') ? 'store'
        : args.includes('--rehearse') ? 'rehearse'
        : args.includes('--dry-run') ? 'dry-run'
        : null
      if (mode === null) {
        console.error('evaluate: pass one of\n' +
          '  --dry-run   scores and reports; writes nothing\n' +
          '  --rehearse  runs the real insert and rolls it back\n' +
          '  --store     the same, committed. prediction_outcomes is append-only')
        process.exitCode = 1
        return
      }
      const runId = get('run')
      console.log(`scoring stored predictions whose horizon has closed — ${mode}\n`)
      const summary = await runEvaluation(pool, {
        mode, log: (m) => { console.log(m) }, ...(runId ? { runId: Number(runId) } : {}),
      })
      console.log('')
      console.log(formatEvaluation(summary))
      return
    }

    if (command === 'metrics') {
      const get = (name: string) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3)
      const runArg = get('run')
      const store = args.includes('--store')
      if (!store && !args.includes('--dry-run')) {
        // No --rehearse here, unlike backtest and evaluate: backtest_metrics is DERIVED
        // and recomputable from predictions + prediction_outcomes, so a wrong row is a
        // stale row rather than lost evidence (DATA_MODEL.md §5 vs §6).
        console.error('metrics: pass --dry-run or --store. backtest_metrics is derived and ' +
          'recomputable, so storing replaces this run\'s overall rows rather than appending.')
        process.exitCode = 1
        return
      }
      const runId = runArg !== undefined ? Number(runArg) : (await pool.query<{ id: number }>(
        `SELECT id FROM backtest_runs WHERE status='COMPLETED' ORDER BY id DESC LIMIT 1`)).rows[0]?.id
      if (runId === undefined) {
        console.error('metrics: no COMPLETED backtest run to score. Run `npm run backtest -- --store`.')
        process.exitCode = 1
        return
      }
      const summary = await runMetrics(pool, {
        runId, mode: store ? 'store' : 'dry-run', log: (m) => { console.log(m) },
      })
      console.log('')
      console.log(formatMetrics(summary))
      return
    }

    if (command === 'weights') {
      const get = (name: string) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3)
      const tickers = get('tickers')?.split(',')
      const horizons = get('horizons')?.split(',').map(Number)
      const splitDate = get('split')
      // Read-only by construction: BACK-007 writes nothing and never edits features-v1.
      console.log('weight validation — out-of-sample, read-only, writes nothing\n')
      const summary = await validateWeights(pool, {
        log: (m) => { console.log(m) },
        ...(tickers ? { tickers } : {}),
        ...(horizons ? { horizons } : {}),
        ...(splitDate ? { splitDate } : {}),
      })
      console.log('')
      console.log(formatWeights(summary))
      return
    }

    if (command === 'neighbourhood') {
      const get = (name: string) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3)
      const tickers = get('tickers')?.split(',')
      const horizons = get('horizons')?.split(',').map(Number)
      // BACK-009 is pre-registered: the grid is in packages/core/src/neighbourhood.ts and
      // the decision rule is `decideNeighbourhood`, both committed before the first run.
      // Read-only, like BACK-007.
      console.log('neighbourhood validation — pre-registered, out-of-sample, writes nothing\n')
      const summary = await validateNeighbourhood(pool, {
        log: (m) => { console.log(m) },
        ...(tickers ? { tickers } : {}),
        ...(horizons ? { horizons } : {}),
      })
      console.log('')
      console.log(formatNeighbourhood(summary))
      return
    }

    if (command === 'base-rate-dependence') {
      // BACK-011 is pre-registered: the measurement and rules R1–R5 are in
      // packages/core/src/baserate-dependence.ts, committed before the first run. Read-only:
      // it writes nothing and changes no published number (R1).
      console.log('base-rate dependence — pre-registered, read-only, writes nothing\n')
      const summary = await checkBaseRateDependence(pool, { log: (m) => { console.log(m) } })
      console.log('')
      console.log(formatBaseRateDependence(summary))
      return
    }

    if (command === 'levels') {
      const tickerArg = args.find((a) => a.startsWith('--tickers='))
      const tickers = tickerArg?.slice('--tickers='.length).split(',')
        ?? (await pool.query<{ ticker: string }>(
          `SELECT ticker FROM stocks WHERE active AND status='OK' ORDER BY ticker`)).rows.map((r) => r.ticker)
      // `--store` follows the convention every other write job uses: printing is the
      // default and writing is opt-in, so a run that was meant to be a look never
      // changes production (`DATA-011`).
      const store = args.includes('--store')
      let written = 0
      for (const ticker of tickers) {
        const report = await computeLevels(pool, ticker)
        if (!report) { console.error(`${ticker}: unknown or not OK`); process.exitCode = 1; continue }
        console.log(formatLevels(report))
        if (store) {
          const result = await storeLevels(pool, report)
          written += result.written
          console.log(`  stored ${result.written} level(s) as of ${result.asOf}`)
        }
        console.log('')
      }
      if (store) console.log(`levels: ${written} row(s) written`)
      return
    }

    console.error('usage: cli.ts seed | ingest [--daily] [--tickers=A,B] | rederive [--tickers=A,B] | coverage | reconcile | compute | analogues --ticker=T --date=YYYY-MM-DD [--horizon=7|14|30|60] | levels [--tickers=A,B] [--store] | evaluate --dry-run|--rehearse|--store [--run=N] | metrics --dry-run|--store [--run=N] | weights [--tickers=A,B] [--horizons=30] [--split=YYYY-MM-DD] | neighbourhood [--tickers=A,B] [--horizons=30] | base-rate-dependence | backtest --dry-run|--rehearse|--store [--tickers=A,B] [--horizons=7,30] [--max-dates=N] [--start-bar=N] [--step=N]')
    process.exitCode = 1
  } finally {
    await pool.end()
  }
}

await main()
