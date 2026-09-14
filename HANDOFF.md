# Handoff — starting a fresh chat window

**The documents are the handoff mechanism.** That is why `TASKS.md` and `docs/` exist and
why status lives in exactly one place. Nothing important is held only in a conversation.

## When to start a new window

**At a phase gate.** G1 · G2 · G3 · G4 in `TASKS.md`. A gate is where a milestone is
verified and written down, so nothing is lost by starting fresh right after one.

Also switch if you notice replies getting vaguer about earlier decisions, or repeating
work already done — that is context being summarised away.

**Do not switch mid-task.** Finish the task in flight, let it be committed and the status
updated, then switch.

## The prompt to paste into the new window

```
Lanjutkan project Sahamz di /home/amruhar2/PROJECT/sahamz.

Baca dulu, berurutan:
  1. HANDOFF.md         — cara masuk, dan hal yang tidak obvious
  2. README.md          — peta dokumen dan keputusan terkunci
  3. TASKS.md           — status semua task (satu-satunya sumber status)
  4. plans/current-plan.md
  5. docs/DECISIONS.md  — ADR, jangan buka ulang tanpa alasan baru
                          (ADR-018/019/020 = keputusan G3 dan revisi spesifikasi,
                           ADR-022 = interval mean edge, batas bawah; keputusannya sudah diambil,
                           ADR-023 = ⌊N/H⌋ base rate tetap berlaku, margin tertipis di ekor bawah)

Lalu baca dokumen yang relevan untuk task berikutnya saja
(docs/AI_DEVELOPMENT.md §2 menentukan konteks apa per jenis task).

Buka tunnel:
  ssh -o ServerAliveInterval=30 -o ServerAliveCountMax=6 -o ExitOnForwardFailure=yes \
      -f -N -L 5433:127.0.0.1:5433 vps5
Verifikasi state: npm run check:all   (1238 tests harus lulus)

Kerjakan task BACKLOG berikutnya di TASKS.md, ikuti docs/AI_DEVELOPMENT.md §4.
Jangan mulai task lain sebelum yang sekarang DONE dan ter-commit.
```

The block above is generic. The per-phase version — which phase, which task, and what
already exists so it is not rebuilt — is under **Current position** at the bottom of this
file. Paste both.

## What the new window needs to know that is not obvious

- **Tunnel required.** The database lives on vps5, bound to `127.0.0.1:5433` there.
  Without `ssh -f -N -L 5433:127.0.0.1:5433 vps5`, every DB command fails.
- **`DATABASE_URL` is in `.env.vps5`, not `.env`.** `.env` holds only the provider keys. Run
  jobs and `psql` after `set -a && . ./.env.vps5 && set +a`. Without it a job exits with
  *"DATABASE_URL is not set"* and `psql` silently tries the local socket instead. Both
  files are gitignored.
- **`npm run rederive`** reapplies a changed derivation to stored raw bars with **no
  provider call**. Use it instead of re-ingesting; Tiingo's free tier is 50 requests/hour
  and the limiter is per-process (`DATA-009`).
- **Compose needs `--env-file`**: `docker compose --env-file .env -f docker/compose.prod.yml …`
  Without it you get "POSTGRES_PASSWORD is missing a value".
- **vps5 is shared.** `amruhar.space` and the `9router` container are unrelated and must
  keep working. Never edit `sites-available/portfolio-globe`, never `docker system prune`,
  never `compose down -v`.
- **Six known bad Tiingo bars** are flagged and awaiting `DATA-010`. Assertion 7 in
  `packages/db/assertions.sql` listing them is the expected state, not a regression.
- **`@sahamz/core` resolves to `dist/`, not `src/`** — so a CLI job could run against
  code that is not the code in the repository. Vitest imports core by relative path and
  cannot see it, so the tests stay green while the job uses the old build. **`FOUND-009`
  now blocks this**: every job checks its build first and exits 1 naming the stale
  package. If you see *"refusing to run"*, the fix is `npm run typecheck`. Do not add an
  escape hatch — the guard exists because this silently wrote a wrong result once.
- ⚠ **`FOUND-009` protects jobs, not ad-hoc scripts.** A one-off `npx tsx some-script.mts`
  that imports `@sahamz/core` never calls `assertFreshBuild`, so it silently runs the last
  build. This cost `BACK-002` a wrong answer: a leak planted in `src` produced **zero**
  mismatches on production, because the script was measuring `dist`. After
  `npm run typecheck` the same run produced 126. **Rebuild before any verification script,
  or the evidence is about code that is not the code under test.**

## Current position

Gate **G1 passed** 2026-09-09. Phase 0 and Phase 1 complete: 87,704 real bars for 12 US
tickers (1980–2026) in Postgres on vps5, all adjustment assertions passing, reconciled
against Yahoo at 0.00% divergence on the recent 500-day census.

**Phase 3 complete** 2026-09-09 — `HIST-001` … `HIST-007` all `DONE`, and **G2 passed**.
Production holds 87,704 indicator rows, 349,484 outcome rows and **84,691 feature rows**
at `features-v1`.

The G2 evidence is written out under the gate in `TASKS.md`. Short version: four leaks
introduced into the shipped source each turn the suite red (10, 14, 7 and 2 failures),
the full pipeline rebuilt from raw bars and truncated at the query date is bit-identical
for 24 dates across all 12 tickers, and mean `n / n_eff` is 15.0x — so `n_eff` is doing
real work, not decorating.

`ADR-015` was written during Phase 3 and changed `METHODOLOGY.md §8`: the levels merge
threshold is now **proportional** to price. Found only by running the engine on real
data — the absolute form produced a WDC "level" spanning 107% of its own price.

**`PROB-001` and `PROB-002` closed 2026-09-09.** The surface is 4 horizons × 9 cells,
episode-weighted, each cell carrying a 95% Wilson interval **on `n_eff`**, plus the
direction score. Measured over 1,728 production cells: every interval contains its own
`p̂`, and every one is wider than the same cell computed on `n` — mean 3.2×, max 52×.

**Phase 4 complete** 2026-09-09 — `PROB-001` … `PROB-004` all `DONE`. The engine now
produces a full claim: probability, 95% Wilson interval on `n_eff`, direction score,
evidence gate, base rate and edge. 70 of 288 production payloads suppress entirely.

⚠ **The edge number already has a reading, and it is not flattering.** Over 1,962
published production cells: **mean −0.94pp, 55.9% negative, 89.7% of intervals straddling
zero.** That is the *display* base rate, not the point-in-time one a backtest must use,
so it is not the verdict — but do not walk into `G3` expecting good news. Full table and
caveats under `PROB-004` in `TASKS.md`.

**`BACK-001` closed 2026-09-09.** The walk-forward harness exists and has been run over
the whole universe: 12 tickers, **15,148 prediction dates, 60,592 searches**, twice, with
an identical digest. The live path and the harness were compared on 240 identical
production queries and produced **byte-identical** results. Nothing was written — see the
next paragraph.

**`BACK-002` closed 2026-09-09.** `packages/core/src/backtest.leakage.test.ts` asks
`METHODOLOGY.md §9`'s four questions of the chain the harness actually stores, at the real
protocol constants. **Five leaks were planted in the shipped source and each turned the
suite red** (20, 5, 23, 2 and 4 failures); on production, 144 truncation comparisons
rebuilt from raw bars came back identical, 22,052 stored analogue dates were checked
against `outcomes.end_date` with none still open, and the same 144 comparisons with a leak
planted produced **126 mismatches** — so the check is sensitive, not tautological. Two
findings under `BACK-002` in `TASKS.md` are worth reading before touching this code.

**`BACK-004` closed 2026-09-09.** The backtest's base rate is now the candidate pool at
`t`, unconditioned — not the all-history view. Both the numerator and the denominator of
edge go through one extracted `eligibleCandidates`, so they cannot be drawn from different
populations; a `BaseRateSource` is handed no database connection, so it cannot read the
view; and every statement a run issues goes through `guarded()`, which refuses SQL naming
it. Proved by planting one and watching a real run abort.

⚠ **The edge, on a point-in-time base rate, over 423,657 published cells: mean −0.29pp,
52.1% negative.** `PROB-004`'s display-base-rate reading was −0.94pp / 55.9%. Same
direction, closer to zero. **This reads as no edge.** It is a sanity figure — `BACK-005`
and `BACK-008` own the per-horizon, per-ticker, per-era version with intervals, and that
is what `G3` judges. Do not tune anything on the strength of it, and do not expect it to
improve.

⚠ **Using the view would not merely have been impure — it would have swamped the result.**
The two base rates differ by a mean of **3.34pp** (max 29.93pp) at the same prediction
dates, and the view reads higher in only 54.8% of cases, so it is noise rather than a
correctable bias. That is roughly **eleven times** the −0.29pp being measured.

✅ **The backtest is stored.** `backtest_runs` id 2, `COMPLETED`, **423,657 predictions**
over 12 tickers and 7,295 prediction dates, 522 MB, `model-v1` / `features-v1` /
`rederive-2026-09-08`, base rate `point-in-time/eligible-pool`. Every integrity check
clean, and `METHODOLOGY.md §9`'s test 3 was run **as SQL over the stored rows** for the
first time: 0 predictions contain an analogue whose outcome window had not closed.

**`npm run evaluate` is idempotent and `npm run backtest -- --store` is not.** Evaluation
selects predictions with no outcome row yet, so re-running is a no-op (verified: it
reported `evaluated 0 · already evaluated 421659`). It is also the job to re-run after
each `npm run compute`, which is what closes the 1,998 open horizons.

