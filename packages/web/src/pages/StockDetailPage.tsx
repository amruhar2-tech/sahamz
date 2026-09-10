import { useParams } from 'react-router-dom'
import { useApi } from '../api/useApi.js'
import type { Meta } from '../api/client.js'
import { StockDetail, type Analysis, type Bars, type StockHeader } from './StockDetail.js'

/**
 * The stock detail page, fetched (`UI-004`).
 *
 * TWO REQUESTS, NOT ONE, and that is the shape `API.md` specifies. `§3` is the header —
 * "cheap; feeds the header" — and `§4` is the analysis. They have different costs and
 * different cache lifetimes, and merging them would make the identity wait on ~6,400
 * eligible rows.
 *
 * `meta` is lifted to the shell from the ANALYSIS response, not the header's: both carry
 * one, and the analysis is the payload whose freshness the reader is judging.
 */
export interface StockDetailPageProps {
  readonly onMeta?: (meta: Meta) => void
}

export function StockDetailPage({ onMeta }: StockDetailPageProps): React.JSX.Element {
  const { ticker = '' } = useParams()
  const header = useApi<StockHeader>(`/api/stocks/${ticker}`)
  const analysis = useApi<Analysis>(`/api/stocks/${ticker}/analysis`)
  // The chart is a THIRD request and does not gate the page. It is the heaviest payload
  // and the lowest in the section order (`PRD.md §5.2` section 6), so making the answer
  // wait on it would invert the page's whole argument.
  const bars = useApi<Bars>(`/api/stocks/${ticker}/bars?timeframe=5Y`)

  if (header.status === 'loading' || analysis.status === 'loading') {
    return (
      <>
        <h1 className="text-md text-text-primary">{ticker}</h1>
        <p role="status" className="text-sm text-text-secondary">Memuat…</p>
      </>
    )
  }

  // Either failure is reported with ITS OWN reason. A page that collapsed both into one
  // message would tell a reader the analysis failed when the ticker simply does not exist.
  const failed = !header.result.ok ? header.result : !analysis.result.ok ? analysis.result : null
  if (failed !== null && !failed.ok) {
    return (
      <div role="alert">
        <h1 className="mb-2 text-md text-text-primary">Data tidak tersedia</h1>
        <p className="text-sm text-text-secondary">{failed.error.message}</p>
        <p className="mt-2 font-num text-xs text-text-muted">{failed.error.code}</p>
      </div>
    )
  }

  if (!header.result.ok || !analysis.result.ok) throw new Error('unreachable')
  onMeta?.(analysis.result.meta)

  // Only a SUCCESSFUL chart response is passed down. A failed one leaves the section
  // saying it is loading rather than rendering an empty chart, and it never blocks the
  // sections above it.
  const chart = bars.status === 'done' && bars.result.ok ? bars.result.data : undefined

  return (
    <StockDetail
      header={header.result.data}
      analysis={analysis.result.data}
      bars={chart}
      // Episode START dates: the axis marks where an analogue begins, and an episode is
      // already a span rather than a day (`METHODOLOGY.md §5.2`).
      analogueDates={analysis.result.data.episodes?.map((e) => e.startDate) ?? []}
      // `episodes`, `why` and `levels` already travel on the analysis payload — `API.md
      // §4` is one request for the whole page — so `UI-007` needed no new fetch.

      // `API.md §4`'s documented defaults. `UI-005` adds the controls that change them.
      target={0.05}
      horizonDays={30}
    />
  )
}
