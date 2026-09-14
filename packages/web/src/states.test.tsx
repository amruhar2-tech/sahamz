import { afterEach, describe, expect, it, vi } from 'vitest'
import { render, renderHook, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { apiGet, REQUEST_TIMEOUT_MS, type Fetcher } from './api/client.js'
import { useApi } from './api/useApi.js'
import { PageError } from './components/PageState.js'
import { Watchlist } from './pages/Watchlist.js'
import { DataStatus } from './pages/DataStatus.js'
import { StockDetail, type Analysis, type StockHeader } from './pages/StockDetail.js'
import { WatchlistPage } from './pages/WatchlistPage.js'
import { PerformancePage } from './pages/PerformancePage.js'
import { MethodologyPage } from './pages/MethodologyPage.js'
import { DataStatusPage } from './pages/DataStatusPage.js'
import { StockDetailPage } from './pages/StockDetailPage.js'
import { DATA_STATUS } from './test-fixtures/datastatus.js'

/**
 * UX-004 acceptance: **every state — loading, empty, error, stale, insufficient evidence.
 * No blank screens, no fabricated values.**
 *
 * Stale (`shell.test.tsx`, the banner) and insufficient evidence (`components.test.tsx`,
 * `watchlist.test.tsx`: the number never reaches the DOM) were already covered and are not
 * repeated. This file covers what was missing: a request that never ends, a failure that
 * can be retried, a chart that failed, and an empty list.
 */

afterEach(() => { vi.unstubAllGlobals() })

/** A fetcher that never answers and IGNORES the abort signal — the worst case. */
const silent: Fetcher = () => new Promise<Response>(() => {})

describe('a request that never answers ends, as a stated failure (PRD.md §6 rule 5)', () => {
  it('times out with its own code and a reason in words', async () => {
    const result = await apiGet('/api/stocks', silent, 20)
    expect(result).toEqual({ ok: false, error: { code: 'TIMEOUT', message: 'Server tidak menjawab dalam 0 detik.' } })
  })

  it('even when the body stalls after the headers arrive', async () => {
    const stalledBody: Fetcher = async () => ({ ok: true, status: 200, json: () => new Promise(() => {}) }) as unknown as Response
    const result = await apiGet('/api/stocks', stalledBody, 20)
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error.code).toBe('TIMEOUT')
  })

  it('has a bounded default, long enough for a cold dashboard', () => {
    // Cold `/api/stocks` measured 3.0 s over the SSH tunnel (`API-003`).
    expect(REQUEST_TIMEOUT_MS).toBeGreaterThan(3_000)
    expect(Number.isFinite(REQUEST_TIMEOUT_MS)).toBe(true)
  })

  it('a server that is down is said in words, not as "not JSON"', async () => {
    // nginx answers for a dead API with an HTML 502; the dev proxy with a bare 500.
    const proxy: Fetcher = async () => new Response('<html>Bad Gateway</html>', { status: 502 })
    expect(await apiGet('/api/stocks', proxy, 1_000)).toEqual({
      ok: false, error: { code: 'SERVER_UNAVAILABLE', message: 'Server data tidak dapat dihubungi (HTTP 502).' },
    })
  })

  it('does not report a working request as a timeout', async () => {
    const ok: Fetcher = async () => new Response(JSON.stringify({ data: [], meta: {
      datasetVersion: 'v', modelVersion: 'm', featureVersion: 'f', computedAt: 'c', dataAsOf: 'd', stale: false,
    } }), { status: 200 })
    expect((await apiGet('/api/stocks', ok, 1_000)).ok).toBe(true)
  })
})

describe('a failure can be retried without reloading the app', () => {
  it('useApi.retry runs the same request again', async () => {
    let calls = 0
    const flaky: Fetcher = async () => {
      calls++
      if (calls === 1) throw new Error('offline')
      return new Response(JSON.stringify({ data: 1, meta: {
        datasetVersion: 'v', modelVersion: 'm', featureVersion: 'f', computedAt: 'c', dataAsOf: 'd', stale: false,
      } }), { status: 200 })
    }
    const { result } = renderHook(() => useApi<number>('/api/x', flaky))
    await waitFor(() => { expect(result.current.status).toBe('done') })
    expect(result.current.status === 'done' && !result.current.result.ok).toBe(true)
    result.current.retry()
    await waitFor(() => { expect(result.current.status === 'done' && result.current.result.ok).toBe(true) })
    expect(calls).toBe(2)
  })

  it('the error state names the page, gives the reason and the code, and offers a retry', async () => {
    const onRetry = vi.fn()
    render(<PageError title="Watchlist" error={{ code: 'TIMEOUT', message: 'Server tidak menjawab dalam 20 detik.' }} onRetry={onRetry} />)
    const alert = screen.getByRole('alert')
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Watchlist — data tidak tersedia')
    expect(alert.textContent).toContain('Server tidak menjawab')
    expect(alert.textContent).toContain('TIMEOUT')
    await userEvent.setup().click(screen.getByRole('button', { name: 'Muat ulang' }))
    expect(onRetry).toHaveBeenCalledOnce()
  })
})

