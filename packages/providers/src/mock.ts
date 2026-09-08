import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { MarketDataProvider, RawBar, SymbolRef } from './types.js'
import { ProviderError } from './types.js'

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), 'fixtures')

interface FixtureFile {
  _provenance: { ticker?: string; source: string }
  bars: RawBar[]
}

function load(file: string): FixtureFile {
  return JSON.parse(readFileSync(join(FIXTURES, file), 'utf8')) as FixtureFile
}

/**
 * Provider backed by REAL recorded Tiingo responses (see scripts/record-fixtures.mjs).
 *
 * This is what CI runs against: the whole pipeline works offline, with no API token
 * and no network. See docs/ARCHITECTURE.md §6.
 *
 * It returns recorded market data unchanged. It never generates, interpolates, or
 * extrapolates a bar — a mock that invents plausible numbers would let a broken
 * pipeline pass its tests, which is the failure this design exists to prevent.
 */
export class MockProvider implements MarketDataProvider {
  readonly id = 'mock'
  private readonly byTicker = new Map<string, RawBar[]>()

  constructor() {
    for (const file of readdirSync(FIXTURES)) {
      if (!file.endsWith('.json') || file === 'invalid-bars.json') continue
      const fixture = load(file)
      const ticker = fixture._provenance.ticker
      if (!ticker) continue
      const existing = this.byTicker.get(ticker) ?? []
      this.byTicker.set(ticker, mergeByDate(existing, fixture.bars))
    }
  }

  get tickers(): string[] {
    return [...this.byTicker.keys()].sort()
  }

  // `async` so a failure rejects rather than throwing synchronously — a sync throw from
  // a Promise-returning method breaks every caller that only awaits.
  async getDailyBars(symbol: SymbolRef, from?: string, to?: string): Promise<RawBar[]> {
    const bars = this.byTicker.get(symbol.ticker)
    if (!bars) {
      throw new ProviderError(this.id, `no fixture for ${symbol.ticker}; have ${this.tickers.join(', ')}`)
    }
    return bars.filter((b) => (from === undefined || b.date >= from) && (to === undefined || b.date <= to))
  }
}

/** Union two bar lists by date, ascending. Later fixtures win on collision. */
function mergeByDate(a: RawBar[], b: RawBar[]): RawBar[] {
  const map = new Map<string, RawBar>()
  for (const bar of [...a, ...b]) map.set(bar.date, bar)
  return [...map.values()].sort((x, y) => x.date.localeCompare(y.date))
}

/**
 * Deliberately corrupted bars for validator tests. SYNTHETIC — never analysis input.
 * Each entry violates exactly one rule from docs/DATA_INTEGRITY.md §4.1.
 */
export function loadInvalidBars(): Array<RawBar & { _violates: string }> {
  return (JSON.parse(readFileSync(join(FIXTURES, 'invalid-bars.json'), 'utf8')) as {
    bars: Array<RawBar & { _violates: string }>
  }).bars
}
