# Current Plan — Milestone 4: Backtest · Gate **G3**

**Status** Ready to start · **Tasks** `BACK-001` … `BACK-008` · **Gate** **G3**
**Primary model** Sonnet, except `BACK-001`, `BACK-002` and `BACK-007` (**Opus**)

> Milestone 3 (Probability, `PROB-001…004`) closed 2026-09-09 and is archived in
> [completed/milestone-3-probability.md](completed/milestone-3-probability.md).

---

## Objective

Find out whether the central claim is true, and report the answer whatever it is.

Everything before this milestone built a machine that produces probabilities. Nothing so
far has tested whether those probabilities are *better than knowing nothing*. That is
what Phase 5 measures, and `G3` is where the project learns the answer.

---

## Why this is the milestone that matters

`AI_DEVELOPMENT.md §6`: **"G3 is the one that matters most. It is where the project finds
out whether the central claim holds."** `METHODOLOGY.md §10` names the number that could
kill the product, and `ADR-012` makes it undroppable.

There is already a reading, and it is not flattering. `PROB-004` measured edge on the
**display-time** base rate over 1,962 published production cells: **mean −0.94pp, 55.9%
negative, and 89.7% of intervals straddling zero.** That is not the verdict — the
display base rate spans all history and is not the point-in-time one a backtest must use
(`BACK-004`) — but nobody should arrive at `G3` expecting a pleasant surprise. See
`PROB-004`'s entry in `TASKS.md` for the full table and the three reasons not to
over-read it.

**If the honest answer is "no edge", the deliverable is that finding, published on
`/performance`.** Tuning parameters until the backtest looks good, on data already seen,
is how this class of product becomes a lie with good typography. `G3` exists to catch
exactly that.

---

## Order

```
BACK-001 walk-forward harness    ← OPUS. The highest-risk file in the repository.
    ├─ BACK-002 leakage suite    ← OPUS. Written wrong, it passes and proves nothing.
    ├─ BACK-003 outcome evaluation
    └─ BACK-004 point-in-time base rate
                    │
            BACK-005 metrics
                    ├─ BACK-006 benchmarks
                    ├─ BACK-007 weight validation   ← OPUS
                    └─ BACK-008 stability  →  G3
```

`BACK-002` is not "tests for BACK-001" to be written afterwards if there is time. It is
the task that decides whether anything in Phase 5 can be believed.

---

## What each task must not do

**`BACK-001`** — the live path and the backtest call **the same core functions**, not
equivalent ones. Every leak-critical predicate already lives in `packages/core`
(`findAnalogues` re-asserts conditions 2 and 4 on everything handed to it) precisely so
this is a reuse, not a reimplementation. A second copy of the candidate filter written
for the backtest is the leak.

**`BACK-002`** — a leakage test that has never been seen to fail is decoration. `HIST-006`
set the standard: introduce the leak into the **shipped source**, watch the suite go red,
restore. Four mutations are recorded under `G2` in `TASKS.md`; match that bar or beat it.

**`BACK-004`** — `base_rates` spans all history and must never be read during a run.
`test/base-rates.test.ts` already pins that the view has exactly one reader
(`packages/jobs/src/analogues.ts`); extend it rather than writing a second guard.

**`BACK-007`** — `features-v2` ships **only if it wins out-of-sample**. A negative result
is written into `DECISIONS.md` and kept. `features-v1` is never edited (`ADR-008`).

---

## Definition of done for this milestone

- A backtest run over all 12 tickers, stepping 5 bars from bar 1000, stored with
  `model_version`, `feature_version` and `dataset_version`
- All four leakage tests pass, and each has been **shown to fail** against a planted leak
- Calibration curve, Brier and ECE computed; each metric checked against a hand-computed
  small example
- Five benchmarks on identical prediction dates, with the **base rate** as the stated bar
- `mean_edge` with its interval, per ticker and per era, **published whatever it says**
- Re-running the same dataset and model version is byte-identical

---

## Risks

| Risk | Why it matters | Mitigation |
|---|---|---|
| **A leak makes results look good** | Unexpectedly good numbers are evidence of a bug far more often than of a discovery (`AI_DEVELOPMENT.md §3`) | `BACK-002`, and "results look great" is an escalation trigger, not a celebration |
| **A near-zero edge invites tuning** | It is the exact failure `G3` exists to catch | The result is published; parameter changes need an ADR and out-of-sample validation |
| **`n` vs `n_eff` confusion, again** | It has already been caught twice — `PROB-002` structurally, `PROB-003` only after a mutation revealed the tests could not see it | **A fixture where `n === n_eff` cannot test anything that distinguishes them.** Write clustered fixtures |
| **`base_rates` read during a run** | Silent look-ahead leak; inflates edge | `BACK-004` plus the existing single-reader guard |

---

## Explicitly not in this milestone

Any API endpoint · any UI · deployment. `TASKS.md` lists them and they are `BACKLOG`.

---

## Next milestone (do not start yet)

Phase 6, API + Dashboard. Two documentation corrections are outstanding and both belong
to the planner before that phase starts — see the flagged findings under `PROB-003` and
`PROB-004` in `TASKS.md`: `API.md` line 82's `directionScore: null`, and
`DATA_MODEL.md §8`'s DDL now being four columns behind the schema.
