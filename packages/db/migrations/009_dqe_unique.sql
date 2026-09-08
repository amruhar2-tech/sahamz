-- Anomaly detection is DERIVED data: the same bars plus the same detector must yield
-- the same events. Without a uniqueness key each ingestion run appended a fresh copy,
-- so three runs produced 567 rows for 166 real findings.
--
-- Found on the first real backfill, 2026-09-08.

DELETE FROM data_quality_events a
 USING data_quality_events b
 WHERE a.id > b.id
   AND a.stock_id = b.stock_id AND a.date = b.date AND a.rule = b.rule;

ALTER TABLE data_quality_events
  ADD CONSTRAINT data_quality_events_unique UNIQUE (stock_id, date, rule);
