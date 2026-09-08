-- docs/DATA_MODEL.md §2 — the three price series (METHODOLOGY.md §1, ADR-006)
--   raw       -> display only
--   sa_*      -> indicators, features, price-path outcomes  (split adjusted)
--   ta_close  -> return statistics only                     (split + dividend adjusted)

CREATE TABLE price_bars (
  stock_id         INT  NOT NULL REFERENCES stocks(id) ON DELETE CASCADE,
  date             DATE NOT NULL,

  open             NUMERIC(18,8) NOT NULL,
  high             NUMERIC(18,8) NOT NULL,
  low              NUMERIC(18,8) NOT NULL,
  close            NUMERIC(18,8) NOT NULL,
  volume           BIGINT        NOT NULL,

  sa_open          NUMERIC(18,8) NOT NULL,
  sa_high          NUMERIC(18,8) NOT NULL,
  sa_low           NUMERIC(18,8) NOT NULL,
  sa_close         NUMERIC(18,8) NOT NULL,
  sa_volume        BIGINT        NOT NULL,

  ta_close         NUMERIC(18,8) NOT NULL,

  div_cash         NUMERIC(18,8) NOT NULL DEFAULT 0,
  -- New shares per old share, reported ON the split date. NOT always an integer:
  -- Tiingo reports AAPL's 2014 7:1 as 7.000007. Never rounded.
  split_factor     NUMERIC(18,8) NOT NULL DEFAULT 1,
  -- Stored, not merely applied, so DATA_INTEGRITY.md §4.3 assertions can run as SQL
  -- against production data rather than only inside the process that produced them.
  cum_split_factor NUMERIC(18,8) NOT NULL,
  cum_total_factor NUMERIC(18,8) NOT NULL,

  source           TEXT NOT NULL,
  ingestion_run_id INT REFERENCES ingestion_runs(id),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),

  -- This IS the duplicate protection. Duplicates are impossible at the storage layer,
  -- not in application code that could be bypassed.
  PRIMARY KEY (stock_id, date),

  -- Restates DATA_INTEGRITY.md §4.1. Validation happens in the pipeline; these exist so
  -- a pipeline bug cannot write a corrupt bar. Two independent layers, on purpose.
  CONSTRAINT ohlc_valid CHECK (
    low <= open AND low <= close AND high >= open AND high >= close
    AND low <= high AND low > 0 AND volume >= 0
  ),
  CONSTRAINT sa_ohlc_valid CHECK (
    sa_low <= sa_open AND sa_low <= sa_close AND sa_high >= sa_open
    AND sa_high >= sa_close AND sa_low <= sa_high AND sa_low > 0
  ),
  CONSTRAINT ta_close_positive CHECK (ta_close > 0),
  CONSTRAINT split_factor_positive CHECK (split_factor > 0),
  CONSTRAINT div_cash_non_negative CHECK (div_cash >= 0),
  -- A cumulative factor above 1.0 means the series was adjusted twice.
  CONSTRAINT cum_factors_sane CHECK (
    cum_split_factor > 0 AND cum_split_factor <= 1
    AND cum_total_factor > 0 AND cum_total_factor <= 1
  )
);

CREATE INDEX price_bars_stock_date_desc ON price_bars (stock_id, date DESC);