**Do not re-run `backtest --store` at `model-v1` / `features-v1`.** `predictions` is append-only —
the app role has no `UPDATE` and no `DELETE` — and the unique key excludes the run id, so
a second run fails on its first insert. Superseding is a `model_version` bump
(`METHODOLOGY.md §12`), never a delete. `npm run backtest -- --rehearse` is the safe way
to exercise the write path: real inserts, every transaction rolled back.

✅ **`BACK-003` closed 2026-09-09 — the run is scored.** **421,659 `prediction_outcomes`
rows**, 37 MB. **1,998 predictions were declined because their horizon has not closed**,
and the count scales with the horizon (117 / 288 / 558 / 1,035 at H=7/14/30/60), each
window opening about `H` bars before the last bar — so the rule is real, not vacuous.
The mapping from `(metric, target)` to a stored flag was re-derived independently in SQL:
0 mismatches, and 0 realised `end_above` without its `touch` at the same target.

⚠ **`correct` is 68.8% and it means almost nothing** — only 35.8% of targets were reached,
so always answering "no" scores about 64%. `METHODOLOGY.md §10` scores **calibration**,
which is `BACK-005`'s Brier, ECE and calibration curve.

✅ **`BACK-005` closed 2026-09-09 — the calibration curve exists.** 37 `backtest_metrics`
rows for run 2. **Brier 0.1987, ECE 0.0295** overall.

⚠ **Three findings that `G3` turns on, and none of them is a reason to tune anything:**

1. **Monotone overconfidence.** The model is honest where it says "unlikely" (+1.6pp at
   the 0–10% band) and increasingly overstates as it grows confident (**−12.3pp at
   90–100%**, where it says 93% and is right 81%). **The product's most confident claims
   are its least trustworthy ones** — a `UI-*` and `PERF-*` requirement, not a footnote.
2. **Calibration degrades monotonically with the horizon**: mean ECE 0.0456 / 0.0629 /
   0.0837 / **0.1069** at H=7/14/30/60. H=30 is the horizon the direction score is
   defined on.
3. **Pooling flatters.** The pooled ECE of 0.0295 is better than **34 of the 36 cells**
   (median 0.0769). `formatMetrics` prints the per-cell distribution beside it so the
   pooled figure cannot be quoted alone.

⚠ **The realised frequencies are strictly increasing across the curve, and that is NOT
evidence of skill.** The curve pools 36 cells with very different base rates; a model
predicting each cell's base rate and nothing else would produce the same monotone shape.
What tests the conditioning is edge, and edge is **−0.30pp**.

⚠ **`edge_ci_low`/`edge_ci_high` are `NULL` on purpose — an escalation for the planner.**
An interval around the mean edge needs the unit of independence for overlapping backtest
windows, and treating 423,657 rows as independent would be the `n` vs `n_eff` error one
level up. Nothing was invented to fill the column. `BACK-008` needs the same answer.

🔴 **`BACK-006` closed 2026-09-09 — THE ACID TEST HAS ANSWERED, AND THE ANSWER IS NO.**

| | Brier (lower is better) |
|---|---|
| model | **0.1987** |
| **base rate ← THE BAR** | **0.1890** |
| random, seeded | 0.3329 |

**Skill against the base rate: −5.09%. 34 of 36 cells are negative.** The two positives
are marginal and at the shortest horizon, which is what chance produces across 36 cells
(`§11.4`). `METHODOLOGY.md §10`: *"Beating a coin flip is not an achievement; beating the
base rate is the bar."* The model clears the coin flip and fails the bar.

Three independent measurements now say the same thing: mean edge **−0.30pp**, monotone
overconfidence, and negative skill. §10 named this outcome in advance — *"if `edge ≈ 0`
across the backtest, the similarity engine is adding nothing and the product's central
claim is empty."*

⚠ **This is a finding to publish, not a parameter to tune.** `AI_DEVELOPMENT.md §6` and
`plans/current-plan.md` are explicit, and `G3` exists to catch exactly the reflex to go
looking for a better setting. **Nothing in Phase 5 has changed a parameter, a threshold or
a weight.** `BACK-007` is the only place a weight change may even be considered, and only
out-of-sample, producing `features-v2` **only if it wins**. The `G3` decision is the
planner's.

**`BACK-007` closed 2026-09-10 — `features-v1` stands, no `features-v2`.** `ADR-016`
records the negative result, as `ADR-008` requires. Sixteen pre-registered weight vectors,
fit on predictions before 2017-01-01 and judged after, scored on the 154,962 test cells
*every* candidate published.

**Two of the three conditions passed and it still refused.** `drop-fPos52w` won the fit
period and beat equal weights out of sample on both Brier and ECE — but by **5.36e-4**,
inside the **1.71e-3** spread of the field, with nine of fifteen alternatives also
"beating" v1. **Without that third condition the task would have shipped `features-v2` on
noise.** And it would not have mattered: the gap to the base rate on the same period is
**8.66e-3**, so the best reweighting recovers 6% of it. Reweighting is not the lever.

⚠ **Do not add candidates to `WEIGHT_CANDIDATES` now that the results are known.** The set
is pre-registered in `packages/core/src/weights.ts` precisely so the best-of-sixteen is a
maximum over sixteen comparisons and not over an unbounded number. Extending it after the
fact invalidates the decision rule that used it.

🔴 **`BACK-008` closed 2026-09-10. PHASE 5 IS COMPLETE — `BACK-001` … `BACK-008` all
`DONE`, and the result is uniform.**

| | partitions with positive skill vs base rate |
|---|---|
| by ticker | **0 of 12** |
| by 3-year era | **0 of 15** |

Across 43 years containing the dot-com crash, the GFC and the 2020 bull market, there is
**no era and no ticker where the engine beats its own base rate**. §10 asks for this
breakdown to catch a model that "works only in 2020–2021"; this one works nowhere, which
is much harder to explain away than a mixed result.

⚠ **Mean edge and skill disagree in sign on 9 of 15 eras, and skill is the honest one.**
Mean edge is a first-moment statistic; Brier skill is second-moment. The model deviates
from the base rate in both directions, averaging to nearly nothing, while the deviations
carry no information about the outcome. **So §10's "edge ≈ 0 means the engine is adding
nothing" understates it** — the engine moves away from the base rate without information.
`/performance` should report skill beside edge.

🔴 **`BACK-009` closed 2026-09-10 — the last alternative explanation is gone.** It tested
whether the null result was an artefact of a loose neighbourhood (72.1% of predictions take
the maximum 250 analogues, mean similarity 0.828). It is not: **skill stays between −4.42%
and −5.28% across a fivefold range of tightness, and tightening makes calibration worse**
(ECE 0.0177 → 0.0294 as `k` falls, because fewer analogues means fewer episodes). `ADR-017`.

⚠ **The paired comparison changed the sign of the conclusion.** `k = 50` looks 1.8% better
than the shipped configuration read down the column — and is 26.66e-4 **worse** on the same
dates, because it publishes an easier 73.6% subset. Both pre-registered guards fired and
either alone would have given the wrong answer. **Read `ADR-017` before touching `k` or the
similarity floor.**

**So `G3` may now state the strong form**: not "this configuration adds nothing" but
"conditioning as this product defines it adds nothing" — across 16 weightings, 5
neighbourhood configurations, 12 tickers, 15 eras and 421,659 predictions. The finding is
no longer vulnerable to *"you just didn't tune it right."*

## ✅ **G3 PASSED 2026-09-10 — WITH A PIVOT (`ADR-018`)**

**The product reports BASE RATES, not conditional analogues.** `PRD.md`'s founding
question — *"Ketika pasar pernah terlihat seperti ini…"* — is retired as the headline,
because Phase 5 measured it and it is empty. What ships is the unconditional outcome
frequency with its `n_eff` and its interval, plus the negative finding published as a
named feature of `/performance`.

**This is decided. Do not re-litigate it, and do not go looking for a setting that
rescues the old claim.** Two alternative explanations were pre-registered, tested out of
sample and published as negatives (`ADR-016` weights, `ADR-017` neighbourhood). A third
search chosen after seeing those results is the failure `G3` existed to catch.

**Most of the repository is unaffected.** The three-series adjustment, Yahoo
reconciliation, point-in-time ranking, episode clustering and `n_eff`, the Wilson
interval, the evidence gate, three leakage suites and the walk-forward harness all stand —
they are what makes a base rate trustworthy rather than a number scraped off a chart. The
similarity engine is retained and still computed; it is demoted from the claim to a
disclosed, measured negative.

## ✅ **`PROD-001` CLOSED 2026-09-10 — the specification is revised**

`PRD.md` is at **v2.0**, `API.md` at **v2.0**. `METHODOLOGY.md`, `DATA_MODEL.md`,
`DESIGN_SYSTEM.md`, `README.md` and `TASKS.md` all agree with them. **No code changed;
`npm run check:all` is green at 729 tests before and after.** Three new decisions:

**`ADR-019` — the direction score is RETIRED, not rebuilt.** It was built on the
conditional `p_up`, so it inherited the refuted claim. Rebuilding it on the base rate was
*measured* before being rejected: all twelve tickers score 51–63, ten of them in one band;
the value is an average over thousands of days so it barely moves while looking like a
daily signal; the shrinkage term goes inert; and the band cut-points would become the
invented weights `ADR-008` forbids. **The headline is now the base-rate sentence itself,
through `<Probability>`.** `directionScore()` stays in `evidence.ts`, still tested, still
unpublishable — the stored backtest column has to stay readable. There is no
`<DirectionScore>` component and `UI-001` builds three, not four.

