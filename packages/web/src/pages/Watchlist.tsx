import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Delta } from '../components/Delta.js'
import { ColumnGuide, Orientation } from '../components/Orientation.js'
import { Prose } from '../components/Prose.js'
import { ProbabilityCells } from '../components/Probability.js'
import { ReconciliationBadge, type Reconciliation } from '../components/ReconciliationBadge.js'
import { TOUCH_INLINE } from '../components/touch.js'
import type { EvidenceLevel, NEffUnit } from '../index.js'
import { price } from '../format.js'
import { NAV_ROUTES } from '../shell/routes.js'

/**
 * The watchlist table (`UI-003`). `PRD.md §5.1`, `DESIGN_SYSTEM.md §5`.
 *
 * **The table IS the page.** No hero, no summary cards, no "Overview" heading over a
 * table that already has a name.
 *
 * **NO SCORE COLUMN, NO HEADLINE COLUMN, NO CONDITIONAL FIGURE** (`ADR-019`,
 * `PRD.md §6` rule 6). `ADR-018` retired the conditional claim after Phase 5 measured it
 * at −5.09% skill against the number in the probability column, and a dashboard column is
 * the most likely place for it to come back. The columns are fixed in `COLUMNS` below and
 * a test asserts the set.
 *
 * **EVERY PROBABILITY CARRIES ITS INTERVAL AND `n_eff` IN THE ROW.** `PRD.md §5.1`: "a
 * probability never appears alone, in a table least of all". They are rendered by
 * `ProbabilityCells`, which takes the same props the block form does — so a cell cannot
 * hold a number the row has no evidence for.
 */

export interface WatchlistRow {
  readonly ticker: string
  readonly name: string
  readonly status: string
  /** The latest reconciliation (`UI-008`). Absent if the stock was never reconciled. */
  readonly reconciliation?: Reconciliation
  readonly quote?: {
    readonly price: number
    readonly changePercent: number
    readonly asOf: string
  }
  readonly signal?: {
    readonly evidence: EvidenceLevel
    readonly probability?: {
      readonly value: number
      readonly target: number
      readonly horizonDays: number
      readonly metric: 'touch'
      readonly sampleSize: number
      readonly effectiveSampleSize: number
      readonly nEffUnit: NEffUnit
      readonly ci: { readonly low: number; readonly high: number }
      /**
       * `'base_rate'` and nothing else (`API.md §2`).
       *
       * Required, and narrowed to one literal, so `PRD.md §6` rule 6 is enforced on this
       * side too: if the endpoint ever started serving a conditional figure in this slot,
       * the payload would stop matching the type the table renders. Rule 6 says the
       * conditional figure is never rendered as the answer, and a dashboard column is the
       * likeliest place for that to happen quietly.
       */
      readonly basis: 'base_rate'
    }
  }
}

type SortKey = 'ticker' | 'price' | 'change' | 'probability' | 'nEff'
type Direction = 'ascending' | 'descending'

interface Column {
  readonly key: SortKey | null
  readonly label: string
  /** Numbers are right-aligned so digits line up and columns are comparable (`§3`). */
  readonly numeric: boolean
}

/**
 * The columns, fixed. `PRD.md §5.1`:
 * `ticker · name · price · Δ% · P(target|horizon) · CI · n_eff · evidence badge`.
 */
const COLUMNS: readonly Column[] = Object.freeze([
  { key: 'ticker', label: 'Kode', numeric: false },
  { key: null, label: 'Nama', numeric: false },
  { key: 'price', label: 'Harga', numeric: true },
  { key: 'change', label: 'Perubahan', numeric: true },
  { key: 'probability', label: 'Pernah menyentuh +5% dalam 30 hari', numeric: true },
  { key: null, label: 'Kisaran angkanya', numeric: true },
  { key: 'nEff', label: 'Periode terpisah', numeric: true },
  { key: null, label: 'Bukti', numeric: false },
])

/** The dashboard's name, from the route table — never spelled a second time here. */
const TITLE = NAV_ROUTES[0]!.title

export interface WatchlistProps {
  readonly rows: readonly WatchlistRow[]
}

