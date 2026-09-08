# Data Integrity Contract

**The requirement:** historical data valid and detailed enough that computed price
movement does not differ from what actually happened.

That is not achieved by picking a good provider. It is achieved by picking a good
provider **and then not trusting it** — validating every row, deriving adjustments
ourselves where we can check them, and reconciling against an independent source.
This document specifies all of that.

---

## 1. Provider selection

### Primary — Tiingo (free tier)

| | |
|---|---|
| Endpoint | `GET https://api.tiingo.com/tiingo/daily/{ticker}/prices?startDate=&endDate=&token=` |
| Returns per row | `date, open, high, low, close, volume,` `adjOpen, adjHigh, adjLow, adjClose, adjVolume,` `divCash, splitFactor` |
| Adjustment standard | **CRSP** (Center for Research in Security Prices) — the academic reference |
| History | 30+ years |
| Limits | 50 req/hour · 1,000 req/day · 500 unique symbols/month · 1 GB/month |
| Cost | $0 |
| Licence | **Personal, internal use only.** Not redistributable. |

**Why this and not the alternatives.** It is the only free source that returns *both*
raw and adjusted OHLC *plus* the per-row `divCash` and `splitFactor`. That combination
is what makes independent verification possible — we can rebuild the adjustment
ourselves and check the provider's arithmetic against its own inputs. Providers that
return only `adjClose` are unauditable by construction.

**Budget check.** Full backfill = 12 requests, once. Daily update = 12 requests.
Reconciliation sampling = ~12 more. Peak usage is roughly **4% of the daily limit** —
the free tier is not a constraint at this universe size, and only becomes one past
~40 tickers.

### Cross-check — Yahoo Finance (`query1.finance.yahoo.com/v8/finance/chart/`)

Verified working, returns adjusted closes and handles `.JK` suffixes. Used **only** for
reconciliation — it never writes a price row, and no analysis reads from it. Its role
is to disagree with Tiingo so a human can find out who is wrong.

Yahoo is an undocumented endpoint with personal-use terms and it breaks without notice.
That is acceptable for a checker, and disqualifying for a primary. If it breaks,
reconciliation degrades to `SKIPPED` and says so on `/data` — it never blocks ingestion.

### Rejected

| Source | Why not |
|---|---|
| Stooq | Now behind a JS proof-of-work challenge. Verified dead, Sep 2026. |
| Alpha Vantage | 25 req/day free; `TIME_SERIES_DAILY_ADJUSTED` is now premium. |
| Polygon free | Only 2 years of history — far too short for analogue search. |
| Twelve Data | IDX needs Pro+; US free tier is thinner than Tiingo. |
| **TradingView** | **Sells no data API at any price.** See §2. |
| Unofficial "TradingView API" resellers | Scrapers. Violate TradingView ToS, banned by both source PRDs. |

### Phase 2 — Indonesia

**EODHD "EOD Historical Data — All World", $19.99/mo.** Confirmed IDX coverage
(exchange code `JK`, MIC `XIDX`, ~962 tickers), splits and dividends, history mostly
from Jan 2000, 100k calls/day. Implemented as another `MarketDataProvider` — the
interface, schema, and validation in this document already accommodate it.

---

## 2. On TradingView specifically

Worth stating plainly because it is a common and reasonable assumption:

**TradingView does not sell data API access to developers, on any plan.** A paid
TradingView subscription buys the *website and app*, not an API key. What they publish
for developers is:

- **Lightweight Charts** — MIT-licensed charting library. Free. **You supply the data.**
- **Charting Library** — the full engine, free after approval. You supply the data.
- **Datafeed API** — a *specification* brokers implement to push their own feed in.
- **Widgets** — free embeds. Display only; the data inside cannot be read out, and
  reading it out would breach their terms.

So Sahamz gets TradingView's actual rendering engine, for free and legitimately, via
Lightweight Charts — fed by Tiingo data we own and have validated. The chart looks like
TradingView because it *is* TradingView's renderer. Only the data pipeline is ours.

