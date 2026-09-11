# API Contract

**Version** 2.0 · revised by `PROD-001`, 2026-09-10.

> **v2.0 changes §2 and §4 and is not backward compatible with v1.** `directionScore` and
> `headline` are removed (`ADR-019`); `signal.probability` is now the **base rate**, not the
> conditional figure (`ADR-018`); the conditional figure and its edge move to a separate
> `conditional` block (§4); every probability object carries a required `basis`. Nothing has
> been implemented against v1 — Phase 6 is entirely `BACKLOG` — so there is no migration,
> which is exactly why `PROD-001` had to land before `API-001`.

Base `https://sahamz.space/api` · REST/JSON · no auth in MVP (read-only public data) ·
all responses `application/json; charset=utf-8`.

Every request and response is declared as a Fastify JSON Schema. The schema is the
contract; TypeScript types are generated from it, so drift between the two is not
possible.

---

## 1. Universal envelope

```jsonc
{
  "data":  { },
  "meta": {
    "datasetVersion": "ingest-2026-09-08T02:31:00Z",
    "modelVersion":   "model-v1",
    "featureVersion": "features-v1",
    "computedAt":     "2026-09-08T02:35:12Z",
    "dataAsOf":       "2026-09-05",          // newest bar used
    "stale":          false
  }
}
```

`meta` is present on **every** successful response, including lists. A client can
always answer "how old is this and which model made it" without a second request —
which is what makes the freshness banner and the version footer possible.

**Errors** — RFC 7807 shaped, and always specific about cause:

```jsonc
{ "error": {
    "code": "INSUFFICIENT_EVIDENCE",
    "message": "Hanya 6 episode historis ditemukan. Minimum 10.",
    "detail": { "effectiveSampleSize": 6, "required": 10 }
} }
```

| Code | HTTP | Meaning |
|---|---|---|
| `NOT_FOUND` | 404 | Unknown ticker |
| `INSUFFICIENT_EVIDENCE` | 200 | Computed, but `n_eff < 10`. **Not an error condition** — a valid result meaning "we will not claim this". Returned in `data.evidence`, never as a bare 4xx. |
| `TICKER_NOT_ANALYSABLE` | 409 | Status is `INCOMPLETE` / `RECONCILIATION_FAILED` |
| `DATA_UNAVAILABLE` | 503 | Computation failed. Never substitute a value. |
| `RATE_LIMITED` | 429 | Over 60 req/min |
| `VALIDATION_ERROR` | 400 | Bad parameters, with the offending field named |

---

## 2. `GET /api/stocks`

Dashboard table. One request renders the whole page.

```jsonc
{ "data": [{
    "ticker": "NVDA", "name": "NVIDIA Corporation",
    "exchange": "US", "currency": "USD", "status": "OK",
    "reconciliation": { "status": "PASSED", "runAt": "2026-09-08T18:38:39Z" },  // latest; absent if never run
    "quote": { "price": 184.52, "change": 4.34, "changePercent": 0.0241,
               "asOf": "2026-09-05",                    // the bar's date, not an instant
               "marketState": "CLOSED", "source": "eod_close" },
    "signal": {
      // THE PUBLISHED CLAIM: the point-in-time base rate (ADR-018, ADR-020).
      "probability": { "value": 0.7831, "target": 0.05, "horizonDays": 30,
                       "metric": "touch",
                       "sampleSize": 6419,           // eligible days
                       "effectiveSampleSize": 213,   // disjoint H-bar windows, ⌊N/H⌋
                       "ci": { "low": 0.723, "high": 0.833 },
                       "basis": "base_rate" },
      "evidence": "STRONG"                    // STRONG | LIMITED | INSUFFICIENT
    },
    "sparkline": [178.2, 179.4, 181.0, 183.6, 184.52]   // 30 sa_close
}] }
```

**`reconciliation` is the latest reconciliation against the reference source**, `{ status,
runAt }` and nothing more (`UI-008`). It is absent when the stock has never been reconciled.
It is **reported, not acted on**: a `FAILED` run does not touch `signal`, because `status` is
what gates analysis and `ADR-014` requires a failure to be confirmed first. "Latest" is
defined once (`reconciliation.ts`) and shared with `/api/data-status`, which carries the
divergence detail and is the authoritative, uncached view. Here the summary rides a cached
route, so it can trail a new run by up to the LRU's five-minute TTL; `runAt` says when it is from.

