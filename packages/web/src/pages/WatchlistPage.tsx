import { useApi } from '../api/useApi.js'
import type { Meta } from '../api/client.js'
import { PageError, PageLoading } from '../components/PageState.js'
import { NAV_ROUTES } from '../shell/routes.js'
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

/**
 * The dashboard's name, from the route table — the same string the nav renders and the
 * 404 page lists. `UX-007` renamed it from "Watchlist" to Indonesian, and a second copy
 * here is how the loading and error headings end up saying something the nav does not.
 */
const TITLE = NAV_ROUTES[0]!.title

export function WatchlistPage({ onMeta }: WatchlistPageProps): React.JSX.Element {
  const state = useApi<WatchlistRow[]>('/api/stocks')

  // Every state carries the page's `<h1>` (`PageState`).
  if (state.status === 'loading') return <PageLoading title={TITLE} />
  if (!state.result.ok) {
    // `PRD.md §6` rule 5: the reason, not a generic failure and never a substituted value.
    return <PageError title={TITLE} error={state.result.error} onRetry={state.retry} />
  }

  onMeta?.(state.result.meta)
  return <Watchlist rows={state.result.data} />
}
