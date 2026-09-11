# Data Model

PostgreSQL 16. Migrations are numbered SQL in `packages/db/migrations/`, applied in
order, never edited after being applied to production.

**Conventions.** Prices `NUMERIC(18,8)` — never float, and eight decimals because
back-adjusting a 10:1 and a 4:1 split drives early-2000s prices to fractions of a cent.
Volume `BIGINT`. Derived analytics `DOUBLE PRECISION`. All timestamps `TIMESTAMPTZ`.
Dates are trading dates, `DATE`, never timestamps.

---

## 1. Reference

```sql
CREATE TABLE stocks (
  id            SERIAL PRIMARY KEY,
  ticker        TEXT NOT NULL,
  exchange      TEXT NOT NULL,               -- 'US' | 'JK'
  mic           TEXT,                        -- 'XNAS' | 'XIDX'
  name          TEXT NOT NULL,
  currency      CHAR(3) NOT NULL,            -- 'USD' | 'IDR'
  timezone      TEXT NOT NULL,               -- 'America/New_York' | 'Asia/Jakarta'
  sector        TEXT,
  lot_size      INT NOT NULL DEFAULT 1,      -- IDX uses 100
  active        BOOLEAN NOT NULL DEFAULT TRUE,
  status        TEXT NOT NULL DEFAULT 'PENDING',
                -- PENDING | OK | INCOMPLETE | RECONCILIATION_FAILED | STALE
  first_bar     DATE,
  last_bar      DATE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (ticker, exchange)
);
```

`exchange`, `currency`, `timezone`, `lot_size` exist from day one although MVP is
US-only. They are the difference between adding Indonesia later as a data change versus
a migration under a live system.

`status` is the enforcement point for `DATA_INTEGRITY.md §8`: analysis queries filter
on `status = 'OK'`, so a ticker that fails validation stops being analysed automatically
rather than by anyone remembering to exclude it.

---

## 2. Prices — the three series

```sql
CREATE TABLE price_bars (
  stock_id        INT NOT NULL REFERENCES stocks(id) ON DELETE CASCADE,
  date            DATE NOT NULL,

  -- raw, as printed. DISPLAY ONLY.
  open            NUMERIC(18,8) NOT NULL,
  high            NUMERIC(18,8) NOT NULL,
  low             NUMERIC(18,8) NOT NULL,
  close           NUMERIC(18,8) NOT NULL,
  volume          BIGINT        NOT NULL,

  -- split-adjusted. INDICATORS, FEATURES, PRICE-PATH OUTCOMES.
  sa_open         NUMERIC(18,8) NOT NULL,
  sa_high         NUMERIC(18,8) NOT NULL,
  sa_low          NUMERIC(18,8) NOT NULL,
  sa_close        NUMERIC(18,8) NOT NULL,
  sa_volume       BIGINT        NOT NULL,

  -- split + dividend adjusted. RETURN STATISTICS ONLY.
  ta_close        NUMERIC(18,8) NOT NULL,

  -- corporate actions and the factors we derived, kept for auditability
  div_cash        NUMERIC(18,8) NOT NULL DEFAULT 0,
  split_factor    NUMERIC(18,8) NOT NULL DEFAULT 1,
  cum_split_factor NUMERIC(18,8) NOT NULL,
  cum_total_factor NUMERIC(18,8) NOT NULL,

  source          TEXT NOT NULL,
  ingestion_run_id INT REFERENCES ingestion_runs(id),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),

  PRIMARY KEY (stock_id, date),

  CONSTRAINT ohlc_valid CHECK (
    low <= open AND low <= close AND high >= open AND high >= close
    AND low <= high AND low > 0 AND volume >= 0
  ),
  CONSTRAINT sa_ohlc_valid CHECK (
    sa_low <= sa_open AND sa_low <= sa_close AND sa_high >= sa_open
    AND sa_high >= sa_close AND sa_low <= sa_high AND sa_low > 0
  )
);

CREATE INDEX price_bars_stock_date_desc ON price_bars (stock_id, date DESC);
```

The `PRIMARY KEY (stock_id, date)` *is* the duplicate protection — PRD2 §Phase 1
requires duplicates be impossible, and this makes them impossible at the storage layer
rather than in application code that could be bypassed.

