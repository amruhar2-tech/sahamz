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

## Prerequisite — user action

**Get a free Tiingo API token: https://www.tiingo.com/ → sign up → Account → API Token.**
Free tier, no credit card. Put it in `.env` as `TIINGO_API_TOKEN`.

Nothing in Phase 0 is blocked by this — `FOUND-008` provides a mock provider and all of
Phase 0 runs offline. `DATA-001` is the first task that needs the token.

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
| **Tiingo history shorter than expected for a ticker** | PLTR listed 2020, WDC is long — analogue pools will differ a lot in size | Record actual first bar per ticker at G1. A short history is a fact to display, not a problem to hide. |
| **Golden split dates wrong in the docs** | Fixtures built on a wrong date prove nothing | Verify each against the provider when building the fixture; commit what the data says, and treat disagreement as a finding |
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
