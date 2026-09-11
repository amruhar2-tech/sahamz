import { Link } from 'react-router-dom'

/**
 * `<ReconciliationBadge>` (`UI-008`). `DATA_INTEGRITY.md`, `ADR-014`, `ADR-011`.
 *
 * Beside the ticker on the watchlist and in the detail header, when the stock's latest
 * reconciliation against the reference source did not pass. On production today that is
 * GOOGL: `FAILED`, while its status is `OK`. Before this, only `/api/data-status` said so.
 *
 * IT DESCRIBES AND NEVER INSTRUCTS (`ADR-011`). "Rekonsiliasi gagal" is a fact about the
 * data. It does not tell the reader what to do about the stock.
 *
 * IT DOES NOT SUPPRESS ANYTHING. `status` is what gates analysis. `ADR-014` requires a
 * failure to be confirmed before it is acted on, so the base rate beside this badge is
 * still published; the badge is how the reader learns to weigh it.
 *
 * Styled as `<EvidenceBadge>` is — 11px, uppercase, 1px border, no fill — in `--warning`,
 * the token `DESIGN_SYSTEM.md §2` reserves for data that needs a second look. The word
 * carries the meaning; the colour only repeats it. It links to the data status page, where
 * the divergence counts are.
 *
 * `PASSED` renders nothing, and so does a stock never reconciled: the absence of a run is
 * `/data`'s to report, not a warning to hang on every row.
 */

export interface Reconciliation {
  readonly status: string
  /** ISO 8601 instant of the run. */
  readonly runAt: string
}

export function ReconciliationBadge(
  { reconciliation }: { reconciliation?: Reconciliation | undefined },
): React.JSX.Element | null {
  if (reconciliation === undefined || reconciliation.status === 'PASSED') return null
  const date = reconciliation.runAt.slice(0, 10)
  const label = reconciliation.status === 'FAILED'
    ? 'Rekonsiliasi gagal'
    : `Rekonsiliasi ${reconciliation.status.toLowerCase()}`
  return (
    <Link
      to="/data"
      data-reconciliation={reconciliation.status}
      // `touch-target`: a 44px hit area on a phone without redrawing the badge (`UX-005`).
      className="touch-target ml-2 inline-block border border-warning px-1 align-middle font-ui text-xs uppercase tracking-wide text-warning"
    >
      {label}
      <span className="sr-only">
        {' '}— pemeriksaan silang terakhir terhadap sumber pembanding, {date}; rincian di halaman
        Status data
      </span>
    </Link>
  )
}
