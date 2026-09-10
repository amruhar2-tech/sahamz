import { useEffect, useState } from 'react'
import { apiGet, type ApiResult, type Fetcher } from './client.js'

/**
 * One GET, with its three honest states (`UI-003`).
 *
 * `UX-004` owns the full state design; this is the minimum `PRD.md §6` rule 5 requires
 * now — loading is loading, a failure states its reason, and there is no fourth state
 * where a component renders a zero because the data has not arrived.
 */
export type Async<T> =
  | { readonly status: 'loading' }
  | { readonly status: 'done'; readonly result: ApiResult<T> }

export function useApi<T>(path: string, fetcher?: Fetcher): Async<T> {
  const [state, setState] = useState<Async<T>>({ status: 'loading' })

  useEffect(() => {
    let live = true
    setState({ status: 'loading' })
    void apiGet<T>(path, fetcher).then((result) => {
      // A response that arrives after the caller moved on must not write into a
      // component that is gone, and must not overwrite a newer request's result.
      if (live) setState({ status: 'done', result })
    })
    return () => { live = false }
  }, [path, fetcher])

  return state
}