`CHECK` constraints restate `DATA_INTEGRITY.md §4.1` in the database. Validation happens
in the pipeline; the constraints exist so that a bug in the pipeline cannot write a
corrupt bar. Two independent layers, on purpose.

`cum_split_factor` and `cum_total_factor` are stored, not just applied, so the
adjustment assertions in `DATA_INTEGRITY.md §4.3` can be run as SQL against production
data at any time — not only inside the ingestion process that produced them.

---

## 3. Indicators and features

```sql
CREATE TABLE indicators (
  stock_id  INT NOT NULL, date DATE NOT NULL,
  feature_version TEXT NOT NULL,
  sma20 DOUBLE PRECISION, sma50 DOUBLE PRECISION, sma200 DOUBLE PRECISION,
  ema20 DOUBLE PRECISION, ema50 DOUBLE PRECISION,
  rsi14 DOUBLE PRECISION,
  macd DOUBLE PRECISION, macd_signal DOUBLE PRECISION, macd_hist DOUBLE PRECISION,
  atr14 DOUBLE PRECISION, hv30 DOUBLE PRECISION,
  bb_upper DOUBLE PRECISION, bb_middle DOUBLE PRECISION, bb_lower DOUBLE PRECISION,
  obv BIGINT, rvol DOUBLE PRECISION,
  roc21 DOUBLE PRECISION, roc63 DOUBLE PRECISION,
  high252 DOUBLE PRECISION, low252 DOUBLE PRECISION,
  computed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (stock_id, date, feature_version),
  FOREIGN KEY (stock_id, date) REFERENCES price_bars(stock_id, date) ON DELETE CASCADE
);

-- The 10 similarity features, all in [0,1]. METHODOLOGY.md §3.
CREATE TABLE features (
  stock_id INT NOT NULL, date DATE NOT NULL,
  feature_version TEXT NOT NULL,
  f_momentum DOUBLE PRECISION NOT NULL,   -- RSI/100
  f_trend_mid DOUBLE PRECISION NOT NULL,  -- pctile(close/sma50-1)
  f_trend_long DOUBLE PRECISION NOT NULL, -- pctile(close/sma200-1)
  f_trend_struct DOUBLE PRECISION NOT NULL,
  f_ret_short DOUBLE PRECISION NOT NULL,
  f_ret_mid DOUBLE PRECISION NOT NULL,
  f_volume DOUBLE PRECISION NOT NULL,
  f_volatility DOUBLE PRECISION NOT NULL,
  f_pos_52w DOUBLE PRECISION NOT NULL,
  f_bb_pos DOUBLE PRECISION NOT NULL,
  bar_index INT NOT NULL,                 -- ordinal in this stock's history
  computed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (stock_id, date, feature_version),
  CONSTRAINT features_in_unit_range CHECK (
    f_momentum BETWEEN 0 AND 1 AND f_trend_mid BETWEEN 0 AND 1
    AND f_trend_long BETWEEN 0 AND 1 AND f_trend_struct BETWEEN 0 AND 1
    AND f_ret_short BETWEEN 0 AND 1 AND f_ret_mid BETWEEN 0 AND 1
    AND f_volume BETWEEN 0 AND 1 AND f_volatility BETWEEN 0 AND 1
    AND f_pos_52w BETWEEN 0 AND 1 AND f_bb_pos BETWEEN 0 AND 1
  )
);

CREATE INDEX features_lookup ON features (stock_id, feature_version, date);
```

Rows exist only where every feature is non-null (`METHODOLOGY.md §2` warm-up).
A missing row means "not eligible", which is exactly the semantics the similarity
search needs — no null handling in the hot path.

`bar_index` makes the "at least the 500th bar" rule (`METHODOLOGY.md §4`) an integer
comparison rather than a window function at query time.

The unit-range `CHECK` is the tripwire for a broken percentile mapping. A feature
outside `[0,1]` means the point-in-time ranking is wrong, and the database refuses the
write rather than letting a subtly wrong distance metric ship.

---

## 4. Precomputed forward outcomes