🔴 **`ADR-020` — THE BASE RATE HAD NO PUBLISHABLE INTERVAL, AND THIS BLOCKS `API-003` AND
`API-004`.** This is the substantive finding of `PROD-001` and nothing before it had named
it. `ADR-018`'s own worked claim says *"41 independent episodes, 95% CI"* — **no code path
could produce those numbers for a base rate.** `pointInTimeBaseRates` returns a
day-weighted point estimate with no `n_eff` and no interval, deliberately, because it only
ever entered the product as a constant subtracted from `p̂`. And the interval machinery
cannot be pointed at it: `clusterEpisodes` opens a new episode when the gap between
selected days *exceeds* `H`, and the eligible pool is every consecutive trading bar, so the
gap is always 1. **Measured on production at H=30: `n_eff = 1` for all twelve tickers.**
Under `PRD.md §6` rule 3 that suppresses the entire product.

**Settled: `n_eff = ⌊N/H⌋` disjoint outcome windows** — `clusterEpisodes`' own boundary
rule applied to the length of a run instead of the gaps between runs. Across the 48
production surfaces: **15 (PLTR H=60) to 1,601 (INTC H=7)**, so the `n_eff ≥ 10` gate
stays live. Implementation is **`PROD-002`**.

⚠ **`PROD-002` must not change the point estimate and must not touch `episodeStatistics`.**
The day-weighted number is what 423,657 stored `predictions.base_rate` values hold and what
the whole `G3` evidence rests on. Only an interval is added beside it. And
`episodeInterval` still takes no sample-size parameter — the base rate arrives as a
statistics-shaped value carrying its own `nEff`, so `n` still has nowhere to get in.

✅ **`BACK-004`'s two base rates are now one.** Display publishes `pointInTimeBaseRates` at
today's date; the all-history `base_rates` view is retired from the display path and kept
as a diagnostic. Only the point-in-time number has ever been measured, and the two differ
by **7.35pp on PLTR** at H=30 because a third of that ticker's outcome rows precede the
bar-500 floor. **Inside the backtest the view is still a leak and still forbidden three
ways.**

⚠ **`BACK-005`'s edge interval is the SAME escalation and is deferred to `BACK-010`.** Same
unit — the disjoint `H`-bar window within a ticker — but a mean over 423,657 overlapping
predictions needs a block or clustered resample, not a Wilson interval. **`edge_ci_low` /
`edge_ci_high` stay `NULL` and `/performance` prints no number in their place.** Not on
Phase 6's critical path; only `API-006` consumes it.

✅ **The three outstanding documentation corrections are done**: `API.md` line 82 (resolved
by deleting the field), `DATA_MODEL.md §8`'s DDL (now all ten columns, verified against
production) and its `'2015-2018'` era example, and `baseline_always_up` (documented as
misnamed, exposed as `alwaysReached`, column left alone).

## ✅ **`PROD-002` CLOSED 2026-09-10 — the base rate is publishable, and Phase 6 is open**

`publishableBaseRates` (`packages/core/src/baserate.ts`) is the published claim: point
estimates delegated to `pointInTimeBaseRates`, `n_eff = ⌊N/H⌋`, a Wilson interval per cell,
and a `unit` on every figure. **748 tests pass**, up from 729.

✅ **The point estimate is unchanged, checked against the stored evidence** — 1,080 cells
against `predictions.base_rate` from run 2: **0 mismatches, max absolute difference exactly
0**. It delegates rather than recomputes, so it cannot drift.

✅ **The `n_eff = 1` pathology is universal**: 120 of 120 production pools. Pinned by a test
at all four horizons.

✅ **The correction is exactly `√H`** — measured 2.641 / 3.727 / 5.442 / 7.732 against
2.646 / 3.742 / 5.477 / 7.746 at H=7/14/30/60, within 0.6%. **Both plausible regressions
were planted (`nEff = n`, `nEff = 1`) and each turned the suite red with 7 failures.**

🔴 **PLTR is publishable for the first time, which is what the pivot bought.** Its
conditional figure is suppressed at all four horizons (`n_eff` 9, 9, 5, 4); its base rate
publishes at all four (140 / 69 / 32 / 15 windows). Across all 48 production surfaces:
0 `INSUFFICIENT`, 1 `LIMITED`, 47 `STRONG`.

⚠ **`npm run analogues` output changed shape on purpose.** The base rate prints FIRST as
the published claim; the conditional block prints below it, labelled as the disclosed
negative with its measured skill; the direction score still prints, labelled
`RETIRED (ADR-019), shown for audit only`.

⚠ **`episodeInterval`'s parameter is now `IntervalBasis` (`{ pHat, nEff }`)**, so both
statistics shapes satisfy it. It still has no sample-size parameter and the `n` versus
`n_eff` decision is still made in exactly one place. `ADR-020` said "no second interval
call site", which is not implementable once a second quantity is published; the ADR was
corrected to say what it meant. `publishableBaseRates` takes the pool and the horizon, never
a count.

⚠ **`base_rates` now has ZERO readers on any path reaching a user.** `analogues.ts` computes
the base rate from the pool it already loaded, through the same `eligibleCandidates` the
search uses — one array, not two filters that agree today. The view is created, granted and
refreshed only, and `test/base-rates.test.ts` asserts exactly that. **Inside the backtest it
is still a leak and still forbidden three ways.**

## ✅ **`API-001` CLOSED 2026-09-10 — the API process exists and serves `/api/health`**

`packages/api` is Fastify 5, `npm run api`, one route. **785 tests pass**, up from 748.
`buildServer` takes injected probes and never opens a connection, reads a clock or touches
`process.env` — `main.ts` is the only place the real world is wired in, which is what makes
a database outage and a stale dataset ordinary tests instead of staged conditions.

⚠ **The provider check MUST NOT call the provider.** Tiingo's free tier is 50 requests/hour
and that budget is ingestion's. A polled health endpoint making one live call per check
would drain the hour in minutes — the endpoint whose job is reporting outages would be
causing one. It reports configuration only, and a missing token is `warn`, never `fail`.

⚠ **`/api/health` carries no envelope on purpose.** `meta.datasetVersion` and `dataAsOf`
come from the database; the one endpoint that must answer while the database is down cannot
carry an envelope that can only be filled while it is up. `API-002` owns the envelope for
every other route.

⚠ **Staleness is a weekday count and it is an UPPER BOUND, not an exact one.** There is no
forward calendar — `calendar.ts` derives trading days from observed data. The span is
strictly between the newest bar and today: counting today was a real bug that put every
holiday exactly ON the threshold. **A holiday still in the span makes the check fire one
close early**, and that cannot be fixed from our own data — the derived calendar identifies
a holiday by nobody having traded, and the days in question are the days we have no bars
for. The guarantee is: **never late, possibly one close early during a holiday week.**

⚠ **For `DEPLOY-006`: read `checks`, not the status code alone.** `database` and
`dataFreshness` both produce 503, and a data pipeline that is behind is not a reason to
roll back an API deploy.

🔴 **PRODUCTION IS THREE WEEKDAYS BEHIND.** `max(date)` in `price_bars` is **2026-09-04**;
today is 2026-09-10 and Mon 7 Sep was Labor Day, so two closes have been missed. No
`npm run ingest` has run since. Nothing stored is wrong — every analysis is correct as of
its own date — but `/api/health` answers 503 and the dashboard will show a stale banner
until an ingestion runs.

## ✅ **`API-002` CLOSED 2026-09-10 — envelope, errors and the LRU**

**816 tests pass**, up from 785. No new dependency; the LRU is ~40 lines over `Map`.

✅ **`meta` is not the handler's job.** A handler registered through `dataRoute` returns
`data` and is handed no `reply` — it cannot send anything. The envelope, `meta`, the cache
key, the `ETag`, the `Cache-Control` and the 304 belong to the helper. **A route that omits
`meta` is not expressible.** Register data routes ONLY through `dataRoute`.

✅ **A cache key cannot be built without the versions.** `CacheKey` is branded and
`cacheKey()` is its only constructor, so a hand-written string does not compile. The
versions come from the same `meta` the response carries. Both regressions were planted and
caught: dropping the dataset version (3 failures), dropping `meta` (7 failures).

⚠ **`ApiError` REFUSES `INSUFFICIENT_EVIDENCE`.** `API.md §1`: it is HTTP 200, returned in
`data.evidence`, never a 4xx. It is the product working, not failing.

⚠ **An unexpected throw becomes `DATA_UNAVAILABLE` with no message.** Query exceptions
carry table names and SQL and this API is unauthenticated. The original is logged.

⚠ **`status = 'COMPLETED'` in the meta query is load-bearing.** `ingestion_runs` holds
abandoned `RUNNING` rows on production (ids 9, 10), so `max(id)` would name a dataset
version for a run that never finished and key the whole cache by it.

⚠ **`FEATURE_VERSION` moved to `packages/core`** (beside `FEATURE_KEYS`, which is what it
versions). Importing it from `jobs` pulled providers, `pg` and the CLI into a 180 MB API
process. `jobs` re-exports it, so nothing else changed.

## ✅ **`API-003` CLOSED 2026-09-10 — `/api/stocks` serves the dashboard**

**835 tests pass**, up from 816. Verified on production: twelve rows in one request, NVDA
78.3% n_eff 213 CI 72.3–83.3, PLTR 88.6% n_eff 32 — matching the SQL computed independently.

✅ **The retired claim has no slot.** No `directionScore`, `headline`, conditional figure,
edge or similarity — asserted against the serialised payload, and the schema is
`additionalProperties: false` throughout so they have nowhere to land.