Third-party services advertising a "TradingView API" are scrapers of TradingView's
private endpoints. Both source PRDs ban them; so does this document.

---

## 3. Ingestion protocol

`MarketDataProvider` interface — the only place provider specifics may exist:

```ts
interface MarketDataProvider {
  readonly id: string                     // 'tiingo' | 'yahoo' | 'eodhd'
  getDailyBars(symbol: SymbolRef, from?: Date, to?: Date): Promise<RawBar[]>
  getCorporateActions?(symbol: SymbolRef): Promise<CorporateAction[]>
  getDelayedQuote?(symbol: SymbolRef): Promise<DelayedQuote>
}
```

No provider type, field name, or quirk may leak past the adapter. `HIST-*`, `PROB-*`
and `UI-*` code must be unable to tell which provider ran.

**Pipeline** — every stage is idempotent and independently re-runnable:

```
fetch → parse → validate(row) → derive(split_adj, total_adj)
      → validate(series) → upsert → verify(post-write) → mark run
```

**Idempotency.** `UPSERT ON CONFLICT (stock_id, date)`. Re-running a completed
ingestion must produce **zero** row modifications — asserted by comparing a checksum of
the affected range before and after (`DATA-005`). Not "should be" — asserted.

**Adjusted series depend on the future, so incremental ingestion is not incremental.**
Verified 2026-09-08: fetching AMZN's 2021 bars returns `close/adjClose = 20.0` on every
row — back-adjusted for the 20:1 split of **2022-06-06**, which is after every bar in the
range.

Two consequences, both easy to get wrong:

1. **A date-limited fetch cannot produce a self-consistent adjusted series.** The
   cumulative factor for a bar depends on every split between that bar and today. This is
   why `sa_*` and `ta_close` are *derived by us* from full history rather than copied
   from the provider's `adjClose` per fetch.
2. **`ingest --daily` must re-derive the entire history for a ticker whenever a new
   split appears in the incoming rows** — not just the new bars. Appending new bars and
   leaving old `cum_split_factor` values untouched leaves every historical bar off by the
   new split's factor. The `raw` series stays correct, so charts still look fine; every
   return statistic silently becomes wrong.

Detect this cheaply: after a daily run, re-assert factor continuity (§4.3 assertion 1)
across the full series, not only the appended tail.

**Rate limiting.** Token bucket per provider, configured below the published limit:
Tiingo 40/hour (limit 50), Yahoo 1/second. On HTTP 429, exponential backoff
(1s, 2s, 4s, 8s, 16s), max 5 attempts, then fail the run loudly. Never silently partial.

> **Known gap (found 2026-09-08, `DATA-009`).** The bucket lives in the process, but the
> limit is enforced per *account*. Each CLI invocation therefore starts with a full
> bucket, and several backfills in one hour collectively exceed 50 requests — which is
> exactly what happened while developing this. The retry backed off and failed loudly,
> and per-ticker atomicity meant no data was lost, so the failure mode was correct; the
> limiter is simply not account-wide.
>
> In normal operation this cannot bite: a daily run is 12 requests against a 50/hour
> limit. It is a development-ergonomics problem, and the fix is to persist the bucket
> (a `provider_requests` table) so it spans processes.
>
> The practical mitigation already exists: `npm run rederive` reapplies a changed
> derivation to the stored raw bars **without any provider call**. A rate limit should
> never stand between a bug fix and correct data.

**Atomicity.** A run either commits all validated rows for a ticker or none. A run that
fails mid-ticker leaves no partial history, and `ingestion_runs.status = 'failed'` with
the error retained.

---

## 4. Validation

### 4.1 Row invariants — hard reject

A row failing any of these is **rejected, never stored, never repaired**, and written
to `data_quarantine` with the raw payload:

