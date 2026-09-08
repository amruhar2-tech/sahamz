-- docs/DATA_MODEL.md §8. The unconditional frequency that 'edge' is measured against.
--
-- CAVEAT, and it matters: this view spans ALL history, so the live edge figure compares
-- today's conditional probability against a base rate that includes the future relative
-- to older analogues. Fine for display — it is descriptive, not a prediction — but the
-- BACKTEST must never read it. Using it there is a look-ahead leak. BACK-004 asserts
-- the backtest computes its base rate point-in-time instead.

CREATE MATERIALIZED VIEW base_rates AS
SELECT stock_id,
       horizon,
       avg(touch_up5::int)  AS base_touch_up5,
       avg(touch_up10::int) AS base_touch_up10,
       avg(touch_dn5::int)  AS base_touch_dn5,
       avg(end_up0::int)    AS base_end_up0,
       avg(end_up5::int)    AS base_end_up5,
       count(*)             AS n
FROM outcomes
GROUP BY stock_id, horizon;

CREATE UNIQUE INDEX base_rates_key ON base_rates (stock_id, horizon);