**`directionScore` and `headline` are gone** (`ADR-019`). There is no 0–100 score and no
label key. A client that still sends one is running against `API.md` v1.

`probability.basis` is `"base_rate"` and is **required**, not decorative. It exists so that
a conditional figure can never occupy this field silently: the shape carries which claim is
being made, the way `episodes`-by-episode in §4 carries the statistics. A `"conditional"`
value here is invalid on this endpoint.

The dashboard row deliberately carries `ci` and `effectiveSampleSize` — a probability never
travels alone, in a list response least of all (`PRD.md §6` rule 1). `nEffUnit` is
`"disjoint_window"` here and says which `n_eff` this is (`ADR-020`).

> ⚠ **`quote` is the last close, not a delayed quote, and it says so.** `PRD.md §2`
> promises a delayed quote badged `● DELAYED`; **no quote feed exists in this repository
> and no task creates one.** v1 of this document showed `delayMinutes: 15` and
> `source: "tiingo"`, and filling those from an end-of-day bar would be inventing a number
> (`PRD.md` rule 1). So `source` is `"eod_close"`, `marketState` is `"CLOSED"`, `asOf` is
> the bar's own date, and **`delayMinutes` is absent** rather than zero (§7: absent ≠ zero).
> `change` is measured against the previous close on the **raw** series — what a price
> change means on a chart — while `sparkline` is `sa_close`, because `METHODOLOGY.md §1`
> keeps the three series apart. **`PROD-003` decides whether to build the feed or amend
> this promise.**

**The conditional figure is not on this endpoint at all.** It lives in §4's `conditional`
block, on the detail page, below the fold (`PRD.md §6` rule 6). One request still renders
the whole dashboard; the dashboard just no longer has a slot for a refuted number.

When `evidence` is `"INSUFFICIENT"`, `probability` is **omitted from the payload entirely**.
The client cannot render a number it was never sent (`METHODOLOGY.md §7` — suppression is
structural, not a CSS class).

> **Correction, `PROD-001`.** v1 of this document said "`directionScore` is `null` and
> `probability` is omitted". `directionScore` was implemented as *absent*, never `null`, per
> `METHODOLOGY.md §6` and `PROB-003` — the doc was wrong and was flagged rather than edited
> while `PROB-003` was in flight. The field no longer exists, so the contradiction is now
> resolved by deletion. **`null` is still never used for a suppressed value anywhere in this
> API** (§7: absent ≠ zero, and `null` means "computed, genuinely empty").

---

## 3. `GET /api/stocks/:ticker`

Identity, quote, latest indicators, data status. Cheap; feeds the header. Carries the same
`reconciliation` summary as §2 (`UI-008`), so the detail header can badge a failed run.

---

## 4. `GET /api/stocks/:ticker/analysis`

The stock detail page. One request, everything.

**Query:** `horizon` ∈ `7|14|30|60` (default 30) · `target` ∈ `0.05|0.10|-0.05|-0.10`
(default 0.05) · `metric` ∈ `touch|end_above` (default `touch`).

