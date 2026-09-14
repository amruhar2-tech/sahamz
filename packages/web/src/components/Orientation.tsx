import { Link } from 'react-router-dom'
import { Prose } from './Prose.js'

/**
 * The dashboard's opening — what the number is, and what this product refuses to answer
 * (`UX-007`, `ADR-024`). `PRD.md §8`'s five-second criterion.
 *
 * WHY THIS EXISTS AT ALL, given that `PRD.md §5.1` says "No hero section. No welcome
 * copy. The table *is* the page." Because the criterion §5.1 serves is §8's — a beginner
 * reaching a correct understanding in five seconds — and on the first real reader it
 * FAILED. The owner, who is the beginner §3 is written for, opened the live site and
 * could not say what it was showing. A twelve-row, eight-column table of percentages with
 * no sentence anywhere is fast for someone who already knows what the columns mean and
 * opaque to everyone else.
 *
 * THIS IS NOT THE BANNED HERO. `DESIGN_SYSTEM.md §1` bans marketing copy, onboarding and
 * decoration. What is below is neither: it is the definition of the number in the table,
 * a worked reading of one row, and the product's central negative finding. It carries no
 * image, no call to action, no claim about the product's quality — every sentence is
 * either a definition or a measurement. A reader who skips it loses nothing they could
 * have got from the table; a reader who does not skip it can read the table at all.
 *
 * THE WORKED EXAMPLE NAMES NO STOCK, deliberately. `PRD.md §6` rule 1 says a probability
 * never appears as a bare percentage, and the way this block could break it is by reading
 * as a claim — so the figure is introduced as "misalnya, kalau sebuah saham tertulis 78%",
 * with no ticker anywhere in the section and no interval or sample size implied. It is an
 * instruction for reading the column, and `orientation.test.tsx` pins that no ticker
 * symbol ever appears beside it.
 *
 * WHAT IT MUST NEVER BECOME. The reader's actual question was "which stock will rise" and
 * "where do I put money". `ADR-011`, `ADR-018` and `ADR-019` all forbid answering it, and
 * Phase 5 measured that this product cannot: the conditional engine scores −5.09% against
 * its own base rate, in 0 of 12 tickers and 0 of 15 eras. So the second block below says
 * that in the reader's own words, with the measurement attached. It is the one place the
 * refusal is stated plainly rather than implied by an absence.
 */

const P = 'max-w-prose text-base text-text-secondary'
const H = 'mb-2 text-md text-text-primary'

export function Orientation(): React.JSX.Element {
  return (
    <div className="stack mb-6 grid gap-6 md:grid-cols-2">
      <section aria-labelledby="orientasi-h">
        <h2 id="orientasi-h" className={H}>Apa yang dihitung di sini</h2>
        <p className={P}>
          <Prose>
            Satu hal saja: seberapa sering harga sebuah saham pernah naik 5% atau lebih di
            suatu titik dalam 30 hari bursa berikutnya. Angkanya dihitung dari seluruh
            sejarah harga saham itu sendiri, sampai sejauh data yang tersimpan.
          </Prose>
        </p>
        <p className={`${P} mt-3`}>
          <Prose>
            Cara membacanya, misalnya, kalau sebuah saham tertulis 78%: dari seluruh masa
            30 hari yang pernah dilalui saham itu, kira-kira 78 dari 100 sempat menyentuh
            kenaikan 5% di dalamnya. Itu catatan apa yang sudah terjadi, bukan ramalan
            tentang 30 hari ke depan.
          </Prose>
        </p>
      </section>

      {/*
        A bordered panel, not a coloured alert. `DESIGN_SYSTEM.md §2`'s four semantic hues
        mean "the price moved", "the data is stale" and "this is the active control" — none
        of which this is. It is the standing position of the product, and it is separated
        the way everything else here is separated: a 1px border and a different ground.
      */}
      <section aria-labelledby="batas-h" className="border border-border bg-surface p-4">
        <h2 id="batas-h" className={H}>Yang tidak bisa dijawab di sini</h2>
        <p className={P}>
          Halaman ini tidak menyebut saham mana yang akan naik, dan tidak menyebut ke mana
          uang sebaiknya ditaruh.
        </p>
        <p className={`${P} mt-3`}>
          <Prose>
            Bukan karena bagian itu belum dibuat. Bagian itu sudah dibuat — sebuah mesin
            yang membandingkan keadaan sebuah saham hari ini dengan hari-hari serupa di masa
            lalu — lalu diuji pada 421.659 perkiraan sepanjang 1984–2026. Hasilnya lebih
            buruk daripada angka sejarah biasa yang ada di tabel di bawah: pada 12 dari 12
            saham, dan pada 15 dari 15 rentang tiga tahunan.
          </Prose>
        </p>
        <p className={`${P} mt-3`}>
          Angka dari mesin itu tetap ditampilkan di halaman tiap saham, lengkap dengan nilai
          buruknya, karena menyembunyikan hasil uji yang mengecewakan adalah cara paling
          halus untuk menyesatkan. Rinciannya ada di{' '}
          <Link to="/performance" className="text-accent underline">Performa</Link>.
        </p>
      </section>
    </div>
  )
}

