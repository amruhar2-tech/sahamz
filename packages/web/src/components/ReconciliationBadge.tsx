import { Link } from 'react-router-dom'

/**
 * `<ReconciliationBadge>` (`UI-008`). `DATA_INTEGRITY.md`, `ADR-014`, `ADR-011`.
 *
 * Beside the ticker on the watchlist and in the detail header, when the stock's latest
 * reconciliation against the reference source did not pass. On production today that is
 * GOOGL: `FAILED`, while its status is `OK`. Before this, only `/api/data-status` said so.
 *
 * IT DESCRIBES AND NEVER INSTRUCTS (`ADR-011`). It states a fact about the data. It does
 * not tell the reader what to do about the stock.
 *
 * THE WORDS ARE THE READER'S, NOT THE PIPELINE'S (`UX-007`, `ADR-024`). It used to read
 * "Rekonsiliasi gagal", which the owner could neither understand nor act on — and it is
 * the one badge in the product that appears beside a stock without explaining itself. A
 * word nobody knows does not warn anybody.
 *
 * IT SAYS ONLY WHAT IS ESTABLISHED, WHICH IS LESS THAN IT IS TEMPTING TO SAY. On
 * production this badge appears on exactly one stock, GOOGL, and `DATA-012` records what
 * is measured about it and what is not: the cause is a strong suspect and is **not
 * proven**, and the stored `max_divergence_pct` is a fraction taken over every compared
 * field, volume included, without recording which. So the badge does NOT say the
 * difference is small, does NOT say it is old, and does NOT say the cause is known —
 * three sentences that would each be an invention, and the first two of which this author
 * wrote before measuring. It says what happened and where to look.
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

/**
 * What the badge means, in a sentence, for a reader who has never heard the word
 * "reconciliation" — which is the reader this product is for (`PRD.md §3`).
 *
 * Every clause here is either a definition of the check or a statement of its outcome.
 * Nothing claims how large the difference is, how old it is, or why it happened; see the
 * header.
 */
const EXPLANATION = {
  FAILED:
    'Harga saham ini kami cocokkan dengan sumber kedua, dan sebagian hari tidak sama. '
    + 'Sebabnya belum diketahui, jadi angkanya tetap ditampilkan apa adanya.',
  OTHER:
    'Harga saham ini biasanya kami cocokkan dengan sumber kedua. Untuk saham ini '
    + 'pencocokan itu belum selesai.',
} as const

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
  // `FAILED` is the only status the job stores besides `PASSED` and `SKIPPED`, but the
  // column is free text, so an unknown one is named as stored rather than guessed at.
  const label = reconciliation.status === 'FAILED'
    ? 'Harga tidak cocok'
    : reconciliation.status === 'SKIPPED'
      ? 'Harga belum dicek'
      : `Pencocokan harga: ${reconciliation.status.toLowerCase()}`
  const explained = reconciliation.status === 'FAILED' ? 'FAILED' : 'OTHER'
  return (
    <Link
      to="/data"
      data-reconciliation={reconciliation.status}
      title={`${EXPLANATION[explained]} Diperiksa ${date}.`}
      // `touch-target`: a 44px hit area on a phone without redrawing the badge (`UX-005`).
      className="touch-target ml-2 inline-block border border-warning px-1 align-middle font-ui text-xs uppercase tracking-wide text-warning"
    >
      {label}
      {/*
        The same sentence to a screen reader and to a mouse (`title`), because the label is
        three words and three words cannot carry this on their own.
      */}
      <span className="sr-only">{' '}— {EXPLANATION[explained]} Diperiksa {date}. Rinciannya di halaman Status data.</span>
    </Link>
  )
}