```jsonc
{ "data": {
  "ticker": "NVDA",
  "asOf": "2026-09-04",        // the newest bar WITH a feature vector, for THIS stock

  // ── 1. THE ANSWER — base rates. PRD.md §5.2 section 2. ──────────────────────
  "signal": {
    "basis": "base_rate",
    "probabilities": {
      "touch":    { "value": 0.7831, "ci": { "low": 0.723, "high": 0.833 },
                    "sampleSize": 6419, "effectiveSampleSize": 213 },
      "endAbove": { "value": 0.6132, "ci": { "low": 0.546, "high": 0.676 },
                    "sampleSize": 6419, "effectiveSampleSize": 213 }
    },
    "nEffUnit": "disjoint_window",
    "evidence": "STRONG"
  },

  // ── 2. WHAT HAPPENED, over all eligible windows ─────────────────────────────
  "distribution": {
    "horizonDays": 30,
    "basis": "base_rate",
    "buckets": [ { "key": "up_5_plus",  "probability": 0.64, "count": 4108 },
                 { "key": "flat_5",     "probability": 0.21, "count": 1348 },
                 { "key": "down_5_plus","probability": 0.15, "count": 963  } ],
    "returnStats": { "mean": 0.032, "median": 0.021, "p10": -0.058,
                     "p90": 0.121, "best": 0.143, "worst": -0.112,
                     "basis": "total_adj" }
  },

  // ── 3. THE DISCLOSED NEGATIVE — the demoted conditional engine. ─────────────
  //     ADR-012 kept edge prominent and undroppable; ADR-018 made the base rate
  //     the published claim, so edge now points this way. Never rendered as the
  //     answer (PRD.md §6 rule 6).
  "conditional": {
    "basis": "conditional",
    "probability": { "value": 0.64, "ci": { "low": 0.487, "high": 0.769 },
                     "sampleSize": 187, "effectiveSampleSize": 41 },
    "nEffUnit": "episode",
    "edge": { "value": -0.143, "vsBaseRate": 0.7831 },
    "measuredSkill": {                       // from backtest_metrics, not recomputed
      "brierSkillScore": -0.0509,            // vs the base rate, this cell's scope
      "scope": "overall", "n": 421659,
      "runId": 2, "modelVersion": "model-v1",
      "verdict": "no_skill"                  // key, not prose — see below
    },
    "similarityMin": 0.83
  },

  // ── 4. HONESTY ROW — how the published number has behaved ───────────────────
  "honesty": {
    "calibration": { "basis": "conditional",          // ⚠ the MODEL's curve — see below
                     "bucket": "0.6-0.7", "predicted": 0.653,
                     "observed": 0.707, "n": 3254 },
    "sampleQuality": { "sampleSize": 6419, "effectiveSampleSize": 213,
                       "unit": "disjoint_window", "evidence": "STRONG" }
  },

  "why": { "features": [
      { "key": "fMomentum",   "value": 0.604, "ranked": false, "matchQuality": 0.971 },
      { "key": "fTrendMid",   "value": 0.674, "ranked": true,  "matchQuality": 0.981 }
  ] },
  "episodes": [
      { "startDate": "2019-03-04", "endDate": "2019-03-06", "days": 3,
        "successRate": 0.667 }
  ],
  "levels": [
      { "price": 172.40, "kind": "support", "touchCount": 6,
        "firstTouch": "2023-11-02", "lastTouch": "2026-07-18",
        "distancePercent": -0.0656 }
  ]
} }
```

Notes that matter:

- **`signal` is the base rate and `conditional` is a separate object.** They are not two
  entries in one map and not distinguished by a flag on one shared field. `ADR-018` retired
  the conditional claim, and the most likely way for it to come back is a UI reading the
  wrong key out of a uniform structure. Two names, two shapes, one of them documented as
  the answer.
- **Every probability object carries `basis`**, `"base_rate"` or `"conditional"`, and it is
  required. `PRD.md §6` rule 6 forbids rendering the conditional figure as the answer; a
  component can enforce that only if the payload says which it is holding.
- `signal.probabilities` returns **both** `touch` and `endAbove` always, under distinct
  keys. `METHODOLOGY.md §5.1` forbids conflating them; returning both by name makes
  conflation require an active mistake rather than an omission.
- **`effectiveSampleSize` means two different counts and `unit` says which.** For a base
  rate it is the disjoint-window count `⌊N/H⌋` (`ADR-020`); for the conditional figure it is
  the episode count (`METHODOLOGY.md §5.2`). Both are `n_eff`, both carry the interval, and
  neither is ever the day count.
- `episodes` is **grouped by episode, not by day.** The client cannot accidentally
  display 187 rows and imply 187 independent observations — the shape of the payload
  carries the statistics.
- `matchQuality` is per-feature `1 − |f(query) − mean(f(analogues))|`: it shows *which
  features actually matched well*, which is the honest answer to "why", rather than an
  invented contribution weight (`METHODOLOGY.md §3.2`).
