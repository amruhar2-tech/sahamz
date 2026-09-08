-- docs/DATA_MODEL.md §4.
-- A row exists ONLY when the full horizon is realised, so its presence implements
-- METHODOLOGY.md §4 condition 3 as a join rather than a filter someone might forget.

CREATE TABLE outcomes (
  stock_id       INT  NOT NULL,
  date           DATE NOT NULL,
  horizon        INT  NOT NULL,

  fwd_return_sa  DOUBLE PRECISION NOT NULL,  -- split-adj close->close
  fwd_return_ta  DOUBLE PRECISION NOT NULL,  -- total-return; the ONLY total-return field
  max_fwd_gain   DOUBLE PRECISION NOT NULL,  -- from sa_high
  max_fwd_draw   DOUBLE PRECISION NOT NULL,  -- from sa_low

  touch_up5  BOOLEAN NOT NULL, touch_up10 BOOLEAN NOT NULL,
  touch_dn5  BOOLEAN NOT NULL, touch_dn10 BOOLEAN NOT NULL,
  end_up0    BOOLEAN NOT NULL,                -- drives the direction score
  end_up5    BOOLEAN NOT NULL, end_up10   BOOLEAN NOT NULL,
  end_dn5    BOOLEAN NOT NULL, end_dn10   BOOLEAN NOT NULL,

  -- Stored explicitly so METHODOLOGY.md §4 condition 4 (d + H < q) is a stored-column
  -- comparison. Deriving it at query time is where off-by-one leakage lives.
  end_date    DATE NOT NULL,
  computed_at TIMESTAMPTZ NOT NULL DEFAULT now(),

  PRIMARY KEY (stock_id, date, horizon),
  FOREIGN KEY (stock_id, date) REFERENCES price_bars(stock_id, date) ON DELETE CASCADE,
  CONSTRAINT horizon_valid CHECK (horizon IN (7, 14, 30, 60)),
  CONSTRAINT end_date_after_start CHECK (end_date > date),
  CONSTRAINT max_gain_non_negative CHECK (max_fwd_gain >= 0),
  CONSTRAINT max_draw_non_positive CHECK (max_fwd_draw <= 0),
  -- Touch is always at least as likely as ending above: if it ended above, it touched.
  CONSTRAINT touch_implied_by_end CHECK (NOT end_up5  OR touch_up5),
  CONSTRAINT touch_implied_by_end10 CHECK (NOT end_up10 OR touch_up10)
);

CREATE INDEX outcomes_lookup ON outcomes (stock_id, horizon, date);
CREATE INDEX outcomes_end_date ON outcomes (stock_id, horizon, end_date);
