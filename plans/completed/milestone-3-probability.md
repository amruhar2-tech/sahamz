# Current Plan — Milestone 3: Probability

**Status** In flight · **Tasks** `PROB-001` … `PROB-004` · **Gate** none of its own; feeds **G3**
**Primary model** Sonnet, except `PROB-002` (**Opus**)

> Milestone 1 (Foundation + Data, `FOUND-*` / `DATA-*`, gate G1) is archived unmodified
> in [completed/milestone-1-foundation-and-data.md](completed/milestone-1-foundation-and-data.md).
> Milestone 2 (Indicators + Similarity, `IND-*` / `HIST-*`, gate G2) was planned and
> closed inside `TASKS.md` and never had a file here. Both gates passed 2026-09-09.

---

## Objective

Turn the analogue set into a **published probability** — a number with its horizon, its
effective sample size, its confidence interval, and the base rate it should be compared
against. Nothing more. No backtest, no API, no UI.

At the end of this milestone the product can say, in full:

> *64% to touch +5% within 30 trading days · 187 similar days · 41 independent episodes ·
> 95% CI 48,7–76,9% · base rate 51%, edge +13pp*

and can say nothing at all when the evidence does not support it.

---

## Why the interval is the milestone, not the probability

`PROB-001` already computes `p̂` on the whole surface. A point estimate on its own is
the easy half and the dishonest half: `64%` reads as knowledge regardless of whether it
came from 41 episodes or 3. Everything that makes it a *claim* rather than a number is
in the three tasks that follow it.

This is also why `PROB-002` is the only Opus task here. Wilson at small `n` is where a
naive implementation silently produces nonsense — and small `n` is not our edge case, it
is our normal regime (`METHODOLOGY.md §4`: expect `n` in the 40–250 range, and PLTR
returns `n_eff` of 4).

---

## Order

```
PROB-001 outcome frequency          ── DONE 2026-09-09
        │
        ▼
PROB-002 Wilson + direction score   ── DONE 2026-09-09  (OPUS)
        │
        ▼
PROB-003 evidence gates             ── DONE 2026-09-09
                                          │
IND-004 (done) ──── PROB-004 base rate + edge ──┘   ← last of the milestone
```

`PROB-004` depends on `IND-004`, not on `PROB-002`, so it can be done at any point. It is
placed last because `edge` is only meaningful next to a probability that already carries
its interval.

---

## What each task must not do

**`PROB-002`** — the interval is computed on `n_eff`, never on `n`. `METHODOLOGY.md §5.3`
prints both intervals for the same data, and **the wrong one is a committed test vector**
so that a regression toward it fails loudly instead of quietly narrowing every claim in
the product. Do not "fix" that vector when it looks redundant; it is the point.

**`PROB-003`** — below `n_eff = 10`, the probability and the score **do not reach the
payload**. Not `null`, not hidden with CSS, not greyed out. `METHODOLOGY.md §7` says
suppression is not a styling state, and a field that is merely hidden is a field the next
consumer will render.

**`PROB-004`** — the `base_rates` view is computed over all history and is therefore
fine for display and **a leak inside a backtest** (`DATA_MODEL.md §8`). `BACK-004` will
assert the backtest never reads it. Do not reach for it from anything that walks forward.

---

## Definition of done for this milestone

- Wilson matches a published reference table, and `n_eff = 0`, `p̂ = 0` and `p̂ = 1` are
  each tested rather than assumed to behave
- The `n = 187` interval from `METHODOLOGY.md §5.3` is committed as the **wrong** answer
  and a test asserts the product does not produce it
- Direction score reproduces the worked example exactly: `(0.64, 41) → 59`
- `n_eff = 0 → 50`, and the score is reversible: given a score and `n_eff`, recover `p_up`
- A payload with `n_eff < 10` has no probability key and no score key at all
- `base_rates` refreshes after `npm run compute`, and `edge = p̂ − base_rate` carries its
  own interval
- Everything runs against production, and the numbers are reported whatever they say

---

## Risks

| Risk | Why it matters | Mitigation |
|---|---|---|
| **Wilson computed on `n`** | Every interval in the product too narrow by ~√H. Output looks *better*, which is why it survives review. | `PROB-002` is Opus; the wrong answer is a committed vector; `n_eff` is the only sample size the cell exposes |
| **Suppression implemented as styling** | The number reaches the DOM, the API, and any future consumer | `PROB-003` asserts on the payload, not the render |
| **`edge` quietly dropped because it is unflattering** | The single most serious failure available to this project (`ADR-012`) | It has a column, an API field, a UI slot and `PERF-003`. Dropping it takes four deliberate deletions |
| **Small-`n` cells look impressive** | 4 horizons × 4 targets × 12 tickers = 192 cells; some will look excellent by chance (`METHODOLOGY.md §11.4`) | Calibration across all cells, not the best cell, is the scoreboard — and that is `BACK-*`, not this milestone |

---

## Explicitly not in this milestone

Walk-forward harness · leakage suite for the backtest · calibration · benchmarks · any
API endpoint · any UI · deployment. `TASKS.md` lists them and they are `BACKLOG`.

---

## Next milestone (do not start yet)

Phase 5, **the backtest** — `BACK-001` and `BACK-002` are both Opus and `AI_DEVELOPMENT.md
§3` calls `BACK-001` the highest-risk file in the repository. Gate **G3** follows it and
is the gate that matters most: it is where the project finds out whether the central
claim holds. If edge is ~0, that is a finding to publish, not a reason to tune.
