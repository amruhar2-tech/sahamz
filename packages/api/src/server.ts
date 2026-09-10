import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify'
import { checkHealth, healthStatusCode, type HealthDeps } from './health.js'
import { ApiError } from './errors.js'
import { ERROR_SCHEMA } from './meta.js'
import { RateLimiter, rateLimited, SECURITY_HEADERS } from './limit.js'
import type { RouteDeps } from './routes.js'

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
 * Routes are added by later tasks. `API-007` owns the rate limit and the security
 * headers.
 *
 * SINCE `API-002` EVERY ERROR LEAVES THROUGH ONE HANDLER. `API.md §1` requires the
 * documented body — `{ error: { code, message, detail } }` — and always something
 * specific about the cause. Fastify's defaults are none of that: a schema violation
 * produces `{statusCode, error, message}` with a JSON-pointer message, an unhandled throw
 * produces a generic 500, and both would reach a client that has no branch for them. So
 * the handlers below translate, and `setNotFoundHandler` covers the route that does not
 * exist rather than leaving one shape unaccounted for.
 *
 * **An unexpected error becomes `DATA_UNAVAILABLE`, never a message.** An exception
 * thrown out of a query can carry a table name, a parameter or a fragment of SQL, and
 * this API is unauthenticated. The original is logged with the request id; the client is
 * told the truth at the resolution it is entitled to — the computation failed.
 */

export interface ServerOptions {
  readonly health: HealthDeps
  /** Passed through to Fastify's pino logger. `false` in tests. */
  readonly logger?: boolean | Record<string, unknown>
  /**
   * The `meta` source and the LRU every data route shares (`API-002`).
   *
   * Held by the server rather than by each route file so that `dataRoute` is the only
   * way to reach them — a route that wanted to answer without `meta`, or to cache under
   * a key of its own devising, would have to be handed them some other way, and there is
   * no other way.
   */
  readonly routeDeps?: RouteDeps
  /** Registers the data routes (`API-003`+), given the deps above. */
  readonly routes?: (app: FastifyInstance, deps: RouteDeps) => void
  /** Injected so a test can exercise the limit without sending sixty requests. */
  readonly rateLimiter?: RateLimiter
}

