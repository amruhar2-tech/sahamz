import { Route, Routes } from 'react-router-dom'
import { Shell } from './shell/Shell.js'
import { NAV_ROUTES, STOCK_ROUTE } from './shell/routes.js'
import { Placeholder } from './pages/Placeholder.js'
import { Gallery } from './Gallery.js'

/**
 * Routing (`UI-002`). `PRD.md §5.1` and `§5.3`.
 *
 * Every page is a `Placeholder` until its own task lands — `UI-003` the watchlist,
 * `UI-004` the stock detail, `UX-001`–`UX-003` the three explanation pages. They render
 * no data rather than plausible-looking data; see `Placeholder`.
 *
 * `/components` is the `UI-001` gallery, kept reachable because it renders the three
 * reference components against real production values and is the fastest way to see a
 * token change. It is not in the nav: it is a development surface, not a product one.
 */
export function App(): React.JSX.Element {
  return (
    <Routes>
      {/*
        NO `meta` YET, AND IT IS NOT HARDCODED IN THE MEANTIME. The staleness banner and
        the dataset-version footer both read `meta` from a real response (`API.md §1`),
        and there is no data layer until `UI-003`. A plausible literal here — today's
        `2026-09-04` and `rederive-2026-09-08` would have been correct on the day this
        was written — is exactly the demo data that looks real which `PRD.md`'s first rule
        bans, and it would keep saying so after the next ingest. `Shell` renders neither
        element when `meta` is absent.
      */}
      <Route element={<Shell />}>
        <Route
          index
          element={<Placeholder title="Watchlist" task="UI-003"
            describes="Dua belas saham, satu permintaan: angka dasar tiap saham dengan rentang dan jumlah bukti di baliknya." />}
        />
        <Route
          path={STOCK_ROUTE}
          element={<Placeholder title="Detail saham" task="UI-004"
            describes="Jawaban, distribusi, baris kejujuran, fitur, grafik, episode, level historis." />}
        />
        <Route
          path="/performance"
          element={<Placeholder title="Performa model" task="UX-002"
            describes="Hasil backtest, termasuk saat kami kalah — skor terhadap angka dasar, kurva kalibrasi, dan rincian per saham dan per era." />}
        />
        <Route
          path="/methodology"
          element={<Placeholder title="Metodologi" task="UX-001"
            describes="Penjelasan lengkap cara angka dihitung, termasuk batasan yang diketahui." />}
        />
        <Route
          path="/data"
          element={<Placeholder title="Status data" task="UX-003"
            describes="Cakupan per saham, celah data, ingest terakhir, dan hasil rekonsiliasi." />}
        />
        <Route path="/components" element={<Gallery />} />
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  )
}

/**
 * `PRD.md §6` rule 5: failure never fabricates. An unknown URL says so and offers the way
 * back, rather than silently redirecting to the dashboard — a redirect hides a broken
 * link from whoever needs to fix it.
 */
function NotFound(): React.JSX.Element {
  return (
    <>
      <h1 className="mb-2 text-md text-text-primary">Halaman tidak ditemukan</h1>
      <p className="text-sm text-text-secondary">
        Alamat itu tidak ada. Halaman yang tersedia: {NAV_ROUTES.map((r) => r.label).join(' · ')}.
      </p>
    </>
  )
}