```
low  ≤ open   ≤ high
low  ≤ close  ≤ high
low  ≤ high
open, high, low, close  >  0
volume ≥ 0
date is a trading day (§4.4) and date ≤ today
no NULL / NaN / Infinity in any OHLCV field
```

Repairing a bad row by interpolation is forbidden. A hole is honest; an invented bar
is not, and it would silently poison every downstream statistic.

### 4.2 Series anomalies — flag and quarantine, do not auto-reject

Real markets produce extreme days. The job here is to separate *real* extremes from
*data errors*, which requires a human decision, not a threshold.

| Check | Condition | Action |
|---|---|---|
| Probable unrecorded split | `|log return| > 0.40` and `splitFactor = 1` | **Block the run.** Almost certainly a missing corporate action. |
| Large move | `|log return| > 0.20` and `splitFactor = 1` | Flag. Requires a logged acknowledgement before promotion. |
| Zero volume | `volume = 0` on a trading day | Flag. Usually a halt; sometimes bad data. |
| Volume spike | `volume > 20 × SMA(volume,50)` | Flag, informational. |
| Flat bar | `open = high = low = close` | Flag. Legitimate on thin names, suspicious on mega-caps. |
| Stale repeat | identical OHLCV on ≥ 3 consecutive days | Flag. Classic frozen-feed signature. |

Acknowledgements are rows in `data_quality_events` with a reason. `/data` shows every
unacknowledged flag. **The backtest refuses to run while a blocking flag is open.**

### 4.3 Adjustment assertions — the highest-value checks here

`METHODOLOGY.md §1` defines the three series. These assertions prove the derivation is
right, and they are the difference between "we used adjusted prices" and "our price
movements match reality".

1. **Factor continuity.** For consecutive bars where `splitFactor = 1`:
   `|split_adj[t]/close[t] − split_adj[t−1]/close[t−1]| < 1e-9`.
   The ratio may change *only* on a split date. This one assertion catches nearly every
   adjustment bug.
2. **Split magnitude.** On a bar with `splitFactor = F ≠ 1`, that same ratio must change
   by exactly `F`, within 1e-9.
3. **Anchoring.** On the most recent bar, `split_adj = close` and `total_adj = adjClose`,
   both within float tolerance. Adjusted series converge to raw at the present.
4. **Monotone factor.** The cumulative adjustment factor is non-decreasing forward in
   time and reaches 1.0 at the latest bar. A factor above 1.0 anywhere means the series
   was adjusted twice.
5. **No double adjustment.** Re-running derivation on already-derived data must be a
   no-op. Tested explicitly by feeding derived output back in (`DATA-004`).

**Golden split fixtures** (`DATA-004`) — **all verified against live Tiingo data on
2026-09-08.** These are measured, not remembered:

| Ticker | Date | `splitFactor` | Raw move | `split_adj` move |
|---|---|---|---|---|
| NVDA | 2024-06-10 | `10.0` | −89.93% | +0.75% |
| NVDA | 2021-07-20 | `4.0` | −75.22% | +0.89% |
| AMZN | 2022-06-06 | `20.0` | −94.90% | +1.99% |
| GOOGL | 2022-07-18 | `20.0` | −95.12% | +2.46% |
| TSLA | 2022-08-25 | `3.0` | −66.78% | +0.35% |
| TSLA | 2020-08-31 | `5.0` | −77.49% | +12.57% |
| AAPL | 2020-08-31 | `4.0` | −74.15% | +3.39% |
| AAPL | 2014-06-09 | **`7.000007`** | −85.49% | +1.60% |

The last row is deliberately included: **Tiingo reports that 7:1 split as `7.000007`, not
`7`.** A fixture set of clean integers would let a naive `assert splitFactor == round(...)`
pass and then fail in production. Keep it.

Measured precision on the full histories of NVDA, AAPL, TSLA, AMZN and GOOGL: worst
factor-continuity error across ~38,000 bars was **2.8e-17** — machine epsilon. The 1e-9
tolerance in §4.3 is therefore generous **for the in-memory check**, and any failure there
indicates a real derivation bug rather than accumulated float error. **Do not loosen it.**

