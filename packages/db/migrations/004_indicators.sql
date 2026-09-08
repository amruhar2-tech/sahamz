-- docs/DATA_MODEL.md §3. Computed on sa_* per METHODOLOGY.md §2.
-- NULL during warm-up: stored as NULL, never zero, never forward-filled.

CREATE TABLE indicators (
  stock_id        INT  NOT NULL,
  date            DATE NOT NULL,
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
  FOREIGN KEY (stock_id, date) REFERENCES price_bars(stock_id, date) ON DELETE CASCADE,
  CONSTRAINT rsi_in_range CHECK (rsi14 IS NULL OR (rsi14 >= 0 AND rsi14 <= 100))
);

-- The ten similarity features, all in [0,1]. METHODOLOGY.md §3.
-- A row exists only where EVERY feature is non-null, so "row missing" means
-- "not eligible" — no null handling in the similarity hot path.
CREATE TABLE features (
  stock_id        INT  NOT NULL,
  date            DATE NOT NULL,
  feature_version TEXT NOT NULL,
  f_momentum      DOUBLE PRECISION NOT NULL,
  f_trend_mid     DOUBLE PRECISION NOT NULL,
  f_trend_long    DOUBLE PRECISION NOT NULL,
  f_trend_struct  DOUBLE PRECISION NOT NULL,
  f_ret_short     DOUBLE PRECISION NOT NULL,
  f_ret_mid       DOUBLE PRECISION NOT NULL,
  f_volume        DOUBLE PRECISION NOT NULL,
  f_volatility    DOUBLE PRECISION NOT NULL,
  f_pos_52w       DOUBLE PRECISION NOT NULL,
  f_bb_pos        DOUBLE PRECISION NOT NULL,
  -- Makes the "at least the 500th bar" rule an integer comparison rather than a
  -- window function at query time (METHODOLOGY.md §4).
  bar_index       INT NOT NULL,
  computed_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (stock_id, date, feature_version),
  FOREIGN KEY (stock_id, date) REFERENCES price_bars(stock_id, date) ON DELETE CASCADE,
  -- Tripwire for a broken percentile mapping: a feature outside [0,1] means the
  -- point-in-time ranking is wrong, and the database refuses the write rather than
  -- letting a subtly wrong distance metric ship.
  CONSTRAINT features_in_unit_range CHECK (
    f_momentum     BETWEEN 0 AND 1 AND f_trend_mid  BETWEEN 0 AND 1 AND
    f_trend_long   BETWEEN 0 AND 1 AND f_trend_struct BETWEEN 0 AND 1 AND
    f_ret_short    BETWEEN 0 AND 1 AND f_ret_mid    BETWEEN 0 AND 1 AND
    f_volume       BETWEEN 0 AND 1 AND f_volatility BETWEEN 0 AND 1 AND
    f_pos_52w      BETWEEN 0 AND 1 AND f_bb_pos     BETWEEN 0 AND 1
  ),
  CONSTRAINT bar_index_non_negative CHECK (bar_index >= 0)
);

CREATE INDEX features_lookup ON features (stock_id, feature_version, date);
