import { count, percent, points } from '../format.js'

/**
 * The calibration curve of the CONDITIONAL engine (`PERF-003`). `METHODOLOGY.md §10`,
 * `DESIGN_SYSTEM.md §6`.
 *
 * The question it answers, stated because `DESIGN_SYSTEM.md §1` bans a chart that does not
 * answer one: **when the engine said about this much, how often did it happen?**
 *
 * IT IS THE ENGINE'S CURVE, NOT THE BASE RATE'S (`API.md §4`, `basis: "conditional"`).
 * Shown unlabelled on a page about a product that publishes base rates, it would attach a
 * measurement of the retired claim to the number that ships.
 *
 * A RISING CURVE IS NOT EVIDENCE OF SKILL, and the text says so. The curve pools 36 cells
 * with very different base rates; a model predicting each cell's base rate and nothing else
 * would draw the same monotone shape. Skill is the statistic that tests the conditioning.
 *
 * One series, so no legend and no categorical colour: the line is `--text-primary`, the
 * perfect-calibration diagonal `--text-muted` dashed, the grid horizontal only in
 * `--border` (`§6`). The table beside it carries every number the chart draws — the chart
 * is never the only carrier of a fact — so the SVG is hidden from assistive technology and
 * the `<figcaption>` states the reading in words.
 */

export interface CalibrationBin {
  readonly bin: number
  /** `null` for a decile the engine never used: computed, genuinely empty. */
  readonly pred: number | null
  readonly obs: number | null
  readonly n: number
}

const SIZE = 320
const PAD = { left: 44, right: 12, top: 12, bottom: 36 }
const PLOT = SIZE - PAD.left - PAD.right
const TICKS = [0, 0.25, 0.5, 0.75, 1] as const

const x = (p: number): number => PAD.left + p * PLOT
const y = (p: number): number => PAD.top + (1 - p) * PLOT

export function CalibrationCurve({ bins }: { bins: readonly CalibrationBin[] }): React.JSX.Element {
  const used = bins.filter(
    (b): b is CalibrationBin & { pred: number; obs: number } => b.pred !== null && b.obs !== null && b.n > 0)
  if (used.length === 0) {
    return <p className="mt-1 text-xs text-text-muted">Belum ada kurva kalibrasi untuk backtest ini.</p>
  }
  const top = used[used.length - 1]!
  const path = used.map((b, i) => `${i === 0 ? 'M' : 'L'}${x(b.pred).toFixed(1)},${y(b.obs).toFixed(1)}`).join(' ')

  return (
    <>
      <p className="mt-1 max-w-prose text-xs text-text-secondary">
        Saat mesin bilang sekian persen, seberapa sering itu benar-benar terjadi? Pada pita
        tertinggi mesin bilang <span className="font-num tabular-nums">{percent(top.pred)}</span>;
        yang terjadi <span className="font-num tabular-nums">{percent(top.obs)}</span>. Titik di bawah
        garis putus-putus berarti mesin terlalu yakin. Kurva yang naik bukan bukti kemampuan:
        mesin yang hanya menebak angka dasar tiap sel akan menggambar bentuk yang sama. Yang
        menguji kemampuan adalah skor di atas.
      </p>
      <div className="mt-2 flex flex-wrap items-start gap-8">
        <figure className="w-full max-w-xs">
          <svg viewBox={`0 0 ${SIZE} ${SIZE}`} className="h-auto w-full" aria-hidden="true">
            {TICKS.map((t) => (
              <g key={t}>
                <line x1={x(0)} x2={x(1)} y1={y(t)} y2={y(t)} className="stroke-border" strokeWidth={1} />
                <text x={PAD.left - 6} y={y(t)} dy="0.35em" textAnchor="end"
                  className="fill-text-muted font-num text-xs">{percent(t, 0)}</text>
                <text x={x(t)} y={SIZE - PAD.bottom + 16} textAnchor="middle"
                  className="fill-text-muted font-num text-xs">{percent(t, 0)}</text>
              </g>
            ))}
            <line x1={x(0)} y1={y(0)} x2={x(1)} y2={y(1)}
              className="stroke-text-muted" strokeWidth={1} strokeDasharray="4 4" />
            <path d={path} className="fill-none stroke-text-primary" strokeWidth={2} />
            {used.map((b) => (
              <g key={b.bin}>
                {/* Hover: a native tooltip on a target larger than the mark. */}
                <circle cx={x(b.pred)} cy={y(b.obs)} r={10} className="fill-transparent">
                  <title>
                    {`Mesin bilang ${percent(b.pred)} · terjadi ${percent(b.obs)} · ${count(b.n)} prediksi`}
                  </title>
                </circle>
                <circle cx={x(b.pred)} cy={y(b.obs)} r={4}
                  className="pointer-events-none fill-text-primary stroke-bg" strokeWidth={2} />
              </g>
            ))}
            <text x={x(0.5)} y={SIZE - 4} textAnchor="middle" className="fill-text-muted text-xs">
              Kata mesin
            </text>
            <text x={12} y={y(0.5)} textAnchor="middle" transform={`rotate(-90 12 ${y(0.5)})`}
              className="fill-text-muted text-xs">
              Yang terjadi
            </text>
          </svg>
          <figcaption className="sr-only">
            Kurva kalibrasi mesin kondisional, {count(used.length)} pita. Pada pita tertinggi
            mesin bilang {percent(top.pred)} dan yang terjadi {percent(top.obs)}. Angka setiap
            pita ada di tabel sebelahnya.
          </figcaption>
        </figure>

        <div className="overflow-x-auto">
          <table className="stack-md border-collapse text-sm">
            <caption className="sr-only">
              Setiap pita kalibrasi: yang dikatakan mesin, yang terjadi, selisihnya, dan jumlah prediksi.
            </caption>
            <thead>
              <tr className="border-b border-border-strong">
                {['Pita', 'Kata mesin', 'Yang terjadi', 'Selisih', 'Prediksi'].map((h, i) => (
                  <th key={h} scope="col"
                    className={`px-3 py-1 text-xs uppercase tracking-wide text-text-muted ${i === 0 ? 'text-left' : 'text-right'}`}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {bins.map((b) => (
                <tr key={b.bin} className="border-b border-border">
                  <th scope="row" className="px-3 py-1 text-left font-num text-text-secondary">
                    {count(b.bin * 10)}–{count((b.bin + 1) * 10)}%
                  </th>
                  {b.pred === null || b.obs === null ? (
                    // A decile the engine never used. Said in words, never a 0.
                    <td data-label="Kata mesin" colSpan={3} className="px-3 py-1 text-right text-xs text-text-muted">tidak dipakai</td>
                  ) : (
                    <>
                      <td data-label="Kata mesin" className="px-3 py-1 text-right font-num tabular-nums text-text-primary">{percent(b.pred)}</td>
                      <td data-label="Yang terjadi" className="px-3 py-1 text-right font-num tabular-nums text-text-primary">{percent(b.obs)}</td>
                      <td data-label="Selisih" className="px-3 py-1 text-right font-num tabular-nums text-text-secondary">{points(b.obs - b.pred)}</td>
                    </>
                  )}
                  <td data-label="Prediksi" className="px-3 py-1 text-right font-num tabular-nums text-text-secondary">{count(b.n)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </>
  )
}