### Asserting against *stored* data is a different problem

Verified on the real 87,704-row database, 2026-09-08. The obvious SQL assertion —
compare the ratio `sa_close/close` between adjacent rows — is **wrong**, because storage
quantises `sa_close` and dividing by a small `close` amplifies that into apparent
violations. An absolute tolerance falsely flagged 325 WDC bars; a relative one falsely
flagged NVDA 1999 and AAPL 1981–85. Neither was a real defect.

Two corrections came out of it, both shipped:

1. **Assert on the stored `cum_split_factor`, not a computed ratio.** No division, no
   amplification, and it is exact — two bars with the same true factor store the same
   value. Zero false positives across all 87,704 rows.
2. **`cum_split_factor` needed `NUMERIC(24,16)`, not `NUMERIC(18,8)`.** A price needs
   absolute precision; a *factor* needs significant digits, and these get small. NVDA's
   1/480 held only six significant digits at 8 decimals, so `sa_close` could not be
   reproduced from the stored factor on 22,123 rows. After widening: 0.

The canonical, verified assertions live in `packages/db/assertions.sql` and are runnable
against production at any time.

For each fixture: `split_adj` must be continuous across the split date, and `raw` must
show the discontinuity. Re-verify against the provider when building the fixture and
commit what the data says — if the provider disagrees with this table, that disagreement
is itself a finding worth investigating.

### 4.4 Trading calendar — derived, not hardcoded

Rather than maintain a holiday table that silently rots:

**Expected trading days = the union of dates present across the whole universe.**
If 11 of 12 tickers have a bar for 2024-03-15 and one does not, that ticker has a gap.
If no ticker has a bar, it was a market holiday. Self-correcting, zero maintenance, and
automatically right for IDX later without writing an Indonesian holiday calendar.

Cross-checked once at ingestion against a static US market holiday list as a sanity
test. Disagreement is a flag, not an error — the data wins, the list is the suspect.

**Coverage requirement:** ≥ 99.5% of expected trading days present per ticker, from its
first bar to the latest. Below that, the ticker is marked `INCOMPLETE` and is excluded
from analysis until resolved. It is not silently analysed with holes.

---

## 5. Reconciliation against Yahoo

Weekly, and after every full backfill. This is what turns "we trust Tiingo" into
"we checked".

**Sample.** Every trading day in the last 24 months, plus 200 dates drawn uniformly
from older history using a **fixed seed** (so runs are comparable over time).

**Comparisons and tolerances:**

| Field | Tolerance | Rationale |
|---|---|---|
| `close` (raw) | relative diff ≤ **0.1%** | Same consolidated tape; should be near-exact |
| `open`/`high`/`low` (raw) | ≤ **0.2%** | Slightly looser — venue-dependent extremes |
| `volume` | ≤ **2%** | Feeds legitimately differ on consolidated volume |
| adjusted-close *ratio change* | ≤ **0.1%** | Compares adjustment *behaviour*, not absolute level — the two vendors anchor differently |

Comparing absolute `adjClose` between vendors is a mistake: they anchor and round
differently, so it produces false alarms. Compare the **day-over-day ratio** of adjusted
to raw — that isolates the corporate-action handling, which is the thing worth checking.

**Thresholds.**
- Divergence rate on `close` > **0.5%** of sampled dates → ticker marked
  `RECONCILIATION_FAILED`, banner on `/data`, **excluded from analysis**.
- Any single date diverging > **5%** → blocking flag, investigate individually.
- Yahoo unreachable → status `SKIPPED`, previous result retained with its age shown.
  Never silently treated as a pass.

Every run is a row in `reconciliation_runs`: sample size, divergence count, worst
divergence with its date, and outcome. Full history kept — a rising divergence rate is
an early warning that a feed is degrading.

### The rate is split by regime, because the sample is deliberately unbalanced

