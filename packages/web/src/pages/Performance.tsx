import { Link } from 'react-router-dom'
import { CalibrationCurve, type CalibrationBin } from '../components/CalibrationCurve.js'
import { TOUCH_INLINE } from '../components/touch.js'
import { count, decimal, signedPercent, signedPoints } from '../format.js'

/**
 * `/performance` (`PERF-003`). `PRD.md §5.3`, `METHODOLOGY.md §10`, `ADR-018`, `ADR-022`.
 *
 * THE PAGE OPENS WITH THE NEGATIVE FINDING, ABOVE THE FOLD. `PROD-001` promoted this task
 * because a performance page that leads with a calibration curve and mentions the base rate
 * at the bottom is the most tempting failure this project has. So the order is the argument:
 *
 *   FINDING     conditioning was tested and does not help: skill, partitions, edge, ADRs
 *   BY TICKER   all twelve, each with its n
 *   BY ERA      all fifteen, each with its n
 *   BY CELL     all thirty-six, and the pooled ECE put in its place
 *   BENCHMARKS  the bar the model had to clear, on the identical predictions
 *   CALIBRATION the retired engine's curve, labelled as the engine's
 *   DECISIONS   what was decided because of this, where the finding's links land
 *
 * `/api/performance` puts `finding` first for the same reason (`API-006`), and
 * `fold.test.ts` measures the finding above the fold in a real browser.
 *
 * SKILL IS NEVER SHOWN WITHOUT EDGE BESIDE IT, AND EDGE NEVER WITHOUT SKILL
 * (`METHODOLOGY.md §10`). Edge is a first moment, skill a second; they disagree in sign on
 * 9 of 15 eras. The engine moves away from the base rate in both directions, so its mean
 * edge sits near zero and reads as "no effect", when skill says the deviations carry no
 * information at all. Every block and every row that renders one renders the other, and a
 * test walks the DOM to hold that.
 *
 * THE EDGE INTERVAL IS A LOWER BOUND AND IS LABELLED ONE, EVERYWHERE IT APPEARS
 * (`ADR-022`). `BACK-010`'s pre-registered check found the dependence between predictions
 * runs past the block length, so the stored interval is too narrow. The naive interval on
 * `N` is never served by the API and never computed here — it would have turned a mean edge
 * indistinguishable from zero into a "significant" negative one.
 *
 * `<Delta>` IS NOT USED for skill or edge, for the reason `<ConditionalDisclosure>` gives: a
 * negative skill is not a price falling, and colouring it red would read as a bearish signal
 * about a stock. Signs are explicit and the colour is a text token.
 *
 * NO NUMBER ON THIS PAGE IS WRITTEN IN THE SOURCE. Every figure comes from the payload, and
 * a test fails on a decimal literal here. The finding is also rendered from `verdict` rather
 * than assumed: if a future run measured positive skill, this page would say so.
 */

export type Verdict = 'no_skill' | 'positive_skill'

export interface EdgeInterval {
  readonly low: number
  readonly high: number
  readonly uncertainty: 'lower_bound'
}

export interface PerformanceRow {
  readonly key?: string
  readonly horizon?: number
  readonly target?: number
  readonly metric?: 'touch' | 'end_above'
  readonly n: number
  /** Absent only if the base rate scored a perfect 0 (`API.md §7`). */
  readonly brierSkillScore?: number
  readonly verdict?: Verdict
  readonly brier: number
  readonly ece: number
  readonly meanEdge: number
  /** Absent below the gate: fewer than ten blocks (`ADR-022`). */
  readonly edgeCi?: EdgeInterval
  readonly baselines?: {
    readonly brier: { readonly baseRate: number; readonly alwaysReached: number; readonly random: number }
    readonly buyHoldReturn: number
  }
}

export interface PositiveCount { readonly positive: number; readonly of: number }

export interface PerformanceData {
  readonly finding: {
    readonly brierSkillScore: number
    readonly verdict: Verdict
    readonly cells: PositiveCount
    readonly tickers: PositiveCount
    readonly eras: PositiveCount
    readonly decisions: readonly string[]
  }
  readonly runId: number
  readonly modelVersion: string
  readonly featureVersion: string
  readonly overall: PerformanceRow
  readonly calibration: { readonly basis: 'conditional'; readonly bins: readonly CalibrationBin[] }
  readonly byTicker: readonly PerformanceRow[]
  readonly byEra: readonly PerformanceRow[]
  readonly cells: readonly PerformanceRow[]
}

/** The sections, in order. Exported so the order is testable as data. */
export const PERFORMANCE_SECTIONS = Object.freeze([
  'finding', 'by-ticker', 'by-era', 'by-cell', 'benchmarks', 'calibration', 'decisions',
] as const)

