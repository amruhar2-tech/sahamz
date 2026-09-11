import { describe, expect, it } from 'vitest'
import { render, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { DataStatus, DATA_STATUS_SECTIONS, type DataStatusData } from './DataStatus.js'
import { DATA_STATUS, DATA_STATUS_META } from '../test-fixtures/datastatus.js'

/**
 * UX-003 acceptance, from `DATA_INTEGRITY.md §7`: per ticker, first and last bar, bar count,
 * coverage, gaps, the last reconciliation with its divergences, open quality flags and
 * status; system-wide, the last run, the quarantine count, the unacknowledged flags and the
 * dataset version. **"If this page looks bad, the product looks bad. That is the intent."**
 *
 * The fixture is production's `/api/data-status` of 2026-09-11, so the bad parts are real.
 */

const page = (data: DataStatusData = DATA_STATUS) =>
  render(<MemoryRouter><DataStatus data={data} datasetVersion={DATA_STATUS_META.datasetVersion} /></MemoryRouter>)

const section = (id: string): HTMLElement => document.getElementById(id)!
const rowOf = (id: string, ticker: string): HTMLElement =>
  within(section(id)).getAllByRole('row').find((r) => r.querySelector('th')?.textContent?.includes(ticker))!

describe('it reports every ticker and every system-wide figure', () => {
  it('has its sections, one h1, and all twelve tickers in both tables', () => {
    const { container } = page()
    expect([...container.querySelectorAll('article > section')].map((s) => s.id)).toEqual([...DATA_STATUS_SECTIONS])
    expect(container.querySelectorAll('h1')).toHaveLength(1)
    for (const id of ['cakupan', 'cek-silang']) {
      expect(section(id).querySelectorAll('tbody tr')).toHaveLength(DATA_STATUS.tickers.length)
    }
    expect(DATA_STATUS.tickers).toHaveLength(12)
  })

  it('states the dataset version, the newest trading day and the last completed ingest', () => {
    page()
    const summary = section('ringkasan').textContent ?? ''
    expect(summary).toContain('rederive-2026-09-08')
    expect(summary).toContain('2026-09-04')
    expect(summary).toContain('2026-09-08 18:33 UTC')
  })

  it('does not hide the six ingestion runs that never finished', () => {
    page()
    const summary = section('ringkasan')
    expect(summary.textContent).toMatch(/Pengambilan yang tidak selesai\s*6/)
    expect(summary.querySelector('.text-warning')?.textContent).toContain('6')
  })

  it('totals the open flags across tickers, blocking first', () => {
    page()
    // AMZN 1, META 1, WDC 4 blocking — six; warnings and infos summed from the payload.
    const warning = DATA_STATUS.tickers.reduce((s, t) => s + t.openFlags.warning, 0)
    expect(section('ringkasan').textContent).toContain(`6 memblokir · ${warning} peringatan`)
  })
})

describe('the bad parts are shown, not smoothed', () => {
  it("GOOGL's reconciliation FAILED is shown beside its OK status", () => {
    page()
    expect(rowOf('cakupan', 'GOOGL').textContent).toContain('OK')
    const recon = rowOf('cek-silang', 'GOOGL')
    expect(recon.querySelector('[data-reconciliation]')?.getAttribute('data-reconciliation')).toBe('FAILED')
    expect(recon.textContent).toContain('gagal')
    expect(recon.textContent).toContain('110')   // close prices that differed
    expect(section('cek-silang').textContent).toMatch(/tidak lulus:\s*GOOGL/)
  })

  it('explains why a failed check can sit beside an OK status (ADR-014)', () => {
    page()
    expect(section('cek-silang').textContent).toContain('diselidiki dan diterima dengan alasan tercatat')
  })

  it("renders the worst divergence as a percentage OF A FRACTION, and says it may be volume", () => {
    // `maxDivergencePct` is `worst.relative`: GOOGL's 0.9938 is 99.4%, not 0.99%.
    page()
    const recon = rowOf('cek-silang', 'GOOGL')
    expect(recon.textContent).toContain('99,4%')
    expect(recon.textContent).not.toContain('0,99%')
    const headers = within(section('cek-silang')).getAllByRole('columnheader').map((h) => h.textContent)
    expect(headers.some((h) => h?.includes('harga atau volume'))).toBe(true)
  })

  it("lists AAPL's missing day by date", () => {
    page()
    const aapl = rowOf('cakupan', 'AAPL')
    expect(aapl.textContent).toContain('1983-09-23')
    expect(aapl.textContent).toContain('99,99%')
  })

  it('lists all six blocking flags by ticker and date', () => {
    page()
    const rows = section('penanda').querySelectorAll('tbody tr')
    expect(rows).toHaveLength(6)
    const text = section('penanda').textContent ?? ''
    for (const date of ['2001-09-21', '2016-06-02', '1996-05-01', '1996-06-27', '1996-07-31', '1996-10-25']) {
      expect(text, date).toContain(date)
    }
  })
})

describe('absent is said in words, never as a number', () => {
  it('a ticker never reconciled, with no coverage, says so', () => {
    const { tickers } = DATA_STATUS
    const fresh = {
      ticker: 'NEW', status: 'PENDING', barCount: 0, missing: [],
      openFlags: { blocking: 0, warning: 0, info: 0 }, blocking: [],
    }
    page({ ...DATA_STATUS, tickers: [...tickers, fresh] })
    expect(rowOf('cek-silang', 'NEW').textContent).toContain('belum pernah dicek silang')
    expect(rowOf('cakupan', 'NEW').textContent).toContain('tidak dihitung')
    expect(rowOf('cakupan', 'NEW').textContent).toContain('menunggu')
  })

  it('no blocking flags is said in words', () => {
    page({ ...DATA_STATUS, tickers: DATA_STATUS.tickers.map((t) => ({ ...t, blocking: [], openFlags: { ...t.openFlags, blocking: 0 } })) })
    expect(section('penanda').textContent).toContain('Tidak ada penanda memblokir')
  })
})

describe('it describes, and speaks as the product must', () => {
  it('never colours a number like a price move', () => {
    const { container } = page()
    expect(container.innerHTML).not.toMatch(/\b(text|bg|border)-(up|down)\b/)
  })

  it('links each ticker to its stock page', () => {
    page()
    expect(rowOf('cakupan', 'NVDA').querySelector('a')?.getAttribute('href')).toBe('/stocks/NVDA')
  })
})
