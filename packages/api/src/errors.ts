/**
 * The error shape (API-002). `API.md §1`.
 *
 *     { "error": { "code": "...", "message": "...", "detail": { } } }
 *
 * Always specific about cause: the code is machine-readable, the message is for a human,
 * and `detail` names the numbers or the field involved. `API.md §7`: a value that could
 * not be computed is omitted, never `0` or `null` standing in for one.
 *
 * ⚠ **`INSUFFICIENT_EVIDENCE` IS NOT AN ERROR RESPONSE AND CANNOT BE THROWN AS ONE.**
 * `API.md §1` is explicit: it is HTTP **200**, "a valid result meaning we will not claim
 * this", returned in `data.evidence` and "never as a bare 4xx". It is the product working
 * — `METHODOLOGY.md §7` suppressing a claim it cannot support — and a client that sees a
 * 4xx will render an error state for what is a real, honest answer. So the constructor
 * refuses it. The code stays in the table because it is part of the documented vocabulary
 * and appears inside `data`; it is simply not reachable through this class.
 */

/** The documented codes and their HTTP status. `API.md §1`. */
export const ERROR_STATUS = {
  NOT_FOUND: 404,
  TICKER_NOT_ANALYSABLE: 409,
  VALIDATION_ERROR: 400,
  RATE_LIMITED: 429,
  DATA_UNAVAILABLE: 503,
} as const

export type ErrorCode = keyof typeof ERROR_STATUS

/** Documented, HTTP 200, and never an error response. See the header. */
export const NON_ERROR_CODES = Object.freeze(['INSUFFICIENT_EVIDENCE'] as const)

export interface ErrorBody {
  readonly error: {
    readonly code: ErrorCode
    readonly message: string
    readonly detail?: Record<string, unknown>
  }
}

export class ApiError extends Error {
  readonly code: ErrorCode
  readonly status: number
  readonly detail: Record<string, unknown> | undefined

  constructor(code: ErrorCode, message: string, detail?: Record<string, unknown>) {
    super(message)
    this.name = 'ApiError'
    if ((NON_ERROR_CODES as readonly string[]).includes(code)) {
      throw new Error(
        `ApiError: ${code} is HTTP 200 and is returned in \`data\`, never as an error ` +
        `(API.md §1). Suppression is a valid result, not a failure.`)
    }
    const status = ERROR_STATUS[code]
    if (status === undefined) throw new Error(`ApiError: unknown code ${code}`)
    this.code = code
    this.status = status
    this.detail = detail
  }

  body(): ErrorBody {
    // `detail` is omitted when absent rather than serialised as `undefined` or `null`
    // (`API.md §7`, "absent ≠ zero").
    return {
      error: this.detail === undefined
        ? { code: this.code, message: this.message }
        : { code: this.code, message: this.message, detail: this.detail },
    }
  }
}

/** `NOT_FOUND` for an unknown ticker — the message names it, and it is never SQL. */
export const unknownTicker = (ticker: string): ApiError =>
  new ApiError('NOT_FOUND', `Ticker tidak dikenal: ${ticker}`, { ticker })

/** `TICKER_NOT_ANALYSABLE` — the stock exists but its data is not fit to analyse. */
export const notAnalysable = (ticker: string, status: string): ApiError =>
  new ApiError('TICKER_NOT_ANALYSABLE',
    `${ticker} tidak dapat dianalisis: status ${status}.`, { ticker, status })

/**
 * `DATA_UNAVAILABLE` — the computation failed.
 *
 * `API.md §1`: "Never substitute a value." This is the response when a number cannot be
 * produced, and the alternative — a zero, an empty array, a default — is the failure
 * `PRD.md`'s first rule exists to prevent.
 */
export const dataUnavailable = (reason: string): ApiError =>
  new ApiError('DATA_UNAVAILABLE', `Data tidak tersedia: ${reason}`, { reason })