/**
 * What each decision the finding cites actually decided, in words the reader can check
 * against the numbers above it. The repository is private, so a link out to
 * `docs/DECISIONS.md` would be a dead link for every reader; the finding's links land here
 * instead, on this page, where they always resolve.
 *
 * `ADR-022` is not in `finding.decisions` — it governs the edge interval, not the finding —
 * but the lower-bound label cites it, so it is summarised too.
 */
const DECISIONS: Readonly<Record<string, { readonly title: string; readonly body: string }>> = {
  'ADR-016': {
    title: 'Bobot fitur tetap sama',
    body: 'Enam belas susunan bobot fitur didaftarkan sebelum pengujian, dipilih pada data '
      + 'lama dan diuji pada data sesudahnya. Pemenangnya unggul lebih tipis daripada sebaran '
      + 'antar-kandidat, jadi bobot tidak diubah. Menimbang ulang fitur bukan jalan keluarnya.',
  },
  'ADR-017': {
    title: 'Lingkungan analog tetap',
    body: 'Lima konfigurasi — dari yang longgar hingga lima kali lebih ketat — diuji di luar '
      + 'sampel. Skornya tetap negatif di semuanya, dan mengetatkan justru memperburuk '
      + 'kalibrasi karena analog yang lebih sedikit berarti episode yang lebih sedikit.',
  },
  'ADR-018': {
    title: 'Sahamz melaporkan angka dasar',
    body: 'Karena mengondisikan pada keadaan hari ini tidak membantu, angka yang tampil di setiap '
      + 'halaman saham adalah frekuensi historis tanpa syarat, dengan jumlah jendela independen '
      + 'dan rentang kepercayaannya. Mesin kemiripan tetap dihitung dan tetap ditampilkan — '
      + 'sebagai temuan negatif, tidak pernah sebagai jawaban.',
  },
  'ADR-022': {
    title: 'Rentang selisih adalah batas bawah',
    body: 'Rentang selisih rata-rata dihitung dengan bootstrap per blok waktu, karena prediksi '
      + 'yang berdekatan tidak independen. Pemeriksaan yang didaftarkan sebelumnya menemukan '
      + 'ketergantungan itu berlanjut melampaui panjang blok, jadi rentang yang tersimpan terlalu '
      + 'sempit dan hanya boleh dibaca sebagai batas bawah ketidakpastian. Rentang naif, yang '
      + 'menganggap setiap prediksi independen, tidak pernah ditampilkan.',
  },
}

const LOWER_BOUND = 'batas bawah ketidakpastian'

export interface PerformanceProps {
  readonly data: PerformanceData
}

