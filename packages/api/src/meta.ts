import { freshness, MODEL_VERSION } from '@sahamz/core'
import { dataUnavailable } from './errors.js'
import type { CacheVersions } from './cache.js'

/**
 * The universal envelope (API-002). `API.md §1`.
 *
 *     { "data": { … }, "meta": { datasetVersion, modelVersion, featureVersion,
 *                                computedAt, dataAsOf, stale } }
 *
 * `meta` is present on **every** successful response, including lists, so "a client can
 * always answer 'how old is this and which model made it' without a second request —
 * which is what makes the freshness banner and the version footer possible".
 *
 * IT IS NOT OPTIONAL AND NOT ADDED BY THE HANDLER. `dataRoute` in `routes.ts` builds the
 * envelope itself and hands the handler no way to send a response; a handler returns
 * `data` and nothing else. "Every response carries meta" is then a property of the
 * registration helper rather than a thing fourteen route files each have to remember.
 *
 * `computedAt` IS THE COMPUTATION TIME, NOT THE RESPONSE TIME, and a cache hit returns
 * the original. That is the honest reading: the client asked how old this answer is, and
 * a warm response that stamped itself with `now` would claim to be freshly computed
 * every time it was served from memory.
 */

export interface Meta extends CacheVersions {
  /** When this answer was computed. Preserved across cache hits — see the header. */
  readonly computedAt: string
  /** The newest bar the answer could have used, `YYYY-MM-DD`. */
  readonly dataAsOf: string
  /** `PRD.md §6` rule 4. The banner is the client's job; saying so is this field's. */
  readonly stale: boolean
}

export interface Envelope<T> {
  readonly data: T
  readonly meta: Meta
}

/** What the API must read from the database to describe itself. */
export interface MetaFacts {
  /** `dataset_version` of the newest COMPLETED ingestion run. */
  readonly datasetVersion: string
  /** `max(date)` from `price_bars`. */
  readonly newestBar: string
}

export interface MetaSourceDeps {
  readonly facts: () => Promise<MetaFacts | null>
  readonly featureVersion: string
  readonly today: () => string
  readonly nowIso: () => string
  /** Injected so TTL expiry is a test rather than a wait. */
  readonly now?: () => number
  readonly ttlMs?: number
}

/** Matches the LRU's TTL: both describe how long a fact about the dataset stays true. */
export const META_TTL_MS = 5 * 60 * 1000

/**
 * Resolves `meta`, cached briefly.
 *
 * WHY IT IS CACHED SEPARATELY FROM THE RESPONSE LRU. Every request needs `meta`, so
 * without this the "warm, <1 ms" path in `ARCHITECTURE.md §4` would still make two
 * database round trips before returning a cached body. The facts it holds — the newest
 * completed ingest and the newest bar — change once a day at most.
 *
 * IT REFUSES RATHER THAN GUESSES. No completed ingestion run, or no bars, means the API
 * cannot say which dataset it is serving. There is no safe default: inventing a version
 * would make the cache key wrong for everything computed under it, and reporting the
 * previous one would attribute this dataset's numbers to a different ingest. It raises
 * `DATA_UNAVAILABLE` (`API.md §1`: "Never substitute a value").
 */
export class MetaSource {
  readonly #deps: MetaSourceDeps
  readonly #now: () => number
  readonly #ttlMs: number
  #cached: { meta: Meta; expiresAt: number } | null = null

  constructor(deps: MetaSourceDeps) {
    this.#deps = deps
    this.#now = deps.now ?? (() => Date.now())
    this.#ttlMs = deps.ttlMs ?? META_TTL_MS
  }

  async resolve(): Promise<Meta> {
    const cached = this.#cached
    if (cached !== null && this.#now() < cached.expiresAt) return cached.meta

    let facts: MetaFacts | null
    try {
      facts = await this.#deps.facts()
    } catch (cause) {
      throw dataUnavailable(
        `tidak dapat membaca versi dataset: ${cause instanceof Error ? cause.message : String(cause)}`)
    }
    if (facts === null) {
      throw dataUnavailable('belum ada ingestion run yang selesai')
    }

    const meta: Meta = {
      datasetVersion: facts.datasetVersion,
      modelVersion: MODEL_VERSION,
      featureVersion: this.#deps.featureVersion,
      computedAt: this.#deps.nowIso(),
      dataAsOf: facts.newestBar,
      stale: freshness(facts.newestBar, this.#deps.today()).stale,
    }
    this.#cached = { meta, expiresAt: this.#now() + this.#ttlMs }
    return meta
  }

  /** After an ingest in the same process, and in tests. Not on a request path. */
  invalidate(): void { this.#cached = null }
}

/**
 * The `meta` JSON Schema, shared by every data route.
 *
 * `required` lists all six, so Fastify refuses to serialise a response missing one. That
 * is the wire-level half of the guarantee `dataRoute` makes structurally.
 */
export const META_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['datasetVersion', 'modelVersion', 'featureVersion', 'computedAt', 'dataAsOf', 'stale'],
  properties: {
    datasetVersion: { type: 'string' },
    modelVersion: { type: 'string' },
    featureVersion: { type: 'string' },
    computedAt: { type: 'string' },
    dataAsOf: { type: 'string' },
    stale: { type: 'boolean' },
  },
} as const

/** The error body schema. `API.md §1`. */
export const ERROR_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['error'],
  properties: {
    error: {
      type: 'object',
      additionalProperties: false,
      required: ['code', 'message'],
      properties: {
        code: { type: 'string' },
        message: { type: 'string' },
        detail: { type: 'object', additionalProperties: true },
      },
    },
  },
} as const
