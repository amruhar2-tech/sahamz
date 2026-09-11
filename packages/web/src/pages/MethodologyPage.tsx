import { useEffect } from 'react'
import { useApi } from '../api/useApi.js'
import type { Meta } from '../api/client.js'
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

  if (state.status === 'loading' || performance.status === 'loading') {
    return (
      <>
        <h1 className="mb-4 text-md text-text-primary">Metodologi</h1>
        <p role="status" className="text-sm text-text-secondary">Memuat…</p>
      </>
    )
  }
  if (!state.result.ok) {
    return (
      <div role="alert">
        <h1 className="mb-2 text-md text-text-primary">Metodologi — data tidak tersedia</h1>
        <p className="text-sm text-text-secondary">{state.result.error.message}</p>
        <p className="mt-2 font-num text-xs text-text-muted">{state.result.error.code}</p>
      </div>
    )
  }

  const perf = performance.result
  return (
    <Methodology
      data={state.result.data}
      finding={perf.ok ? { ...perf.data.finding, n: perf.data.overall.n } : undefined}
      findingError={perf.ok ? undefined : perf.error.message}
    />
  )
}
