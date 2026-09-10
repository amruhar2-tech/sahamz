import type { FastifyInstance, FastifyRequest } from 'fastify'
import { cacheKey, etagFor, type CacheKey, type Lru } from './cache.js'
import { ERROR_SCHEMA, META_SCHEMA, type Envelope, type MetaSource } from './meta.js'

/**
 * Data-route registration (API-002).
 *
 * WHY ROUTES ARE NOT REGISTERED WITH `app.get` DIRECTLY. `API.md §1` requires `meta` on
 * every successful response. Left to each handler that is fourteen chances to forget, and
 * forgetting produces a response that looks completely normal — it is simply missing the
 * one field the freshness banner and the version footer are built on.
 *
 * So a handler here receives the request and returns **`data`**. It is given no `reply`
 * and cannot send anything. The envelope, the `meta`, the cache key, the `ETag`, the
 * `Cache-Control` and the 304 are this function's, once, for every route. Adding a route
 * that omits `meta` is not a thing a caller can express.
 *
 * THE CACHE KEY IS BUILT FROM THE SAME `meta` THE RESPONSE CARRIES (`ARCHITECTURE.md §4`).
 * `cacheKey` cannot be called without the versions, and they come from the resolved meta
 * rather than from a second lookup — so what was cached and what the client is told it
 * received cannot disagree, and a new ingest or a model bump invalidates everything
 * relevant with no explicit purge.
 */

export interface DataRouteOptions {
  readonly url: string
  /** `API.md §6`. `no-store` for anything whose freshness the UI reports on. */
  readonly cacheControl: string
  /** Request schema. Validation failures become `VALIDATION_ERROR` in `server.ts`. */
  readonly schema?: Record<string, unknown>
  /** The `data` schema. Wrapped in the envelope here; do not declare `meta` yourself. */
  readonly dataSchema: Record<string, unknown>
  /**
   * The cache-key parameters for this request — the ones that change the answer.
   *
   * Returned explicitly rather than taken from the whole query string, because an unknown
   * or irrelevant parameter must not fragment the cache, and a parameter that DOES change
   * the answer must never be left out of the key. Naming them is the only version of this
   * that can be reviewed.
   */
  readonly keyParams: (request: FastifyRequest) => Readonly<Record<string, unknown>>
  /** `false` for anything that must not be cached in process. */
  readonly cacheable?: boolean
}

export type DataHandler<T> = (request: FastifyRequest) => Promise<T> | T

export interface RouteDeps {
  readonly meta: MetaSource
  readonly cache: Lru<Envelope<unknown>>
}

export function dataRoute<T>(
  app: FastifyInstance,
  deps: RouteDeps,
  options: DataRouteOptions,
  handler: DataHandler<T>,
): void {
  const cacheable = options.cacheable ?? true

  app.get(options.url, {
    ...(options.schema ?? {}),
    schema: {
      ...((options.schema?.['schema'] as Record<string, unknown>) ?? {}),
      response: {
        200: {
          type: 'object',
          additionalProperties: false,
          required: ['data', 'meta'],
          properties: { data: options.dataSchema, meta: META_SCHEMA },
        },
        '4xx': ERROR_SCHEMA,
        '5xx': ERROR_SCHEMA,
      },
    },
  }, async (request, reply) => {
    // Resolved first: it names the dataset, so it decides which cache generation this
    // request belongs to. A failure here is DATA_UNAVAILABLE and never a stale answer.
    const meta = await deps.meta.resolve()
    const key: CacheKey = cacheKey(meta, options.url, options.keyParams(request))
    const etag = etagFor(key)

    reply.header('cache-control', options.cacheControl).header('etag', etag)

    // `ETag` is derived from the key, so it changes exactly when the answer could have
    // changed. A client holding the current one is holding the current answer.
    if (request.headers['if-none-match'] === etag) {
      return reply.code(304).send()
    }

    if (cacheable) {
      const hit = deps.cache.get(key)
      // The whole envelope is cached, `meta` included, so `computedAt` keeps saying when
      // the answer was computed rather than when it was last served.
      if (hit !== undefined) return reply.code(200).send(hit)
    }

    const envelope: Envelope<T> = { data: await handler(request), meta }
    if (cacheable) deps.cache.set(key, envelope as Envelope<unknown>)
    return reply.code(200).send(envelope)
  })
}
