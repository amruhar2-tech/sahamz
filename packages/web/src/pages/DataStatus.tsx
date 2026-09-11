import { Link } from 'react-router-dom'
import { count, percent } from '../format.js'
import { TOUCH_INLINE } from '../components/touch.js'

/**
 * `/data` (`UX-003`). `DATA_INTEGRITY.md §7`, `PRD.md §5.3`.
 *
 * "If this page looks bad, the product looks bad. That is the intent — data quality is not
 * allowed to be invisible." So it reports what `/api/data-status` stores, unsmoothed: on
 * production that is GOOGL's FAILED reconciliation beside an OK status, six blocking flags,
 * six ingestion runs that never finished, and AAPL's one missing day. Nothing here is
 * rounded into "all good".
 *
 * `maxDivergencePct` IS A FRACTION, NOT A PERCENTAGE, despite its name. The reconcile job
 * stores `worst.relative` (`packages/jobs/src/reconcile.ts`), so GOOGL's 0.994 is a 99.4%
 * difference, and it is rendered through `percent()`. It is also the worst difference over
 * EVERY compared field, volume included, and the field is not stored — so the column says
 * "harga atau volume" rather than implying a price was off by that much.
 *
 * A reconciliation that failed beside an `OK` status is explained, not hidden: `ADR-014`
 * requires a failure to be investigated before it changes the status, and an investigated,
 * acknowledged difference (GOOGL's pre-2014 convention offset, `DATA_INTEGRITY.md §5`) keeps
 * it. The failure still shows here and beside the ticker (`UI-008`).
 */

export interface IngestionRun {
  readonly id: number
  readonly mode: string
  readonly status: string
  readonly datasetVersion: string
  readonly startedAt: string
  readonly finishedAt?: string
}

export interface TickerStatus {
  readonly ticker: string
  readonly status: string
  readonly barCount: number
  readonly firstBar?: string
  readonly lastBar?: string
  readonly stale?: boolean
  readonly expectedInRange?: number
  readonly coverageRatio?: number
  readonly missing: readonly string[]
  readonly reconciliation?: {
    readonly status: string
    readonly runAt: string
    readonly referenceProvider: string
    readonly sampleSize: number
    readonly closeDivergences: number
    readonly volumeDivergences: number
    /** A FRACTION (0.994 = 99.4%), over every field including volume. See the header. */
    readonly maxDivergencePct?: number
    readonly maxDivergenceDate?: string
  }
  readonly openFlags: { readonly blocking: number; readonly warning: number; readonly info: number }
  readonly blocking: readonly { readonly date: string; readonly rule: string }[]
}

export interface DataStatusData {
  readonly ingestion: {
    readonly lastCompleted?: IngestionRun
    readonly lastRun?: IngestionRun
    readonly unfinishedRuns: number
  }
  readonly calendar: { readonly tradingDays: number; readonly first?: string; readonly last?: string }
  readonly quarantinedRows: number
  readonly tickers: readonly TickerStatus[]
}

export interface DataStatusProps {
  readonly data: DataStatusData
  /** From the response's `meta` — the dataset version the rest of the product is using. */
  readonly datasetVersion: string
}

export const DATA_STATUS_SECTIONS = Object.freeze(['ringkasan', 'cakupan', 'cek-silang', 'penanda'] as const)

const STATUS_LABEL: Readonly<Record<string, string>> = {
  OK: 'OK',
  INCOMPLETE: 'tidak lengkap',
  RECONCILIATION_FAILED: 'gagal cek silang',
  STALE: 'tertinggal',
  PENDING: 'menunggu',
}

const RECON_LABEL: Readonly<Record<string, string>> = {
  PASSED: 'lulus',
  FAILED: 'gagal',
  SKIPPED: 'dilewati',
}

const RULE_LABEL: Readonly<Record<string, string>> = {
  reconciliation_divergence: 'berbeda jauh dari sumber pembanding',
}

/** `2026-09-08T18:33:33Z → "2026-09-08 18:33 UTC"`. */
const instant = (iso: string): string => `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`

const H2 = 'text-xs uppercase tracking-wide text-text-muted'
const NOTE = 'mt-1 max-w-prose text-xs text-text-secondary'
const TH = 'px-3 py-1 text-xs uppercase tracking-wide text-text-muted'
const NUM = 'px-3 py-1 text-right font-num tabular-nums'