- **`conditional.edge` has no `ci`** and that is deliberate, not an omission. It is today's
  edge for one query. `backtest_metrics.edge_ci_*` (`BACK-010`, `ADR-022`) bounds the
  **mean** edge over the backtest, which is a different quantity, and it must never be attached
  here. No interval is serialised: it is absent, never `null` standing in for a number (§7).
  `measuredSkill` is what the reader gets, and it is the more honest statistic anyway
  (`METHODOLOGY.md §10`: edge and skill disagree in sign on 9 of 15 eras).
- `verdict` is a **key, not a sentence** — `no_skill` | `positive_skill` | `not_measured` —
  like `headline` was. All display strings live in the frontend locale file. It is derived
  from `brierSkillScore` by a fixed rule, not authored per response.
- **`conditional` is omitted entirely when its own `n_eff < 10`**, on the same rule as
  `signal`. A suppressed figure is absent, never `null` and never `0`. `episodes` is empty
  then too — the episodes ARE the suppressed evidence, and listing them under a withheld
  probability invites the reader to do the arithmetic the gate declined to publish.
- **`asOf` is the newest bar WITH a feature vector for THIS stock**, which is not
  necessarily today and not necessarily `meta.dataAsOf` (the newest bar across the
  universe). The analysis conditions on a feature vector, so it must be anchored to the
  date of the one it used — anchoring to today would 409 every ticker whenever ingestion
  is behind, and would set an eligibility cutoff later than the day being asked about.
  **`/api/stocks` anchors each row the same way**, so the base rate for a ticker is the
  same number on both screens.
- ⚠ **`honesty.calibration` describes the CONDITIONAL model, not the published base rate**,
  and carries `basis: "conditional"` so nothing can read it as the latter.
  `backtest_metrics.calibration_bins` is the curve of what the similarity engine predicted
  against what happened; presenting it as the base rate's calibration would attach a
  measurement of the retired claim to the published one. It reports **the bin the displayed
  conditional figure falls in** — "when the model said about this much, how often was it
  right" — not the worst bin, which on production selected one holding 7 of 11,227
  predictions. The whole curve belongs to `/api/performance`.
- **`why` carries `value` and `ranked`, not `percentile` or `raw`.** Only seven of the ten
  features are point-in-time percentile ranks (`RANKED_FEATURES`); `fMomentum` is RSI/100
  and `fPos52w` / `fBbPos` are positions within a range, so a `percentile` field would
  label a scaled reading as a rank it is not. Raw indicator values belong to
  `/api/stocks/:ticker/indicators` (§5), which exists for the technical drawer.
- ⚠ **`levels` is `[]` on production today.** The engine and the CLI exist (`HIST-005`) but
  **nothing writes the `levels` table** — persistence was never in any task's scope. The
  endpoint reads the table and reports honestly rather than computing a second copy per
  request. `DATA-011` fills it; `UI-007` depends on it.

---

## 5. Remaining endpoints

