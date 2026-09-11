import { useEffect } from 'react'
import { useApi } from '../api/useApi.js'
import type { Meta } from '../api/client.js'
import { PageError, PageLoading } from '../components/PageState.js'
import { Methodology, type MethodologyData } from './Methodology.js'
import type { PerformanceData } from './Performance.js'

/**
 * `/methodology`, fetched (`UX-001`).
 *
 * TWO REQUESTS. `/api/methodology` carries the engine's parameters and the page cannot
 * render without it. `/api/performance` carries the finding the page quotes; if it fails,
 * the method is still explained and the page says the numbers could not be loaded, rather
 * than blocking the whole explanation on one paragraph or falling back to a remembered figure.
 *
 * The page waits for BOTH before rendering, so the text does not change under the reader
 * when the second response lands.
 */
export interface MethodologyPageProps {
  readonly onMeta?: (meta: Meta) => void
}

export function MethodologyPage({ onMeta }: MethodologyPageProps): React.JSX.Element {
  const state = useApi<MethodologyData>('/api/methodology')
  const performance = useApi<PerformanceData>('/api/performance')
  const meta = state.status === 'done' && state.result.ok ? state.result.meta : undefined

  // Lifted after render, not during it (see `PerformancePage`).
  useEffect(() => { if (meta !== undefined) onMeta?.(meta) }, [meta, onMeta])

  if (state.status === 'loading' || performance.status === 'loading') return <PageLoading title="Metodologi" />
  if (!state.result.ok) return <PageError title="Metodologi" error={state.result.error} onRetry={state.retry} />

  const perf = performance.result
  return (
    <Methodology
      data={state.result.data}
      finding={perf.ok ? { ...perf.data.finding, n: perf.data.overall.n } : undefined}
      findingError={perf.ok ? undefined : perf.error.message}
    />
  )
}
