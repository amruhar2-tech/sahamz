# API Contract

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
    "quote": { "price": 184.52, "change": 4.34, "changePercent": 0.0241,
               "asOf": "2026-09-05T20:00:00Z", "delayMinutes": 15,
               "marketState": "CLOSED", "source": "tiingo" },
    "signal": {
      "directionScore": 59,
      "headline": "sedikit_cenderung_naik",
      "probability": { "value": 0.64, "target": 0.05, "horizonDays": 30,
                       "metric": "touch", "sampleSize": 187,
                       "effectiveSampleSize": 41,
                       "ci": { "low": 0.487, "high": 0.769 },
                       "baseRate": 0.57, "edge": 0.07 },
      "evidence": "STRONG"                    // STRONG | LIMITED | INSUFFICIENT
    },
    "sparkline": [178.2, 179.4, 181.0, 183.6, 184.52]   // 30 sa_close
}] }
```

`headline` is a **key, not a sentence.** All display strings live in the frontend
locale file. The API never returns prose — that keeps wording changes out of the
backend and makes a future language toggle a frontend concern only.

When `evidence` is `"INSUFFICIENT"`, `directionScore` is `null` and `probability` is
**omitted from the payload entirely**. The client cannot render a number it was never
sent (`METHODOLOGY.md §7` — suppression is structural, not a CSS class).

---

## 3. `GET /api/stocks/:ticker`

Identity, quote, latest indicators, data status. Cheap; feeds the header.

---

## 4. `GET /api/stocks/:ticker/analysis`

The stock detail page. One request, everything.

**Query:** `horizon` ∈ `7|14|30|60` (default 30) · `target` ∈ `0.05|0.10|-0.05|-0.10`
(default 0.05) · `metric` ∈ `touch|end_above` (default `touch`).

```jsonc
{ "data": {
  "ticker": "NVDA",
  "signal": { /* as §2, plus: */
    "probabilities": {
      "touch":     { "value": 0.64, "ci": {...}, "sampleSize": 187, "effectiveSampleSize": 41 },
      "endAbove":  { "value": 0.51, "ci": {...}, "sampleSize": 187, "effectiveSampleSize": 41 }
    }
  },
  "distribution": {
    "horizonDays": 30,
    "buckets": [ { "key": "up_5_plus",  "probability": 0.64, "count": 26 },
                 { "key": "flat_5",     "probability": 0.21, "count": 9  },
                 { "key": "down_5_plus","probability": 0.15, "count": 6  } ],
    "returnStats": { "mean": 0.032, "median": 0.021, "p10": -0.058,
                     "p90": 0.121, "best": 0.143, "worst": -0.112,
                     "basis": "total_adj" }
  },
  "honesty": {
    "edge": { "value": 0.07, "ci": { "low": -0.02, "high": 0.16 },
              "baseRate": 0.57 },
    "calibration": { "bucket": "0.60-0.70", "predicted": 0.65,
                     "observed": 0.63, "n": 312 },
    "sampleQuality": { "sampleSize": 187, "effectiveSampleSize": 41,
                       "similarityMin": 0.83, "evidence": "STRONG" }
  },
  "why": { "features": [
      { "key": "f_momentum",   "raw": 67.2, "unit": "rsi",
        "normalized": 0.672, "percentile": 0.71, "matchQuality": 0.94 },
      { "key": "f_volatility", "raw": 0.0281, "unit": "atr_pct",
        "normalized": 0.83, "percentile": 0.83, "matchQuality": 0.88 }
  ] },
  "episodes": [
      { "startDate": "2019-03-04", "endDate": "2019-03-06", "days": 3,
        "similarity": 0.94, "forwardReturn": 0.078, "targetReached": true,
        "maxGain": 0.112, "maxDrawdown": -0.031 }
  ],
  "levels": [
      { "price": 172.40, "kind": "support", "touchCount": 6,
        "firstTouch": "2023-11-02", "lastTouch": "2026-07-18",
        "distancePercent": -0.0656 }
  ]
} }
```

Notes that matter:

- `probabilities` returns **both** `touch` and `endAbove` always, under distinct keys.
  `METHODOLOGY.md §5.1` forbids conflating them; returning both by name makes conflation
  require an active mistake rather than an omission.
- `episodes` is **grouped by episode, not by day.** The client cannot accidentally
  display 187 rows and imply 187 independent observations — the shape of the payload
  carries the statistics.
- `matchQuality` is per-feature `1 − |f(query) − mean(f(analogues))|`: it shows *which
  features actually matched well*, which is the honest answer to "why", rather than an
  invented contribution weight (`METHODOLOGY.md §3.2`).
- `edge.ci` may straddle zero. That is a real and publishable result, not an error.

---

## 5. Remaining endpoints

| Endpoint | Returns |
|---|---|
| `GET /api/stocks/:ticker/bars?timeframe=1M\|3M\|6M\|1Y\|5Y\|MAX` | OHLCV for the chart. **`raw` for candles, `sa_*` for overlays** — labelled per series so the client cannot mix them. Downsampled above 2,000 bars. |
| `GET /api/stocks/:ticker/indicators?date=` | Full indicator row for the technical drawer |
| `GET /api/performance` | Global backtest: calibration curve, Brier, ECE, edge, baselines, per-era and per-ticker breakdown |
| `GET /api/predictions?ticker=&from=&to=` | Stored prediction history with realised outcomes |
| `GET /api/data-status` | Per-ticker coverage, gaps, last ingest, reconciliation, open flags |
| `GET /api/methodology` | Machine-readable model params: version, k, threshold, features, weights, horizons |
| `GET /api/health` | `{status, version, uptime, checks:{database, dataFreshness, provider}}`. 503 if DB down or data older than two expected closes. |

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
