import { useEffect } from 'react'
import { useApi } from '../api/useApi.js'
import type { Meta } from '../api/client.js'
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

  if (state.status === 'loading') {
    return (
      <>
        <h1 className="mb-4 text-md text-text-primary">Status data</h1>
        <p role="status" className="text-sm text-text-secondary">Memuat…</p>
      </>
    )
  }
  if (!state.result.ok) {
    return (
      <div role="alert">
        <h1 className="mb-2 text-md text-text-primary">Status data — data tidak tersedia</h1>
        <p className="text-sm text-text-secondary">{state.result.error.message}</p>
        <p className="mt-2 font-num text-xs text-text-muted">{state.result.error.code}</p>
      </div>
    )
  }
  return <DataStatus data={state.result.data} datasetVersion={state.result.meta.datasetVersion} />
}
