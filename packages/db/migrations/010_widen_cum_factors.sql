-- cum_split_factor / cum_total_factor were NUMERIC(18,8), the same type as a price.
-- That is wrong: a price needs absolute precision, a FACTOR needs SIGNIFICANT digits,
-- and these get very small. NVDA's cumulative split factor is 1/480 = 0.00208333...,
-- which at 8 decimals retains only six significant digits — a relative error of 1.6e-7.
--
-- Consequence, measured on the first real backfill (2026-09-08): sa_close disagreed with
-- close * cum_split_factor on 22,123 of 87,704 rows, because sa_close was derived in full
-- float precision while the stored factor was truncated. The prices were right; the
-- stored factor was too coarse to reproduce them.
--
-- 16 decimals is ample: even a hypothetical cumulative 100,000:1 adjustment keeps
-- 11 significant digits.
--
-- Existing rows are widened in place (zero-padded); they regain real precision on the
-- next ingestion run, which re-derives every value.

ALTER TABLE price_bars
  ALTER COLUMN cum_split_factor TYPE NUMERIC(24,16),
  ALTER COLUMN cum_total_factor TYPE NUMERIC(24,16);
