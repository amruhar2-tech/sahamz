import { Link } from 'react-router-dom'
import { count, decimal, percent, signedPercent, target as targetOf } from '../format.js'
import { TOUCH_BLOCK } from '../components/touch.js'
import { monoDigits, Prose } from '../components/Prose.js'

/**
 * `/methodology` (`UX-001`). `PRD.md §5.3`, `METHODOLOGY.md`.
 *
 * A TRANSLATION OF `METHODOLOGY.md`, NOT A MARKETING SUMMARY OF IT. That document says so of
 * itself: "This file is also the source text for the public `/methodology` page." Every
 * section is here, in its order, in plain Indonesian — including §11's limitations, which
 * `METHODOLOGY.md` requires "verbatim", and the `G3` result `PRD.md §5.3` requires.
 *
 * THE ENGINE'S PARAMETERS ARE READ FROM THE ENGINE, NEVER COPIED. `API.md §5`: "If someone
 * changes `k` and forgets the docs, the page updates anyway." `k`, the similarity floor, the
 * eligibility bar, the horizons, the targets, `z`, the evidence gates, the backtest start and
 * step, and the edge-interval rule all come from `/api/methodology`, which imports them from
 * `@sahamz/core`. A test renders this page with altered parameters and checks the page moved.
 *
 * THE FINDING IS READ FROM `/api/performance`, for the same reason. When that request fails
 * the page still explains the method and says the numbers could not be loaded — it never
 * falls back to a remembered figure.
 *
 * What IS written here: definitions that are part of `features-v1` itself (RSI's 14 bars,
 * the 252-bar year) and dated facts from recorded decisions (`ADR-023`'s 11–24%). Those are
 * statements about what was built and measured on a date, not live settings.
 */

export interface MethodologyData {
  readonly modelVersion: string
  readonly featureVersion: string
  readonly claim: { readonly basis: 'base_rate'; readonly decision: string }
  readonly nEffUnits: readonly {
    readonly basis: 'base_rate' | 'conditional'
    readonly unit: 'disjoint_window' | 'episode'
    readonly rule: string
    readonly decision: string
  }[]
  readonly features: readonly { readonly key: string; readonly weight: number; readonly percentileRanked: boolean }[]
  readonly similarity: { readonly k: number; readonly minSimilarity: number; readonly minBarIndex: number }
  readonly horizons: readonly number[]
  readonly targets: { readonly touch: readonly number[]; readonly endAbove: readonly number[] }
  readonly interval: { readonly method: string; readonly z: number; readonly on: string }
  readonly evidence: { readonly publishMin: number; readonly strongMin: number }
  readonly backtest: { readonly startBar: number; readonly stepBars: number }
  readonly edgeInterval: {
    readonly method: string
    readonly replicates: number
    readonly level: number
    readonly minBlocks: number
    readonly blockLength: string
    readonly blocksSharedAcrossTickers: boolean
    readonly uncertainty: 'lower_bound'
    readonly decision: string
  }
  readonly directionScore: { readonly status: 'retired'; readonly decision: string }
}

/** The part of `/api/performance` this page quotes. */
export interface MethodologyFinding {
  readonly brierSkillScore: number
  readonly verdict: 'no_skill' | 'positive_skill'
  readonly tickers: { readonly positive: number; readonly of: number }
  readonly eras: { readonly positive: number; readonly of: number }
  /** Predictions scored — `overall.n`. */
  readonly n: number
}

export interface MethodologyProps {
  readonly data: MethodologyData
  /** Absent when `/api/performance` could not be loaded; `findingError` says why. */
  readonly finding?: MethodologyFinding | undefined
  readonly findingError?: string | undefined
}

/** The sections, in the order `METHODOLOGY.md` gives them, headed by the result. */
export const METHODOLOGY_SECTIONS: readonly { id: string; title: string }[] = Object.freeze([
  { id: 'hasil', title: 'Hasil utama' },
  { id: 'seri-harga', title: '1. Tiga seri harga, tidak pernah dicampur' },
  { id: 'indikator', title: '2. Indikator — varian yang persis' },
  { id: 'fitur', title: '3. Sepuluh fitur — arti “mirip”' },
  { id: 'kemiripan', title: '4. Pencarian hari serupa' },
  { id: 'hasil-hitung', title: '5. Hasil, dan ukuran sampel yang sebenarnya' },
  { id: 'skor-arah', title: '6. Skor arah — dihentikan' },
  { id: 'gerbang', title: '7. Gerbang bukti' },
  { id: 'level', title: '8. Level historis' },
  { id: 'backtest', title: '9. Uji walk-forward' },
  { id: 'evaluasi', title: '10. Evaluasi — termasuk angka yang bisa menggugurkan produk' },
  { id: 'batasan', title: '11. Batasan yang diketahui' },
  { id: 'versi', title: '12. Versi' },
])