export function Performance({ data }: PerformanceProps): React.JSX.Element {
  const { finding, overall } = data
  const cited = [...finding.decisions, ...(finding.decisions.includes('ADR-022') ? [] : ['ADR-022'])]
  const pooledEceBeats = data.cells.filter((cell) => cell.ece > overall.ece).length

  return (
    <article>
      <h1 className="text-md text-text-primary">Performa model</h1>
      <p className="mt-1 font-num text-xs text-text-muted">
        Backtest {count(data.runId)} · {data.modelVersion} · {data.featureVersion}
      </p>

      {/* FINDING — first, above the fold. See the header. */}
      <section id="finding" aria-labelledby="finding-h" className="mt-4 border-t border-border-strong pt-4">
        <p className="text-xs uppercase tracking-wide text-text-muted">
          Temuan · diuji pada <span className="font-num">{count(overall.n)}</span> prediksi walk-forward
        </p>
        <h2 id="finding-h" className="mt-1 text-lg font-semibold text-text-primary">
          {finding.verdict === 'no_skill'
            ? 'Mengondisikan pada keadaan hari ini tidak membantu.'
            : 'Mengondisikan pada keadaan hari ini membantu, secara keseluruhan.'}
        </h2>
        <p className="mt-2 max-w-prose text-base text-text-secondary">
          {finding.verdict === 'no_skill'
            ? 'Sahamz menguji apakah mesin kemiripan — mencari hari-hari historis yang mirip '
              + 'dengan hari ini — memperbaiki angka dasar tiap saham. Tidak: hasilnya lebih '
              + 'buruk daripada angka dasar itu sendiri. Karena itu angka yang Sahamz tampilkan '
              + 'adalah angka dasar.'
            : 'Sahamz menguji apakah mesin kemiripan memperbaiki angka dasar tiap saham, dan '
              + 'secara keseluruhan skornya di atas angka dasar. Rincian per bagian di bawah '
              + 'menunjukkan di mana itu berlaku dan di mana tidak.'}
        </p>

        <div className="mt-4 grid gap-6 sm:grid-cols-3">
          <div data-q="skill">
            <p className="text-xs uppercase tracking-wide text-text-muted">Skor terhadap angka dasar</p>
            <p className="font-num text-lg tabular-nums text-warning">
              {signedPercent(finding.brierSkillScore, 2)}
            </p>
            <p className="text-xs text-text-secondary">
              skor Brier mesin kemiripan dibanding angka dasar; di bawah nol berarti lebih buruk
              daripada sekadar memakai angka dasar
            </p>
          </div>

          <div data-q="edge">
            <p className="text-xs uppercase tracking-wide text-text-muted">Selisih rata-rata</p>
            <p className="font-num text-base tabular-nums text-text-secondary">
              {signedPoints(overall.meanEdge)} poin
            </p>
            <p className="text-xs text-text-secondary">
              {overall.edgeCi === undefined
                ? 'Rentang tidak dihitung: kurang dari sepuluh blok waktu.'
                : (
                  <>
                    rentang <span className="font-num">95%</span>{' '}
                    <span className="font-num tabular-nums">
                      {signedPoints(overall.edgeCi.low)} hingga {signedPoints(overall.edgeCi.high)} poin
                    </span>{' '}
                    — <a href="#adr-022" className="underline">{LOWER_BOUND}</a>
                  </>
                )}
            </p>
          </div>

          <div>
            <p className="text-xs uppercase tracking-wide text-text-muted">Bagian dengan skor positif</p>
            <ul className="font-num text-base tabular-nums text-text-primary">
              <li>{count(finding.tickers.positive)} dari {count(finding.tickers.of)} <span className="font-ui text-xs text-text-secondary">saham</span></li>
              <li>{count(finding.eras.positive)} dari {count(finding.eras.of)} <span className="font-ui text-xs text-text-secondary">era tiga tahun</span></li>
              <li>{count(finding.cells.positive)} dari {count(finding.cells.of)} <span className="font-ui text-xs text-text-secondary">sel horizon × hasil</span></li>
            </ul>
          </div>
        </div>

        {finding.verdict === 'no_skill' ? (
          <p className="mt-4 max-w-prose text-xs text-text-secondary">
            Selisih rata-rata mendekati nol karena mesin menyimpang dari angka dasar ke dua arah
            dan hasilnya saling menutup. Skor mengukur apakah penyimpangan itu membawa informasi
            tentang apa yang kemudian terjadi — dan tidak. Karena itu keduanya selalu tampil
            berdampingan: selisih saja akan terbaca sebagai &ldquo;tidak berpengaruh&rdquo;, padahal
            yang terukur lebih buruk dari itu.
          </p>
        ) : null}

        <p className="mt-2 text-xs text-text-secondary">
          Diputuskan karena temuan ini:{' '}
          {finding.decisions.map((id, i) => (
            <span key={id}>
              {i === 0 ? '' : ' · '}
              <a href={`#${anchor(id)}`} className="underline">
                <span className="font-num">{id}</span> {DECISIONS[id]?.title ?? ''}
              </a>
            </span>
          ))}
        </p>
      </section>

      <section id="by-ticker" aria-labelledby="by-ticker-h" className="mt-6 border-t border-border pt-4">
        <h2 id="by-ticker-h" className="text-xs uppercase tracking-wide text-text-muted">
          Per saham · {count(data.byTicker.length)}, semuanya ditampilkan
        </h2>
        <p className="mt-1 max-w-prose text-xs text-text-secondary">
          Rentang selisih yang tidak mencakup nol berarti angka kondisional bergeser dari angka
          dasar di bagian itu — bukan bahwa ia membawa informasi. Itu pertanyaan skor, yang
          tampil di sampingnya.
        </p>
        <PartitionTable
          rows={data.byTicker}
          head="Saham"
          caption="Skor dan selisih mesin kemiripan per saham, dengan jumlah prediksinya."
          label={(row) => <Link to={`/stocks/${row.key ?? ''}`} className={`${TOUCH_INLINE} underline`}>{row.key}</Link>}
        />
      </section>

      <section id="by-era" aria-labelledby="by-era-h" className="mt-6 border-t border-border pt-4">
        <h2 id="by-era-h" className="text-xs uppercase tracking-wide text-text-muted">
          Per era tiga tahun · {count(data.byEra.length)}, semuanya ditampilkan
        </h2>
        <PartitionTable
          rows={data.byEra}
          head="Era"
          caption="Skor dan selisih mesin kemiripan per era tiga tahun, dengan jumlah prediksinya."
          label={(row) => (row.key ?? '').replace('-', '–')}
        />
      </section>

      <section id="by-cell" aria-labelledby="by-cell-h" className="mt-6 border-t border-border pt-4">
        <h2 id="by-cell-h" className="text-xs uppercase tracking-wide text-text-muted">
          Per sel · {count(data.cells.length)} kombinasi horizon dan hasil
        </h2>
        <p className="mt-1 max-w-prose text-xs text-text-secondary">
          ECE gabungan <span className="font-num tabular-nums">{decimal(overall.ece, 4)}</span> lebih
          rendah daripada <span className="font-num tabular-nums">{count(pooledEceBeats)}</span> dari{' '}
          <span className="font-num tabular-nums">{count(data.cells.length)}</span> sel. Menggabungkan
          sel yang angka dasarnya berbeda membuat kalibrasi tampak lebih rapi daripada di sel mana
          pun, jadi angka gabungan tidak dikutip sendirian.
        </p>
        <PartitionTable
          rows={data.cells}
          head="Sel"
          caption="Skor dan selisih mesin kemiripan per horizon dan hasil, dengan jumlah prediksinya."
          label={(row) => cellLabel(row)}
        />
      </section>

      <section id="benchmarks" aria-labelledby="benchmarks-h" className="mt-6 border-t border-border pt-4">
        <h2 id="benchmarks-h" className="text-xs uppercase tracking-wide text-text-muted">
          Pembanding · skor Brier pada prediksi yang sama, lebih rendah lebih baik
        </h2>
        <Benchmarks overall={overall} />
      </section>

      <section id="calibration" aria-labelledby="calibration-h" className="mt-6 border-t border-border pt-4">
        <h2 id="calibration-h" className="text-xs uppercase tracking-wide text-text-muted">
          Kalibrasi mesin kondisional · bukan kalibrasi angka dasar
        </h2>
        <CalibrationCurve bins={data.calibration.bins} />
      </section>

      <section id="decisions" aria-labelledby="decisions-h" className="mt-6 border-t border-border pt-4">
        <h2 id="decisions-h" className="text-xs uppercase tracking-wide text-text-muted">
          Keputusan yang mengikuti temuan ini
        </h2>
        <dl className="mt-2 max-w-prose">
          {cited.map((id) => (
            <div key={id} id={anchor(id)} className="mt-3">
              <dt className="text-sm text-text-primary">
                <span className="font-num">{id}</span> · {DECISIONS[id]?.title ?? 'lihat catatan keputusan'}
              </dt>
              <dd className="mt-1 text-xs text-text-secondary">{DECISIONS[id]?.body ?? ''}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-3 text-xs text-text-muted">
          Catatan lengkap setiap keputusan ada di docs/DECISIONS.md dalam repositori proyek.
        </p>
      </section>
    </article>
  )
}

/** `ADR-016 → adr-016`: the id the finding links to and the decisions list carries. */
const anchor = (id: string): string => id.toLowerCase()

const TH = 'px-3 py-1 text-xs uppercase tracking-wide text-text-muted'
const TD_NUM = 'px-3 py-1 text-right font-num tabular-nums'

/**
 * One partition table. The column order is the rule: `n`, then SKILL, then EDGE with its
 * lower-bound interval — skill first because it is the honest statistic, and never one
 * without the other.
 *
 * Every row the payload carries is rendered. No filter, no "top 5", no hiding a partition
 * because its `n` is small: PLTR's 333 predictions are shown with their `n`, and the reader
 * judges the weight (`BACK-008`).
 */
function PartitionTable(
  { rows, head, caption, label }: {
    rows: readonly PerformanceRow[]
    head: string
    caption: string
    label: (row: PerformanceRow) => React.ReactNode
  },
): React.JSX.Element {
  return (
    <div className="mt-2 overflow-x-auto">
      <table className="stack-md w-full border-collapse text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr className="border-b border-border-strong">
            <th scope="col" className={`${TH} text-left`}>{head}</th>
            <th scope="col" className={`${TH} text-right`}>Prediksi</th>
            <th scope="col" className={`${TH} text-right`}>Skor vs angka dasar</th>
            <th scope="col" className={`${TH} text-right`}>Selisih rata-rata, poin</th>
            <th scope="col" className={`${TH} text-right`}>Rentang 95% selisih — {LOWER_BOUND}</th>
            <th scope="col" className={`${TH} text-right`}>Brier</th>
            <th scope="col" className={`${TH} text-right`}>ECE</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={row.key ?? i} className="border-b border-border hover:bg-surface-raised">
              <th scope="row" className="px-3 py-1 text-left font-num text-text-primary">{label(row)}</th>
              <td data-label="Prediksi" className={`${TD_NUM} text-text-secondary`}>{count(row.n)}</td>
              <td data-label="Skor vs angka dasar" data-q="skill" className={`${TD_NUM} text-text-primary`}>
                {row.brierSkillScore === undefined ? 'tidak terukur' : signedPercent(row.brierSkillScore, 2)}
              </td>
              <td data-label="Selisih rata-rata, poin" data-q="edge" className={`${TD_NUM} text-text-secondary`}>{signedPoints(row.meanEdge)}</td>
              <td data-label={`Rentang 95% selisih — ${LOWER_BOUND}`} className={`${TD_NUM} text-text-secondary`}>
                {row.edgeCi === undefined
                  // Absent, not zero and not a dash standing in for a number (`API.md §7`).
                  ? <span className="font-ui text-xs text-text-muted">tidak dihitung: kurang dari <span className="font-num">10</span> blok</span>
                  : `${signedPoints(row.edgeCi.low)} hingga ${signedPoints(row.edgeCi.high)}`}
              </td>
              <td data-label="Brier" className={`${TD_NUM} text-text-secondary`}>{decimal(row.brier, 4)}</td>
              <td data-label="ECE" className={`${TD_NUM} text-text-secondary`}>{decimal(row.ece, 4)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/**
 * The bar the model had to clear. `METHODOLOGY.md §10`: "Beating a coin flip is not an
 * achievement; beating the base rate is the bar."
 *
 * `alwaysReached` is named for what it is — always predicting the target is reached — not
 * "always up", which on a down target means always predicting a fall (`DATA_MODEL.md §6`).
 * Buy & hold is a RETURN, not a Brier score, so it sits outside the table and says why.
 */
function Benchmarks({ overall }: { overall: PerformanceRow }): React.JSX.Element {
  if (overall.baselines === undefined) {
    return <p className="mt-1 text-xs text-text-muted">Pembanding tidak tersimpan untuk backtest ini.</p>
  }
  const { brier, buyHoldReturn } = overall.baselines
  const rows: readonly { label: string; value: number; note: string }[] = [
    { label: 'Mesin kemiripan', value: overall.brier, note: 'yang diuji' },
    { label: 'Angka dasar', value: brier.baseRate, note: 'batas yang harus dilampaui' },
    { label: 'Acak, dengan seed tetap', value: brier.random, note: 'lemparan koin' },
    { label: 'Selalu menebak tercapai', value: brier.alwaysReached, note: 'tanpa melihat data' },
  ]
  return (
    <>
      <div className="mt-2 overflow-x-auto">
        <table className="stack-md border-collapse text-sm">
          <caption className="sr-only">
            Skor Brier mesin kemiripan dan tiga pembanding pada prediksi yang sama.
          </caption>
          <thead>
            <tr className="border-b border-border-strong">
              <th scope="col" className={`${TH} text-left`}>Metode</th>
              <th scope="col" className={`${TH} text-right`}>Brier</th>
              <th scope="col" className={`${TH} text-left`}>Peran</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.label} className="border-b border-border">
                <th scope="row" className="px-3 py-1 text-left text-text-primary">{row.label}</th>
                <td data-label="Brier" className={`${TD_NUM} text-text-primary`}>{decimal(row.value, 4)}</td>
                <td data-label="Peran" className="px-3 py-1 text-xs text-text-secondary">{row.note}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-2 max-w-prose text-xs text-text-secondary">
        Imbal hasil total rata-rata bila saham sekadar dipegang selama horizon:{' '}
        <span className="font-num tabular-nums">{signedPercent(buyHoldReturn, 2)}</span>. Itu
        imbal hasil, bukan skor Brier, jadi tidak dibandingkan dengan tabel di atas.
      </p>
    </>
  )
}

/**
 * A cell in words, past tense (`DESIGN_SYSTEM.md §10` #12): "30 hari · pernah menyentuh
 * +5%", "7 hari · ditutup di atas harga awal". The target is formatted, never interpolated.
 */
function cellLabel(row: PerformanceRow): string {
  const horizon = `${count(row.horizon ?? 0)} hari`
  const target = row.target ?? 0
  const magnitude = `${target < 0 ? '−' : '+'}${count(Math.round(Math.abs(target) * 100))}%`
  if (row.metric === 'touch') return `${horizon} · pernah menyentuh ${magnitude}`
  if (target === 0) return `${horizon} · ditutup di atas harga awal`
  return `${horizon} · ditutup di atas ${magnitude}`
}