✅ **The base rate is `publishableBaseRates`, never aggregated in SQL.** A test pins that
the endpoint's number is identical to the core function's.

⚠ **A real bug was caught by a test:** the SQL returns the nine flags FLAT, the core needs
them nested under `outcome`. It would have thrown on the first request. `outcome: row`
works because the columns are aliased to the keys `core` uses — `rowToCandidate`'s trick.

⚠ **`SELECT_OUTCOME_FLAGS` moved to `packages/db`** so the API can use the same nine
aliases without depending on the ingestion stack. Re-spelling them is the exact failure
`columns.ts` warns about. `jobs/candidates.ts` re-exports; nothing else changed.

🔴 **THERE IS NO QUOTE FEED, and `PRD.md §2` promises one.** `/api/stocks` serves the last
close labelled `source: "eod_close"`, `marketState: "CLOSED"`, **no `delayMinutes`** —
inventing one would break `PRD.md` rule 1. **`PROD-003` must decide: build the feed, or
amend `PRD.md §2` and `API.md §2` to promise the last close.** Tiingo's free tier is 50
req/hour and that budget is ingestion's, which the decision has to start from.

⚠ **Cold `/api/stocks` is 3.0 s; warm is 1.7 ms.** The split: 1,715 ms to fetch 81,356
rows, 41 ms grouping, **22 ms for the twelve base rates**. The computation is free; moving
the rows is not. Server-side SQL alone is 288 ms, so ~1.4 s is transfer over the **SSH
tunnel** — not the production topology, where API and Postgres share a host, so the figure
overstates it. `PERF-002` asks for "< 2 s on cached data" and passes. `PERF-004` tracks the
cold path, and **requires measuring on the real topology first**.

## ✅ **`API-004` CLOSED 2026-09-10 — the detail page**

**857 tests pass**, up from 835. Verified on production: NVDA base rate 78.3% (n 6,418,
n_eff 213), conditional 68.7% over 28 episodes, edge −9.6pp, `measuredSkill −4.23%`,
`verdict: "no_skill"`. Cold 1.26 s, warm 10 ms.

✅ **THERE IS NOW ONE LIVE PATH.** `searchAnalogues` moved to
`packages/db/src/analysis-query.ts`; the CLI and the API call the same function
(`ARCHITECTURE.md §2`). `packages/jobs/src/analogues.ts` is CLI formatting only. **Do not
re-implement the load-and-orchestrate half anywhere** — the join in its middle has a wrong
answer available.

🔴 **The query date is the newest bar WITH FEATURES, never today.** The first version used
`today` and returned **409 for every ticker**, because production sits three weekdays
behind. It also has to be the vector's own date or condition 4 admits windows that closed
after the day being asked about. `asOf` is a required response field.

🔴 **The dashboard and the detail page disagreed on the same number** (n 6,419 vs 6,418).
`/api/stocks` now anchors each row to that stock's own latest feature date. Both endpoints
return `0.7831100031162356`, n 6,418, n_eff 213 — identical to the last bit. **Keep them
anchored the same way.**

⚠ **The calibration bin is the one the displayed figure falls in, not the worst one.** The
first draft showed the worst-calibrated bin and on production picked one holding **7 of
11,227 predictions**. It carries `basis: "conditional"` — the curve is the engine's, not
the base rate's.

⚠ **`why` has `value` and `ranked`, not `percentile`.** Only seven of ten features are
percentile ranks. Raw indicator values belong to `API-005`.

🔴 **`levels` IS ALWAYS `[]` — nothing writes that table.** `HIST-005` built the engine and
`npm run levels` prints; there is no `INSERT INTO levels` in the repository and production
holds **0 rows**. `PRD.md §4.2` ships "Level historis" and `UI-007` renders it, so
**`DATA-011` blocks `UI-007`.**

## ✅ **`API-005` CLOSED 2026-09-10 — `/bars` and `/indicators`, and a broken chart caught**

**871 tests pass**, up from 857.

🔴 **`METHODOLOGY.md §1` SENT CHART CANDLES TO `raw`, AND THAT DRAWS A BROKEN CHART.**
Across NVDA's 2024-06-10 split, on production: raw close **1208.88** while `sma200` (which
is computed on `split_adj`) is **65.80** — the overlay sits at five per cent of the candle
and falls off the pane — and the raw candles show a **−89.9%** crash that never happened.
**`ADR-021`: the chart is `split_adj` throughout**; `raw` keeps the quoted price.
`?basis=raw` still returns the tape, but a caller has to ask. `§1`'s table is amended.

🔴 **The same bug was already shipped in `API-003`.** `quote.change` was raw−raw, which
reports −89.9% on a split date. Now computed on `split_adj`; at the newest bar the two are
equal by construction, so no number changed today. Pinned by a test on the real split rows.

✅ **Downsampling aggregates, never decimates.** Every Nth bar is the obvious
implementation and it is a lie on a candle chart — the highs and lows are exactly what it
discards. NVDA `MAX`: **6,948 bars → 1,737 points at 4 days each**, and `sma200` 196.68 now
sits in the same space as the 230.36 close.

## ✅ **`API-007` CLOSED 2026-09-10 — rate limit and security headers**

**890 tests pass**, up from 871. No new dependency.

🔴 **THE LIMIT WAS BYPASSABLE, AND THE BYPASS WAS A DEFAULT ALREADY SHIPPED IN `API-001`.**
`trustProxy: true` looks right and is wrong because of something one layer away: nginx
forwards with `$proxy_add_x_forwarded_for`, which **appends** to whatever the client sent,
and Fastify then reads the **leftmost** entry. A fresh forged `X-Forwarded-For` per request
would have bought unlimited quota. Now `trustProxy: ['loopback','linklocal','uniquelocal']`
— private peers only — so `request.ip` is nginx's appended entry, and on a
directly-reachable origin nothing is trusted at all. **Do not "simplify" that to `true` or
to a hop count.** Planting `true` turns two tests red.

✅ **Sliding window, not fixed** — a fixed one allows 60 at 0:59 and 60 more at 1:01. A
refused attempt is not counted, so retrying does not extend the penalty.

✅ **Verified on production**: 60 × 200 then 429, `Retry-After: 57`, all six headers on
success / 404 / 429 alike.

⚠ **`/api/health` is exempt** — throttling the endpoint that reports incidents makes an
incident look like a different one. **HSTS is not set by the API**; it belongs at the TLS
terminator.

## ✅ **`UI-001` CLOSED 2026-09-10 — the design system and three components**

`packages/web` is a real package now: Vite + React 19 + TS, Tailwind reading the tokens,
`<Delta>`, `<EvidenceBadge>`, `<Probability>`, and a `Gallery` rendering them against real
production numbers. `npm run dev` and `npm run build -w @sahamz/web` both work.
**912 tests pass**, up from 890. Bundle **70.6 KB gzipped** vs `PERF-001`'s 250 KB.

🔴 **NO TEST FILE IN THIS REPO WAS TYPECHECKED.** Every package excludes `*.test.ts` from
its tsconfig and Vitest strips types without checking them — so `@ts-expect-error` in a
test asserted nothing, and `UI-001`'s main criterion was unverifiable. **`tsconfig.test.json`
now typechecks all of them and `npm run typecheck` runs it.** The first run found **7 real
type errors** in the existing suite (all fixed, none a product bug). **Keep it in
`typecheck` — without it the type-level guarantees in tests are decoration.**

✅ **`<Probability>` has no optional props**, so a bare percentage is unrepresentable
(`PRD.md §6` rule 1). `nEffUnit` is required because `n_eff` means two counts since
`ADR-020`; the component renders the word, so a caller cannot pick the wrong one.

✅ **At `INSUFFICIENT` no percentage reaches the DOM** — the branch is built without the
number, not built with it and hidden. Asserted against `innerHTML`, not visible text.

✅ **`--up`/`--down` belong to `<Delta>`, enforced by a test.** `UI-005` is where this will
be tempting: `DESIGN_SYSTEM.md §5` says edge must NOT use `<Delta>`, because a negative
edge is not a falling price.

⚠ **The design guard flags a test that merely NAMES a banned class.** Assert with a
pattern, not the literal string.

## ✅ **`UI-002` CLOSED 2026-09-10 — app shell and routing**

**932 tests pass**, up from 912. Bundle 85.3 KB gzipped vs `PERF-001`'s 250 KB. All five
routes serve; `npm run dev` proxies `/api` to Fastify.

🔴 **I HARDCODED `meta` INTO THE SHELL AND REMOVED IT.** The staleness banner and version
footer read `meta` from a real response; with no data layer until `UI-003` I wired in
today's real values — which is exactly the demo data that looks real `PRD.md` rule 1 bans,
and it would keep saying so after the next ingest. The shell renders neither element when
`meta` is absent, and a test asserts no `YYYY-MM-DD` reaches the screen. **`UI-003` passes
real `meta` in.**

⚠ **A TEST-INFRASTRUCTURE BUG THAT CAN MAKE TESTS PASS WRONGLY.**
`@testing-library/react` registers cleanup only when the framework exposes global
`afterEach`, and Vitest here runs **without globals** — so renders accumulated in
`document.body` and `screen` saw the previous test's DOM. `packages/web/src/test-setup.ts`
runs `cleanup`, wired in `vitest.config.ts`. **Every `.test.tsx` depends on it.**

✅ **Routes are declared once** in `shell/routes.ts`; the nav and the router read the same
list, so a link cannot 404. ✅ **Focus moves to `<main>` on navigation** — the commonest
SPA accessibility defect — and the first render is skipped so the skip link still works.
✅ **The `§1` bans are greps now**, not review notes.

