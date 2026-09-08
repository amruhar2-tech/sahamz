-- docs/DATA_MODEL.md §5: predictions and prediction_outcomes are APPEND-ONLY.
--
-- A wrong past prediction is evidence about the model. Deleting it is the one form of
-- dishonesty this schema exists to make impossible (PRD2 §56), so the application role
-- is never granted UPDATE or DELETE on those two tables. Migrations run as the owner;
-- the application connects as sahamz_app.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sahamz_app') THEN
    CREATE ROLE sahamz_app LOGIN;
  END IF;
END
$$;

GRANT USAGE ON SCHEMA public TO sahamz_app;

GRANT SELECT, INSERT, UPDATE, DELETE ON
  stocks, price_bars, indicators, features, outcomes,
  ingestion_runs, data_quarantine, data_quality_events, reconciliation_runs,
  backtest_runs, backtest_metrics, levels
TO sahamz_app;

-- Append-only: INSERT and SELECT only. No UPDATE. No DELETE.
GRANT SELECT, INSERT ON predictions, prediction_outcomes TO sahamz_app;

GRANT SELECT ON base_rates TO sahamz_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO sahamz_app;
