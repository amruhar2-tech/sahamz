# Current Plan — Milestone 1: Foundation + Trustworthy Data

**Status** Ready to start · **Tasks** FOUND-001…008, DATA-001…008 · **Gate** G1
**Primary model** Sonnet, except `DATA-004` (**Opus**)

---

## Objective

Get 12 US tickers of fully validated, correctly adjusted daily history into Postgres,
with an independent reconciliation proving the data is right — and nothing else.

No indicators. No probabilities. No UI. Those come after G1, and they are worthless
before it. Every statistic this product will ever publish rests on this milestone being
correct, and a data error found in Phase 5 means every result computed since Phase 2 is
suspect.

---

## Why data before anything else

The temptation is to build the dashboard first because it is visible and satisfying.
Resist it. A beautiful chart displaying statistically questionable nonsense is still
nonsense, just with better typography.

There is also a practical reason: an adjustment bug found now costs a re-ingest. Found
after the backtest, it costs a re-ingest *plus* every downstream computation *plus* the
loss of confidence in results already reviewed.

---

## Prerequisite — done

Tiingo token is provisioned and stored in `/home/amruhar2/PROJECT/sahamz/.env`
(mode 600, gitignored, not tracked). **Verified working 2026-09-08.**

Nothing in Phase 0 needs it — `FOUND-008` provides a mock provider and all of Phase 0
runs offline. `DATA-001` is the first task that reads it.

### What the universe actually contains (measured 2026-09-08, not estimated)

| Ticker | Bars | First bar | Splits | Divs | Eligible analogues |
|---|---|---|---|---|---|
| INTC | 11,713 | 1980-03-17 | 8 | 128 | 11,183 |
| AAPL | 11,523 | 1980-12-12 | 5 | 90 | 10,993 |
| AMD | 10,952 | 1983-03-21 | 2 | 1 | 10,422 |
| MSFT | 10,199 | 1986-03-13 | 9 | 91 | 9,669 |
| WDC | 9,995 | 1987-01-02 | 2 | 36 | 9,465 |
| AMZN | 7,373 | 1997-05-15 | 4 | 0 | 6,843 |
| NVDA | 6,948 | 1999-01-22 | 6 | 55 | 6,418 |
| GOOGL | 5,547 | 2004-08-19 | 1 | 11 | 5,017 |
| AVGO | 4,297 | 2009-08-06 | 1 | 63 | 3,767 |
| TSLA | 4,072 | 2010-06-29 | 2 | 0 | 3,542 |
| META | 3,595 | 2012-05-18 | 0 | 10 | 3,065 |
| **PLTR** | **1,490** | **2020-09-30** | 0 | 0 | **960** |

**87,704 bars total, ~22 MB.** Trivial for Postgres — no partitioning, no archival tier.
History is deeper than Tiingo advertises: AAPL and INTC reach back to 1980, 46 years.

Two useful consequences:

- **AMZN and TSLA pay no dividends**, so for them `split_adj` and `total_adj` must be
  *identical*. That is a free, exact assertion for `DATA-004` — use it.
- **PLTR is the outlier** and will honestly produce weaker evidence. Expect it to hit
  the `Bukti terbatas` badge often. Let it.

---

## Order

```
FOUND-001 scaffold
   ├─ 002 docker+postgres ─ 003 migrations ─┐
   ├─ 004 config                            │
   ├─ 005 core purity guard                 │
   ├─ 006 design+language greps             │
   └─ 008 mock provider ────────────────────┤
                                            ▼
                                   007 CI (needs all)
                                            │
      DATA-001 tiingo ── 002 row validation ─┴─ 003 anomalies
                              │
                              ▼
                     004 ADJUSTMENT  ← OPUS. The critical path.
                              │
                    005 ingestion pipeline
                              │
              006 calendar ────┴──── 007 reconciliation
                              │
                     008 backfill 12 tickers → G1
```

Phase 0 tasks 002/004/005/006/008 are independent of each other and can be done in any
order. `DATA-004` is the one to slow down on.

---

## Definition of done for this milestone

- `docker compose up -d db` → migrate → ingest → 12 tickers of full history, all `OK`
- Re-running ingestion changes **zero** rows, proven by checksum
- All seven golden splits verified: `sa_close` continuous, `close` discontinuous
- Adjustment factor continuity holds to 1e-9 across every ticker's full history
- Yahoo reconciliation run; divergences either zero or individually explained in the log
- Zero unacknowledged blocking quality flags
- CI green with **no API key present** (mock provider)
- A deliberately planted design-system violation fails CI
- A deliberately planted bad OHLC row is quarantined, not stored

---

## Risks

| Risk | Why it matters | Mitigation |
|---|---|---|
| **Adjustment bug** | Silent. Poisons every downstream number. Charts still look fine. | `DATA-004` is Opus; five assertions; seven golden splits; the no-op-on-rerun test |
| **Yahoo endpoint changes** | It is undocumented and unstable | Reconciliation degrades to `SKIPPED`, never a false pass. It cannot block ingestion. |
| **PLTR has a thin analogue pool** | **Measured:** 1,490 bars from 2020-09-30 → only ~960 eligible candidates vs 5,000–11,000 for the rest | Not a blocker. PLTR will legitimately show smaller `n_eff` and wider intervals — that is the product working. **Do not lower the similarity threshold for PLTR to manufacture samples.** |
| **Golden split dates wrong in the docs** | Fixtures built on a wrong date prove nothing | **Resolved 2026-09-08** — all 8 fixtures verified against live Tiingo data, including AAPL's non-integer `7.000007` factor |
| **Over-eager quarantine** | Real 20%+ earnings moves are normal for NVDA and TSLA | Only >40% with `splitFactor=1` blocks; 20–40% flags for acknowledgement |

---

## Explicitly not in this milestone

Indicators · features · similarity · probability · backtest · API · any UI · deployment.
Do not start them. Do not scaffold them "while you're there". `TASKS.md` lists them and
they are all `BACKLOG` for a reason.

---

## Notes for the implementer

- Read `docs/DATA_INTEGRITY.md` and `docs/DATA_MODEL.md` in full before `DATA-001`.
  Skim the rest.
- `packages/core` stays pure. No `pg`, no `fetch`, no `Date.now()`. `FOUND-005` enforces it.
- Fixtures must be **real recorded provider responses**. Never hand-written numbers that
  look plausible — a fixture that lies is worse than no fixture.
- When a validation rule rejects a row, **quarantine it with the raw payload**. Do not
  repair it, do not skip it silently, do not log-and-continue.
- If the adjustment assertions fail on real data, **stop and escalate.** Do not loosen
  the tolerance to make them pass. The tolerance is 1e-9 because the arithmetic is exact;
  a failure means the derivation is wrong, not that the threshold is strict.

---

## Next milestone (do not start yet)

Phase 2 (indicators, `IND-001` **Opus** — Wilder's smoothing is the trap) and Phase 3
(similarity, three Opus tasks — point-in-time ranking and the `d + H < q` condition are
where look-ahead leakage gets in). Plan those after G1 passes.