## ✅ **`UI-003` CLOSED 2026-09-11 — the watchlist renders live data**

**949 tests pass**, up from 932. Bundle 86.8 KB gzipped. Verified end to end through the
Vite proxy against the live API: NVDA 230,36, Δ +0,84%, base rate **78,31%**, `n_eff`
**213**, `stale: true`.

✅ **A bare percentage is unrepresentable in a table too.** `ProbabilityCells` takes the
SAME `ProbabilityProps` as the block form, so the type-level guarantee is identical. **Do
not write `<td>{percent(x)}</td>` in a page** — a test asserts the watchlist never calls
`percent()` itself.

✅ **`basis: 'base_rate'` is required on the row type**, narrowed to one literal, so a
conditional figure served into that slot would stop matching the type (`§6` rule 6).

✅ **`meta` reaches the shell for real now** — lifted from the watchlist through `onMeta`,
so the staleness banner and version footer render from the response the page already
loaded. `UI-004` should do the same.

⚠ **Sorting by point estimate is a stated compromise** (`PRD.md §5.1`), not an oversight:
the interval stays visible in every row so the reader can see the top row's lead is not
significant. Rows with nothing to rank sink in BOTH directions — a missing claim is not a
low one.

⚠ **THE DESIGN GUARD SCANS COMMENTS.** A `⚠` in a `packages/web` source comment fails the
emoji ban. **Use a word, not a glyph, in web sources.**

⚠ **Every state needs the page `<h1>`** — a loading state without one leaves the document
headingless for the length of the request.

## ✅ **`UI-004` + `API-008` CLOSED 2026-09-11 — the stock detail page**

**954 tests pass**, up from 949. Verified against the live API in a real browser: NVDA
renders both metrics (78,3% touch, 48,0% ending), the distribution, and the staleness
banner from real `meta`.

🔴 **`API.md §3` WAS SPECIFIED AND NEVER BUILT.** Four routes were registered and
`GET /api/stocks/:ticker` was not among them. Found by building `UI-004`, whose section 1
needs identity, price and sparkline — none of which is on `/analysis`. The alternative was
fetching the whole dashboard (twelve base rates over ~82,000 rows) to render a name.
**Built as `API-008`.** Worth checking whether anything else in `API.md` has no task.

🔴 **THE FOLD MEASUREMENT WAS WORTHLESS AND PASSED ANYWAY.** Tailwind resolves its
`content` globs AND its config path against `process.cwd()`. Vitest runs from the repo
root, found neither, and emitted an **empty stylesheet** — so the fold tests measured an
**unstyled page**. The only signal was a Tailwind warning on stderr that a green run
buries. `postcss.config.js` now names the config and `tailwind.config.js` resolves globs
against itself. **The test asserts the outcome, not the config**: body carries `--bg`, the
`<h1>` is 15px. **If you add a browser test, assert the page is styled first.**

✅ **The fold is measured in headless Chromium at 1440×900** — jsdom has no layout engine,
so `getBoundingClientRect()` there returns zeros and any such assertion is vacuous.
Measured: identity **193px**, answer **340px**, distribution **459px**, fold 900px. The
honesty row starts below, by design, which also keeps the test non-vacuous.

⚠ **Playwright + headless Chromium is now a dev dependency** (`npx playwright install
chromium`, no sudo needed). `UX-006`'s axe-core pass will use the same browser.

⚠ **Two requests per detail page, deliberately** — `§3` header and `§4` analysis have
different costs; each failure reports its own reason.

## ✅ **`UI-005` CLOSED 2026-09-11 — the honesty row and the disclosed negative**

**967 tests pass**, up from 954. Verified live: NVDA shows *"68,7% (angka dasar: 78,3%),
selisih −9,6 poin, 250 hari serupa · 28 episode, Diuji pada 11.227 prediksi: skor −4,2%…
tidak membantu"*, plus the calibration band and sample quality.

✅ **`ADR-012` still holds after `ADR-018`, and this block is why** — edge is now the
conditional engine measured against what ships. Same requirement, opposite direction.

✅ **`<Delta>` is NOT used for edge**, asserted on source and render. A negative edge means
the conditioning does not work, not that the price fell.

⚠ **Skill is a RATIO (−4,2%), edge is in POINTS (−9,6 poin).** Different quantities,
formatted differently on purpose. My first draft printed both as "poin", which invites
reading them as one comparison.

🔴 **A `UI-004` fold test of mine was wrong and is corrected.** It claimed section 4 sits
below the fold and checked `top > 0` — trivially true, and the honesty row actually
measures at **614px**, above 900. `§5.2` fixes the ORDER, not what is off-screen. Now
`scrollHeight > 900` plus **a new assertion that all nine sections appear in order,
measured as geometry**.

## ✅ **`UI-006` CLOSED 2026-09-11 — the chart**

**985 tests pass**, up from 967. Verified in a real browser against live data: 1.260 bars,
canvas 1340×292, no page errors, 28 analogue dates on the axis.

🔴 **A JSON-SCHEMA TYPE ARRAY SILENTLY DROPS THE VALUE.** `items: { type: ['number',
'null'] }` is valid JSON Schema and fast-json-stringify does not honour it — the whole
`overlays` object vanished from a **200 response with no error, no log line and no failing
test**. Found only by reading the live payload. **Use `nullable: true`.** A guard now walks
every schema for type arrays and immediately found a second one (`similarityMin`, shipping
since `API-004`).

🔴 **The SMA series was specified and served by nothing** — `/indicators` returns one row.
`/bars` now joins the stored indicators. **That is the second endpoint gap after
`API-008`; `API.md` is worth auditing against the registered routes.**

⚠ **Never interpolate a bare number into Indonesian prose.** The figcaption read
*"Tutup 22.688"*, and in `id-ID` the full stop is the THOUSANDS separator — that reads as
twenty-two thousand. Use `price()` / `count()` / `percent()`.

⚠ **jsdom has no canvas**, so `chart.test.tsx` mocks the library. **A chart that threw on
mount would pass every test in it** — `fold.test.ts` asserts the canvas paints at a real
size in Chromium. Do the same for any future canvas work.

⚠ **`lightweight-charts` is Apache-2.0, not MIT** (relicensed at v4; we ship 4.2.3).
`README.md`, `PRD.md §10` and `ADR-003` corrected.

## ✅ **`DATA-011` + `UI-007` CLOSED 2026-09-11 — the detail page is complete**

**998 tests pass**, up from 985. Verified live: 10 features, 28 episodes, 13 levels, drawer
closed, no page errors.

✅ **`DATA-011`: the levels table went from 0 rows to 143** across all twelve tickers
(`npm run levels -- --store`; `--store` is opt-in like every other write job). Idempotent
via `ON CONFLICT (stock_id, as_of, price) DO UPDATE` — verified by re-running and comparing
count, `sum(touch_count)` and `sum(price)`. **Nothing is deleted; a new `as_of` adds a
snapshot beside the old one**, because a level is an observation about a date.

✅ **`UI-007` needed no new fetch** — `episodes`, `why` and `levels` already travel on the
analysis payload, since `API.md §4` is one request for the whole page.

⚠ **Levels are observations and the column headings carry that.** A test scans the whole
page for `entry`, `target`, `stop`, `risk`, `reward`, `rekomendasi` — this is the section
where an entry zone gets added without anyone noticing (`ADR-011`).

⚠ **`why` attributes no weight** (`ADR-008` — there are none) and says which features are
point-in-time ranks: only **seven of ten** are, so labelling `fMomentum` (RSI/100) as a
percentile would be a claim the engine does not make.

## ✅ **`BACK-010` CLOSED 2026-09-11 — the mean edge has an interval, and it straddles zero**

**1031 tests pass**, up from 998. `ADR-022`. The pre-registration was committed as
`e756341` **before** any interval was computed on stored predictions. Only structural counts
had been looked at, never an edge value.

| pooled, 421,659 predictions | mean edge | 95% interval |
|---|---|---|
| cluster bootstrap, 176 blocks of 60 days — **stored** | −0.30pp | **−0.67 to +0.08pp** |
| naive, every row independent | −0.30pp | −0.34 to −0.27pp (11.4× narrower) |

🔴 **The naive interval would have changed the conclusion.** On `N` it excludes zero and
reads as a measured negative edge. Clustered, it is indistinguishable from zero, which
agrees with everything `G3` found.

🔴 **`ADR-020`'s unit is too short for EDGE, and the stored interval is a LOWER BOUND.** The
pre-registered check (R3) fired on the pooled row: SE 1.26× at 2L, 1.61× at 4L, still
climbing. It fired in all 36 cells too. The reason was written down before the number
existed: an edge has no outcome window. `p̂ − base rate` is computed from data before `t`,
so its dependence comes from slow-moving features, and nothing bounds that at `H`. **The
stored columns are R1's registered unit. Switching them to 4L after seeing the result
would be choosing the unit from the answer.**

⚠ **`ADR-022` leaves two decisions open for the owner, and `API-006` needs the first:**
(1) how `/performance` presents `edgeCi`. The recommendation is to serve the stored interval
labelled a lower bound, never the naive one, with skill still the headline. (2) Whether to
run the same check on the **base rate's** outcomes, the headline number. `BACK-010` did not
test it and does not claim it.

⚠ **Blocks are shared across tickers on purpose.** Resampling per ticker halves the pooled
SE (0.094pp vs 0.192pp). Co-movement (`METHODOLOGY.md §11.3`) is worth 2.04× in width.

⚠ **`edge_ci_*` bounds the MEAN over the backtest, per partition. It is never an interval
for today's edge.** `/analysis` reads the cell row of `backtest_metrics` for skill. Attaching
that row's `edge_ci` to `conditional.edge` would be a wrong interval on a real number.