```sql
CREATE TABLE outcomes (
  stock_id INT NOT NULL, date DATE NOT NULL,
  horizon INT NOT NULL,                     -- trading bars: 7 | 14 | 30 | 60

  fwd_return_sa DOUBLE PRECISION NOT NULL,  -- split-adj, close→close
  fwd_return_ta DOUBLE PRECISION NOT NULL,  -- total-return, for return stats
  max_fwd_gain  DOUBLE PRECISION NOT NULL,  -- max(sa_high)/sa_close - 1
  max_fwd_draw  DOUBLE PRECISION NOT NULL,  -- min(sa_low)/sa_close - 1

  touch_up5   BOOLEAN NOT NULL, touch_up10  BOOLEAN NOT NULL,
  touch_dn5   BOOLEAN NOT NULL, touch_dn10  BOOLEAN NOT NULL,
  end_up0     BOOLEAN NOT NULL,             -- P(up over H); the published base rate's p_up
  end_up5     BOOLEAN NOT NULL, end_up10    BOOLEAN NOT NULL,
  end_dn5     BOOLEAN NOT NULL, end_dn10    BOOLEAN NOT NULL,

  end_date DATE NOT NULL,                   -- the bar the horizon actually landed on
  computed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (stock_id, date, horizon)
);

CREATE INDEX outcomes_lookup ON outcomes (stock_id, horizon, date);
```

A row exists **only** when the full horizon is realised in the data. Its presence is
therefore the implementation of `METHODOLOGY.md §4` condition 3 — "the outcome is fully
realised" is a join, not a filter someone might forget.

`end_date` is stored explicitly so condition 4 (`d + H < q`) is a stored-column
comparison. Deriving it at query time is where off-by-one leakage lives.

Touch flags come from split-adjusted highs and lows; `fwd_return_ta` is the only
total-return field. Keeping both in one row makes the distinction visible to anyone
reading a query (`METHODOLOGY.md §1`).

---

## 5. Predictions and evaluation

```sql
CREATE TABLE predictions (
  id BIGSERIAL PRIMARY KEY,
  stock_id INT NOT NULL REFERENCES stocks(id),
  prediction_date DATE NOT NULL,
  horizon INT NOT NULL,
  target DOUBLE PRECISION NOT NULL,
  metric TEXT NOT NULL,                     -- 'touch' | 'end_above'

  probability DOUBLE PRECISION NOT NULL,
  ci_low DOUBLE PRECISION NOT NULL, ci_high DOUBLE PRECISION NOT NULL,
  sample_size INT NOT NULL,                 -- n, matching days
  effective_sample_size INT NOT NULL,       -- n_eff, independent episodes
  direction_score INT,
  base_rate DOUBLE PRECISION NOT NULL,      -- unconditional, for edge
  edge DOUBLE PRECISION NOT NULL,           -- probability - base_rate

  analogue_dates DATE[] NOT NULL,           -- full audit trail
  similarity_min DOUBLE PRECISION NOT NULL,

  model_version TEXT NOT NULL,
  feature_version TEXT NOT NULL,
  dataset_version TEXT NOT NULL,
  backtest_run_id INT REFERENCES backtest_runs(id),  -- NULL = live prediction
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (stock_id, prediction_date, horizon, target, metric, model_version, feature_version)
);

CREATE TABLE prediction_outcomes (
  prediction_id BIGINT PRIMARY KEY REFERENCES predictions(id),
  actual_return DOUBLE PRECISION NOT NULL,
  target_reached BOOLEAN NOT NULL,
  correct BOOLEAN NOT NULL,                 -- (probability > 0.5) == target_reached
  evaluated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  evaluation_date DATE NOT NULL
);
```

`analogue_dates` stores which historical dates produced the number. It is what makes
`/methodology`'s promise auditable, it is what leakage test 3 (`METHODOLOGY.md §9`)
scans, and it is what lets a user click a probability and see the actual episodes.

**Rows in these tables are append-only.** `UPDATE` and `DELETE` are revoked from the
application role at the database level. A wrong past prediction is evidence about the
model — deleting it is the one form of dishonesty this schema is built to make
impossible (`PRD2 §56`).

---

## 6. Backtest results