/** Plain-language names for the ten features, keyed as the engine keys them. */
const FEATURE_LABEL: Readonly<Record<string, string>> = {
  fMomentum: 'Momentum — RSI 14 hari bursa, dibagi 100',
  fTrendMid: 'Tren menengah — jarak harga dari rata-rata 50 hari',
  fTrendLong: 'Tren panjang — jarak harga dari rata-rata 200 hari',
  fTrendStruct: 'Struktur tren — rata-rata 50 hari dibanding rata-rata 200 hari',
  fRetShort: 'Imbal hasil pendek — perubahan harga 21 hari bursa',
  fRetMid: 'Imbal hasil menengah — perubahan harga 63 hari bursa',
  fVolume: 'Rezim volume — volume relatif terhadap rata-rata 50 hari, dalam logaritma',
  fVolatility: 'Rezim volatilitas — ATR 14 hari dibanding harga',
  fPos52w: 'Posisi setahun — letak harga di antara titik terendah dan tertinggi 252 hari bursa',
  fBbPos: 'Posisi pita — letak harga di dalam pita Bollinger',
}

/**
 * The two units, named the technical way AND the way the rest of the product now says it
 * (`UX-007`).
 *
 * `/methodology` is `PRD.md §5.3`'s full technical explanation and keeps its vocabulary —
 * `n_eff = ⌊N / H⌋` belongs here and nowhere else. But the dashboard and the stock page
 * now say "periode terpisah", and a reader who follows a term from there to here must
 * land on the same idea rather than on a word they have never seen. So each entry carries
 * both spellings, in one place, with the plain one first.
 */
const UNIT_TEXT: Readonly<Record<string, { readonly name: string; readonly body: string }>> = {
  disjoint_window: {
    name: 'periode terpisah (jendela independen)',
    body: 'Angka dasar memakai seluruh hari bursa yang layak, berurutan tanpa celah. Jendela '
      + 'hasil yang berdampingan saling berbagi hampir semua harinya, jadi yang dihitung adalah '
      + 'berapa jendela yang tidak saling tumpang tindih: untuk N hari layak dan horizon H, '
      + 'n_eff = ⌊N / H⌋. Rentang kepercayaan dihitung dari angka itu, bukan dari N.',
  },
  episode: {
    name: 'masa serupa yang terpisah (episode)',
    body: 'Angka kondisional memakai hari-hari serupa yang terpilih. Hari-hari itu diurutkan, dan '
      + 'episode baru dimulai setiap kali jaraknya dari hari serupa sebelumnya lebih dari H hari '
      + 'bursa. Enam hari serupa yang berdekatan bisa berarti hanya tiga kejadian yang berbeda. '
      + 'Setiap episode diberi bobot sama, dan rentang kepercayaan dihitung dari jumlah episode.',
  },
}

const H2 = 'text-md text-text-primary'
const P = 'mt-2 max-w-prose text-base text-text-secondary'
const TH = 'px-3 py-1 text-left text-xs uppercase tracking-wide text-text-muted'
const TD = 'px-3 py-1 align-top text-sm text-text-secondary'