⚠ **`npm run metrics -- --store` now also writes `edge_ci_*`, and it refuses to store** if
any interval is narrower than the naive one or excludes its own mean (R2). All other
columns were checked against a pre-write snapshot: 0 changed. A second dry run
reproduced the stored report byte for byte.

## ✅ **`API-006` CLOSED 2026-09-11 — Phase 6 is complete**

**1073 tests pass**, up from 1031. `/api/performance`, `/api/methodology`,
`/api/data-status` and `/api/predictions` are all registered through `dataRoute` and verified
against production.

✅ **The owner took both of `ADR-022`'s decisions, on its recommendations.** `edgeCi` is
served as `{low, high, uncertainty: "lower_bound"}`. The base-rate dependence check is
**`BACK-011`** (`OPUS`, pre-registered, before `G4`).

✅ **`/performance` opens with the finding.** `finding` is the first property of the object
AND of the schema, and Fastify serialises in schema order. Live values: skill −5.09%, 2 of 36
cells, 0 of 12 tickers, 0 of 15 eras. Planting a field ahead of it turns a test red.
`PERF-003` builds the page on this.

✅ **`/methodology` cannot hold a copy of a number.** A test strips comments and strings
from the source and fails on any numeric literal. Planting `k: 250` turned it red.

⚠ **`/data-status` reports what is stored.** That includes GOOGL's `FAILED` reconciliation
next to `status: OK`, and the 6 `BLOCKING` flags. It is `no-store` and `cacheable: false`.
Flags and reconciliations change without a new dataset version, so a dataset-keyed cache
entry could report stale flags for five minutes.

⚠ **`/predictions` is capped, not paginated**, because `API.md §5` specifies no pagination.
`ticker` is required, and the newest 2,000 rows come back with
`total`/`returned`/`truncated`. Every probability sits in `conditional` with
`basis: "conditional"`. A UI that needs the full history needs a spec change first.

⚠ **`verdictOf` (`performance.ts`) and `skillOf` (`analysis.ts`) apply the same rule in
two places.** This is flagged, not refactored.

## ✅ **`BACK-011` CLOSED 2026-09-11 — the base rate's `⌊N/H⌋` stands**

`ADR-023`. Pre-registered as `b137598`, run once, read-only. **1084 tests pass.**

✅ **No horizon is declared.** Surfaces too narrow: 2/108, 1/108, 0/99 and 0/99 at H=7, 14,
30 and 60, which is chance level. Median SE(4H)/SE_pub is 0.87, 0.86, 0.83 and 0.80. **No
published interval changes.**

⚠ **That is not "outcomes are independent beyond `H`."** Dependence beyond `H` shows up in
90, 81, 54 and 29 surfaces, and the SE is still climbing at `4H`. `⌊N/H⌋` survives because
blocks of exactly `H` give only about 0.70 of the published SE, and the unit's conservatism
absorbs the rest. Blocks longer than `4H` are untested.

⚠ **The thinnest margin is the downside tail.** All three surfaces that fire are
`touchDn10`: AMZN at H=7 (1.24×) and H=14 (1.17×), and NVDA at H=7 (1.11×). This is crash
clustering. It is disclosed in `ADR-023` and not acted on. Adding the caveat to
`/methodology` is optional and the owner's call.

⚠ **`FOUND-009` caught a stale build before the run.** Restoring the planted-regression
backups had touched `core` after the last build. **Rebuild after restoring a planted file.**

**Owner decisions, 2026-09-11** (after `BACK-011`):
1. `/api/predictions` must return the full history → **`API-009`** (keyset pagination).
2. A failed reconciliation must be visible on the stock → **`UI-008`** (GOOGL is `FAILED`
   while `OK` today).
3. The downside-tail caveat is added → **`METHODOLOGY.md §11` item 8**. Done; it has to reach
   `/methodology` verbatim through `UX-001`.

## ✅ **`PERF-003` CLOSED 2026-09-11 — `/performance` opens with the finding**

**1116 tests pass**, up from 1084. Verified in Chromium against the live API.

✅ **Measured above the fold.** At 1440×900 the finding block ends at **532px**. It holds the
verdict, skill −5,09%, the edge with its lower-bound interval, 0/12, 0/15, 2/36 and the
ADR links. On a 390×844 phone the skill ends at 512px and the edge at 604px.

✅ **Skill is beside every edge**: 64 of them, checked by a DOM walk. The edge interval is
labelled `batas bawah ketidakpastian` everywhere it appears. Every partition is shown with
its `n`, and there is no numeric literal in the page source.

⚠ **The repository is PRIVATE, so the ADR links point inside the page.** They land on
`#decisions`, which summarises ADR-016/017/018/022. A link to GitHub would be dead for every
reader.

🔴 **Measuring the page found two shipped defects, both now fixed.** The shell header pushed
the body 38px sideways at 390px on every data page. Every `<th>` in the product rendered at
weight 700, which `§3` bans. **If you add a page, measure it at 390px too** — only 768px had
been checked before.

⚠ **`test-fixtures/performance.ts` is production's real run-2 payload.** Regenerate it from
the API if run 2 is ever superseded. Do not hand-edit it.

## ✅ **`API-009` CLOSED 2026-09-11 — `/predictions` serves the full history**

**1130 tests pass.** Keyset pages ordered `(predictionDate DESC, horizon, metric, target)`.
`nextCursor` is present while rows remain and ABSENT on the last page. The limit is 1–2,000
and `total` is kept.

Walked on production over HTTP: NVDA at limits 2,000 and 997 returned **32,229 = `total`**,
with 0 duplicates, identical row for row to one ordered SQL query.

🔴 **The cache key now carries `cursor` and `limit`.** Keyed on ticker/from/to alone, the LRU
would serve page one for every page. **Any new query parameter on any route must go into its
`keyParams`.**

⚠ **`truncated` is gone from the payload.** No client consumed it.

## ✅ **`UI-008` CLOSED 2026-09-11 — a failed reconciliation is visible on the stock**

**1145 tests pass.** `/api/stocks` and `/api/stocks/:ticker` carry `reconciliation:
{ status, runAt }`. A `--warning` badge, *"Rekonsiliasi gagal"*, sits beside the ticker and
in the detail header, and links to `/data`. It suppresses nothing: GOOGL's base rate is still
published beside it (`ADR-014`).

✅ **"Latest reconciliation" is defined once, in `packages/api/src/reconciliation.ts`**, and
`/data-status` uses it too. Do not re-spell the ordering in a route; a test fails if you do.

⚠ **Kill a background API by its PORT, not by the `npx` pid.** `kill $!` on `npx tsx …`
kills the wrapper and leaves node listening. During this session a stale API survived that
way, and the next start failed with `EADDRINUSE` while curl was silently answered by the OLD
code. Use `lsof -t -iTCP:<port> -sTCP:LISTEN`, and check the listener's start time before
trusting a live check.

⚠ **Seen, not fixed:** the watchlist and detail header format prices with `count()`, which
drops trailing zeros (`357,9`, not `357,90`). `price()` is the right formatter. This is logged
for the planner under `UI-008`.

## ✅ **`UX-001` CLOSED 2026-09-11 — `/methodology` is the whole document, live**

**1165 tests pass.** The page translates `METHODOLOGY.md` §1–§12, headed by the `G3` result.
§11 is there in full as items 0–8. Engine parameters come from `/api/methodology` and the
finding from `/api/performance`; a test moves the parameters and checks the page follows.

✅ **`UX-002` closed as delivered by `PERF-003`**, and prices now print with two decimals
everywhere. **GitHub was rewritten to match the laptop** on 2026-09-11, pushed by the owner.
The old GitHub history carried AI attribution trailers. A local branch,
`backup/github-before-2026-09-11`, keeps it. Do not push that branch.

⚠ **The owner is not a programmer.** Report in plain Indonesian and make technical calls
yourself. This is in the session memory too.

## ✅ **`UX-003` CLOSED 2026-09-11 — `/data` shows what is stored**

**1181 tests pass.** The summary, per-ticker coverage, cross-checks and blocking flags are
all reported unsmoothed. That includes GOOGL `FAILED` beside `OK`, six unfinished ingestion
runs, six blocking flags, and AAPL's one missing day. **Every route is now a real page**;
`Placeholder.tsx` is deleted.

🔴 **`reconciliation.maxDivergencePct` is a FRACTION, and it may be volume.** Always format it
through `percent()`, and never present it as a price error. See `API.md §5`.

## ✅ **`UX-004` CLOSED 2026-09-11 — every state ends, and says why**

**1197 tests pass.** Requests fail with `TIMEOUT` after 20 s instead of loading forever,
and a server that is down reads as *"Server data tidak dapat dihubungi"*. A
failed chart states its reason. Every page shares `PageLoading` and `PageError`, which show
the reason, the code and a *"Muat ulang"* button. **Use `PageState` for any new page**, and
never hand-write a loading or error block.

## ✅ **`UX-005` CLOSED 2026-09-11 — the phone layout is recomposed**

**1211 tests pass.** Below 768px every table stacks into label/value rows (`.stack-md` plus a
`data-label` on every cell). The chart is 240px, and standalone controls are 44px. All five
pages are measured at 390×844 in `fold.test.ts`. **A new table needs `stack-md` and a
`data-label` on each `<td>`**; `responsive.test.tsx` fails otherwise.

## ✅ **`UX-006` CLOSED 2026-09-11 — PHASE 7 IS COMPLETE**

