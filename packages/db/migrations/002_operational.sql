-- docs/DATA_MODEL.md §7

CREATE TABLE ingestion_runs (
  id               SERIAL PRIMARY KEY,
  started_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at      TIMESTAMPTZ,
  provider         TEXT NOT NULL,
  mode             TEXT NOT NULL,
  dataset_version  TEXT NOT NULL,
  stocks_processed INT DEFAULT 0,
  bars_inserted    INT DEFAULT 0,
  bars_updated     INT DEFAULT 0,
  rows_quarantined INT DEFAULT 0,
  status           TEXT NOT NULL DEFAULT 'RUNNING',
  error            TEXT,
  CONSTRAINT ingestion_mode_valid CHECK (mode IN ('full', 'daily')),
  CONSTRAINT ingestion_status_valid CHECK (status IN ('RUNNING', 'COMPLETED', 'FAILED'))
);

-- Keeps the raw provider payload of every rejected row. When a provider changes a field
-- or starts returning nulls, this payload is the evidence; without it the failure is
-- unreproducible.
CREATE TABLE data_quarantine (
  id          BIGSERIAL PRIMARY KEY,
  stock_id    INT REFERENCES stocks(id) ON DELETE CASCADE,
  date        DATE,
  provider    TEXT NOT NULL,
  raw_payload JSONB NOT NULL,
  rule        TEXT NOT NULL,
  detail      TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- An unacknowledged BLOCKING row here stops the backtest (DATA_INTEGRITY.md §4.2).
CREATE TABLE data_quality_events (
  id                  BIGSERIAL PRIMARY KEY,
  stock_id            INT NOT NULL REFERENCES stocks(id) ON DELETE CASCADE,
  date                DATE NOT NULL,
  severity            TEXT NOT NULL,
  rule                TEXT NOT NULL,
  detail              JSONB NOT NULL,
  acknowledged_at     TIMESTAMPTZ,
  acknowledged_reason TEXT,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT dqe_severity_valid CHECK (severity IN ('BLOCKING', 'WARNING', 'INFO')),
  -- An acknowledgement without a reason is not an acknowledgement.
  CONSTRAINT dqe_ack_has_reason CHECK (
    (acknowledged_at IS NULL AND acknowledged_reason IS NULL)
    OR (acknowledged_at IS NOT NULL AND acknowledged_reason IS NOT NULL)
  )
);

CREATE INDEX dqe_open_blocking ON data_quality_events (stock_id)
  WHERE acknowledged_at IS NULL AND severity = 'BLOCKING';

CREATE TABLE reconciliation_runs (
  id                  SERIAL PRIMARY KEY,
  stock_id            INT NOT NULL REFERENCES stocks(id) ON DELETE CASCADE,
  run_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  reference_provider  TEXT NOT NULL,
  sample_size         INT NOT NULL,
  close_divergences   INT NOT NULL,
  volume_divergences  INT NOT NULL,
  max_divergence_pct  DOUBLE PRECISION,
  max_divergence_date DATE,
  status              TEXT NOT NULL,
  CONSTRAINT recon_status_valid CHECK (status IN ('PASSED', 'FAILED', 'SKIPPED'))
);
