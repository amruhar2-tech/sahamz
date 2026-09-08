-- docs/DATA_MODEL.md §1
-- exchange/currency/timezone/lot_size exist from day one although MVP is US-only:
-- they are the difference between adding IDX later as a data change vs a migration
-- under a live system (ADR-002).

CREATE TABLE stocks (
  id            SERIAL PRIMARY KEY,
  ticker        TEXT NOT NULL,
  exchange      TEXT NOT NULL,
  mic           TEXT,
  name          TEXT NOT NULL,
  currency      CHAR(3) NOT NULL,
  timezone      TEXT NOT NULL,
  sector        TEXT,
  lot_size      INT  NOT NULL DEFAULT 1,
  active        BOOLEAN NOT NULL DEFAULT TRUE,
  -- Analysis queries filter on status='OK', so a ticker that fails validation stops
  -- being analysed automatically rather than by anyone remembering to exclude it.
  status        TEXT NOT NULL DEFAULT 'PENDING',
  first_bar     DATE,
  last_bar      DATE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (ticker, exchange),
  CONSTRAINT stocks_exchange_valid CHECK (exchange IN ('US', 'JK')),
  CONSTRAINT stocks_status_valid CHECK (
    status IN ('PENDING', 'OK', 'INCOMPLETE', 'RECONCILIATION_FAILED', 'STALE')
  ),
  CONSTRAINT stocks_lot_size_positive CHECK (lot_size > 0)
);
