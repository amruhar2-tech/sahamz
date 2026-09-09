# Current Plan — Milestone 5: API + Dashboard · Gate **G4**

**Status** Ready to start · **Tasks** `PROD-002`, `API-001` … `API-007`, `UI-001` … `UI-007`
**Primary model** Sonnet, except `UI-001` (**Opus**)

> Milestone 4 (Backtest, `BACK-001…009`) closed 2026-09-10 and is archived in
> [completed/milestone-4-backtest.md](completed/milestone-4-backtest.md). `G3` passed with
> a pivot (`ADR-018`) and `PROD-001` revised the specification to match.

---

## Objective

Build the API and the dashboard **against the specification as revised**, so that what
ships is the product `G3` decided on and not the one `G3` refuted.

Everything this milestone serves already exists as a computed number. What is new is the
surface, and the surface is where a retired claim comes back to life if nobody is watching
for it.

---

## What changed under you, if you were here before `G3`

The product **reports base rates**. It does not report conditional analogues. The
similarity engine still runs, its number is still computed and still shown — as a
disclosed, measured negative, below the fold, never as the answer.

Read `PRD.md` **v2.0** and `API.md` **v2.0** before writing a line. Then `ADR-018`,
`ADR-019` and `ADR-020`. If a task's acceptance criterion seems to contradict something you
remember about this codebase, the memory is from v1.

**Do not re-open the `G3` decision, and do not look for a configuration that rescues the
conditional claim.** Two alternative explanations were pre-registered, tested out of sample
and published as negatives (`ADR-016` weights, `ADR-017` neighbourhood). A third search
chosen after seeing those results is the failure `G3` existed to catch
(`AI_DEVELOPMENT.md §6`).

---

## Order, and why it is this order

**`PROD-002` first, and it is not optional.** The base rate is now the published claim and
it has no `n_eff` and no interval — `clusterEpisodes` pointed at a contiguous eligible pool
returns `n_eff = 1` for every ticker, measured on production. Under `PRD.md §6` rule 3 that
suppresses the entire product. `API-003` and `API-004` have nothing to serve until it
lands. See `ADR-020`.

`API-001`, `API-002`, `API-005`, `API-007` and `UI-001` do not depend on it and may run in
parallel.

Then `API-003` → `API-004` → the `UI-*` chain. `API-006` and `PERF-003` come last because
`/performance` is where the finding is published, and it reads better once the stock page
exists to link from.

---

## The three regressions this milestone exists to avoid

**1. The conditional figure occupying the headline slot.** `PRD.md §6` rule 6 and
`API.md §4` are shaped to make this require an active mistake: `signal` and `conditional`
are separate objects with different shapes, and every probability object carries a required
`basis`. Do not merge them into one map keyed by a flag. Do not let a shared component
render both without knowing which it holds.

**2. Publishing the day count as `n_eff`.** For a base rate at `H = 30` that is an interval
about **5.5× too narrow** on the number that is now the entire product — the `n` versus
`n_eff` error this project has already caught twice, committed on the headline. `PROD-002`
writes the failing-direction test first.

**3. Quietly dropping the negative finding.** `ADR-012` gave edge a database column, an API
field, a UI slot and a task specifically so that dropping it takes four deliberate
deletions. `PROD-001` promoted `PERF-003`: `/performance` **opens** with the finding.
Burying it at the bottom of a calibration page fails the task.

---

## What must not be touched

- `episodeStatistics`, `clusterEpisodes`, `pointInTimeBaseRates` — `ADR-020` rejected
  changing them explicitly. `PROD-002` adds beside; it does not edit.
- `episodeInterval`'s signature. It takes no sample-size parameter so `n` has nowhere to
  get in, and the product builds an interval in exactly one place.
- Any parameter, threshold or weight. `features-v1`, `k = 250`, floor `0.80`, `model-v1`.
- The 423,657 stored predictions. `predictions` is append-only and superseding is a
  `model_version` bump (`METHODOLOGY.md §12`), never a delete.

---

## Gate **G4**

`DESIGN_SYSTEM.md §10`, answered honestly. Plus one question this milestone adds:

> **Can a reader tell, in five seconds, which number is the claim?** If the base rate and
> the conditional figure read as two competing percentages, the pivot did not survive
> into the product and the UI is wrong regardless of how it scores on anything else.
