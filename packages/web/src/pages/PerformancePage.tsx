import { useEffect } from 'react'
import { useApi } from '../api/useApi.js'
import type { Meta } from '../api/client.js'
import { PageError, PageLoading } from '../components/PageState.js'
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

  if (state.status === 'loading') return <PageLoading title="Performa model" />
  if (!state.result.ok) return <PageError title="Performa model" error={state.result.error} onRetry={state.retry} />
  return <Performance data={state.result.data} />
}