The sample is ~500 recent days (a **census** — every trading day) plus 200 drawn from
decades of older history. An old bar is therefore roughly 40× over-represented, and
judging both at one threshold turns a handful of 1990s vendor disagreements into a
failing grade: WDC has 8 bad bars from 1994–96, which is 4% of its older sample but
**0.08% of its 9,995-bar history**.

So two thresholds. Recent divergence must be under **0.5%** — that window is unbiased
and recent data should be near-perfect. Older divergence must be under **10%** — only
*systematic* old divergence condemns a ticker. GOOGL's convention difference hits 55% of
its older sample; WDC's noise hits 4%.

### Results of the first full reconciliation, 2026-09-09

**Every one of the 12 tickers showed 0.00% divergence across the recent 500-day census.**
Two findings came out of the older sample:

1. **GOOGL, 55% of older sample.** The ADR-013 convention difference — a ~0.2% constant
   offset on all pre-2014 bars. Constant over a contiguous span, so it cancels in every
   return and ratio. Investigated, acknowledged with a reason, ticker restored to `OK`.
2. **Six isolated bad bars in Tiingo**, which is what this whole exercise is for:

   | | field | ours | Yahoo | |
   |---|---|---|---|---|
   | AMZN 2001-09-21 | `open` | 0.3860 | 0.3475 | equals our own high; post-9/11 reopening |
   | META 2016-06-02 | `high` | **135.60** | 119.44 | day closed at 118.93 |
   | WDC 1996-05-01 | `high` | | | +5.0% |
   | WDC 1996-06-27 | `close` | | | +6.2% |
   | WDC 1996-07-31 | `low` | | | +6.1% |
   | WDC 1996-10-25 | `low` | | | +7.5% |

   META's matters most: `sa_high` drives **probability of touch**, so a phantom 135.60
   would report "touched +5%" on a day it did not. No internal assertion could have
   found this — the bar is perfectly self-consistent, just wrong.

**A ticker is condemned only for systematic divergence.** An isolated bad bar becomes a
date-level `BLOCKING` event instead; disabling META's entire 3,595-bar history over one
bar would be wildly disproportionate. Excluding the flagged *bars* from analysis is
`DATA-010`.

---

## 6. Delayed quotes

Latest price on top of EOD analysis. Rules:

- Cached ≥ 60s server-side. No client polling faster than 60s.
- Rendered **only** through `<DelayedQuote>`, which always shows the source and the
  actual measured age: `● DELAYED · Tiingo · 14 menit lalu`.
- Age > 30 minutes during market hours → badge turns amber, label `TERTUNDA LAMA`.
- Market closed → `● TUTUP` with the last close date. Never a live indicator on a
  closed market.
- **A delayed quote never feeds analysis.** Direction score, probabilities, and
  indicators come from committed EOD bars only. The quote is decoration on top of a
  computation that does not know it exists.

---

## 7. `/data` — integrity made visible

Per ticker: first bar, last bar, bar count, coverage %, gap count, last successful
ingest, last reconciliation with divergence rate, open quality flags, status
(`OK` / `INCOMPLETE` / `RECONCILIATION_FAILED` / `STALE`).

System-wide: last run per source, quarantine count, unacknowledged flags, dataset version.

If this page looks bad, the product looks bad. That is the intent — data quality is not
allowed to be invisible.

---

## 8. Non-negotiables

1. Never invent, interpolate, forward-fill, or "repair" a price bar.
2. Never store a row that failed §4.1.
3. Never analyse a ticker marked `INCOMPLETE` or `RECONCILIATION_FAILED`.
4. Never let a delayed quote enter a calculation.
5. Never adjust an already-adjusted series.
6. Never present data whose age you have not measured.
7. Never let a provider's field names, quirks, or errors escape its adapter.
8. When the pipeline cannot produce a trustworthy number, the product says
   **"Data tidak tersedia"** and explains why. It never guesses, and it never renders
   a zero where a number should be.
