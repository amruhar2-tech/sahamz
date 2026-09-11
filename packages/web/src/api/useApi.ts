import { useCallback, useEffect, useState } from 'react'
import { apiGet, type ApiResult, type Fetcher } from './client.js'

/**
 * One GET, with its three honest states (`UI-003`, `UX-004`).
 *
 * Loading is loading, a failure states its reason, and there is no fourth state where a
 * component renders a zero because the data has not arrived. `apiGet` bounds the wait, so
 * "loading" always ends — in data or in a stated failure (`PRD.md §6` rule 5).
 *
 * `retry` runs the same request again. A failure a reader can do nothing about except
 * reload the whole app is a worse failure than it needs to be.
 */
export type Async<T> =
  | { readonly status: 'loading' }
  | { readonly status: 'done'; readonly result: ApiResult<T> }

export type Retryable<T> = Async<T> & { readonly retry: () => void }

export function useApi<T>(path: string, fetcher?: Fetcher): Retryable<T> {
  const [state, setState] = useState<Async<T>>({ status: 'loading' })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let live = true
    setState({ status: 'loading' })
    void apiGet<T>(path, fetcher).then((result) => {
      // A response that arrives after the caller moved on must not write into a
      // component that is gone, and must not overwrite a newer request's result.
      if (live) setState({ status: 'done', result })
    })
    return () => { live = false }
  }, [path, fetcher, attempt])

  const retry = useCallback(() => { setAttempt((n) => n + 1) }, [])
  return { ...state, retry }
}
