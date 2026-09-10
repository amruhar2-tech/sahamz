import { createHash } from 'node:crypto'

/**
 * The in-process LRU (API-002). `ARCHITECTURE.md §3` and §4, `ADR-005`.
 *
 * No Redis: the hot set is a few hundred KB and a second service costs ~50 MB on a VPS
 * with 2.4 GB free. 5-minute TTL, keyed including `dataset_version` and `model_version`
 * "so a new ingest or a model bump invalidates everything relevant without an explicit
 * purge" (`ARCHITECTURE.md §4`).
 *
 * THE FAILURE THIS FILE IS SHAPED AGAINST is serving a computed answer from before a
 * re-ingest or a model change. It is silent, it survives a deploy, and every number in
 * the response is individually well formed — it is simply an answer to last week's
 * question. An explicit purge step is the usual fix and it is the wrong one: it works
 * until the day someone forgets, and nothing announces that they did.
 *
 * SO A KEY CANNOT BE BUILT WITHOUT THE VERSIONS. `CacheKey` is a branded type and
 * `cacheKey()` is the only thing that produces one; the cache accepts nothing else. A
 * hand-written string does not compile, so "forgot to include the dataset version" is not
 * an available mistake rather than one caught by review. The versions come from the same
 * `meta` the response carries, so what was cached and what the client is told it received
 * cannot disagree.
 */

declare const CACHE_KEY: unique symbol
/** Opaque. Only `cacheKey()` produces one — see the header. */
export type CacheKey = string & { readonly [CACHE_KEY]: true }

/** The versions every key is scoped by. The same fields the response `meta` carries. */
export interface CacheVersions {
  readonly datasetVersion: string
  readonly modelVersion: string
  readonly featureVersion: string
}

/**
 * `versions · route · params` — stable under key reordering, because two requests that
 * differ only in query-string order are the same request and caching them twice would
 * halve the hit rate for no reason.
 */
export function cacheKey(
  versions: CacheVersions, route: string, params: Readonly<Record<string, unknown>> = {},
): CacheKey {
  const sorted = Object.keys(params).sort().map((k) => `${k}=${String(params[k])}`).join('&')
  return `${versions.datasetVersion}|${versions.modelVersion}|${versions.featureVersion}` +
    `|${route}|${sorted}` as CacheKey
}

/**
 * `ETag` for a cacheable response (`API.md §6`: "derived from `datasetVersion` +
 * `modelVersion` + params"). That is exactly the cache key, so it is derived from the key
 * rather than assembled a second time — two independent constructions of the same thing
 * is how they end up disagreeing.
 *
 * Weak-hashed on purpose: SHA-1 truncated to 16 hex characters is a cache validator, not
 * a security boundary. Nothing is authenticated by it.
 */
export function etagFor(key: CacheKey): string {
  return `"${createHash('sha1').update(key).digest('hex').slice(0, 16)}"`
}

export interface CacheStats {
  readonly hits: number
  readonly misses: number
  readonly expired: number
  readonly evictions: number
  readonly size: number
}

/** `ARCHITECTURE.md §4`. */
export const DEFAULT_TTL_MS = 5 * 60 * 1000
export const DEFAULT_MAX_ENTRIES = 500

export interface LruOptions {
  readonly max?: number
  readonly ttlMs?: number
  /** Injected so TTL expiry is a test, not a wait. */
  readonly now?: () => number
}

/**
 * Least-recently-used, with a TTL.
 *
 * Built on `Map`, which iterates in insertion order, so "least recently used" is its first
 * key and a `get` that re-inserts moves the entry to the end. That is the whole algorithm;
 * a dependency for it would be more code to audit than the code it replaces.
 */
export class Lru<V> {
  readonly #entries = new Map<CacheKey, { value: V; expiresAt: number }>()
  readonly #max: number
  readonly #ttlMs: number
  readonly #now: () => number
  #hits = 0
  #misses = 0
  #expired = 0
  #evictions = 0

  constructor(options: LruOptions = {}) {
    this.#max = options.max ?? DEFAULT_MAX_ENTRIES
    this.#ttlMs = options.ttlMs ?? DEFAULT_TTL_MS
    this.#now = options.now ?? (() => Date.now())
    if (this.#max <= 0) throw new Error(`Lru: max must be positive, got ${this.#max}`)
    if (this.#ttlMs <= 0) throw new Error(`Lru: ttlMs must be positive, got ${this.#ttlMs}`)
  }

  get(key: CacheKey): V | undefined {
    const entry = this.#entries.get(key)
    if (entry === undefined) { this.#misses++; return undefined }
    if (this.#now() >= entry.expiresAt) {
      // Dropped rather than returned-and-refreshed. An expired entry is an answer from
      // before whatever the TTL exists to notice.
      this.#entries.delete(key)
      this.#expired++
      this.#misses++
      return undefined
    }
    // Re-insert to move it to the most-recent end.
    this.#entries.delete(key)
    this.#entries.set(key, entry)
    this.#hits++
    return entry.value
  }

  set(key: CacheKey, value: V): void {
    if (this.#entries.has(key)) this.#entries.delete(key)
    this.#entries.set(key, { value, expiresAt: this.#now() + this.#ttlMs })
    while (this.#entries.size > this.#max) {
      const oldest = this.#entries.keys().next()
      if (oldest.done === true) break
      this.#entries.delete(oldest.value)
      this.#evictions++
    }
  }

  /** For `/api/health` and tests. Never for deciding whether an answer is fresh. */
  stats(): CacheStats {
    return {
      hits: this.#hits, misses: this.#misses, expired: this.#expired,
      evictions: this.#evictions, size: this.#entries.size,
    }
  }

  clear(): void { this.#entries.clear() }
}
