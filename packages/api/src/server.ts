import Fastify, { type FastifyInstance } from 'fastify'
import { checkHealth, healthStatusCode, type HealthDeps } from './health.js'

/**
 * The Fastify instance (API-001). `ARCHITECTURE.md §2`, `API.md`.
 *
 * BUILT FROM INJECTED DEPENDENCIES, NOT FROM A CONFIG OBJECT. `buildServer` is handed
 * the probes it needs and never opens a connection, reads the clock or touches
 * `process.env` itself. That is what lets `server.test.ts` exercise a database outage
 * and a stale dataset as ordinary tests rather than as things that have to be staged —
 * and a health endpoint whose failure paths are never tested is a health endpoint whose
 * failure paths are unknown. `main.ts` is the only place the real world is wired in.
 *
 * Routes are added by later tasks. `API-002` owns the envelope, the error shape and the
 * LRU; `API-007` owns the rate limit and the security headers. This task is the process
 * and `/api/health`, and nothing else — an empty server that starts is the thing every
 * later task builds on.
 */

export interface ServerOptions {
  readonly health: HealthDeps
  /** Passed through to Fastify's pino logger. `false` in tests. */
  readonly logger?: boolean | Record<string, unknown>
}

export function buildServer(options: ServerOptions): FastifyInstance {
  const app = Fastify({
    logger: options.logger ?? true,
    // A request id on every log line (`ARCHITECTURE.md §7`). Trusting an inbound header
    // would let a caller choose its own id and forge another request's; nginx is the only
    // hop in front of this and it does not set one.
    requestIdHeader: false,
    // The origin sits behind nginx and Cloudflare, so the socket address is always a
    // proxy. Without this every log line and every rate-limit bucket (`API-007`) would
    // key on 127.0.0.1 and treat the whole internet as one client.
    trustProxy: true,
  })

  app.get('/api/health', {
    schema: {
      response: {
        // Declared for both outcomes. Fastify serialises a response through the schema
        // for its status code, so a 503 with no schema would be returned unfiltered —
        // and the 503 body is the one carrying error strings.
        200: HEALTH_SCHEMA,
        503: HEALTH_SCHEMA,
      },
    },
  }, async (_request, reply) => {
    const health = await checkHealth(options.health)
    // `no-store` (`API.md §6`). A cached health response is a monitor watching the past.
    return reply
      .code(healthStatusCode(health))
      .header('cache-control', 'no-store')
      .send(health)
  })

  return app
}

/**
 * The response schema, shared by 200 and 503.
 *
 * `additionalProperties: false` is the point rather than tidiness: Fastify strips
 * anything not declared here, so a field added to `Health` later cannot reach the wire
 * without someone naming it — which is the check that keeps a connection string or a
 * token out of the one endpoint an unauthenticated monitor polls.
 */
const CHECK_STATUS = { type: 'string', enum: ['ok', 'warn', 'fail'] } as const

const HEALTH_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['status', 'version', 'uptimeSeconds', 'checks'],
  properties: {
    status: { type: 'string', enum: ['ok', 'degraded', 'unhealthy'] },
    version: { type: 'string' },
    uptimeSeconds: { type: 'number' },
    checks: {
      type: 'object',
      additionalProperties: false,
      required: ['database', 'dataFreshness', 'provider'],
      properties: {
        database: {
          type: 'object',
          additionalProperties: false,
          required: ['status', 'latencyMs'],
          properties: {
            status: CHECK_STATUS,
            latencyMs: { type: 'number' },
            error: { type: 'string' },
          },
        },
        dataFreshness: {
          type: 'object',
          additionalProperties: false,
          required: ['status', 'staleAfterCloses'],
          properties: {
            status: CHECK_STATUS,
            staleAfterCloses: { type: 'integer' },
            newestBar: { type: 'string' },
            asOf: { type: 'string' },
            weekdaysSince: { type: 'integer' },
            stale: { type: 'boolean' },
            error: { type: 'string' },
          },
        },
        provider: {
          type: 'object',
          additionalProperties: false,
          required: ['status', 'configured', 'tokenPresent', 'note'],
          properties: {
            status: CHECK_STATUS,
            configured: { type: 'string' },
            tokenPresent: { type: 'boolean' },
            note: { type: 'string' },
          },
        },
      },
    },
  },
} as const
