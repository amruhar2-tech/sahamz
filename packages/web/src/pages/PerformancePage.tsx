import { useEffect } from 'react'
import { useApi } from '../api/useApi.js'
import type { Meta } from '../api/client.js'
import { Performance, type PerformanceData } from './Performance.js'

/**
 * `/performance`, fetched (`PERF-003`).
 *
 * Split from `<Performance>` the way the watchlist and the detail page are, so every
 * ordering and labelling rule is testable without a network.
 *
 * Every state carries the page's `<h1>`, so the document is never headingless while the
 * request is in flight. A failure states its reason and renders no figure — on this page
 * least of all, where a substituted number would be a substituted verdict.
 */
export interface PerformancePageProps {
  readonly onMeta?: (meta: Meta) => void
}

export function PerformancePage({ onMeta }: PerformancePageProps): React.JSX.Element {
  const state = useApi<PerformanceData>('/api/performance')
  const meta = state.status === 'done' && state.result.ok ? state.result.meta : undefined

  // Lifted after render, not during it: setting the shell's state while this component is
  // rendering is an update to another component mid-render.
  useEffect(() => { if (meta !== undefined) onMeta?.(meta) }, [meta, onMeta])

  if (state.status === 'loading') {
    return (
      <>
        <h1 className="mb-4 text-md text-text-primary">Performa model</h1>
        <p role="status" className="text-sm text-text-secondary">Memuat…</p>
      </>
    )
  }
  if (!state.result.ok) {
    return (
      <div role="alert">
        <h1 className="mb-2 text-md text-text-primary">Performa model — data tidak tersedia</h1>
        <p className="text-sm text-text-secondary">{state.result.error.message}</p>
        <p className="mt-2 font-num text-xs text-text-muted">{state.result.error.code}</p>
      </div>
    )
  }
  return <Performance data={state.result.data} />
}