export function Watchlist({ rows }: WatchlistProps): React.JSX.Element {
  const [sort, setSort] = useState<{ key: SortKey; direction: Direction }>(
    { key: 'ticker', direction: 'ascending' },
  )

  const sorted = useMemo(() => sortRows(rows, sort.key, sort.direction), [rows, sort])

  // An empty list is said in words, not drawn as a table of headers with nothing under
  // them, which reads as a page that failed to load (`UX-004`).
  if (rows.length === 0) {
    return (
      <>
        <h1 className="mb-4 text-md text-text-primary">{TITLE}</h1>
        <Orientation />
        <p className="text-sm text-text-secondary">Belum ada saham aktif di daftar ini.</p>
      </>
    )
  }

  const toggle = (key: SortKey): void => {
    setSort((current) =>
      current.key === key
        ? { key, direction: current.direction === 'ascending' ? 'descending' : 'ascending' }
        : { key, direction: key === 'ticker' ? 'ascending' : 'descending' })
  }

  return (
    <>
      <h1 className="mb-4 text-md text-text-primary">{TITLE}</h1>
      <Orientation />
      <div className="overflow-x-auto">
        <table className="stack-md w-full border-collapse text-sm">
          <caption className="sr-only">
            Dua belas saham: seberapa sering harganya pernah naik 5% dalam 30 hari bursa,
            kisaran angka itu, berapa periode terpisah yang menopangnya, dan seberapa kuat
            buktinya.
          </caption>
          <thead>
            <tr className="border-b border-border-strong">
              {COLUMNS.map((column) => (
                <th
                  key={column.label}
                  scope="col"
                  // A real `aria-sort`, and only on the column actually sorted — putting
                  // `none` on every other column is what the attribute is for.
                  {...(column.key !== null && sort.key === column.key
                    ? { 'aria-sort': sort.direction }
                    : column.key !== null ? { 'aria-sort': 'none' as const } : {})}
                  className={`px-3 py-2 text-xs uppercase tracking-wide text-text-muted ${
                    column.numeric ? 'text-right' : 'text-left'
                  }`}
                >
                  {/*
                    `<Prose>`: a header like "Pernah naik 5% dalam 30 hari" carries two
                    numbers, and `DESIGN_SYSTEM.md §3` says every number in the product is
                    in `--font-num`, with no exception for the ones inside a sentence.
                    `G4` #4 measures it in a real browser. The plain label is kept as the
                    key and the sort target — it is a string, not a rendered tree.
                  */}
                  {column.key === null ? <Prose>{column.label}</Prose> : (
                    // A real <button>: focusable, activated by Enter AND Space, and
                    // announced as a button. A <th> with onClick is none of those.
                    <button
                      type="button"
                      onClick={() => { toggle(column.key as SortKey) }}
                      className={`${TOUCH_INLINE} text-xs uppercase tracking-wide text-text-muted`}
                    >
                      <Prose>{column.label}</Prose>
                      <span aria-hidden="true">
                        {sort.key === column.key ? (sort.direction === 'ascending' ? ' ↑' : ' ↓') : ''}
                      </span>
                    </button>
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {sorted.map((row) => (
              // No zebra striping (`DESIGN_SYSTEM.md §5`): a 1px border between rows and
              // a hover surface is enough, and stripes fight the numbers for attention.
              <tr key={row.ticker} className="border-b border-border hover:bg-surface-raised">
                <th scope="row" className="px-3 py-2 text-left font-num text-text-primary">
                  <Link to={`/stocks/${row.ticker}`} className={TOUCH_INLINE}>{row.ticker}</Link>
                  <ReconciliationBadge reconciliation={row.reconciliation} />
                </th>
                <td data-label="Nama" className="px-3 py-2 text-text-secondary">{row.name}</td>
                <td data-label="Harga" className="px-3 py-2 text-right font-num tabular-nums text-text-primary">
                  {row.quote === undefined ? '—' : price(row.quote.price)}
                </td>
                <td data-label="Perubahan" className="px-3 py-2 text-right">
                  {row.quote === undefined
                    ? <span className="font-num text-text-muted">—</span>
                    : <Delta value={row.quote.changePercent} label={`Perubahan ${row.ticker}`} />}
                </td>
                {row.signal?.probability === undefined
                  ? <UnavailableCells status={row.status} evidence={row.signal?.evidence} />
                  : <ProbabilityCells {...row.signal.probability} evidence={row.signal.evidence} />}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ColumnGuide />
    </>
  )
}

/**
 * A row with no publishable claim.
 *
 * `PRD.md §6` rule 5: never `0`, never a spinner that never resolves. An em dash and the
 * reason — either the evidence gate declined to claim, or the stock is not analysable at
 * all (`API.md §1`, `TICKER_NOT_ANALYSABLE`), which are different facts and read
 * differently.
 */
function UnavailableCells(
  { status, evidence }: { status: string; evidence: EvidenceLevel | undefined },
): React.JSX.Element {
  const reason = evidence === 'INSUFFICIENT' ? 'Bukti tidak cukup' : `Status ${status}`
  return (
    <>
      <td data-label="Pernah menyentuh +5% dalam 30 hari" className="px-3 py-2 text-right font-num text-text-muted">—</td>
      <td data-label="Kisaran angkanya" className="px-3 py-2 text-right font-num text-text-muted">—</td>
      <td data-label="Periode terpisah" className="px-3 py-2 text-right font-num text-text-muted">—</td>
      <td data-label="Bukti" className="px-3 py-2 text-xs text-text-muted">{reason}</td>
    </>
  )
}

/**
 * Sorting.
 *
 * **The probability column sorts on the POINT ESTIMATE and the interval stays visible
 * in every row** (`PRD.md §5.1`). That is deliberate and it is a compromise stated in the
 * spec: ranking by point estimate implies an order the intervals often do not support, so
 * the interval is never hidden — the reader can see that the top row's lead is not
 * significant. Sorting by interval width, or refusing to sort at all, were both worse:
 * the first invents a ranking nobody asked for, the second removes a real affordance.
 *
 * Rows with nothing to rank sink to the bottom in either direction rather than sorting as
 * zero, because a missing claim is not a low one.
 */
export function sortRows(
  rows: readonly WatchlistRow[], key: SortKey, direction: Direction,
): WatchlistRow[] {
  const sign = direction === 'ascending' ? 1 : -1
  const value = (row: WatchlistRow): number | string | null => {
    switch (key) {
      case 'ticker': return row.ticker
      case 'price': return row.quote?.price ?? null
      case 'change': return row.quote?.changePercent ?? null
      case 'probability': return row.signal?.probability?.value ?? null
      case 'nEff': return row.signal?.probability?.effectiveSampleSize ?? null
    }
  }

  return [...rows].sort((a, b) => {
    const left = value(a)
    const right = value(b)
    if (left === null && right === null) return a.ticker < b.ticker ? -1 : 1
    if (left === null) return 1        // missing sinks, in both directions
    if (right === null) return -1
    if (typeof left === 'string' || typeof right === 'string') {
      return sign * String(left).localeCompare(String(right))
    }
    // Ties broken by ticker so the order is total and a re-render cannot reshuffle rows.
    return sign * (left - right) || (a.ticker < b.ticker ? -1 : 1)
  })
}
