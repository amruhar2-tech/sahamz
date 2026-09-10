import { useParams } from 'react-router-dom'
import { useApi } from '../api/useApi.js'
import type { Meta } from '../api/client.js'
import { StockDetail, type Analysis, type StockHeader } from './StockDetail.js'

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

  return (
    <StockDetail
      header={header.result.data}
      analysis={analysis.result.data}
      // `API.md §4`'s documented defaults. `UI-005` adds the controls that change them.
      target={0.05}
      horizonDays={30}
    />
  )
}