**1225 tests pass.** axe-core reports zero WCAG 2.2 A/AA violations on all five pages at both
widths, and it runs in CI. The first Tab now reaches the skip link. It had been skipped
because a StrictMode double effect focused `<main>` on load. Every Tab stop shows the
`--focus` ring, and nothing animates under reduced motion.

⚠ **`fold.test.ts` is now the browser suite for everything**: fold, phone layout, axe,
keyboard. It runs Vite in development, so it runs under StrictMode. Keep it that way; that is
how the focus bug was reproducible.

## ✅ **`G4` REVIEWED 2026-09-11 — passed on everything measurable**

**1238 tests pass.** The twelve `DESIGN_SYSTEM.md §10` answers and their evidence are under
the gate in `TASKS.md`. The review found three real defects, all fixed:
- data values in the UI font (#4), now handled by `components/Prose.tsx`;
- a conditional figure without its own horizon (#7);
- a nav that ran together with CSS off (#10).

Every measurable question is now a test in `fold.test.ts`.

⚠ **Two checks are open, and only a person can close them:** the five-second beginner test
(`PRD.md §8`) and a phone screen reader on the stacked tables. They are written as plain
instructions under the gate. Neither blocks deploying a personal dashboard.

⚠ **`components/Prose.tsx` is the rule for numbers in sentences.** Wrap prose in `<Prose>`, or
call `monoDigits()` on it, rather than hand-wrapping each figure. Test `#4` fails on a data
value in the UI font.

⚠ **The SSH tunnel dropped silently during this session** (no `ssh` process, API 503). Probe
before any live check.

## ✅ **`DEPLOY-005` and `DEPLOY-006` CLOSED 2026-09-14 — the app runs on the box**

**The API serves on `127.0.0.1:8080` and `/api/health` is `ok`.** `sahamz-api` is a container
beside `sahamz-db`, both `restart: unless-stopped`. The daily and weekly timers are enabled.
The domain is NOT answering yet: nginx and TLS wait on the owner's Cloudflare steps.

✅ **The pipeline ran in production** with the timers' own command lines: 48 bars ingested
(the box had been idle since 2026-09-08), 87,752 indicator rows recomputed, **306** closed
horizons scored, 150 level rows written. Newest bar **2026-09-11**.

🔴 **`Dockerfile.api` was from Phase 0 and could not have worked** — it knew nothing of the
`api` and `jobs` workspaces and its `CMD` named a file that starts no server. Rewritten.

🔴 **`DATABASE_URL` in `/opt/sahamz/.env` is `127.0.0.1:5433`, which is right for a shell on
the box and wrong inside a container.** The compose file overrides it to `db:5432` for the
API service. Do not "fix" the `.env`; both readings are in use.

⚠ **The frontend is built OFF the box** (`npm run build -w @sahamz/web`, then rsync to
`/var/www/sahamz/dist`). There is no Node on the server and it does not need one.

⚠ **No backtest timer, deliberately** — `backtest --store` is not repeatable at the same
versions. See `docker/systemd/README.md`.

✅ **`docker/deploy.sh` was rehearsed, both ways**: a clean deploy, and a deliberately failing
health gate, which rolled the image back and **exited 1**. Measure that exit code directly;
piping it through `tail` reports `tail`'s status and always looks like success.

## ✅ **PHASE 8 COMPLETE 2026-09-14 — https://sahamz.space IS LIVE**

Every `DEPLOYMENT.md §9` check passes (`bash scripts/verify-deploy.sh`), and they passed
again after a reboot: all three containers came back healthy on their own in ~85s, both
timers still scheduled, `amruhar.space` untouched. In a browser: twelve rows, NVDA at 78,3%
with its interval, no console errors.

✅ **Backups exist and a RESTORE was rehearsed** (`DEPLOY-008`): 103 MB daily at 02:00, kept
14 days, replayed into a scratch database with zero errors and exact row counts.

⚠ **Still open, and none of it blocks the site:** the two human checks under `G4`; the
GitHub secrets that let `deploy.yml` run; `DEPLOYMENT.md §7`'s tightening of 443 to
Cloudflare ranges; HSTS after a few days of stable operation; `DATA-010` (six flagged bars),
`PROD-003` (the quote), `PERF-004` (cold-path timing on the real topology).

<details>
<summary>What blocked the launch, kept for the next deploy</summary>

🔴 **`DEPLOY-003` WAS DONE AND THE SITE WAS NOT PUBLIC, FOR ONE REASON: inbound 443 never
reaches the box.** nginx serves TLS correctly on the loopback and the private address, `ufw`
allows 443, and the box's own public IP times out on 443 exactly as it does on a port where
nothing listens. That is the Tencent Cloud security group, and only the owner can open it.
The apex DNS record is also still missing; `www` resolves and the apex does not.

⚠ **Never trust a reachability probe from the developer's laptop.** Its network answers TCP
on EVERY port, including ports nothing listens on. Calibrate against a dead port, or probe
from the box.

⚠ **Do not fall back to Cloudflare "Flexible" to get the site up.** The origin redirects HTTP
to HTTPS, so Flexible is a redirect loop. Open 443, then Full (strict).

✅ **`scripts/verify-deploy.sh` runs every `DEPLOYMENT.md §9` check** and exits non-zero if any
fails. `ORIGIN_ONLY=1` for the half that does not need public DNS. Today: 9 pass, 1 fail (443).

The owner opened 443 in the provider console and added the apex record, and the site came up.
</details>

## ✅ **`UX-007` CLOSED 2026-09-14 — the site is light, and it opens with a sentence**

`ADR-024`. **1256 tests pass**, up from 1238. The four decisions were the owner's, taken in
plain Indonesian before any code was written: a light ground, a sentence before the table,
the refusal stated in the open on the dashboard, and everyday Indonesian for the terms.

🔴 **`PRD.md §8`'s five-second criterion FAILED on the product's first real reader, with
1,238 tests green.** Nothing was broken and every number was correct. It was unreadable to
the person it was built for, which the suite is structurally incapable of noticing. **That
criterion is still open** — it can only be closed by a person, and it should now be run on
someone who has not seen the product before.

🔴 **TWO GUARDS HAD QUIETLY STOPPED WORKING, AND ONLY ONE FAILED.** Both had copied a
token value instead of reading `tokens.css`. `fold.test.ts`'s styled-page assertions failed
loudly on the palette change — the good case. Its **"at most four semantic hues" assertion
passed while matching nothing at all**, because none of the five rgb triples it had
memorised existed on the page any more. Both now read `tokens.css`, and the hue assertion
requires at least one hue so it cannot pass vacuously again. **Never write a literal colour
or size into a test — read the token.**

⚠ **`UNIT_LABEL` / `UNIT_TOTAL` are exported from `<Probability>` and must be imported,
never retyped.** `StockDetail`'s sample-quality box spelled the unit itself, so after the
rewrite one screen read "213 periode terpisah" in section 2 and "213 jendela independen" in
section 4 — one number, two names. `detail-sections.test.tsx` pins it now.

🔴 **THE PALETTE IS DARK. It went light with `ADR-024` and came back the same day with
`ADR-025`** — the owner saw the light build live and rejected it. **The type scale, the
sentence above the table, the plain-language rewrite and the refusal all stayed**, because
they answer *"pusing"* and *"gapaham"*, not *"too bright"*. `ADR-024` keeps its measured
light palette in the log for whoever tries again: re-deriving nine ratios against a light
`--bg` is the expensive part, and a light palette is a REPLACEMENT, never an inversion.

⚠ **`ADR-024` bundled four changes behind one question to the owner, and the reversal was
separable only by luck. Ask one question per variable.**

⚠ **`PRD.md §5.1`'s "No hero section. No welcome copy." is AMENDED, not ignored.** The
dashboard opens with `<Orientation>`: the definition of the column, a worked reading with
no ticker attached, and the negative finding with its counts. `DESIGN_SYSTEM.md §1` states
what would make it the banned thing — an adjective about Sahamz, a figure presented as a
claim, a button, or anything that must be dismissed.

## ✅ **`DEPLOY-006` ACTUALLY RUNS NOW — it never had, and nothing said so**

Push → CI → Deploy → `/api/health` is verified end to end, four times. `scripts/verify-deploy.sh`
passes all fourteen checks, `amruhar.space` untouched. **Four defects stood between this
flow and its first successful run, and each became visible only once the one before it was
fixed** — see `DEPLOY-006` in `TASKS.md` for all four. The short version:

1. CI never installed Playwright's browser binary, so CI was red on every push and
   `deploy.yml`'s gate — correctly — refused to deploy a non-success conclusion.
2. The test server bound to `localhost`; on a GitHub runner that is `::1` first, while the
   test asked for `127.0.0.1`. **Passed locally, failed in CI, and the code was wrong in
   both places.**
3. `docker/deploy.sh`'s health gate used `curl -f`, which made it do the opposite of what
   its own comment promised: on the 503 it was written to look inside, the body never
   arrived and a good deploy would have been rolled back for having stale data. **The
   rehearsal could not catch it** — it points the gate at a dead port, which tests a refused
   connection, never a 503 with a body.
4. The nav's 44px touch target was `px-2` plus however wide the word rendered, and
   `--font-ui` names a font no machine here has. Older than `UX-007`; CI had never reached
   the assertion.

⚠ **`DEPLOY-006` had been marked `DONE` on a rehearsal of `deploy.sh` run by hand on the
box.** That is the right way to rehearse a rollback and says nothing about whether GitHub
can reach it. **A deploy that has never run once is not a deploy that works.**

## 🔴 **`DATA-012` — GOOGL's reconciliation, and a conclusion that was not earned**

The owner asked why GOOGL carries the only `FAILED` badge. Four things are measured and two
are not; `TASKS.md` has both lists. What matters for the next window:

- **`max_divergence_pct` is a FRACTION.** GOOGL's `0.994` is **99.4%, not 1%**, and
  `API.md` line 295 records that it is taken over every compared field, **volume included**,
  without recording which. Reading it as a percent produced a confident wrong answer here.
- **The pre-2014 series is not broken.** `sa_close/close` is `0.025077` before 2014-04-03
  and `0.050000` after — a factor of **1.9939**, which is the 2-for-1 the Class C
  distribution economically was. Tiingo encodes it as a `567.97` dividend on a `571.50`
  close, and the ordinary dividend adjustment lands within 0.4% of the right answer.
- **Whether that row causes the 110 divergences is NOT established**, and cannot be from the
  database as it stands: only the worst divergence is stored, not which dates or which
  field. **Make it answerable before explaining it.**

## ✅ **`UX-008` partly delivered — the words, not yet the page**

Plain Indonesian on the dashboard, the stock page and every badge; `/methodology` opens with
a plain `<aside>` and keeps its technical body. `/performance` and `/data` still use the
pipeline's vocabulary, and there is still no single "cara membaca" page — **that was the
owner's choice of scope, not an oversight.**

⚠ **The badge says less than the owner's own example asked for, and that is deliberate.**
The example was *"beda tipis, sudah diketahui sebabnya"*; `DATA-012` establishes neither.
`reconciliation.test.tsx` asserts the ABSENCE of that reassurance, because reassurance is
what creeps back.

**Next:** there is no next phase. What remains is the open list above, `DATA-012`, the rest
of `UX-008`, and whatever the owner decides to do with the product. **`PRD.md §8`'s
five-second criterion is still open and still needs a person who has not seen the product
before.** `PROD-003` (the quote) is still a planner decision. `UX-002` is mostly built
by `PERF-003`; closing or narrowing it is the planner's call. `PROD-003` (the quote) is
still a planner decision. `G4` follows Phase 7.

⚠ **Read `PRD.md §6` before writing any UI.** Rule 6 is new and is the whole point of the
pivot surviving into the shipped product: **the conditional figure is never rendered as the
answer** — not in the dashboard table, not above the fold, not through the headline
component. The most likely way `ADR-018` gets undone is a UI reading the wrong key.

What already exists and should not be rebuilt:
What already exists and should not be rebuilt:
- **`analyseQuery` (`packages/core/src/analysis.ts`) is the ONE path** from a query date
  to its evidence, and the live job and the harness both call it. It is
  `findAnalogues` + the analogue-to-outcome join + `outcomeFrequencies`, written once.
  The outcome travels **attached** to its own candidate (`EvidenceCandidate`), so the
  join happens in one checked place. Do not re-sequence those three steps anywhere;
  `backtest.test.ts` fails if either caller does.
- **`packages/jobs/src/backtest.ts` has no candidate filter — not a correct one, none.**
  It loads a stock's whole history per horizon and hands it over unfiltered, so
  conditions 2 and 4 exist only in `findAnalogues`. The live path's `bar_index >= 500 AND
  end_date < q` is an optimisation and was measured to be one: 240 production queries,
  filtered and unfiltered, byte-identical. **Do not add a `WHERE` clause to the harness.**
- `walkForwardSchedule` owns "bar 1000, step 5". It steps in **bar ordinals**, not in
  positions within the eligible array — the two differ wherever a bar is not an eligible
  date, and the doc says trading bars.
- The reproducibility digest excludes `eligible` / `rejectedNotClosed` on purpose: those
  change when a caller pre-filters for speed, and a digest that moved would report an
  optimisation as an unreproducible run.
- ⚠ **`analysis.test.ts`'s "pairs every analogue with its OWN date" is load-bearing and
  the leakage suite cannot replace it.** Mispairing an analogue with a neighbour's outcome
  row broke 4 tests and **none** of them were leakage tests — correctly, because at a
  query date every analogue's window has already closed, so the neighbour's outcome is
  also in the past. It is a wrong answer rather than a look-ahead, and truncation mispairs
  identically in both runs. Do not "simplify" that test, or `HIST-006`'s audit-trail one.
- There are now three leakage suites and they do not overlap: `features.leakage.test.ts`
  (`HIST-002`, the ranker), `leakage.test.ts` (`HIST-006`, bars → episodes), and
  `backtest.leakage.test.ts` (`BACK-002`, the whole chain through to the stored rows).
- **`eligibleCandidates` (`similarity.ts`) is the only place conditions 2 and 4 exist**,
  and both `findAnalogues` and `pointInTimeBaseRates` call it. That is what makes edge's
  numerator and denominator the same population (`METHODOLOGY.md §10`, "the same eligible
  history"). Do not re-filter in either caller.
- ⚠ **The SSH tunnel drops silently and often**, killing long jobs with `ECONNRESET` or
  `ECONNREFUSED` mid-run — and plain `ssh -f -N -L …` reports success while the forward is
  dead. Use:
  `ssh -o ServerAliveInterval=30 -o ServerAliveCountMax=6 -o ExitOnForwardFailure=yes -f -N -L 5433:127.0.0.1:5433 vps5`
  and probe with a one-row query before starting anything long.
- ⚠ **There is now ONE base rate** (`ADR-020`, `PROD-002`). Display and the backtest both
  compute over the eligible pool at `t`; the all-history `base_rates` view is a diagnostic
  with no reader. The backtest is still forbidden the view three ways — no connection, a
  runtime guard, and `test/base-rates.test.ts`. **Two `n_eff` units exist instead**, and
  every published figure carries which one it is: `disjoint_window` `⌊N/H⌋` for a base
  rate, `episode` for the conditional figure. `/methodology` has to explain that.
- `episodeStatistics()` returns `n`, `n_eff`, episode-weighted `p̂`, and
  `pHatDayWeighted` — the last one carried *only* so the wrong number stays visible.
  Nothing may publish it as a probability.
- `packages/core/src/probability.ts` owns the surface. `outcomeFrequencies(days, H)`
  returns `{ n, nEff, touch[], endAbove[] }` — **two arrays, two cell types, no merged
  `probability` field**, and `flag` is `keyof TouchFlags` so serving a touch cell from an
  ending flag does not compile. Every cell carries `ci`.
- **`episodeInterval` takes no sample-size parameter** — it reads `nEff` off the
  statistics, so `n` has nowhere to get in. Since `PROD-002` it has **two** callers,
  `outcomeFrequencies` (conditional, `nEff` = episodes) and `publishableBaseRates` (base
  rate, `nEff` = `⌊N/H⌋`), and its parameter is the structural minimum `IntervalBasis`.
  **The decision between `n` and `n_eff` is still made in exactly one place — inside
  `episodeInterval`.** Do not add a third caller, and never add a sample-size argument.
- **`z = 1.96` exactly**, not 1.959964. `METHODOLOGY.md §5.3` pins it and the doc's two
  printed intervals only reproduce at 1.96.
- `wilsonInterval` snaps its bounds into `[0,1]` and around `p̂`, by at most an ulp,
  because in doubles the interval can otherwise **exclude its own point estimate**
  (`high = 0.9999999999999999` at `p̂ = 1, n = 21`). Anything past 1e-9 is refused, not
  clamped. So `low ≤ p̂ ≤ high` holds without a tolerance — rely on it.
- **`publishAnalysis(frequencies, baseRates)` is the only way to get a payload**, and
  `baseRates` is REQUIRED — `ADR-012` says dropping edge should take deliberate work, so
  it is not droppable by omitting a parameter.
- **Numeric and bigint arrive from Postgres as STRINGS.** `avg(bool::int)` gave
  `"0.79257010696733159873"`; JavaScript's `-` would have coerced it and shipped a string
  in a numeric field. Cast at the boundary — `::float8`, `::int` — as every other query
  here does.
- **The gate lives in `evidence.ts` and nowhere else.** `directionScore` still returns a
  number at `n_eff = 3` by design; `publishAnalysis` is what withholds it. Anything that
  displays or serialises reads `published`, never `frequencies` — `PROB-004` needs the
  ungated `pHat` to compute edge, which is why both are on `AnalogueLookup`.
- **A fixture where `n === n_eff` cannot test anything that distinguishes them.** Gating
  on `n` instead of `n_eff` passed all 34 of `PROB-003`'s first-draft tests for exactly
  that reason. Clustered fixtures now cover it; write them that way in `PROB-004` and
  `BACK-*` too.
- ⚠ **`API.md` line 82 contradicts `PROB-003`** — it says `directionScore` is `null` when
  evidence is `INSUFFICIENT`, where `TASKS.md` and `METHODOLOGY.md §6` require it absent.
  Implemented as absent; the doc is flagged, not edited. Fix it before `API-004`.
- Every cell of one horizon carries the same `n` and `n_eff` — episodes depend on the
  dates and `H`, never on the outcome. That is asserted, and it is why one interval
  formula applies uniformly across the surface.
- **`assertTouchDominates` cannot see a touch cell served from its own paired ending
  flag** — that reads as equality, which is legal. Two tests cover it instead. Do not
  "simplify" the audit-trail test that compares each cell's episode count against the
  days whose named flag is true.
- `npm run analogues -- --ticker=NVDA --date=2026-09-04` prints all four horizons;
  `--horizon=30` prints one. `npm run levels` also runs against production today.

Nothing is open in Phases 0–3. `FOUND-009` was closed 2026-09-09, so a job now refuses
to run against a stale `core` build rather than silently using it.