/**
 * What each column means, in the reader's words, directly under the table it describes
 * (`UX-007`).
 *
 * BELOW the table and not above it, because it is a reference rather than an
 * introduction: a reader consults it when a column stops making sense, and three
 * definitions stacked above twelve rows would push the rows themselves off the screen.
 * The sentences that must be read first are in `<Orientation>`.
 *
 * A `<dl>`, so a screen reader announces three term/definition pairs rather than six
 * unrelated runs of text.
 *
 * NO "kemungkinan besar" here either, for the reason `<Probability>` carries in full:
 * this product describes what happened, and a word that reads as a statement about the
 * future does not belong on an interval.
 */
export function ColumnGuide(): React.JSX.Element {
  return (
    <section aria-labelledby="kolom-h" className="mt-8 border-t border-border pt-4">
      <h2 id="kolom-h" className="mb-3 text-md text-text-primary">Arti tiap kolom</h2>
      <dl className="grid max-w-prose gap-3 md:max-w-none md:grid-cols-3">
        <div>
          <dt className="text-sm text-text-primary"><Prose>Pernah menyentuh +5% dalam 30 hari</Prose></dt>
          <dd className="text-sm text-text-secondary">
            <Prose>
              Dari seluruh masa 30 hari bursa dalam sejarah saham ini, sebanyak inilah yang
              harganya sempat menyentuh kenaikan 5% atau lebih.
            </Prose>
          </dd>
        </div>
        <div>
          <dt className="text-sm text-text-primary">Kisaran angkanya</dt>
          <dd className="text-sm text-text-secondary">
            Angka di sebelah kiri dihitung dari contoh yang jumlahnya terbatas, jadi ia belum
            persis. Angka sebenarnya ada di dalam kisaran ini. Makin lebar kisarannya, makin
            sedikit yang bisa dipegang dari angka itu.
          </dd>
        </div>
        <div>
          <dt className="text-sm text-text-primary">Periode terpisah</dt>
          <dd className="text-sm text-text-secondary">
            <Prose>
              Berapa banyak masa 30 hari yang tidak saling tumpang tindih di balik angka itu.
              Dua masa yang saling menimpa bukan dua bukti yang berbeda, jadi yang dihitung
              hanya yang benar-benar terpisah — dan itu jauh lebih sedikit daripada jumlah
              harinya. 30 ke atas disebut bukti kuat, 10 sampai 29 bukti terbatas, dan di
              bawah 10 angkanya tidak ditampilkan sama sekali.
            </Prose>
          </dd>
        </div>
      </dl>
    </section>
  )
}
