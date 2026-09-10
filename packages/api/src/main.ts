import pg from 'pg'
import { loadConfig, redact } from '@sahamz/config'
import { buildServer } from './server.js'

/**
 * The process (API-001). The ONLY place the real world is wired in: config from the
 * environment, a database pool, and the clock. Everything else takes them as arguments.
 *
 * `ARCHITECTURE.md §2`: one Fastify process, ~180 MB. No worker, no scheduler — the jobs
 * are CLI commands in the same image, run by systemd timers (`DEPLOY-005`).
 */

const config = loadConfig()

const pool = new pg.Pool({
  connectionString: config.DATABASE_URL,
  // The VPS is small (`ARCHITECTURE.md §5`) and the API is read-only against a database
  // that also serves the jobs. A large pool would win nothing and could starve them.
  max: 8,
  connectionTimeoutMillis: 5_000,
  // The SSH tunnel and the container network both drop idle sockets silently, which
  // surfaced in `BACK-*` as ECONNRESET mid-run. Keepalive turns a silent death into a
  // fast failure the health check can report.
  keepAlive: true,
})

const app = buildServer({
  logger: { level: config.LOG_LEVEL },
  health: {
    newestBar: async () => {
      const { rows } = await pool.query<{ date: string | null }>(
        `SELECT to_char(max(date), 'YYYY-MM-DD') AS date FROM price_bars`)
      return { date: rows[0]?.date ?? null }
    },
    // UTC, and `ARCHITECTURE.md §2` keeps every date in this project a `YYYY-MM-DD`
    // string in UTC. A local-time date would shift the freshness verdict by a day
    // depending on where the process runs.
    today: () => new Date().toISOString().slice(0, 10),
    uptimeSeconds: () => Math.round(process.uptime()),
    version: config.APP_VERSION,
    provider: {
      name: config.MARKET_DATA_PROVIDER,
      tokenPresent: Boolean(config.TIINGO_API_TOKEN),
    },
  },
})

app.log.info(redact(config), 'starting api')

// 0.0.0.0 inside the container; nginx on the host proxies to it (`ARCHITECTURE.md §4`,
// `DEPLOYMENT.md §4`). Postgres stays loopback-bound; this does not.
await app.listen({ port: config.API_PORT, host: '0.0.0.0' })

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    // In-flight requests finish first, then the pool closes. systemd sends SIGTERM on
    // every restart and deploy; dropping a response there would show up as a failed
    // health probe during a good deploy (`DEPLOY-006`).
    app.log.info({ signal }, 'shutting down')
    void app.close().then(() => pool.end()).then(() => process.exit(0))
  })
}
