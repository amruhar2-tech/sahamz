import { useEffect } from 'react'
import { useApi } from '../api/useApi.js'
import type { Meta } from '../api/client.js'
import { PageError, PageLoading } from '../components/PageState.js'
import { DataStatus, type DataStatusData } from './DataStatus.js'

/**
 * `/data`, fetched (`UX-003`). `/api/data-status` is `no-store` on the server, because flags
 * and reconciliations change without a new dataset version, so what this page shows is the
 * database as of the request.
 */
export interface DataStatusPageProps {
  readonly onMeta?: (meta: Meta) => void
}

export function DataStatusPage({ onMeta }: DataStatusPageProps): React.JSX.Element {
  const state = useApi<DataStatusData>('/api/data-status')
  const meta = state.status === 'done' && state.result.ok ? state.result.meta : undefined

  // Lifted after render, not during it (see `PerformancePage`).
  useEffect(() => { if (meta !== undefined) onMeta?.(meta) }, [meta, onMeta])

  if (state.status === 'loading') return <PageLoading title="Status data" />
  if (!state.result.ok) return <PageError title="Status data" error={state.result.error} onRetry={state.retry} />
  return <DataStatus data={state.result.data} datasetVersion={state.result.meta.datasetVersion} />
}