export function Methodology({ data, finding, findingError }: MethodologyProps): React.JSX.Element {
  const { similarity, evidence, backtest, edgeInterval, interval } = data
  const list = (values: readonly number[]): string => values.map((v) => count(v)).join(', ')
  const targets = (values: readonly number[]): string =>
    values.map((v) => (v === 0 ? 'harga awal' : targetOf(v))).join(', ')
  const allWeightsEqual = data.features.every((f) => f.weight === data.features[0]?.weight)

  return (
    <article>
      <h1 className="text-md text-text-primary">Metodologi</h1>
      <p className={P}>
        Dari mana setiap angka di Sahamz berasal. Halaman ini terjemahan dokumen metodologi
        proyek, bukan ringkasan pemasarannya. Parameter mesin di bawah dibaca langsung dari
        mesin yang sedang berjalan —{' '}
        <span className="font-num text-text-primary">{data.modelVersion}</span> ·{' '}
        <span className="font-num text-text-primary">{data.featureVersion}</span> — jadi halaman
        ini tidak bisa berbeda dari yang benar-benar dipakai.
      </p>

      {/*
        A PLAIN SUMMARY, ABOVE THE TECHNICAL DOCUMENT (`UX-007`).
        
        `PRD.md §5.3` makes this page the full technical explanation and that does not
        change: the secondary user must be able to audit the calculation, and simplifying
        the document itself would take that away. But a beginner who follows a link here
        from the dashboard currently lands on `n_eff = ⌊N / H⌋` in the fifth section, and
        a document you cannot get into is not an audit trail for you.
        
        Four sentences, no term the dashboard has not already used, and it says what the
        page concludes rather than promising that the page is interesting. A reader who
        stops here has the whole argument; a reader who goes on gets every number.
      */}
      {/*
        An `<aside>`, not a `<section>`: it is complementary to the document rather than
        part of it. `methodology.test.tsx` and `fold.test.ts` both assert that
        `article > section` is exactly the thirteen sections of `METHODOLOGY.md`, in order,
        and they are right to — this page IS that document, and a summary that quietly
        joined the section list would make "every section is here" stop meaning anything.
      */}
      <aside aria-labelledby="ringkas-h" className="mt-4 border border-border bg-surface p-4">
        <h2 id="ringkas-h" className="mb-2 text-md text-text-primary">Ringkasnya, tanpa istilah</h2>
        <p className={P}>
          <Prose>
            Untuk tiap saham, kami hitung dari seluruh sejarah harganya: dari semua masa 30
            hari bursa yang pernah dilaluinya, berapa banyak yang harganya sempat naik 5%
            atau lebih. Itu angka yang Anda lihat di halaman depan.
          </Prose>
        </p>
        <p className={`${P} mt-3`}>
          <Prose>
            Kami juga mencoba hal yang lebih ambisius: menebak arah dengan mencari hari-hari
            di masa lalu yang keadaannya mirip hari ini. Cara itu diuji, dan kalah dari angka
            sejarah biasa tadi. Jadi cara itu tidak dipakai untuk menjawab, tapi angkanya
            tetap ditampilkan beserta hasil ujinya yang buruk.
          </Prose>
        </p>
        <p className={`${P} mt-3`}>
          Sisa halaman ini adalah rinciannya — untuk siapa pun yang mau memeriksa sendiri
          bahwa dua paragraf di atas benar.
        </p>
      </aside>

      <nav aria-label="Daftar isi" className="mt-4 border-t border-border pt-3">
        <p className="text-xs uppercase tracking-wide text-text-muted">Daftar isi</p>
        <ol className="mt-1 text-sm">
          {METHODOLOGY_SECTIONS.map((s) => (
            <li key={s.id}><a href={`#${s.id}`} className={`${TOUCH_BLOCK} text-text-secondary underline`}>{monoDigits(s.title)}</a></li>
          ))}
        </ol>
      </nav>

      <Section id="hasil">
        <p className={P}>
          Pertanyaan awal Sahamz adalah: <em>ketika kondisi saham pernah terlihat seperti hari ini,
          apa yang biasanya terjadi sesudahnya?</em> Sebelum menjawabnya untuk pembaca, jawaban itu
          diuji pada data masa lalu dengan cara yang tidak bisa mengintip masa depan (bagian 9).
        </p>
        {finding === undefined ? (
          <p className={P}>
            Angka hasil uji tidak dapat dimuat saat ini{findingError === undefined ? '' : ` (${findingError})`}.
            Hasilnya ada di halaman <Link to="/performance" className="underline">Performa</Link>.
          </p>
        ) : (
          <p className={P}>
            {finding.verdict === 'no_skill'
              ? 'Hasilnya: mencari hari-hari serupa tidak membantu. '
              : 'Hasilnya: mencari hari-hari serupa membantu secara keseluruhan. '}
            Diuji pada <Num>{count(finding.n)}</Num> prediksi, skornya terhadap frekuensi biasa saham itu
            sendiri adalah <Num>{signedPercent(finding.brierSkillScore, 2)}</Num>, positif pada{' '}
            <Num>{count(finding.tickers.positive)}</Num> dari <Num>{count(finding.tickers.of)}</Num> saham
            dan <Num>{count(finding.eras.positive)}</Num> dari <Num>{count(finding.eras.of)}</Num> era tiga
            tahun. Rinciannya di halaman <Link to="/performance" className="underline">Performa</Link>.
          </p>
        )}
        <p className={P}>
          Karena itu setiap angka utama di Sahamz adalah <strong className="font-medium text-text-primary">angka
          dasar</strong>: seberapa sering saham ini benar-benar bergerak seperti itu di seluruh
          sejarahnya yang layak, lengkap dengan horizon, jumlah jendela independen, dan rentang
          kepercayaannya (keputusan <Num>{data.claim.decision}</Num>). Mesin kemiripan tetap
          dihitung dan tetap ditampilkan di halaman saham — sebagai temuan negatif, di bawah
          jawabannya, tidak pernah sebagai jawaban.
        </p>
      </Section>

      <Section id="seri-harga">
        <p className={P}>
          Tiingo memberikan harga mentah, harga yang disesuaikan, dividen, dan faktor pemecahan
          saham untuk setiap hari. Dari situ disimpan tiga seri, dan masing-masing dipakai untuk
          tepat satu pekerjaan.
        </p>
        <Table caption="Tiga seri harga dan kegunaannya" head={['Seri', 'Disesuaikan untuk', 'Dipakai untuk', 'Tidak pernah untuk']}
          rows={[
            ['raw', 'tidak ada — seperti tercetak hari itu', 'Tampilan saja: harga yang benar-benar diperdagangkan hari itu', 'Perhitungan apa pun, dan apa pun yang digambar sepanjang waktu'],
            ['split_adj', 'pemecahan saham saja', 'Indikator, fitur, hasil berbasis jalur harga, level historis, dan grafik', 'Statistik imbal hasil'],
            ['total_adj', 'pemecahan saham dan dividen', 'Statistik imbal hasil dan pembanding', 'Apa pun yang berbasis jalur harga'],
          ]} />
        <p className={P}>
          Mengapa dipisah: tanggal dividen membuat celah di seri yang disesuaikan dividen, padahal
          celah itu tidak pernah terlihat di grafik. Menghitung &ldquo;apakah harga pernah
          menyentuh +5%&rdquo; di seri itu akan menghitung gerakan yang tidak pernah dilihat siapa
          pun. Sebaliknya, membandingkan imbal hasil kumulatif di seri yang hanya disesuaikan
          pemecahan akan meremehkan imbal hasil sebenarnya.
        </p>
        <p className={P}>
          Pemecahan saham diterapkan dari hari terbaru mundur ke masa lalu, dengan harga lama
          <em> dibagi</em> faktor pemecahan, dan hari pemecahan itu sendiri tidak ikut
          disesuaikan karena sudah diperdagangkan dengan harga baru. Diperiksa pada pemecahan
          10:1 NVDA tanggal 10 Jun 2024: harga mentah turun 89,9% dalam sehari, seri yang
          disesuaikan naik 0,75%. Faktor pemecahan tidak selalu bilangan bulat dan tidak pernah
          dibulatkan, dan nilai yang sudah disesuaikan tidak pernah disesuaikan dua kali.
        </p>
      </Section>

      <Section id="indikator">
        <p className={P}>
          Penyebab paling umum &ldquo;angkanya tidak sama dengan TradingView&rdquo; adalah pilihan
          perataan. Varian di bawah dikunci, dan setiap indikator dicocokkan dengan vektor acuan
          hingga selisih sepersejuta. Semuanya dihitung di seri split_adj.
        </p>
        <Table caption="Definisi persis setiap indikator" head={['Indikator', 'Definisi']}
          rows={[
            ['SMA(n)', 'Rata-rata aritmetika n harga penutupan terakhir.'],
            ['EMA(n)', 'α = 2/(n+1), dimulai dari SMA(n) pada bar ke-n, bukan dari harga penutupan pertama.'],
            ['RSI(14)', 'Perataan Wilder (RMA), bukan EMA. Jika rata-rata kerugian nol, RSI = 100.'],
            ['ATR(14)', 'Perataan Wilder atas True Range = maks(H−L, |H−C sebelumnya|, |L−C sebelumnya|).'],
            ['MACD', 'EMA(12) − EMA(26); sinyal = EMA(9) dari garis MACD; histogram = MACD − sinyal.'],
            ['Bollinger(20, 2)', 'SMA(20) ± 2σ, dengan σ simpangan baku populasi (dibagi N), seperti TradingView.'],
            ['HV(30)', 'Simpangan baku sampel dari imbal hasil log harian 30 bar, disetahunkan × √252.'],
            ['OBV', 'Kumulatif: +volume jika penutupan naik, −volume jika turun, 0 jika sama.'],
            ['RVOL', 'Volume dibagi SMA(volume, 50).'],
            ['Tertinggi/terendah 52 minggu', 'Maksimum/minimum bergulir atas 252 bar bursa, bukan 365 hari kalender.'],
            ['ROC(n)', 'Penutupan hari ini dibagi penutupan n bar lalu, dikurangi 1.'],
          ]} />
        <p className={P}>
          Sebelum jendelanya penuh, indikator bernilai kosong — disimpan kosong, bukan nol, dan
          tidak diisi dengan nilai sebelumnya. Sebuah tanggal hanya layak dianalisis bila semua
          fitur di bagian 3 terisi.
        </p>
      </Section>

      <Section id="fitur">
        <p className={P}>
          Pada setiap tanggal yang layak dihitung {count(data.features.length)} fitur, masing-masing
          dipetakan ke rentang 0 sampai 1.
        </p>
        <Table caption="Fitur yang dipakai mesin kemiripan, dari mesin yang sedang berjalan" head={['Fitur', 'Arti', 'Pemetaan', 'Bobot']}
          rows={data.features.map((f) => [
            f.key,
            FEATURE_LABEL[f.key] ?? f.key,
            f.percentileRanked ? 'peringkat historis' : 'skala langsung',
            decimal(f.weight, 1),
          ])} numericLast />
        <p className={P}>
          <strong className="font-medium text-text-primary">Peringkat historis dihitung hanya dari data
          sampai tanggal itu.</strong> Peringkat sebuah nilai pada tanggal t adalah posisinya di antara
          nilai-nilai saham yang sama pada tanggal ≤ t saja. Memeringkat terhadap seluruh sejarah —
          termasuk masa depan — adalah kebocoran yang tidak terlihat di hasil dan justru membuat
          hasil tampak lebih baik. Ini diuji: fitur untuk sebuah tanggal dihitung ulang dari data
          yang dipotong di tanggal itu, dan hasilnya harus identik sampai bit terakhir.
        </p>
        <p className={P}>
          {allWeightsEqual
            ? 'Semua fitur berbobot sama. Ini disengaja: tidak ada pengujian yang membenarkan bobot lain, dan bobot yang dikarang adalah angka yang tidak diukur. '
            : 'Bobot fitur tidak sama; nilainya tercantum di tabel. '}
          Enam belas susunan bobot yang didaftarkan sebelum pengujian sudah diuji di luar sampel,
          dan tidak ada yang cukup lebih baik untuk menggantikannya (keputusan ADR-016).
        </p>
      </Section>

      <Section id="kemiripan">
        <p className={P}>Untuk sebuah tanggal tanya q pada suatu saham, tanggal d boleh menjadi hari serupa hanya bila:</p>
        <ol className="mt-2 max-w-prose list-decimal pl-6 text-base text-text-secondary">
          <li>semua fitur d terisi;</li>
          <li>d paling sedikit bar ke-<Num>{count(similarity.minBarIndex)}</Num> dalam sejarah saham itu, supaya
            peringkatnya sudah stabil;</li>
          <li>hasil d sudah terjadi seluruhnya — ada H bar bursa sesudahnya; dan</li>
          <li><strong className="font-medium text-text-primary">seluruh jendela hasil d sudah selesai sebelum q</strong>{' '}
            (d + H &lt; q).</li>
        </ol>
        <p className={P}>
          Syarat keempat lebih ketat daripada &ldquo;d sebelum q&rdquo;, dan itulah yang penting.
          Dengan &ldquo;d sebelum q&rdquo; saja, hari serupa dari sepuluh hari lalu punya jendela
          hasil yang berjalan melewati q — di dalam backtest itu berarti membocorkan masa depan.
          Aturannya sama untuk tampilan langsung dan untuk backtest.
        </p>
        <p className={P}>
          Jarak antara dua tanggal adalah jarak Euclid atas fitur-fiturnya, dan kemiripan =
          1 − jarak / √{count(data.features.length)}, sehingga bernilai 0 sampai 1. Diambil{' '}
          <Num>{count(similarity.k)}</Num> tanggal terdekat, lalu dibuang yang kemiripannya di bawah{' '}
          <Num>{percent(similarity.minSimilarity, 0)}</Num>. Jumlah yang benar-benar dipakai selalu
          dilaporkan, dan ambangnya tidak disetel supaya jumlah itu tampak mengesankan. Pencarian
          hanya pada saham yang sama: saham-saham ini bergerak bersama, jadi meminjam hari dari
          saham lain menambah jumlah tanpa menambah informasi.
        </p>
      </Section>

      <Section id="hasil-hitung">
        <p className={P}>
          Horizon: <Num>{list(data.horizons)}</Num> hari bursa. Untuk setiap horizon ada dua pertanyaan
          yang berbeda, dan keduanya tidak pernah ditampilkan seolah sama:
        </p>
        <ul className="mt-2 max-w-prose list-disc pl-6 text-base text-text-secondary">
          <li><strong className="font-medium text-text-primary">Pernah menyentuh</strong> — apakah harga sempat
            mencapai target kapan pun dalam horizon? Target: <Num>{targets(data.targets.touch)}</Num>.</li>
          <li><strong className="font-medium text-text-primary">Ditutup di atas</strong> — apakah harga berada di
            sana pada akhir horizon? Target: <Num>{targets(data.targets.endAbove)}</Num>.</li>
        </ul>
        <p className={P}>
          Angka &ldquo;pernah menyentuh&rdquo; selalu yang lebih besar, jadi menampilkannya di tempat
          yang tersirat &ldquo;ditutup di atas&rdquo; akan melebih-lebihkan hasil. Keduanya dihitung
          di seri split_adj.
        </p>

        <h3 className="mt-4 text-sm text-text-primary">Ukuran sampel yang sebenarnya — n_eff</h3>
        <p className={P}>
          Jendela 30 hari yang dimulai pada hari-hari berurutan berbagi 29 dari 30 harinya; mereka
          bukan pengamatan yang independen. Rentang kepercayaan yang dihitung dari jumlah hari
          akan kira-kira √H kali terlalu sempit. Karena itu setiap rentang di Sahamz dihitung dari{' '}
          <em>n_eff</em>, jumlah unit yang benar-benar independen, dan setiap angka menyebut unitnya:
        </p>
        <dl className="mt-2 max-w-prose">
          {data.nEffUnits.map((u) => (
            <div key={u.unit} className="mt-2">
              <dt className="text-sm text-text-primary">
                {u.basis === 'base_rate' ? 'Angka dasar' : 'Angka kondisional'} —{' '}
                {UNIT_TEXT[u.unit]?.name ?? u.unit} <span className="font-num text-xs text-text-muted">({u.decision})</span>
              </dt>
              <dd className="text-sm text-text-secondary">{UNIT_TEXT[u.unit]?.body ?? u.rule}</dd>
            </div>
          ))}
        </dl>
        <p className={P}>
          Satuan angka dasar diuji terhadap hasilnya sendiri pada 432 permukaan (keputusan ADR-023):
          ketergantungan memang berlanjut melewati satu horizon, tetapi kelonggaran satuan itu
          menampungnya hampir di mana-mana. Pengecualiannya ada di batasan nomor 8.
        </p>

        <h3 className="mt-4 text-sm text-text-primary">Rentang kepercayaan</h3>
        <p className={P}>
          Rentang skor Wilson pada tingkat 95% (z = <Num>{decimal(interval.z, 2)}</Num>), dihitung dari
          n_eff. Wilson dipilih karena tetap di antara 0 dan 1 dan berperilaku benar pada sampel
          kecil — persis keadaan di sini.
        </p>
        <p className={P}>
          Contoh mengapa n_eff menentukan: peluang 64% dari 187 hari serupa yang berkelompok menjadi
          41 episode. Dihitung dari 41 episode, rentangnya <Num>48,7% – 76,9%</Num> — antara lemparan
          koin dan cukup mungkin. Dihitung dari 187 hari, rentangnya <Num>56,9% – 70,5%</Num> — terbaca
          &ldquo;jelas lebih baik dari separuh&rdquo;. Data yang sama, titik yang sama; rentang kedua
          yang dicetak hampir semua alat ritel, dan ia mengklaim pengetahuan yang tidak ada di data.
        </p>
      </Section>

      <Section id="skor-arah">
        <p className={P}>
          <strong className="font-medium text-text-primary">Tidak ada skor arah di Sahamz</strong> (keputusan{' '}
          <Num>{data.directionScore.decision}</Num>). Rencana awalnya satu angka 0–100 di judul,
          dibentuk dari peluang naik di antara hari-hari serupa dan diciutkan menurut kekuatan
          bukti. Karena peluang bersyarat itu terbukti tidak membantu (lihat Hasil utama), skor
          yang dibangun di atasnya ikut dihentikan.
        </p>
        <p className={P}>
          Membangunnya ulang di atas angka dasar juga ditolak, setelah diukur: kedua belas saham
          jatuh di 51–63, nilainya nyaris tidak berubah dari hari ke hari sambil tampak seperti
          sinyal harian, dan memilih ulang batas-batas labelnya agar tampak informatif berarti
          mengarang bobot. Judul setiap halaman saham kini adalah angka dasar itu sendiri.
        </p>
      </Section>

      <Section id="gerbang">
        <Table caption="Gerbang bukti, dari mesin yang sedang berjalan" head={['n_eff', 'Label', 'Perilaku']}
          rows={[
            [`≥ ${count(evidence.strongMin)}`, 'Bukti kuat', 'Ditampilkan penuh'],
            [`${count(evidence.publishMin)}–${count(evidence.strongMin - 1)}`, 'Bukti terbatas', 'Angka ditampilkan dengan peringatan rentang yang lebar'],
            [`< ${count(evidence.publishMin)}`, 'Bukti tidak cukup', 'Angka tidak ditampilkan sama sekali — bukan dipudarkan. Hanya jumlah hari yang disebut.'],
          ]} />
        <p className={P}>Penahanan bukan gaya tampilan: angkanya tidak pernah sampai ke halaman.</p>
      </Section>

      <Section id="level">
        <p className={P}>
          Pengganti &ldquo;zona masuk dan keluar&rdquo;: pengamatan saja, bukan saran. Titik balik
          dicari di seri split_adj selama tiga tahun terakhir (756 bar bursa) — bar yang harga
          tertingginya paling tinggi, atau terendahnya paling rendah, dalam jendela ±5 bar. Bar yang
          belum punya lima bar sesudahnya belum dihitung, karena belum terkonfirmasi.
        </p>
        <p className={P}>
          Titik-titik itu dikelompokkan bila jaraknya, sebagai persentase harga, lebih kecil dari
          1,5 × ATR14 dibagi harga hari ini. Ambang itu proporsional terhadap harga, bukan jarak
          tetap dalam dolar (keputusan ADR-015): jarak tetap membuat satu &ldquo;level&rdquo; di WDC
          mencakup 107% dari harganya sendiri. Hanya kelompok dengan sedikitnya tiga sentuhan yang
          disimpan. Setiap level melaporkan harga, jumlah sentuhan, sentuhan pertama dan terakhir,
          dan apakah ia di atas atau di bawah harga sekarang.
        </p>
      </Section>

      <Section id="backtest">
        <p className={P}>
          Kejujuran produk ini bergantung pada bagian ini. Untuk setiap saham, prediksi dibuat setiap{' '}
          <Num>{count(backtest.stepBars)}</Num> bar bursa mulai bar ke-<Num>{count(backtest.startBar)}</Num>,
          masing-masing hanya dari bar yang sudah ada pada tanggalnya sendiri, lalu disimpan beserta
          versinya. Hasilnya dinilai belakangan, setelah horizonnya selesai.
        </p>
        <p className={P}>
          Tidak setiap hari, karena prediksi berurutan hampir identik dan akan menggelembungkan
          jumlah pengujian persis seperti jendela yang tumpang tindih menggelembungkan n. Tidak dari
          awal sejarah, supaya prediksi pertama tidak dibuat di atas dasar peringkat yang tipis.
        </p>
        <p className={P}>Empat uji kebocoran, semuanya harus lulus:</p>
        <ol className="mt-2 max-w-prose list-decimal pl-6 text-base text-text-secondary">
          <li>Data dipotong di tanggal t dan prediksi untuk t dibuat ulang: hasilnya harus identik sampai bit terakhir dengan prediksi dari data lengkap.</li>
          <li>Semua bar sesudah t diacak: prediksi untuk t tidak boleh berubah.</li>
          <li>Tidak ada hari serupa di prediksi tersimpan yang jendela hasilnya belum selesai pada tanggal prediksi.</li>
          <li>Setiap fitur hanya memakai bar pada atau sebelum t.</li>
        </ol>
        <p className={P}>
          Dataset dan versi model yang sama menghasilkan keluaran yang sama persis; setiap unsur acak
          memakai seed yang tercatat.
        </p>
      </Section>

      <Section id="evaluasi">
        <p className={P}>
          Ukuran utamanya <strong className="font-medium text-text-primary">kalibrasi</strong>, bukan akurasi:
          prediksi dikelompokkan per pita peluang, lalu di setiap pita yang dikatakan dibandingkan
          dengan yang terjadi. Dilaporkan juga skor Brier (rata-rata kuadrat selisih prediksi dan
          hasil) dan ECE (rata-rata selisih kalibrasi, ditimbang jumlah prediksi). Model yang bilang
          90% dan benar 60% berbahaya, meski terdengar lebih meyakinkan.
        </p>
        <p className={P}>
          <strong className="font-medium text-text-primary">Uji penentu: selisih terhadap angka dasar.</strong>{' '}
          Untuk setiap prediksi dihitung juga frekuensi tanpa syarat untuk hasil yang sama pada
          sejarah layak yang sama — yang akan dikatakan tanpa tahu apa pun tentang hari ini. Bila
          selisihnya mendekati nol, mesin kemiripan tidak menambah apa-apa. Pembanding lainnya:
          selalu menebak tercapai, selalu menebak tidak, tebakan acak dengan seed tetap, dan
          sekadar memegang saham. Mengalahkan lemparan koin bukan prestasi; mengalahkan angka dasar
          adalah batasnya. Hasil juga dirinci per era tiga tahun dan per saham, supaya model yang
          hanya berhasil di satu pasar naik ketahuan.
        </p>
        <p className={P}>
          Skor Brier terhadap angka dasar selalu ditampilkan di samping selisih rata-rata, tidak
          pernah selisih saja: mesin menyimpang ke dua arah sehingga rata-rata selisihnya mendekati
          nol, sementara skornya menunjukkan penyimpangan itu tidak membawa informasi.
        </p>
        <p className={P}>
          Rentang untuk selisih rata-rata dihitung dengan bootstrap per blok waktu —{' '}
          <Num>{count(edgeInterval.replicates)}</Num> ulangan, tingkat <Num>{percent(edgeInterval.level, 0)}</Num>,
          panjang blok sama dengan horizon terpanjang di bagian itu
          {edgeInterval.blocksSharedAcrossTickers ? ', blok yang sama untuk semua saham karena saham-saham ini bergerak bersama' : ''} —
          dan tidak dihitung bila bloknya kurang dari <Num>{count(edgeInterval.minBlocks)}</Num>.
          {edgeInterval.uncertainty === 'lower_bound'
            ? ' Rentang itu adalah batas bawah ketidakpastian: ketergantungan antar-prediksi berlanjut melewati panjang blok, jadi rentang sebenarnya lebih lebar. Rentang naif, yang menganggap setiap prediksi independen, tidak pernah ditampilkan.'
            : ''}{' '}
          <span className="font-num text-xs text-text-muted">({edgeInterval.decision})</span>
        </p>
      </Section>

      <Section id="batasan">
        <p className={P}>Dipublikasikan, bukan disembunyikan. Diterjemahkan utuh dari dokumen metodologi.</p>
        <ol start={0} className="mt-2 max-w-prose list-decimal pl-6 text-base text-text-secondary">
          <li className="mt-2" id="batasan-0">
            <strong className="font-medium text-text-primary">Mengondisikan tidak berhasil di sini, dan itu diukur.</strong>{' '}
            Mesin kemiripan — vektor fitur, lingkungan analog, dan pemilihan hari serupa — tidak
            mengalahkan frekuensi tanpa syarat saham itu sendiri.
            {finding === undefined ? '' : (
              <> Skornya <Num>{signedPercent(finding.brierSkillScore, 2)}</Num> atas <Num>{count(finding.n)}</Num>{' '}
                prediksi walk-forward, positif pada <Num>{count(finding.tickers.positive)}</Num> dari{' '}
                <Num>{count(finding.tickers.of)}</Num> saham dan <Num>{count(finding.eras.positive)}</Num> dari{' '}
                <Num>{count(finding.eras.of)}</Num> era.</>
            )}{' '}
            Ia tetap dihitung dan tetap ditampilkan, sebagai temuan negatif yang diungkapkan. Angka
            yang diterbitkan Sahamz adalah angka dasar. Ini batasan pertama karena paling besar, dan
            karena Sahamz memilih menerbitkannya daripada menjual klaim yang dibantahnya.
          </li>
          <li className="mt-2"><strong className="font-medium text-text-primary">Bias penyintas.</strong> Semestanya
            dua belas perusahaan yang berhasil; sejarahnya secara sistematis tidak memuat kegagalan.
            Frekuensinya bersyarat pada &ldquo;perusahaan ini masih raksasa di 2026&rdquo; — fakta yang
            belum diketahui pada tanggal hari serupa.</li>
          <li className="mt-2"><strong className="font-medium text-text-primary">Pasar berubah.</strong> Hari serupa dari
            2008 mungkin menggambarkan pasar yang sudah tidak ada. Versi 1 tidak memberi bobot lebih
            pada data terbaru; rincian per era diterbitkan supaya pembaca bisa menilai sendiri.</li>
          <li className="mt-2"><strong className="font-medium text-text-primary">Saham-saham ini berkorelasi.</strong> Mereka
            bergerak bersama, jadi bukti lintas saham kurang independen daripada kelihatannya — karena
            itu pencarian dibatasi pada saham yang sama.</li>
          <li className="mt-2"><strong className="font-medium text-text-primary">Banyak perbandingan sekaligus.</strong> 4
            horizon × 4 target × 12 saham = 192 kombinasi. Sebagian akan tampak sangat bagus karena
            kebetulan saja. Kalibrasi atas semuanya, bukan sel terbaik, adalah papan skor yang jujur.</li>
          <li className="mt-2"><strong className="font-medium text-text-primary">Sedikit rezim pasar.</strong> Bar harian
            sejak sekitar tahun 2000 hanya memuat kira-kira tiga kejatuhan besar. Itu sampel kecil
            dari rezim pasar, berapa pun jumlah barnya.</li>
          <li className="mt-2"><strong className="font-medium text-text-primary">Bukan sebab-akibat.</strong> Pembacaan
            indikator yang mirip bukan penyebab imbal hasil sesudahnya. Ini frekuensi pola, dan tidak
            ada di sini yang menunjukkan mekanismenya.</li>
          <li className="mt-2"><strong className="font-medium text-text-primary">Bergantung pada data penyesuaian.</strong>{' '}
            Semuanya bertumpu pada benarnya data aksi korporasi Tiingo. Rekonsiliasi independen
            dengan sumber kedua memeriksanya, dan hasilnya ada di halaman{' '}
            <Link to="/data" className="underline">Status data</Link>.</li>
          <li className="mt-2" id="batasan-8"><strong className="font-medium text-text-primary">Kejatuhan besar datang
            berkelompok, jadi rentang untuk ekor bawah punya margin paling tipis.</strong> Rentang yang
            diterbitkan menganggap jendela hasil yang terpisah lebih dari satu horizon sebagai
            independen. Diuji pada 432 permukaan (ADR-023), anggapan itu bertahan dengan ruang sisa
            hampir di mana-mana. Tetapi kejatuhan datang berkelompok. Untuk sentuhan −10% pada
            horizon pendek di saham yang paling bergejolak — AMZN dan NVDA pada 7 dan 14 hari bursa —
            ketidakpastian sebenarnya setidaknya 11–24% lebih lebar daripada rentang yang
            ditampilkan. Bacalah rentang itu sebagai lebih sempit daripada kenyataan. Ditambahkan 11
            Sep 2026 atas permintaan pemilik.</li>
        </ol>
      </Section>

      <Section id="versi">
        <p className={P}>
          Setiap prediksi tersimpan membawa versi model, versi fitur, dan versi dataset. Versi
          model naik bila cara menilai, memilih, atau menghitung peluang berubah; versi fitur naik
          bila fitur, pemetaannya, atau bobotnya berubah; versi dataset adalah nomor proses
          pengambilan data.
        </p>
        <p className={P}>
          <strong className="font-medium text-text-primary">Prediksi lama tidak pernah diubah atau dihapus.</strong>{' '}
          Prediksi masa lalu yang salah adalah bukti tentang model, dan ia tetap ada. Menggantinya
          dilakukan dengan menulis versi baru di sampingnya.
        </p>
      </Section>
    </article>
  )
}