export function buildServer(options: ServerOptions): FastifyInstance {
  const settings: FastifyServerOptions = {
    logger: options.logger ?? true,
    // A request id on every log line (`ARCHITECTURE.md §7`). Trusting an inbound header
    // would let a caller choose its own id and forge another request's; nginx is the only
    // hop in front of this and it does not set one.
    requestIdHeader: false,
    // 🔴 EXACTLY ONE HOP, AND `true` HERE IS A RATE-LIMIT BYPASS (`API-007`).
    //
    // The origin sits behind nginx, so without any trust every log line and every
    // rate-limit bucket would key on 127.0.0.1 and treat the whole internet as one
    // client. But `true` trusts the entire chain and takes the LEFTMOST forwarded entry —
    // and `DEPLOYMENT.md §4` has nginx APPEND with `$proxy_add_x_forwarded_for`, so that
    // entry is whatever the client sent. A fresh value per request would buy unlimited
    // quota.
    //
    // Trusting PRIVATE PEERS ONLY. `proxy-addr` walks outward from the socket while the
    // address is trusted and returns the first one that is not, so:
    //
    //   behind nginx  socket 127.0.0.1 (trusted) → the rightmost forwarded entry, which
    //                 is the one nginx appended from `$remote_addr` and
    //                 `real_ip_header CF-Connecting-IP` rewrote to the true visitor.
    //                 A client cannot append to the right of its own header.
    //   direct hit    the peer is public, so NOTHING is trusted and the socket address is
    //                 used. A forged header on a directly-reachable origin buys nothing.
    //
    // The second line is why this is a list of private ranges rather than "trust one
    // hop": a hop count trusts whatever is closest, including a public peer.
    trustProxy: ['loopback', 'linklocal', 'uniquelocal'],
  }

  const app: FastifyInstance = Fastify(settings)

  const limiter = options.rateLimiter ?? new RateLimiter()

  app.addHook('onRequest', async (request, reply) => {
    for (const [header, value] of Object.entries(SECURITY_HEADERS)) reply.header(header, value)

    // `/api/health` is NOT rate limited. It is polled by the deploy gate (`DEPLOY-006`),
    // by systemd and by uptime monitoring, it touches one indexed query, and throttling
    // the endpoint whose job is reporting an incident would make an incident look like a
    // different one. `ARCHITECTURE.md §8` scopes the limit to `/api/*` as a class; this
    // is the one member of it that reports on the service rather than serving from it.
    if (request.url.startsWith('/api/health')) return

    const verdict = limiter.take(request.ip)
    reply
      .header('x-ratelimit-limit', String(verdict.limit))
      .header('x-ratelimit-remaining', String(verdict.remaining))
    if (!verdict.allowed) {
      const error = rateLimited(verdict)
      await reply
        .code(error.status)
        .header('retry-after', String(verdict.retryAfterSeconds))
        .header('cache-control', 'no-store')
        .send(error.body())
    }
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

  if (options.routes !== undefined) {
    if (options.routeDeps === undefined) {
      // Registering data routes without the shared `meta` source and cache would mean
      // each route inventing its own, which is how `meta` and the cache key stop
      // agreeing about which dataset a response describes (`API-002`).
      throw new Error('buildServer: `routes` requires `routeDeps` (API.md §1, ARCHITECTURE.md §4)')
    }
    options.routes(app, options.routeDeps)
  }

  // Request validation. Fastify reports the first violation with a JSON pointer; the
  // documented contract is a named field (`API.md §1`, VALIDATION_ERROR "with the
  // offending field named"), so the pointer is turned back into one.
  app.setErrorHandler((error: unknown, request, reply) => {
    if (error instanceof ApiError) {
      request.log.warn({ code: error.code, detail: error.detail }, error.message)
      return reply.code(error.status).header('cache-control', 'no-store').send(error.body())
    }

    const validation = validationIssues(error)
    if (validation !== undefined) {
      const first = validation[0]
      const field = fieldOf(first)
      const bad = new ApiError('VALIDATION_ERROR',
        `Parameter tidak valid: ${field}.`,
        { field, reason: first?.message ?? 'invalid' })
      return reply.code(bad.status).header('cache-control', 'no-store').send(bad.body())
    }

    // Unexpected. Logged in full with the request id; reported at the resolution the
    // client is entitled to. See the header — the message can carry SQL.
    request.log.error({ err: error }, 'unhandled error')
    const unavailable = new ApiError('DATA_UNAVAILABLE',
      'Data tidak tersedia: kesalahan internal.', { requestId: request.id })
    return reply.code(unavailable.status).header('cache-control', 'no-store').send(unavailable.body())
  })

  app.setNotFoundHandler((request, reply) => {
    const missing = new ApiError('NOT_FOUND', `Rute tidak dikenal: ${request.url}`)
    return reply.code(missing.status).header('cache-control', 'no-store').send(missing.body())
  })

  return app
}

type ValidationIssue = { instancePath?: string; message?: string; params?: Record<string, unknown> }

/** Fastify attaches `validation` to a schema failure. Narrowed rather than cast. */
function validationIssues(error: unknown): ValidationIssue[] | undefined {
  if (typeof error !== 'object' || error === null) return undefined
  const issues = (error as { validation?: unknown }).validation
  return Array.isArray(issues) ? issues as ValidationIssue[] : undefined
}

/** `instancePath` is a JSON pointer (`/ticker`); `params.missingProperty` names a gap. */
function fieldOf(issue: ValidationIssue | undefined): string {
  const missing = issue?.params?.['missingProperty']
  if (typeof missing === 'string') return missing
  const path = issue?.instancePath ?? ''
  return path.startsWith('/') ? path.slice(1).replace(/\//g, '.') : path || '(unknown)'
}

/** Re-exported so a route file declaring its own error responses uses the same shape. */
export { ERROR_SCHEMA }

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
