import type { ApiErrorBody } from '../api/client.js'

/**
 * The two page states every data page shares (`UX-004`). `PRD.md §6` rule 5.
 *
 * ONE COMPONENT, SO EVERY PAGE FAILS THE SAME WAY. Before this each page wrote its own
 * loading and error blocks, and they had already drifted: one error heading named the page
 * and four did not. A reader who hits a failure should see the same shape everywhere —
 * which page, the reason in words, the code, and a way to try again.
 *
 * BOTH STATES CARRY THE PAGE'S `<h1>`, so the document is never headingless while a request
 * is in flight or after it fails.
 *
 * THE ERROR STATE RENDERS NO FIGURE. Not a zero, not a dash standing in for a number, not
 * the last value seen. `DATA_INTEGRITY.md §8`: "When the pipeline cannot produce a
 * trustworthy number, the product says 'Data tidak tersedia' and explains why."
 */

export function PageLoading({ title }: { title: string }): React.JSX.Element {
  return (
    <>
      <h1 className="mb-4 text-md text-text-primary">{title}</h1>
      <p role="status" className="text-sm text-text-secondary">Memuat…</p>
    </>
  )
}

export function PageError(
  { title, error, onRetry }: { title: string; error: ApiErrorBody; onRetry?: (() => void) | undefined },
): React.JSX.Element {
  return (
    <div role="alert">
      <h1 className="mb-2 text-md text-text-primary">{title} — data tidak tersedia</h1>
      <p className="text-sm text-text-secondary">{error.message}</p>
      <p className="mt-2 font-num text-xs text-text-muted">{error.code}</p>
      {onRetry === undefined ? null : (
        // A real <button>, 44px tall with its border (`DESIGN_SYSTEM.md §8`, touch targets).
        <button
          type="button"
          onClick={onRetry}
          className="mt-4 rounded border border-border-interactive px-4 py-3 text-sm text-text-primary hover:bg-surface-raised"
        >
          Muat ulang
        </button>
      )}
    </div>
  )
}
