/**
 * The API client (`UI-003`). `API.md §1`.
 *
 * Every successful response is `{ data, meta }` and `meta` is never absent, so the client
 * returns BOTH and callers cannot get the data without it. That is the browser half of
 * the guarantee `dataRoute` makes on the server: the freshness banner and the version
 * footer exist because `meta` travels with every payload, and a client that discarded it
 * would make them impossible to render honestly.
 *
 * ERRORS ARE VALUES, NOT EXCEPTIONS. `API.md §1`'s error body is specific about cause —
 * a code, a message, a detail — and throwing it away to `throw new Error(res.statusText)`
 * loses exactly the part a user could act on. `PRD.md §6` rule 5: a failed computation
 * renders `Data tidak tersedia` **plus the reason**.
 */

export interface Meta {
  readonly datasetVersion: string
  readonly modelVersion: string
  readonly featureVersion: string
  readonly computedAt: string
  readonly dataAsOf: string
  readonly stale: boolean
}

export interface ApiErrorBody {
  readonly code: string
  readonly message: string
  readonly detail?: Record<string, unknown>
}

export type ApiResult<T> =
  | { readonly ok: true; readonly data: T; readonly meta: Meta }
  | { readonly ok: false; readonly error: ApiErrorBody }

/** Injected so tests do not patch globals and the app does not care where fetch comes from. */
export type Fetcher = typeof fetch

/**
 * How long a request may go unanswered before it is a failure (`UX-004`).
 *
 * `PRD.md §6` rule 5: "never a spinner that never resolves". Without a limit, a server that
 * accepts the connection and then says nothing leaves every page on "Memuat…" forever — the
 * one state that looks like progress and is not. Cold `/api/stocks` measured 3.0 s over the
 * SSH tunnel (`API-003`), so twenty seconds is generous for a working server and short for
 * a reader waiting on a dead one.
 */
export const REQUEST_TIMEOUT_MS = 20_000

export async function apiGet<T>(
  path: string, fetcher: Fetcher = fetch, timeoutMs: number = REQUEST_TIMEOUT_MS,
): Promise<ApiResult<T>> {
  const controller = new AbortController()
  // A promise that rejects when the limit passes. Raced against the fetch AND the body, so a
  // fetcher that ignores the abort signal still cannot hold the page hostage.
  const timedOut = new Promise<never>((_, reject) => {
    controller.signal.addEventListener('abort', () => { reject(new Error('timeout')) })
  })
  timedOut.catch(() => {})   // observed by the races below; never an unhandled rejection
  const timer = setTimeout(() => { controller.abort() }, timeoutMs)
  const timeout = (): ApiResult<T> => ({
    ok: false,
    error: { code: 'TIMEOUT', message: `Server tidak menjawab dalam ${Math.round(timeoutMs / 1000)} detik.` },
  })

  try {
    let response: Response
    try {
      response = await Promise.race([
        fetcher(path, { headers: { accept: 'application/json' }, signal: controller.signal }),
        timedOut,
      ])
    } catch (cause) {
      if (controller.signal.aborted) return timeout()
      // Offline, DNS, a dropped connection. Named as a transport failure rather than
      // reported as a server error, because the two need different things from the reader.
      return {
        ok: false,
        error: {
          code: 'NETWORK_ERROR',
          message: cause instanceof Error ? cause.message : 'Permintaan gagal.',
        },
      }
    }

    let body: unknown
    try {
      body = await Promise.race([response.json() as Promise<unknown>, timedOut])
    } catch {
      if (controller.signal.aborted) return timeout()
      // A 5xx that is not JSON is almost always the proxy answering for a server that is
      // down — nginx's 502 page, or the dev proxy's 500. Said in words a reader understands,
      // with the status kept for whoever has to fix it.
      if (response.status >= 500) {
        return {
          ok: false,
          error: { code: 'SERVER_UNAVAILABLE', message: `Server data tidak dapat dihubungi (HTTP ${response.status}).` },
        }
      }
      return {
        ok: false,
        error: { code: 'INVALID_RESPONSE', message: `Respons bukan JSON (HTTP ${response.status}).` },
      }
    }
    return envelopeOf<T>(response, body)
  } finally {
    clearTimeout(timer)
  }
}

function envelopeOf<T>(response: Response, body: unknown): ApiResult<T> {

  if (!response.ok) {
    const error = (body as { error?: ApiErrorBody }).error
    // A non-2xx that is not the documented shape is still reported with its status,
    // never smoothed into a generic failure.
    return {
      ok: false,
      error: error ?? { code: 'UNEXPECTED', message: `HTTP ${response.status}.` },
    }
  }

  const envelope = body as { data?: T; meta?: Meta }
  if (envelope.meta === undefined || envelope.data === undefined) {
    // `API.md §1` puts `meta` on EVERY success. A response without it is not a response
    // this client understands, and rendering the data anyway would mean rendering numbers
    // with no way to say how old they are.
    return {
      ok: false,
      error: { code: 'INVALID_RESPONSE', message: 'Respons tanpa `meta` — kontrak API.md §1.' },
    }
  }
  return { ok: true, data: envelope.data, meta: envelope.meta }
}