function Section({ id, children }: { id: string; children: React.ReactNode }): React.JSX.Element {
  const title = METHODOLOGY_SECTIONS.find((s) => s.id === id)?.title ?? id
  return (
    <section id={id} aria-labelledby={`${id}-h`} className="mt-8 border-t border-border pt-4">
      {/* Every figure in the prose in the number font (`Prose`, `G4` #4). */}
      <h2 id={`${id}-h`} className={H2}>{monoDigits(title)}</h2>
      {monoDigits(children)}
    </section>
  )
}

/** A number inside prose: mono and tabular like every number (`DESIGN_SYSTEM.md §3`). */
function Num({ children }: { children: React.ReactNode }): React.JSX.Element {
  return <span className="font-num tabular-nums text-text-primary">{children}</span>
}

function Table(
  { caption, head, rows, numericLast = false }: {
    caption: string; head: readonly string[]; rows: readonly (readonly string[])[]; numericLast?: boolean
  },
): React.JSX.Element {
  return (
    // A scroll container a keyboard can reach (WCAG 2.1.1, axe `scrollable-region-focusable`):
    // a definitions table can outgrow the prose measure, and a region that scrolls only for a
    // mouse or a finger locks a keyboard reader out of its right-hand column.
    <div className="mt-3 overflow-x-auto" tabIndex={0} role="region" aria-label={caption}>
      <table className="stack-md w-full max-w-prose border-collapse text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr className="border-b border-border-strong">
            {head.map((h, i) => (
              <th key={h} scope="col" className={`${TH} ${numericLast && i === head.length - 1 ? 'text-right' : ''}`}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row[0]} className="border-b border-border">
              {row.map((cell, i) => i === 0
                ? <th key={i} scope="row" className="px-3 py-1 text-left align-top font-num text-sm text-text-primary">{cell}</th>
                : <td key={i} data-label={head[i]} className={`${TD} ${numericLast && i === row.length - 1 ? 'text-right font-num tabular-nums' : ''}`}>{monoDigits(cell)}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