| Endpoint | Returns |
|---|---|
| `GET /api/stocks/:ticker/bars?timeframe=1M\|3M\|6M\|1Y\|5Y\|MAX&basis=split_adj\|raw` | OHLCV for the chart, **`split_adj` by default** (`ADR-021`). The response states its own `basis` and the `overlayBasis` the indicators are valid against, so the client cannot mix them. **Aggregated — never decimated — above 2,000 bars**, with `barsPerPoint` saying by how much. |
| `GET /api/stocks/:ticker/indicators?date=` | Full indicator row for the technical drawer, on `split_adj`. `date` defaults to the newest row, not today. `null` means "computed, genuinely empty" — a warm-up window that has not filled. |
| `GET /api/performance` | Global backtest: **Brier skill vs base rate first**, then calibration curve, Brier, ECE, edge, baselines, per-era and per-ticker breakdown. `PERF-003` — the negative finding is this endpoint's headline field, not a trailing one. `edgeCi` comes from `backtest_metrics.edge_ci_*` (`BACK-010`) and is a lower bound on the uncertainty. It is served as `{low, high, uncertainty: "lower_bound"}` (`ADR-022`, decided 2026-09-11). It is never the naive interval, and it is absent below the gate. `finding` is the first field of the object and of the schema. |
| `GET /api/predictions?ticker=&from=&to=&cursor=&limit=` | Stored prediction history with realised outcomes, current model and feature versions only. **`ticker` is required**. **The full history, one keyset page at a time** (`API-009`): newest first, ordered `(predictionDate DESC, horizon, metric, target)`; `limit` is 1–2,000 (default 2,000); each page carries `total` (the whole filtered history), `returned`, `limit`, and **`nextCursor` while more rows remain — ABSENT on the last page**. Pass it back as `cursor` for the next page. The cursor is opaque and validated; a forged one is `VALIDATION_ERROR` naming `cursor`. Never `OFFSET`, so a prediction written mid-walk neither repeats nor skips a row. `truncated` (v2.0's cap flag) is removed. Every probability sits in `conditional` with `basis: "conditional"` (`PRD.md §6` rule 6). `outcome` is absent while the horizon is open. |
| `GET /api/data-status` | Per-ticker coverage, gaps, last ingest, reconciliation, open flags — **reported as stored**, including a `FAILED` reconciliation next to an `OK` status. Not cached in process. ⚠ **`reconciliation.maxDivergencePct` is a FRACTION despite its name** (GOOGL's `0.994` is 99.4%): the job stores `worst.relative`, and the worst difference is taken over every compared field, **volume included**, without recording which. A reader must not take it as a price error of that size (`UX-003`). |
| `GET /api/methodology` | Machine-readable model params: version, k, threshold, features, weights, horizons, **and the `n_eff` unit per basis** (`ADR-020`) |
| `GET /api/health` | `{status, version, uptime, checks:{database, dataFreshness, provider}}`. 503 if DB down or data older than two expected closes. |

> ⚠ **The chart is `split_adj`, not `raw`** (`ADR-021`, which amends `METHODOLOGY.md §1`).
> v1 of this line said "`raw` for candles, `sa_*` for overlays". On production that draws
> an SMA200 of **65.80** against an NVDA candle at **1208.88**, and puts a **−89.9%** crash
> that never happened into the picture on 2024-06-10 — every overlay and every historical
> level is computed on `split_adj`. A candle chart is a price path, and `§1` already
> assigns paths there. `raw` keeps the job it is uniquely right for: the quoted price.
> `?basis=raw` still returns the tape for auditing, but a caller has to ask.

> ⚠ **Downsampling aggregates; it does not decimate.** Keeping every Nth bar is the
> obvious implementation and it is a lie on a candle chart: the highs and lows are exactly
> the bars it discards. A bucket keeps the first open, the true high, the true low, the
> last close and the summed volume, and is dated by its last trading day. Measured on
> production: NVDA `MAX` is 6,948 bars returned as 1,737 points at `barsPerPoint: 4`.

`/api/methodology` returning the live parameters — rather than the page hardcoding
them — means the public methodology page cannot drift from what the engine is actually
running. If someone changes `k` and forgets the docs, the page updates anyway.

---

## 6. Caching and headers

| Endpoint | `Cache-Control` |
|---|---|
| `/api/stocks`, `/api/stocks/:t/analysis` | `public, max-age=60, stale-while-revalidate=300` |
| `/api/stocks/:t/bars` | `public, max-age=300` |
| `/api/performance`, `/api/methodology` | `public, max-age=3600` |
| `/api/health`, `/api/data-status` | `no-store` |

`ETag` on all cacheable responses, derived from `datasetVersion + modelVersion + params`.
Cloudflare is configured to **bypass cache for `/api/*`** (`DEPLOYMENT.md §5`) — origin
`Cache-Control` governs the browser, and CF is kept out of the correctness path for data
whose freshness the UI reports on.

---

## 7. Conventions

- Percentages are **decimal fractions** (`0.64`), never `64`. Formatting is the
  frontend's job; a number that means two things in two places is a bug generator.
- Prices are numbers, with `currency` on the enclosing object. Never pre-formatted strings.
- Dates are `YYYY-MM-DD` (trading dates). Instants are ISO 8601 UTC with `Z`.
- Absent ≠ zero. A value that could not be computed is **omitted**, never `0` or `null`
  standing in for a number. `null` means "computed, genuinely empty".
- Ticker params validated against `^[A-Z]{1,6}$` and resolved against `stocks`. Never
  interpolated into SQL anywhere.
