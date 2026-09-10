import { useApi } from '../api/useApi.js'
import type { Meta } from '../api/client.js'
import { Watchlist, type WatchlistRow } from './Watchlist.js'

/**
 * The watchlist, fetched (`UI-003`).
 *
 * Split from `<Watchlist>` so the table is a pure function of its rows: every ordering,
 * suppression and formatting rule is testable without a network, and the fetching has one
 * place to go wrong instead of being braided through the render.
 *
 * `meta` is lifted to the shell through `onMeta` — the staleness banner and the
 * dataset-version footer are chrome, and `API.md §1` puts `meta` on every response
 * precisely so they can be rendered from whatever the page already loaded rather than
 * from a second request.
 */
export interface WatchlistPageProps {
  readonly onMeta?: (meta: Meta) => void
}

export function WatchlistPage({ onMeta }: WatchlistPageProps): React.JSX.Element {
  const state = useApi<WatchlistRow[]>('/api/stocks')

  // Every state carries the page's `<h1>`. A loading state with no heading leaves the
  // document without one for as long as the request takes, which a screen-reader user
  // navigating by heading experiences as an empty page rather than as a slow one.
  if (state.status === 'loading') {
    return (
      <>
        <h1 className="mb-4 text-md text-text-primary">Watchlist</h1>
        <p role="status" className="text-sm text-text-secondary">Memuat…</p>
      </>
    )
  }
  if (!state.result.ok) {
    // `PRD.md §6` rule 5: the reason, not a generic failure and never a substituted value.
    return (
      <div role="alert">
        <h1 className="mb-2 text-md text-text-primary">Data tidak tersedia</h1>
        <p className="text-sm text-text-secondary">{state.result.error.message}</p>
        <p className="mt-2 font-num text-xs text-text-muted">{state.result.error.code}</p>
      </div>
    )
  }

  onMeta?.(state.result.meta)
  return <Watchlist rows={state.result.data} />
}