export function DataStatus({ data, datasetVersion }: DataStatusProps): React.JSX.Element {
  const { ingestion, calendar, tickers } = data
  const flags = tickers.reduce(
    (sum, t) => ({ blocking: sum.blocking + t.openFlags.blocking, warning: sum.warning + t.openFlags.warning, info: sum.info + t.openFlags.info }),
    { blocking: 0, warning: 0, info: 0 })
  const blocking = tickers.flatMap((t) => t.blocking.map((b) => ({ ticker: t.ticker, ...b })))
  const failed = tickers.filter((t) => t.reconciliation !== undefined && t.reconciliation.status !== 'PASSED')

  // No active stock: said in words rather than as two tables of headers with nothing under
  // them, which would read as a page that failed to load (`UX-004`).
  if (tickers.length === 0) {
    return (
      <article>
        <h1 className="text-md text-text-primary">Status data</h1>
        <p className="mt-1 text-sm text-text-secondary">Belum ada saham aktif, jadi belum ada data untuk dilaporkan.</p>
      </article>
    )
  }

  return (
    <article>
      <h1 className="text-md text-text-primary">Status data</h1>
      <p className="mt-1 max-w-prose text-sm text-text-secondary">
        Seberapa lengkap dan seberapa terperiksa data di balik setiap angka. Halaman ini
        melaporkan apa yang tersimpan, apa adanya — termasuk yang belum beres.
      </p>

      <section id="ringkasan" aria-labelledby="ringkasan-h" className="mt-6 border-t border-border-strong pt-4">
        <h2 id="ringkasan-h" className={H2}>Ringkasan</h2>
        <dl className="mt-2 grid max-w-prose grid-cols-2 gap-x-6 gap-y-2 text-sm">
          <dt className="text-text-muted">Versi dataset yang dipakai</dt>
          <dd className="font-num text-text-primary">{datasetVersion}</dd>

          <dt className="text-text-muted">Hari bursa terbaru</dt>
          <dd className="font-num text-text-primary">{calendar.last ?? 'belum ada'}</dd>

          <dt className="text-text-muted">Kalender bursa</dt>
          <dd className="text-text-primary">
            <span className="font-num tabular-nums">{count(calendar.tradingDays)}</span> hari
            {calendar.first === undefined ? '' : <>, sejak <span className="font-num">{calendar.first}</span></>}
          </dd>

          <dt className="text-text-muted">Pengambilan data terakhir yang selesai</dt>
          <dd className="text-text-primary">
            {ingestion.lastCompleted === undefined ? 'belum ada' : (
              <span className="font-num">
                {ingestion.lastCompleted.finishedAt === undefined
                  ? instant(ingestion.lastCompleted.startedAt)
                  : instant(ingestion.lastCompleted.finishedAt)}
                {' · '}{ingestion.lastCompleted.mode}
              </span>
            )}
          </dd>

          <dt className="text-text-muted">Pengambilan yang tidak selesai</dt>
          <dd className={ingestion.unfinishedRuns > 0 ? 'text-warning' : 'text-text-primary'}>
            <span className="font-num tabular-nums">{count(ingestion.unfinishedRuns)}</span>
            {ingestion.unfinishedRuns > 0 ? ' — tercatat, dan tidak pernah dipakai sebagai versi dataset' : ''}
          </dd>

          <dt className="text-text-muted">Baris dikarantina</dt>
          <dd className="text-text-primary">
            <span className="font-num tabular-nums">{count(data.quarantinedRows)}</span>
            <span className="text-text-secondary"> — baris yang ditolak pemeriksaan dan tidak disimpan sebagai harga</span>
          </dd>

          <dt className="text-text-muted">Penanda kualitas terbuka</dt>
          <dd className={flags.blocking > 0 ? 'text-warning' : 'text-text-primary'}>
            <span className="font-num tabular-nums">{count(flags.blocking)}</span> memblokir ·{' '}
            <span className="font-num tabular-nums">{count(flags.warning)}</span> peringatan ·{' '}
            <span className="font-num tabular-nums">{count(flags.info)}</span> info
          </dd>
        </dl>
      </section>

      <section id="cakupan" aria-labelledby="cakupan-h" className="mt-6 border-t border-border pt-4">
        <h2 id="cakupan-h" className={H2}>Cakupan per saham · {count(tickers.length)}</h2>
        <p className={NOTE}>
          Hari bursa yang diharapkan adalah gabungan tanggal dari semua saham: bila saham lain
          diperdagangkan dan saham ini tidak punya bar, itu hari yang hilang. Di bawah <span className="font-num">99,5%</span> saham
          ditandai tidak lengkap dan tidak dianalisis. Bar tidak pernah dikarang untuk menutup celah.
        </p>
        <div className="mt-2 overflow-x-auto">
          <table className="stack-md w-full border-collapse text-sm">
            <caption className="sr-only">Cakupan data setiap saham: status, jumlah bar, rentang tanggal, dan hari yang hilang.</caption>
            <thead>
              <tr className="border-b border-border-strong">
                <th scope="col" className={`${TH} text-left`}>Saham</th>
                <th scope="col" className={`${TH} text-left`}>Status</th>
                <th scope="col" className={`${TH} text-right`}>Bar</th>
                <th scope="col" className={`${TH} text-left`}>Pertama</th>
                <th scope="col" className={`${TH} text-left`}>Terakhir</th>
                <th scope="col" className={`${TH} text-right`}>Cakupan</th>
                <th scope="col" className={`${TH} text-left`}>Hari hilang</th>
              </tr>
            </thead>
            <tbody>
              {tickers.map((t) => (
                <tr key={t.ticker} className="border-b border-border hover:bg-surface-raised">
                  <th scope="row" className="px-3 py-1 text-left font-num text-text-primary">
                    <Link to={`/stocks/${t.ticker}`} className={`${TOUCH_INLINE} underline`}>{t.ticker}</Link>
                  </th>
                  <td data-label="Status" className={`px-3 py-1 text-xs ${t.status === 'OK' ? 'text-text-secondary' : 'text-warning'}`}>
                    {STATUS_LABEL[t.status] ?? t.status}{t.stale === true ? ' · tertinggal' : ''}
                  </td>
                  <td data-label="Bar" className={`${NUM} text-text-secondary`}>{count(t.barCount)}</td>
                  <td data-label="Pertama" className="px-3 py-1 font-num text-xs text-text-secondary">{t.firstBar ?? 'belum ada'}</td>
                  <td data-label="Terakhir" className="px-3 py-1 font-num text-xs text-text-secondary">{t.lastBar ?? 'belum ada'}</td>
                  <td data-label="Cakupan" className={`${NUM} text-text-primary`}>
                    {t.coverageRatio === undefined ? <span className="font-ui text-xs text-text-muted">tidak dihitung</span> : percent(t.coverageRatio, 2)}
                  </td>
                  <td data-label="Hari hilang" className="px-3 py-1 text-xs text-text-secondary">
                    {t.missing.length === 0 ? <span className="font-num">0</span> : (
                      <>
                        <span className="font-num tabular-nums text-text-primary">{count(t.missing.length)}</span>
                        <span className="font-num">: {t.missing.slice(0, 5).join(', ')}{t.missing.length > 5 ? ', …' : ''}</span>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section id="cek-silang" aria-labelledby="cek-silang-h" className="mt-6 border-t border-border pt-4">
        <h2 id="cek-silang-h" className={H2}>Cek silang terhadap sumber kedua</h2>
        <p className={NOTE}>
          Harga dari Tiingo dibandingkan dengan sumber independen pada setiap hari bursa dua
          tahun terakhir ditambah contoh hari lama yang tetap. Saham gagal bila harga
          penutupannya berbeda terlalu sering — di data terbaru lebih dari <span className="font-num">0,5%</span> hari, di data
          lama lebih dari <span className="font-num">10%</span>. Kegagalan diperiksa dulu sebelum mengubah status saham: selisih
          yang sudah diselidiki dan diterima dengan alasan tercatat, misalnya perbedaan cara dua
          sumber menyesuaikan harga lama, membuat status tetap OK. Kegagalannya tetap
          ditampilkan di sini dan di samping nama saham.
        </p>
        {failed.length === 0 ? null : (
          <p className="mt-2 max-w-prose text-xs text-warning">
            Cek silang terakhir tidak lulus:{' '}
            {failed.map((t, i) => (
              <span key={t.ticker}>{i === 0 ? '' : ', '}<span className="font-num">{t.ticker}</span></span>
            ))}.
          </p>
        )}
        <div className="mt-2 overflow-x-auto">
          <table className="stack-md w-full border-collapse text-sm">
            <caption className="sr-only">Hasil cek silang terakhir setiap saham terhadap sumber pembanding.</caption>
            <thead>
              <tr className="border-b border-border-strong">
                <th scope="col" className={`${TH} text-left`}>Saham</th>
                <th scope="col" className={`${TH} text-left`}>Hasil</th>
                <th scope="col" className={`${TH} text-left`}>Dijalankan</th>
                <th scope="col" className={`${TH} text-right`}>Hari dibandingkan</th>
                <th scope="col" className={`${TH} text-right`}>Penutupan berbeda</th>
                <th scope="col" className={`${TH} text-right`}>Volume berbeda</th>
                <th scope="col" className={`${TH} text-right`}>Selisih terbesar, harga atau volume</th>
                <th scope="col" className={`${TH} text-left`}>Tanggalnya</th>
              </tr>
            </thead>
            <tbody>
              {tickers.map((t) => {
                const r = t.reconciliation
                return (
                  <tr key={t.ticker} className="border-b border-border hover:bg-surface-raised">
                    <th scope="row" className="px-3 py-1 text-left font-num text-text-primary">{t.ticker}</th>
                    {r === undefined ? (
                      <td data-label="Hasil" colSpan={7} className="px-3 py-1 text-xs text-text-muted">belum pernah dicek silang</td>
                    ) : (
                      <>
                        <td data-label="Hasil" data-reconciliation={r.status} className={`px-3 py-1 text-xs ${r.status === 'PASSED' ? 'text-text-secondary' : 'text-warning'}`}>
                          {RECON_LABEL[r.status] ?? r.status}
                          <span className="text-text-muted"> · {r.referenceProvider}</span>
                        </td>
                        <td data-label="Dijalankan" className="px-3 py-1 font-num text-xs text-text-secondary">{instant(r.runAt)}</td>
                        <td data-label="Hari dibandingkan" className={`${NUM} text-text-secondary`}>{count(r.sampleSize)}</td>
                        <td data-label="Penutupan berbeda" className={`${NUM} ${r.closeDivergences > 0 ? 'text-text-primary' : 'text-text-secondary'}`}>{count(r.closeDivergences)}</td>
                        <td data-label="Volume berbeda" className={`${NUM} text-text-secondary`}>{count(r.volumeDivergences)}</td>
                        <td data-label="Selisih terbesar, harga atau volume" className={`${NUM} text-text-secondary`}>
                          {r.maxDivergencePct === undefined ? <span className="font-ui text-xs text-text-muted">tidak ada</span> : percent(r.maxDivergencePct)}
                        </td>
                        <td data-label="Tanggalnya" className="px-3 py-1 font-num text-xs text-text-secondary">{r.maxDivergenceDate ?? ''}</td>
                      </>
                    )}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        <p className={NOTE}>
          &ldquo;Selisih terbesar&rdquo; adalah perbedaan terbesar pada satu nilai di satu hari, dan
          bisa berasal dari volume — antarsumber wajar berbeda soal volume — sehingga angka besar
          di kolom itu belum tentu berarti harganya meleset sejauh itu.
        </p>
      </section>

      <section id="penanda" aria-labelledby="penanda-h" className="mt-6 border-t border-border pt-4">
        <h2 id="penanda-h" className={H2}>Penanda yang memblokir · {count(blocking.length)}</h2>
        <p className={NOTE}>
          Bar pada tanggal-tanggal ini berbeda jauh dari sumber pembanding. Satu bar yang salah
          tidak menggugurkan seluruh sejarah sebuah saham; bar itu ditandai satu per satu dan
          menunggu penanganan. Penanda peringatan dan info dihitung di ringkasan.
        </p>
        {blocking.length === 0 ? (
          <p className="mt-2 text-xs text-text-muted">Tidak ada penanda memblokir yang terbuka.</p>
        ) : (
          <div className="mt-2 overflow-x-auto">
            <table className="stack-md border-collapse text-sm">
              <caption className="sr-only">Setiap penanda memblokir yang masih terbuka: saham, tanggal, dan aturannya.</caption>
              <thead>
                <tr className="border-b border-border-strong">
                  <th scope="col" className={`${TH} text-left`}>Saham</th>
                  <th scope="col" className={`${TH} text-left`}>Tanggal</th>
                  <th scope="col" className={`${TH} text-left`}>Aturan</th>
                </tr>
              </thead>
              <tbody>
                {blocking.map((b) => (
                  <tr key={`${b.ticker}-${b.date}-${b.rule}`} className="border-b border-border">
                    <th scope="row" className="px-3 py-1 text-left font-num text-text-primary">{b.ticker}</th>
                    <td data-label="Tanggal" className="px-3 py-1 font-num text-text-secondary">{b.date}</td>
                    <td data-label="Aturan" className="px-3 py-1 text-xs text-text-secondary">{RULE_LABEL[b.rule] ?? b.rule}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </article>
  )
}
