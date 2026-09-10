import { Delta } from './components/Delta.js'
import { EvidenceBadge } from './components/EvidenceBadge.js'
import { Probability } from './components/Probability.js'

/**
 * The three reference components, rendered against REAL production values (`UI-001`).
 *
 * Every number below came out of `/api/stocks` and `/api/stocks/NVDA/analysis` on
 * 2026-09-04, so this page shows what the product actually says rather than a designer's
 * placeholder — `PRD.md`'s first rule bans demo data that looks real, and the cheapest way
 * to obey it is to use data that is real.
 *
 * Replaced by the app shell in `UI-002`.
 */
export function Gallery(): React.JSX.Element {
  return (
    <main className="mx-auto max-w-full p-6 font-ui text-text-primary">
      <h1 className="mb-6 text-md text-text-secondary">UI-001 · komponen referensi</h1>

      <section className="mb-8">
        <h2 className="mb-2 text-xs uppercase tracking-wide text-text-muted">Delta</h2>
        <div className="flex gap-6 border border-border bg-surface p-4">
          <Delta value={0.0241} label="Perubahan harga" />
          <Delta value={-0.0251} label="Perubahan harga" />
          <Delta value={0} label="Perubahan harga" />
        </div>
      </section>

      <section className="mb-8">
        <h2 className="mb-2 text-xs uppercase tracking-wide text-text-muted">EvidenceBadge</h2>
        <div className="flex gap-4 border border-border bg-surface p-4">
          <EvidenceBadge evidence="STRONG" />
          <EvidenceBadge evidence="LIMITED" />
          <EvidenceBadge evidence="INSUFFICIENT" />
        </div>
      </section>

      <section>
        <h2 className="mb-2 text-xs uppercase tracking-wide text-text-muted">Probability</h2>
        <div className="flex flex-wrap gap-8 border border-border bg-surface p-4">
          {/* NVDA, the published base rate. */}
          <Probability
            value={0.7831} target={0.05} metric="touch" horizonDays={30}
            sampleSize={6418} effectiveSampleSize={213} nEffUnit="disjoint_window"
            ci={{ low: 0.7230, high: 0.8332 }} evidence="STRONG"
          />
          {/* The same query's conditional figure — note the far wider band on 28 episodes. */}
          <Probability
            value={0.6874} target={0.05} metric="touch" horizonDays={30}
            sampleSize={250} effectiveSampleSize={28} nEffUnit="episode"
            ci={{ low: 0.5022, high: 0.8274 }} evidence="LIMITED"
          />
          {/* PLTR's conditional surface, which the gate suppresses at every horizon. */}
          <Probability
            value={0.42} target={0.05} metric="touch" horizonDays={30}
            sampleSize={31} effectiveSampleSize={5} nEffUnit="episode"
            ci={{ low: 0.1, high: 0.8 }} evidence="INSUFFICIENT"
          />
        </div>
      </section>
    </main>
  )
}
