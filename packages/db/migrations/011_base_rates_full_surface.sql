-- PROB-004. Extends `base_rates` to the whole PROB-001 surface.
--
-- 007 covered five of the nine stored outcome flags: touch_up5, touch_up10, touch_dn5,
-- end_up0 and end_up5. That is the column list printed in docs/DATA_MODEL.md §8, and it
-- leaves touch_dn10, end_up10, end_dn5 and end_dn10 with no base rate — so four of the
-- nine cells could carry a probability and no edge beside it.
--
-- METHODOLOGY.md §10 requires the unconditional frequency "for every prediction", and
-- ADR-012 requires every probability be displayed alongside it. Five of nine cannot
-- satisfy either. The four missing averages are added here; nothing else changes.
--
-- THE CAVEAT FROM 007 STILL STANDS AND IS RESTATED, not inherited quietly: this view
-- spans ALL history, so the live edge compares today's conditional probability against a
-- base rate that includes the future relative to older analogues. Descriptive, not a
-- prediction, and fine for display. The BACKTEST must never read it — that is a
-- look-ahead leak, and BACK-004 asserts the backtest computes its base rate
-- point-in-time instead.

DROP MATERIALIZED VIEW IF EXISTS base_rates;

CREATE MATERIALIZED VIEW base_rates AS
SELECT stock_id,
       horizon,
       avg(touch_up5::int)   AS base_touch_up5,
       avg(touch_up10::int)  AS base_touch_up10,
       avg(touch_dn5::int)   AS base_touch_dn5,
       avg(touch_dn10::int)  AS base_touch_dn10,
       avg(end_up0::int)     AS base_end_up0,
       avg(end_up5::int)     AS base_end_up5,
       avg(end_up10::int)    AS base_end_up10,
       avg(end_dn5::int)     AS base_end_dn5,
       avg(end_dn10::int)    AS base_end_dn10,
       count(*)              AS n
FROM outcomes
GROUP BY stock_id, horizon;

-- REFRESH ... CONCURRENTLY requires a unique index, and the compute job refreshes
-- concurrently so an analysis query is never blocked mid-refresh.
CREATE UNIQUE INDEX base_rates_key ON base_rates (stock_id, horizon);

GRANT SELECT ON base_rates TO sahamz_app;