describe('every page fails the same way, with its heading and no figure', () => {
  const pages: readonly [string, React.JSX.Element, string][] = [
    ['Daftar saham', <WatchlistPage key="w" />, '/'],
    ['Performa model', <PerformancePage key="p" />, '/performance'],
    ['Metodologi', <MethodologyPage key="m" />, '/methodology'],
    ['Status data', <DataStatusPage key="d" />, '/data'],
  ]

  it.each(pages)('%s', async (title, element, path) => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline') }))
    const { container } = render(<MemoryRouter initialEntries={[path]}>{element}</MemoryRouter>)
    // Loading first, with the heading.
    expect(screen.getByRole('heading', { level: 1 }).textContent).toContain(title)
    const alert = await screen.findByRole('alert')
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(`${title} — data tidak tersedia`)
    expect(alert.textContent).toContain('offline')
    expect(screen.getByRole('button', { name: 'Muat ulang' })).toBeDefined()
    // No figure of any kind stands in for the data.
    expect(container.textContent).not.toMatch(/\d+[,.]\d/)
    expect(container.querySelector('table')).toBeNull()
  })

  it('the stock page, keyed by its ticker', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline') }))
    render(
      <MemoryRouter initialEntries={['/stocks/NVDA']}>
        <Routes><Route path="/stocks/:ticker" element={<StockDetailPage />} /></Routes>
      </MemoryRouter>)
    await screen.findByRole('alert')
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('NVDA — data tidak tersedia')
    expect(screen.getByRole('button', { name: 'Muat ulang' })).toBeDefined()
  })
})

describe('a chart that failed says so, instead of loading forever', () => {
  const HEADER: StockHeader = {
    ticker: 'NVDA', name: 'NVIDIA Corporation', currency: 'USD', status: 'OK',
    quote: { price: 230.36, changePercent: 0.0084, asOf: '2026-09-04', source: 'eod_close', marketState: 'CLOSED' },
    lastBar: '2026-09-04', barCount: 6948,
  }
  const cell = { value: 0.7831, ci: { low: 0.723, high: 0.8332 }, sampleSize: 6418, effectiveSampleSize: 213 }
  const ANALYSIS: Analysis = {
    ticker: 'NVDA', asOf: '2026-09-04',
    signal: { basis: 'base_rate', probabilities: { touch: cell, endAbove: cell }, nEffUnit: 'disjoint_window', evidence: 'STRONG' },
    distribution: { horizonDays: 30, buckets: [] },
    honesty: { sampleQuality: { sampleSize: 6418, effectiveSampleSize: 213, unit: 'disjoint_window', evidence: 'STRONG' } },
  }

  it('states the reason, and the answer above it still renders', () => {
    render(<MemoryRouter><StockDetail header={HEADER} analysis={ANALYSIS} barsError="Server tidak menjawab dalam 20 detik." target={0.05} horizonDays={30} /></MemoryRouter>)
    const chart = document.getElementById('chart')!
    expect(chart.textContent).toContain('tidak tersedia')
    expect(chart.textContent).toContain('Server tidak menjawab')
    expect(chart.textContent).not.toContain('Memuat')
    expect(chart.querySelector('[role="status"]')).toBeNull()
    expect(document.getElementById('answer')!.textContent).toContain('78,3%')
  })

  it('still says "loading" while the request is genuinely in flight', () => {
    render(<MemoryRouter><StockDetail header={HEADER} analysis={ANALYSIS} target={0.05} horizonDays={30} /></MemoryRouter>)
    expect(document.getElementById('chart')!.textContent).toContain('Memuat grafik')
  })
})

describe('an empty list is said in words, not drawn as empty tables', () => {
  it('the watchlist', () => {
    const { container } = render(<MemoryRouter><Watchlist rows={[]} /></MemoryRouter>)
    expect(container.textContent).toContain('Belum ada saham aktif')
    expect(container.querySelector('table')).toBeNull()
    expect(container.querySelectorAll('h1')).toHaveLength(1)
  })

  it('the data status page', () => {
    const { container } = render(<MemoryRouter><DataStatus data={{ ...DATA_STATUS, tickers: [] }} datasetVersion="v" /></MemoryRouter>)
    expect(container.textContent).toContain('Belum ada saham aktif')
    expect(container.querySelector('table')).toBeNull()
  })
})
