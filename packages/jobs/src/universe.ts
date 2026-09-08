/**
 * MVP universe (docs/PRD.md §2). US equities only; Indonesia is Phase 2 (ADR-002).
 *
 * Adding a ticker must be a database row plus one ingestion run, never a code change.
 * This list is the SEED for that table, not a hardcoded dependency — nothing downstream
 * reads it. DATA-006 tests that property.
 */
export interface UniverseEntry {
  readonly ticker: string
  readonly name: string
  readonly sector: string
}

export const MVP_UNIVERSE: readonly UniverseEntry[] = [
  { ticker: 'NVDA',  name: 'NVIDIA Corporation',        sector: 'Semiconductors' },
  { ticker: 'GOOGL', name: 'Alphabet Inc. Class A',     sector: 'Interactive Media' },
  { ticker: 'AAPL',  name: 'Apple Inc.',                sector: 'Consumer Electronics' },
  { ticker: 'MSFT',  name: 'Microsoft Corporation',     sector: 'Software' },
  { ticker: 'AMZN',  name: 'Amazon.com, Inc.',          sector: 'Internet Retail' },
  { ticker: 'META',  name: 'Meta Platforms, Inc.',      sector: 'Interactive Media' },
  { ticker: 'TSLA',  name: 'Tesla, Inc.',               sector: 'Automobiles' },
  { ticker: 'AMD',   name: 'Advanced Micro Devices',    sector: 'Semiconductors' },
  { ticker: 'AVGO',  name: 'Broadcom Inc.',             sector: 'Semiconductors' },
  { ticker: 'INTC',  name: 'Intel Corporation',         sector: 'Semiconductors' },
  { ticker: 'PLTR',  name: 'Palantir Technologies',     sector: 'Software' },
  { ticker: 'WDC',   name: 'Western Digital',           sector: 'Computer Hardware' },
]