```sql
CREATE TABLE backtest_runs (
  id SERIAL PRIMARY KEY,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(), finished_at TIMESTAMPTZ,
  model_version TEXT NOT NULL, feature_version TEXT NOT NULL, dataset_version TEXT NOT NULL,
  config JSONB NOT NULL,                    -- step, k, threshold, start bar, seed
  status TEXT NOT NULL DEFAULT 'RUNNING',   -- RUNNING | COMPLETED | FAILED
  prediction_count INT, error TEXT
);

CREATE TABLE backtest_metrics (
  id SERIAL PRIMARY KEY,
  run_id INT NOT NULL REFERENCES backtest_runs(id) ON DELETE CASCADE,
  scope TEXT NOT NULL,                      -- 'overall' | 'ticker' | 'era'
  scope_key TEXT,                           -- 'NVDA' | '2016-2018'  (eras are 3 years)
  horizon INT, target DOUBLE PRECISION, metric TEXT,
  n INT NOT NULL,
  accuracy DOUBLE PRECISION, precision_up DOUBLE PRECISION, recall_up DOUBLE PRECISION,
  brier DOUBLE PRECISION, ece DOUBLE PRECISION,
  mean_edge DOUBLE PRECISION, edge_ci_low DOUBLE PRECISION, edge_ci_high DOUBLE PRECISION,
  baseline_base_rate DOUBLE PRECISION, baseline_always_up DOUBLE PRECISION,  -- see note
  baseline_random DOUBLE PRECISION, baseline_buy_hold DOUBLE PRECISION,
  calibration_bins JSONB                    -- [{bin,pred,obs,n}]
);
```

`mean_edge` with its confidence interval is the number `PRD.md §8` requires be shown
whether or not it flatters the model. It has a column so it cannot be quietly omitted
from a report.

