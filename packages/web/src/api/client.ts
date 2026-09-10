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

export async function apiGet<T>(path: string, fetcher: Fetcher = fetch): Promise<ApiResult<T>> {
  let response: Response
  try {
    response = await fetcher(path, { headers: { accept: 'application/json' } })
  } catch (cause) {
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
    body = await response.json()
  } catch {
    return {
      ok: false,
      error: { code: 'INVALID_RESPONSE', message: `Respons bukan JSON (HTTP ${response.status}).` },
    }
  }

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
