-- Adjustment assertions, runnable against production (docs/DATA_INTEGRITY.md §4.3).
--
--   psql "$DATABASE_URL" -f packages/db/assertions.sql
--
-- FORMULATION NOTE, learned the hard way on the first real backfill.
--
-- The obvious assertion — compare the RATIO sa_close/close between adjacent rows — is
-- wrong against stored data. Storage quantises sa_close, and dividing by a small close
-- (or by a small ratio) amplifies that quantisation into apparent violations. Tried
-- with an absolute tolerance it falsely flagged 325 WDC bars; with a relative one it
-- falsely flagged NVDA 1999 and AAPL 1981-85.
--
-- The correct assertion compares the STORED cum_split_factor directly. No division, no
-- amplification, and it is exact: two bars with the same true factor store the same
-- value. Zero false positives across all 87,704 bars.

-- A SHARE-COUNT EVENT is a reported split OR a stock distribution (ADR-013). The latter
-- arrives as a large divCash with split_factor = 1 -- Alphabet's 2014 Class C -- so
-- testing split_factor alone would flag it as a continuity break.
-- Threshold matches core/adjust.ts STOCK_DISTRIBUTION_THRESHOLD.

\echo '=== 1. factor continuity: cum_split_factor is UNCHANGED except on share-count events ==='
WITH r AS (
  SELECT stock_id, date, cum_split_factor,
         (split_factor <> 1 OR (close > 0 AND div_cash / close > 0.5)) AS share_event,
         lag(cum_split_factor) OVER (PARTITION BY stock_id ORDER BY date) AS prev_cum
  FROM price_bars
)
SELECT coalesce(string_agg(s.ticker || ' ' || r.date, ', '), 'PASS') AS continuity
FROM r JOIN stocks s ON s.id = r.stock_id
WHERE r.prev_cum IS NOT NULL AND NOT r.share_event AND r.cum_split_factor <> r.prev_cum;

\echo '=== 2. share-count magnitude: the factor changes by exactly the share-count factor ==='
WITH r AS (
  SELECT stock_id, date, close, div_cash, split_factor, cum_split_factor,
         (split_factor <> 1 OR (close > 0 AND div_cash / close > 0.5)) AS share_event,
         CASE WHEN close > 0 AND div_cash / close > 0.5
              THEN split_factor * ((close + div_cash) / close)
              ELSE split_factor END AS expected_factor,
         lag(cum_split_factor) OVER (PARTITION BY stock_id ORDER BY date) AS prev_cum
  FROM price_bars
)
SELECT coalesce(string_agg(s.ticker || ' ' || r.date, ', '), 'PASS') AS share_magnitude
FROM r JOIN stocks s ON s.id = r.stock_id
WHERE r.prev_cum IS NOT NULL AND r.share_event
  AND abs(r.prev_cum * r.expected_factor - r.cum_split_factor) / r.cum_split_factor > 1e-9;

\echo '=== 3. sa_close is reproducible from the stored factor ==='
SELECT coalesce(count(*)::text || ' rows', 'PASS') AS reproducible
FROM price_bars WHERE abs(sa_close - close * cum_split_factor) > 1e-8;

\echo '=== 4. anchoring: the newest bar of every stock is unscaled ==='
SELECT coalesce(string_agg(ticker, ', '), 'PASS') AS anchoring FROM (
  SELECT DISTINCT ON (b.stock_id) s.ticker, b.sa_close, b.ta_close, b.close
  FROM price_bars b JOIN stocks s ON s.id = b.stock_id
  ORDER BY b.stock_id, b.date DESC
) t WHERE abs(sa_close - close) / close > 1e-9 OR abs(ta_close - close) / close > 1e-9;

\echo '=== 5. no double adjustment: cumulative factors never exceed 1 ==='
SELECT coalesce(string_agg(DISTINCT s.ticker, ', '), 'PASS') AS double_adjustment
FROM price_bars b JOIN stocks s ON s.id = b.stock_id
WHERE b.cum_split_factor > 1 + 1e-9 OR b.cum_total_factor > 1 + 1e-9;

\echo '=== 6. adjusted OHLC keeps its ordering ==='
SELECT coalesce(string_agg(DISTINCT s.ticker, ', '), 'PASS') AS sa_ohlc
FROM price_bars b JOIN stocks s ON s.id = b.stock_id
WHERE NOT (b.sa_low <= b.sa_open AND b.sa_low <= b.sa_close
       AND b.sa_high >= b.sa_open AND b.sa_high >= b.sa_close);

\echo '=== 7. no unacknowledged blocking data-quality events ==='
SELECT coalesce(string_agg(s.ticker || ' ' || e.date || ' ' || e.rule, ', '), 'PASS') AS blocking
FROM data_quality_events e JOIN stocks s ON s.id = e.stock_id
WHERE e.severity = 'BLOCKING' AND e.acknowledged_at IS NULL;