⚠ **`edge_ci_low` / `edge_ci_high` bound the MEAN edge over the backtest, and they are a
lower bound on its uncertainty** (`BACK-010`, `ADR-022`). They hold a percentile cluster
bootstrap over disjoint blocks of `L` trading days: `ADR-020`'s unit, with `L` = the
longest horizon in the row, and blocks shared across tickers. It was pre-registered in
`packages/core/src/edgeinterval.ts`. **`NULL` means fewer than 10 blocks** (§7's gate),
not missing data. In run 2 that is only the era `2025-2027`, which has 8. The
pre-registered dependence check found the SE still rising at 4× the block length, so the
true interval is wider than the stored one. **These columns are not an interval for any
single prediction's edge and must never be attached to one** — `/analysis` serves today's
edge, which is a different quantity.

⚠ **`baseline_always_up` is misnamed and the stored value is right** (`BACK-006`,
corrected here by `PROD-001`). The positive class on this surface is *"the target was
reached"*, so on a down target — `touch_dn5` — this column holds "always predict a 5%
**fall**". The name reads backwards for four of the nine cells. Read it as
`baseline_always_reached`. **`API.md` and `/performance` must not repeat the column name**;
they expose it as `alwaysReached`. Renaming the column is a migration against a table
holding a completed run and buys nothing the alias does not — it is not scheduled.

**Eras are three years**, `floor(year / 3) × 3` — 1983–1985, 1986–1988, … — a pure function
of the year, so eras never re-cut as new bars arrive (`BACK-008`, `METHODOLOGY.md §10`).
The `scope_key` example above previously read `'2015-2018'`, which spans four; the
implementation was always three and the comment was wrong.

---

## 7. Operational and quality tables

```sql
CREATE TABLE ingestion_runs (
  id SERIAL PRIMARY KEY, started_at TIMESTAMPTZ NOT NULL DEFAULT now(), finished_at TIMESTAMPTZ,
  provider TEXT NOT NULL, mode TEXT NOT NULL,          -- 'full' | 'daily'
  dataset_version TEXT NOT NULL,
  stocks_processed INT DEFAULT 0, bars_inserted INT DEFAULT 0, bars_updated INT DEFAULT 0,
  rows_quarantined INT DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'RUNNING', error TEXT
);

CREATE TABLE data_quarantine (
  id BIGSERIAL PRIMARY KEY, stock_id INT REFERENCES stocks(id),
  date DATE, provider TEXT NOT NULL, raw_payload JSONB NOT NULL,
  rule TEXT NOT NULL, detail TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE data_quality_events (
  id BIGSERIAL PRIMARY KEY, stock_id INT NOT NULL REFERENCES stocks(id),
  date DATE NOT NULL, severity TEXT NOT NULL,          -- 'BLOCKING' | 'WARNING' | 'INFO'
  rule TEXT NOT NULL, detail JSONB NOT NULL,
  acknowledged_at TIMESTAMPTZ, acknowledged_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE reconciliation_runs (
  id SERIAL PRIMARY KEY, stock_id INT NOT NULL REFERENCES stocks(id),
  run_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  reference_provider TEXT NOT NULL, sample_size INT NOT NULL,
  close_divergences INT NOT NULL, volume_divergences INT NOT NULL,
  max_divergence_pct DOUBLE PRECISION, max_divergence_date DATE,
  status TEXT NOT NULL                                  -- PASSED | FAILED | SKIPPED
);

CREATE TABLE levels (
  id BIGSERIAL PRIMARY KEY, stock_id INT NOT NULL REFERENCES stocks(id),
  as_of DATE NOT NULL, price NUMERIC(18,8) NOT NULL,
  kind TEXT NOT NULL,                                   -- 'support' | 'resistance'
  touch_count INT NOT NULL, first_touch DATE NOT NULL, last_touch DATE NOT NULL,
  computed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (stock_id, as_of, price)
);
```

An unacknowledged `BLOCKING` row in `data_quality_events` stops the backtest
(`DATA_INTEGRITY.md §4.2`). `data_quarantine` keeps the raw provider payload of every
rejected row — when a provider changes a field or starts returning nulls, that payload
is the evidence, and without it the failure is unreproducible.

---

## 8. Materialised views

```sql
-- Unconditional outcome frequency per stock/horizon/target, over ALL history.
-- DIAGNOSTIC ONLY since ADR-020 — see the caveat below. Not a display source.
CREATE MATERIALIZED VIEW base_rates AS
SELECT stock_id, horizon,
       avg(touch_up5::int)  AS base_touch_up5,
       avg(touch_up10::int) AS base_touch_up10,
       avg(touch_dn5::int)  AS base_touch_dn5,
       avg(touch_dn10::int) AS base_touch_dn10,
       avg(end_up0::int)    AS base_end_up0,
       avg(end_up5::int)    AS base_end_up5,
       avg(end_up10::int)   AS base_end_up10,
       avg(end_dn5::int)    AS base_end_dn5,
       avg(end_dn10::int)   AS base_end_dn10,
       count(*)             AS n
FROM outcomes GROUP BY stock_id, horizon;

CREATE UNIQUE INDEX ON base_rates (stock_id, horizon);
```

Refreshed `CONCURRENTLY` after each ingest. **The DDL above was four columns behind the
migrations** (`011_base_rates_full_surface.sql` extended it to the whole `PROB-004`
surface); corrected here by `PROD-001`, verified against production.

> 🔴 **This view is no longer a display source** (`ADR-020`, 2026-09-10). It was written
> when the base rate was merely the subtrahend in `edge` and display could afford a
> descriptive reference. `ADR-018` made the base rate **the published claim**, and that
> raised the bar this view does not clear:
>
> - **It has never been measured.** The 421,659-prediction backtest scored
>   `pointInTimeBaseRates`. Nothing has ever validated this view's numbers.
> - **It averages over every `outcomes` row**, including dates before bar 500 where the
>   expanding percentile base is not yet stable and no analogue could ever be drawn from.
>   That is a fixed 499-day difference — negligible on a long history, large on a short
>   one. At `H = 30` on production it is 0.00pp for NVDA and **−7.35pp for PLTR**, whose
>   961 eligible days sit inside 1,460 outcome rows.
>
> **Display now publishes `pointInTimeBaseRates` at today's date**, the same function and
> the same eligible pool the backtest uses, so the product publishes exactly the quantity
> Phase 5 measured. The view stays for reconciliation and diagnostics — comparing the two
> is a useful check that the eligibility floor is doing what it claims — and for nothing
> that reaches a user.
>
> **Inside the backtest the view remains a look-ahead leak and remains forbidden three
> ways** (`BACK-004`: `BaseRateSource` is handed no connection, `guarded()` refuses SQL
> naming it, and `test/base-rates.test.ts` pins both). Nothing about `ADR-020` relaxes
> that. `BACK-004` asserts the backtest never reads `base_rates`.
