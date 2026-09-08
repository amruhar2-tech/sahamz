-- docs/DATA_MODEL.md §5 and §6.

CREATE TABLE backtest_runs (
  id               SERIAL PRIMARY KEY,
  started_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at      TIMESTAMPTZ,
  model_version    TEXT NOT NULL,
  feature_version  TEXT NOT NULL,
  dataset_version  TEXT NOT NULL,
  config           JSONB NOT NULL,     -- step, k, threshold, start bar, seed
  status           TEXT NOT NULL DEFAULT 'RUNNING',
  prediction_count INT,
  error            TEXT,
  CONSTRAINT backtest_status_valid CHECK (status IN ('RUNNING', 'COMPLETED', 'FAILED'))
);

CREATE TABLE predictions (
  id              BIGSERIAL PRIMARY KEY,
  stock_id        INT  NOT NULL REFERENCES stocks(id),
  prediction_date DATE NOT NULL,
  horizon         INT  NOT NULL,
  target          DOUBLE PRECISION NOT NULL,
  metric          TEXT NOT NULL,

  probability           DOUBLE PRECISION NOT NULL,
  ci_low                DOUBLE PRECISION NOT NULL,
  ci_high               DOUBLE PRECISION NOT NULL,
  sample_size           INT NOT NULL,   -- n: matching days
  effective_sample_size INT NOT NULL,   -- n_eff: independent episodes (METHODOLOGY §5.2)
  direction_score       INT,
  base_rate             DOUBLE PRECISION NOT NULL,
  edge                  DOUBLE PRECISION NOT NULL,

  -- Which historical dates produced the number. Makes /methodology auditable, is what
  -- leakage test 3 scans, and lets a user click a probability to see the episodes.
  analogue_dates  DATE[] NOT NULL,
  similarity_min  DOUBLE PRECISION NOT NULL,

  model_version   TEXT NOT NULL,
  feature_version TEXT NOT NULL,
  dataset_version TEXT NOT NULL,
  backtest_run_id INT REFERENCES backtest_runs(id),   -- NULL = live prediction
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),

  UNIQUE (stock_id, prediction_date, horizon, target, metric, model_version, feature_version),
  CONSTRAINT pred_metric_valid CHECK (metric IN ('touch', 'end_above')),
  CONSTRAINT pred_horizon_valid CHECK (horizon IN (7, 14, 30, 60)),
  CONSTRAINT pred_probability_range CHECK (probability BETWEEN 0 AND 1),
  CONSTRAINT pred_ci_ordered CHECK (ci_low <= probability AND probability <= ci_high),
  CONSTRAINT pred_ci_range CHECK (ci_low >= 0 AND ci_high <= 1),
  -- n_eff can never exceed n; if it does, episode clustering is broken.
  CONSTRAINT pred_neff_le_n CHECK (effective_sample_size <= sample_size),
  CONSTRAINT pred_samples_positive CHECK (sample_size > 0 AND effective_sample_size > 0),
  CONSTRAINT pred_score_range CHECK (direction_score IS NULL OR direction_score BETWEEN 0 AND 100),
  -- The analogue array must actually contain the days it claims.
  CONSTRAINT pred_analogues_match_n CHECK (cardinality(analogue_dates) = sample_size)
);

CREATE INDEX predictions_lookup ON predictions (stock_id, prediction_date DESC);
CREATE INDEX predictions_backtest ON predictions (backtest_run_id) WHERE backtest_run_id IS NOT NULL;

CREATE TABLE prediction_outcomes (
  prediction_id   BIGINT PRIMARY KEY REFERENCES predictions(id),
  actual_return   DOUBLE PRECISION NOT NULL,
  target_reached  BOOLEAN NOT NULL,
  correct         BOOLEAN NOT NULL,
  evaluated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  evaluation_date DATE NOT NULL
);

CREATE TABLE backtest_metrics (
  id           SERIAL PRIMARY KEY,
  run_id       INT NOT NULL REFERENCES backtest_runs(id) ON DELETE CASCADE,
  scope        TEXT NOT NULL,        -- 'overall' | 'ticker' | 'era'
  scope_key    TEXT,
  horizon      INT,
  target       DOUBLE PRECISION,
  metric       TEXT,
  n            INT NOT NULL,
  accuracy     DOUBLE PRECISION,
  precision_up DOUBLE PRECISION,
  recall_up    DOUBLE PRECISION,
  brier        DOUBLE PRECISION,
  ece          DOUBLE PRECISION,
  -- PRD.md §8 requires this be shown whether or not it flatters the model. It has a
  -- column so it cannot be quietly omitted from a report (ADR-012).
  mean_edge    DOUBLE PRECISION,
  edge_ci_low  DOUBLE PRECISION,
  edge_ci_high DOUBLE PRECISION,
  baseline_base_rate DOUBLE PRECISION,
  baseline_always_up DOUBLE PRECISION,
  baseline_random    DOUBLE PRECISION,
  baseline_buy_hold  DOUBLE PRECISION,
  calibration_bins   JSONB,
  CONSTRAINT metrics_scope_valid CHECK (scope IN ('overall', 'ticker', 'era'))
);

CREATE TABLE levels (
  id          BIGSERIAL PRIMARY KEY,
  stock_id    INT  NOT NULL REFERENCES stocks(id) ON DELETE CASCADE,
  as_of       DATE NOT NULL,
  price       NUMERIC(18,8) NOT NULL,
  kind        TEXT NOT NULL,
  touch_count INT  NOT NULL,
  first_touch DATE NOT NULL,
  last_touch  DATE NOT NULL,
  computed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (stock_id, as_of, price),
  CONSTRAINT levels_kind_valid CHECK (kind IN ('support', 'resistance')),
  CONSTRAINT levels_min_touches CHECK (touch_count >= 3)
);
