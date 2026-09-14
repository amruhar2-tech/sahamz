# Sahamz — Task Board

**The single source of task status.** Update the status line as you go; do not track
progress anywhere else.

**Status:** `BACKLOG` → `PLANNED` → `IN_PROGRESS` → `BLOCKED` → `REVIEW` → `DONE`
**Model:** `SONNET` (default) · `OPUS` (silently-wrong-able — see `docs/AI_DEVELOPMENT.md §3`)

Only the planner changes a task's scope. An implementer may set `BLOCKED` with a reason
at any time, and should rather than guess.

| Phase | Tasks | Done | Gate |
|---|---|---|---|
| 0 Foundation | 9 | **9** | — |
| 1 Data | 12 | **9** | **G1 ✔** |
| 2 Indicators | 4 | **4** | — |
| 3 Similarity | 7 | **7** | **G2 ✔** |
| 4 Probability | 4 | **4** | — |
| 5 Backtest | 11 | **11** | **G3 ✔** |
| 6 API + UI | 15 | **15** | — |
| — Pivot | 3 | **2** | — |
| 7 UX | 8 | **8** | **G4 ✔** (2 human checks open) |
| 8 Deploy | 8 | **8** | — |
| 9 The reader | 2 | **1** | — |
| Ongoing | 4 | **1** | — |
| **Total** | **87** | **79** | |

---

## Phase 0 — Foundation

**FOUND-001** · Monorepo scaffold · `SONNET` · deps: — · `DONE`
npm workspaces per `ARCHITECTURE.md §2`; TS strict everywhere; shared tsconfig; Vitest.
✔ `npm run typecheck` and `npm test` pass at root and in every workspace.

**FOUND-002** · Docker + Postgres · `SONNET` · deps: 001 · `DONE`
`docker/compose.dev.yml`, `compose.prod.yml`, `Dockerfile.api` (multi-stage), tuned
`postgres.conf` (`shared_buffers=192MB`, `work_mem=8MB`, `max_connections=20`).
✔ `docker compose up -d db` works; **bound to `127.0.0.1:5433`**; healthcheck green; data persists across restart.
> **Closed 2026-09-08** by a real deployment on `vps5`: `compose up -d db` running and
> healthy, bound to `127.0.0.1:5433`, 87,704 bars surviving a full `compose down` + `up`
> on the named volume. Two real bugs were found only by running it — see the commit.
> The `api` service still awaits `API-001`.

**FOUND-003** · Migration runner + schema · `SONNET` · deps: 002 · `DONE`
All DDL from `docs/DATA_MODEL.md` as numbered SQL. `npm run db:migrate`, idempotent.
✔ Fresh DB migrates clean; re-run is a no-op; every CHECK constraint present; `UPDATE`/`DELETE` revoked on `predictions` and `prediction_outcomes`.

**FOUND-004** · Config + secrets · `SONNET` · deps: 001 · `DONE`
Zod-validated env loader; `.env.example` with placeholders only; `.gitignore`.
✔ Missing required var fails at boot with a named error, not at first use.

**FOUND-005** · Core purity guard · `SONNET` · deps: 001 · `DONE`
ESLint `no-restricted-imports` banning `pg`, `node:fs`, `fetch`, `Date.now` in `packages/core`.
✔ A deliberate violation fails CI. Include that test.

**FOUND-006** · Design-system + language enforcement · `SONNET` · deps: 001 · `DONE`
CI greps for every ban in `DESIGN_SYSTEM.md §1` and `PRD.md §7`; `npm run check:contrast`
recomputes every token ratio against `--bg`.
✔ A planted `bg-gradient-to-r` fails CI. A planted contrast regression fails CI.

**FOUND-007** · CI pipeline · `SONNET` · deps: 001–006 · `DONE`
`.github/workflows/ci.yml` per `DEPLOYMENT.md §8`, Postgres service container,
`MARKET_DATA_PROVIDER=mock`. Greps the built bundle for the Tiingo token pattern.
✔ CI green on a clean checkout with **no API key present**.
> **Closed 2026-09-08.** CI is green on GitHub: run `34243826187`, both jobs.
> Its first two runs failed for real reasons — `compose.prod.yml` reads a gitignored
> `.env`, and a lint error — which is what a CI that actually checks things looks like.

**FOUND-008** · Mock provider + fixtures · `SONNET` · deps: 001 · `DONE`
`MarketDataProvider` interface (`DATA_INTEGRITY.md §3`) + mock backed by committed
fixtures, including the seven golden splits and known-bad rows for validator tests.
✔ Full pipeline runs offline. **Fixtures are real recorded data, never invented numbers.**

**FOUND-009** · A job must never run against a stale `core` build · `SONNET` · deps: 001 · `DONE`
`@sahamz/core` resolves to `dist/`, so `npm run compute` after editing `packages/core`
silently computes with the **old** code and writes the result to production. Vitest
imports core by relative path and therefore cannot see the problem — the tests are green
on the new code while the job runs the old.
✔ A job run against an out-of-date `dist` either rebuilds first or **fails loudly** ·
never computes silently with stale code · demonstrate it: edit core, run the job without
building, watch it refuse.
> **Closed 2026-09-09.** `packages/jobs/src/build-guard.ts`, 15 tests. Every CLI command
> calls `assertFreshBuild()` before it opens a connection.
>
> **A `pre*` npm script was rejected as the fix.** `precompute` fires for
> `npm run compute` and is walked straight past by
> `npx tsx packages/jobs/src/cli.ts compute` — which is how these jobs actually get run
> while developing, and is how the original bug was hit. The guard has to sit where the
> job does, so it is a runtime check.
>
> **It refuses rather than rebuilding.** An implicit rebuild fixes the symptom and hides
> the cause, and a job that occasionally takes twenty silent extra seconds is its own
> small mystery. The message names the stale package, both timestamps, `npm run typecheck`
> and this task. No environment-variable escape hatch — that is how this comes back.
>
> Test files are excluded from the source side, because `tsc --build` does not emit for
> them and a guard that fires on every touched test gets an escape hatch added within a
> week. A tree with no `src` — a built image — passes.
>
> Demonstrated end to end: fresh build runs; `touch packages/core/src/features.ts` then
> the same job **exits 1** with the message, via `npx tsx` and via `npm run` alike;
> `npm run typecheck` restores it.

---

## Phase 1 — Data · Gate **G1**

**DATA-001** · Tiingo adapter · `SONNET` · deps: FOUND-008 · `DONE`
Token bucket 40/hr; 429 backoff 1→16s ×5; no Tiingo field name escapes the adapter.
✔ Contract tests against fixtures; rate limiter unit-tested; adapter swap changes nothing downstream.

**DATA-002** · Row validation · `SONNET` · deps: DATA-001, FOUND-003 · `DONE`
All of `DATA_INTEGRITY.md §4.1`; failures → `data_quarantine` with raw payload.
✔ Every rule has a failing-case test. **No repair path exists in the code.**

**DATA-003** · Series anomaly detection · `SONNET` · deps: DATA-002 · `DONE`
`§4.2` table → `data_quality_events`. Unrecorded-split detection blocks the run.
✔ Synthetic 45% jump with `splitFactor=1` blocks; a real earnings gap flags without blocking.

**DATA-004** · Adjustment engine · **`OPUS`** · deps: DATA-002 · `DONE`
Derive `sa_*` and `ta_close` per `METHODOLOGY.md §1`; store `cum_*_factor`; all five
assertions from `DATA_INTEGRITY.md §4.3`. **`F ← F / splitFactor`, applied *after* the
split row.** Never round a split factor (AAPL 2014 is `7.000007`).
✔ Eight golden splits continuous in `sa_close`, discontinuous in `close` · factor continuity holds to 1e-9 across full history · **feeding derived output back in is a no-op** · assertions runnable as SQL against production.
> **Closed 2026-09-08.** Run over all 12 tickers, 87,704 bars. All seven assertions in
> `packages/db/assertions.sql` PASS against production. Formulating those assertions
> correctly against *stored* data required two corrections — see `DATA_INTEGRITY.md §4.3`.
✔ **Zero-dividend cross-check** — for AMZN and TSLA (no dividends in their entire history) derived `sa_close` must equal Tiingo's `adjClose` to **1e-8 relative**. Verified 2026-09-08: actual agreement is 4.8e-10 and 3.2e-11. This independently validates *both* our derivation and Tiingo's CRSP adjustment, because the two are computed by completely different routes. NVDA (55 dividends) must **fail** the same check — up to 9.2% in 1999 — confirming the test discriminates. Tolerance is 1e-8 not 1e-9 because Tiingo rounds `adjClose` to 4 decimals.

**DATA-005** · Ingestion pipeline · `SONNET` · deps: DATA-001…004 · `DONE`
`--full` / `--daily`; upsert; per-ticker atomic; `ingestion_runs` row per run.
✔ **Re-running changes zero rows (checksum before/after)** · interrupted run leaves no partial ticker · run recorded with counts and timing.
✔ **A new split in a daily run triggers full-history re-derivation of `cum_*_factor`**, not just the appended bars. Test: ingest history up to the day before a known split, then ingest the split day, then assert factor continuity across the *whole* series. Appending naively leaves every older bar wrong by the split factor while `raw` stays correct — so charts look fine and every return statistic is silently broken. See `DATA_INTEGRITY.md §3`.

**DATA-006** · Trading calendar + coverage · `SONNET` · deps: DATA-005 · `DONE`
Derived calendar (`§4.4`); per-ticker coverage; `<99.5%` → `INCOMPLETE`.
✔ Analysis queries exclude non-`OK` tickers · **adding a ticker is a DB row + one ingest, no code change** (test it).

**DATA-007** · Yahoo reconciliation · `SONNET` · deps: DATA-005 · `DONE`
`DATA_INTEGRITY.md §5` — seeded sampling, ratio-based adjusted comparison, thresholds,
`reconciliation_runs`.
✔ Injected 1% divergence is caught · Yahoo down → `SKIPPED`, never a false pass · **compares adjusted-ratio change, not absolute adjClose**.

**DATA-008** · Backfill 12 tickers · `SONNET` · deps: DATA-006, 007 · `DONE`
✔ All 12 `OK` · full history · zero unacknowledged blocking flags · reconciliation passed or every divergence individually explained in the log.
> **Closed 2026-09-09.** 87,704 bars, 12/12 `OK`, 0 quarantined, all seven SQL assertions
> PASS, a repeat run changes **0 rows**, and reconciliation against Yahoo shows
> **0.00% divergence on the recent 500-day census for every ticker**.

**DATA-010** · Exclude flagged bars from analysis · `SONNET` · deps: DATA-007 · `BACKLOG`
Reconciliation found six isolated bad bars in Tiingo (see `DATA_INTEGRITY.md §5`).
Today a date-level `BLOCKING` event is recorded but nothing downstream reads it.
✔ A bar with an unacknowledged blocking event is excluded from indicators, features and outcomes · the exclusion is visible on `/data` · a ticker is NOT disabled wholesale for one bad bar.
> META 2016-06-02 carries a phantom high of 135.60 against a 118.93 close. `sa_high`
> drives probability-of-touch, so until this ships that bar can report "touched +5%" on
> a day it did not.
> **Widened 2026-09-09 by `HIST-001`:** `features` is now populated over every stored
> bar, flagged ones included. Excluding a bar mid-series also shifts the expanding
> percentile pool for every later date, so this task must re-run `npm run compute`, not
> just filter at query time.

**DATA-012** · **GOOGL is the only ticker whose reconciliation fails, and the cause is not yet established** · `OPUS` · deps: DATA-007 · `BACKLOG`
Opened 2026-09-14 when the owner asked why GOOGL carries the only `FAILED` badge.

**What is MEASURED.**
1. Of 700 sampled days, **110 diverge on close**. Every other ticker is 0–8. It is a
   pattern, not noise, and not Yahoo being flaky.
2. GOOGL carries one extraordinary row — the 2014 Class C distribution, which **Tiingo
   encodes as a cash dividend of `567.97166850` on a close of `571.50`**, 99.4% of the
   share price. No other ticker in the universe has anything like it.
3. **Our adjustment across that row is a factor of 1.9939** — `sa_close/close` is
   `0.025077` before 2014-04-03 and `0.050000` after. That is a 2-for-1, which is what the
   event economically was: every holder received one Class C share. **The dividend encoding,
   run through the ordinary dividend adjustment, lands within 0.4% of the share-split
   answer.** So the pre-2014 series is NOT off by the two orders of magnitude the
   divergence figure suggests at first reading.
4. `DATA-008`'s recent 500-day census is still **0.00%** for GOOGL. Whatever this is, it is
   historical.

**What is NOT established, and must not be asserted until it is.**
- **That the 2014 row causes the 110 close divergences.** It is the obvious suspect and
  points 2 and 3 make it plausible, but nothing here measures it. The reconciliation stores
  only the worst divergence, not the list of dates, so "are the 110 all before 2014-04-03?"
  cannot be answered from the database as it stands.
- **What the 0.994 figure even is.** `max_divergence_pct` is a FRACTION despite its name —
  0.994 is **99.4%, not 1%** — and `API.md` line 295 records that the worst difference is
  taken **over every compared field, volume included, without recording which**. On
  `2006-12-04` a 99.4% volume difference between two providers is entirely ordinary. It may
  have nothing to do with price.

> 🔴 **THIS ENTRY WAS FIRST WRITTEN ASSERTING THE CAUSAL STORY AS FACT**, from points 1 and
> 2 alone, with the 0.994 read as 1%. Points 3 and 4 then contradicted the magnitude and
> `API.md` contradicted the unit. **The suspect was right and the conclusion was not
> earned** — which is the same failure `ADR-016` and `ADR-017` were built to prevent one
> layer up, arrived at from the other direction.

✔ **First, make the divergence answerable**: record which dates diverged and on which
field, not just the worst. Until then every explanation of GOOGL is a story.
✔ Then decide **which series is right**. Tiingo's encoding is defensible and so is Yahoo's,
and `DATA-004`'s zero-dividend cross-check cannot arbitrate because GOOGL pays dividends.
✔ Either way the divergence must stop being reported as an *unexplained* failure:
`DATA_INTEGRITY.md §5` asks for "zero or individually explained in the log".
✔ `npm run rederive` is the tool if the derivation changes — no provider call, and the raw
bars are not in doubt.

> ⚠ **Nothing downstream is obviously wrong, and one property is worth knowing before
> anyone panics**: a uniform multiplicative factor over a price segment leaves percentage
> moves unchanged, and the published claim is "did it touch +5% within 30 bars". A
> segment-wide scale error would therefore be invisible to the base rate. What would NOT be
> invisible is a wrong factor **at** the boundary, which is what point 3 measures — and it
> measures 1.9939 against an expected 2.

> ⚠ **The badge on the dashboard says `Rekonsiliasi gagal`, which a reader can neither
> understand nor act on** — `UX-008`. Two separate problems: this task is whether the number
> is right; `UX-008` is whether the words mean anything.

**DATA-009** · Account-wide rate limiter · `SONNET` · deps: DATA-001 · `BACKLOG`
Persist the token bucket (a `provider_requests` table) so the limit spans processes.
Found 2026-09-08: the bucket is in-process, so each CLI invocation starts full and
several backfills in one hour exceeded Tiingo's 50/hour. Failure mode was correct — loud,
with no data loss — but the limiter is not account-wide.
✔ Two consecutive CLI runs share one budget · a run that would exceed it waits rather than 429s.
> Not urgent: a daily run is 12 requests against 50/hour. `npm run rederive` already
> avoids the provider entirely for derivation changes.

> **G1 review** — reconciliation actually ran against real data; adjustment assertions
> pass on the real series, not only on fixtures.

---

## Phase 2 — Indicators

**IND-001** · Indicator core · **`OPUS`** · deps: FOUND-001 · `DONE`
Every indicator in `METHODOLOGY.md §2`, pure, in `packages/core`.
✔ **RSI/ATR use Wilder's RMA, not EMA** · **Bollinger uses population stdev** · EMA seeded with SMA · warm-up returns `null`, never `0` · no clock, no IO.

**IND-002** · Reference vectors · `OPUS` · deps: IND-001 · `DONE`
Committed CSV: 300 real bars + expected outputs, generated from an independent
reference implementation and **manually spot-checked against a TradingView chart**.
✔ Every indicator matches to **1e-6** · the provenance of the vectors is documented in the fixture file.

**IND-003** · Indicator persistence · `SONNET` · deps: IND-001, FOUND-003 · `DONE`
Compute on `sa_*`, store per `feature_version`, incremental.
✔ Recompute is deterministic and idempotent · `NULL` stored during warm-up.

**IND-004** · Forward outcomes · `SONNET` · deps: IND-003 · `DONE`
Populate `outcomes` for H ∈ {7,14,30,60} per `DATA_MODEL.md §4`.
✔ **Row exists only when the horizon is fully realised** · touch flags from `sa_high`/`sa_low` · `fwd_return_ta` from `ta_close` · `end_date` stored, not derived.

---

## Phase 3 — Similarity · Gate **G2**

**HIST-001** · Feature construction · `SONNET` · deps: IND-003 · `DONE`
The ten features of `METHODOLOGY.md §3`; unit-range CHECK enforced.
✔ All in `[0,1]` · rows only where every feature is non-null.
> **Closed 2026-09-09.** 84,691 feature rows over all 12 tickers. Every ticker yields
> exactly `bars − 251` rows — the 252-bar warm-up — except INTC, which yields one fewer:
> **1981-08-10 traded zero volume**, so `ln(RVOL)` does not exist and the bar is
> correctly ineligible rather than defaulted. `bar_index` verified against the full-history
> ordinal on all 84,691 rows (0 mismatches). Recompute changed **0 feature values**
> (checksum before/after). A planted `f_momentum = 1.5` is refused by the CHECK.
>
> **The percentile mapping is point-in-time from the start.** Writing a full-history
> ranker as an interim step and fixing it in `HIST-002` was rejected: the leak leaves
> every value inside `[0,1]`, so the unit-range CHECK passes and nothing downstream
> could tell the difference. Verified on production data — 24 stored vectors across
> AAPL/INTC/PLTR/GOOGL reproduce **bit-identically** from a dataset truncated at their
> own date, including AAPL bar 252 with 11,271 later bars removed. A deliberately leaky
> ranker fails 8 of the 17 unit tests, demonstrated rather than assumed.
> `HIST-002` still owns the exhaustive proof and the efficiency work; `HIST-006` owns
> the shuffle-future and analogue-date tests.

**HIST-002** · Point-in-time percentile ranking · **`OPUS`** · deps: HIST-001 · `DONE`
Expanding-window rank using dates ≤ t **only**.
✔ **Truncating the dataset at t yields a bit-identical vector for t** · efficient over ~6k bars · a deliberately leaky implementation fails the test (write that test first).
> **Closed 2026-09-09.** `packages/core/src/features.leakage.test.ts`, 14 tests.
>
> **The leaky variants were written first and each one is proved to fail.** Three of
> them, all of which keep every output inside `[0,1]` and pass the database CHECK:
> full-history rank, `<= t+1` instead of `<= t` (one character, one bar of the future on
> every prediction date), and global min-max. Measured detection over a 600-bar series:
> **348/349 eligible dates** catch the first two, 228/349 catch min-max, **0/349** false
> positives on the correct ranker. The one miss is the last eligible date, where
> truncation removes nothing and no test could catch anything.
> `computeFeatures` gained an injected-ranker seam for exactly this and nothing else;
> a test asserts the default is the correct ranker so no production path can drift.
>
> **Truncation is exhaustive, not sampled** — every eligible date in the test series,
> plus "the future is scaled / shuffled / deleted" as three independent destructions.
> On production data, **348 stored vectors across all 12 tickers reproduce
> bit-identically** from a dataset truncated at their own date, 1980–2026, 0 mismatch.
>
> **Efficiency: 6ms** for 7 features over 6,000 bars, 24ms at 12,000, 46ms on a strictly
> descending series (the worst case for insertion). Sorted-array insertion was kept over
> a Fenwick tree deliberately: the tree needs coordinate compression over the whole
> series up front — the exact shape of a leak, even though its counts are identical —
> and at 11,713 bars for the deepest history the speed is not needed. The complexity is
> `O(n²)` element moves with a memmove-sized constant, and the doc comment now says so
> rather than implying an asymptotic win. A committed test asserts the shipped ranker
> stays >10x ahead of the point-in-time-correct rescan it would be "simplified" into.
>
> One test was **deleted rather than loosened**: `scales sub-quadratically` failed at
> 4.4x, correctly — the implementation is quadratic in memmove. Widening the threshold
> would have made a false claim pass.

**HIST-003** · Similarity search · **`OPUS`** · deps: HIST-002, IND-004 · `DONE`
Weighted Euclidean, `sim = 1 − d/√10`, top-250, drop `<0.80`, all four candidate
conditions — **including `d + H < q`**.
✔ No returned analogue has `end_date ≥ query_date` · same-stock pool only · returns real n, and **the threshold is not tuned to inflate it**.
> **Closed 2026-09-09.** `packages/core/src/similarity.ts` + `packages/jobs/src/analogues.ts`,
> 18 tests. `npm run analogues -- --ticker=T --date=YYYY-MM-DD [--horizon=30]`.
>
> **The leak-critical filter is enforced in the pure core, not in the SQL.** The query
> pre-filters on `bar_index` and `end_date` only so a 46-year history does not cross the
> process boundary in full; `findAnalogues` re-asserts both conditions on everything it
> is handed. `BACK-001` runs the same core function from the backtest, and a predicate
> that lives only in a WHERE clause is one that has to be written correctly twice.
> Verified by feeding the core the deliberately leaky `d < q` pool on production data:
> **48 searches across all 12 tickers admitted 1,413 candidates whose outcome window was
> still open, and the core rejected every one. 0 violations.** Condition 4 is strict —
> a window closing *on* the query date is rejected, and a test pins that boundary.
>
> **n is reported as it is.** NVDA 2026-09-04 returns the full 250 from a 6,418 pool;
> PLTR 2026-03-11 returns **8**, PLTR 2025-03-19 returns 20, META 2018-12-04 returns 58.
> Nothing widens the 0.80 floor to fill those out. Pool sizes reproduce the "eligible
> analogues" column measured in `plans/current-plan.md` exactly (NVDA 6,418, PLTR 960).
>
> Two things settled while implementing:
> **Similarity normalises by `√(Σw)`, not a hardcoded `√10`.** Identical for v1, where
> all ten weights are 1 and `Σw = 10` exactly — so this is not a methodology change —
> but it stops a future `features-v2` with unequal weights from silently producing a
> "similarity" outside `[0,1]`.
> **Take-then-drop and drop-then-take cannot disagree.** `sim` is strictly decreasing in
> `d`, so the distance sort already separates above-floor from below-floor. The doc's
> order is followed anyway; no test claims to distinguish them, because none can.

**HIST-004** · Episode clustering / `n_eff` · **`OPUS`** · deps: HIST-003 · `DONE`
`METHODOLOGY.md §5.2`: cluster on gaps > H; `p̂` = mean over episodes; `n_eff` = episode count.
✔ Worked example from the doc reproduces exactly · `n_eff ≤ n` always · consecutive dates collapse to one episode · **`p̂` is episode-weighted, not day-weighted**.
> **Closed 2026-09-09.** `packages/core/src/episodes.ts`, 13 tests. The §5.2 figure —
> six dates, H=30, three episodes — is reproduced as a test rather than paraphrased.
>
> **The gap is measured in TRADING BARS.** `Analogue` now carries `bar_index` for this.
> Thirty trading bars is about forty-two calendar days, so a date-subtraction rule with
> a threshold of 30 splits episodes that belong together, inflates `n_eff`, and narrows
> every interval — ADR-007's failure reached by a different route. A test pins a pair
> 25 bars but 37 calendar days apart as **one** episode.
>
> **Measured on production, 36 searches across 12 tickers, H=30:**
> | | |
> |---|---|
> | mean `n / n_eff` | **15.0x** (max **99x** — PLTR, where 198 analogue days are one 197-day run) |
> | CI narrowing avoided | **√15.0 ≈ 3.9x**. ADR-007's `√H` = 5.5x is the maximal-overlap bound; 3.9x is what the real data does |
> | mean \|p̂ episode − p̂ day-weighted\| | **7.5 pp**, max **30.6 pp** (META: 44.1% episode-weighted vs 74.7% day-weighted) |
> | `n_eff < 10` gate | **11 of 36 suppressed.** On raw `n` only 2 of 36 would have been — 34 would have read "Bukti kuat" |
>
> The last row is the whole product. Day-weighting would have shown a confident
> probability on 34 of 36 queries; the honest count is four. The difference runs in
> **both** directions (WDC +16.4pp, META −30.6pp) — episode weighting is not a haircut,
> it stops one long cluster outvoting every other event.
>
> `EpisodeStatistics` carries `pHatDayWeighted` alongside `pHat`. Nothing may use it as
> a probability; it exists so the wrong number stays visible in tests and on
> `/methodology` rather than being something that can quietly come back.

**HIST-005** · Levels engine · `SONNET` · deps: IND-003 · `DONE`
`METHODOLOGY.md §8` swing detection + 1.5×ATR clustering, ≥3 touches.
✔ Deterministic · no level implies an action anywhere in the output.
> **Closed 2026-09-09.** `packages/core/src/levels.ts`, 21 tests.
> `npm run levels -- --tickers=NVDA` (all `OK` tickers by default).
>
> **No level implies an action**, asserted on the output shape rather than by review: a
> test scans every emitted key against `entry|target|stop|buy|sell|signal|recommend|`
> `advice|action|zone|risk|reward` and every value against its allowed set. A level has a
> `position` — `below` or `above`, a fact about arithmetic — not a role. `API.md §4`
> maps `below` → `"support"` at the boundary, so the connotation is applied once, in one
> place, rather than baked into the engine.
>
> Two choices §8 leaves open, decided and documented:
> **Lookback is 756 trading bars**, not three calendar years — §2 pins that convention
> and calendar dates would make the window vary with holidays.
> **Linkage is centroid, not single.** §8 names agglomerative clustering and a threshold
> but not the linkage, and it is load-bearing: under single linkage a run of gaps each
> just under the threshold chains into one cluster many multiples of it wide. A test
> pins 100/108/116 at threshold 9 producing two clusters, not one 16-wide "level".
>
> A swing is not confirmed in the last 5 bars — nothing has printed after it yet, and
> treating it as confirmed would be a small look-ahead of the kind §9 forbids.

> ⚠ **Finding for the planner — `METHODOLOGY.md §8` threshold, not a defect in this task.**
> The merge threshold is an ABSOLUTE price distance, `1.5 × ATR14 **at current price**`,
> applied to swings from dates when the price was a fraction of today's. Measured cluster
> width as a share of the level's own price:
>
> | | top cluster spans |
> |---|---|
> | AAPL, NVDA (near where they traded) | **4–9%** — sensible |
> | TSLA | 12–19% |
> | **PLTR** | **68.4%** — $13.68–$27.50 reported as one level at "20.22", 29 touches |
>
> PLTR rose roughly 8x inside the lookback, so today's ATR of 8.53 is ±32% of its 2023
> price. That is a price *region*, not a level, and because §8 step 3 ranks by touch
> count it lands **first**, 88% below the current price, ahead of every nearby level.
> Shipped to spec — changing the rule is not an implementer's call (`AI_DEVELOPMENT.md §4`
> rule 5). A proportional threshold (ATR as a fraction of price *at the swing's own date*)
> would make clusters uniformly ~5–10% wide, but it is a methodology change and needs an
> ADR. Relevant to `UI-007`, which will render whatever ranking §8 produces.

**HIST-006** · Leakage tests (features) · **`OPUS`** · deps: HIST-002, 003 · `DONE`
Truncation test, shuffle-future test, analogue-date assertion.
✔ **A deliberately leaky variant fails these tests** — demonstrate it, don't assume it.
> **Closed 2026-09-09.** `packages/core/src/leakage.test.ts`, 14 tests.
>
> **The suite runs the whole chain**, not one stage at a time —
> `bars → indicators → features → candidates → analogues → episodes`. The per-stage
> suites (`features.leakage.test.ts`, `similarity.test.ts`) both pass while a leak lives
> in the seam between them, which is why this one exists on top of them.
>
> The future is destroyed four ways — **truncated, scaled ×5, reversed, flattened** —
> and the result for `t` must be identical every time. Analogue *dates* are compared, not
> counts: a count can coincide, an identity list cannot.
>
> **`packages/jobs/src/analogues.ts` is unchanged by all of this**, because the filter it
> depends on lives in core (`HIST-003`) — which is the point of putting it there.

**HIST-007** · Levels merge threshold — absolute or proportional · **`OPUS`** · deps: HIST-005 · `DONE`
**Needs an ADR before any code.** `METHODOLOGY.md §8` merged swing prices at
`1.5 × ATR14` **at current price** — an absolute distance applied to swings from dates
when the price was a fraction of today's.
✔ Decide, in `DECISIONS.md`, between keeping the absolute threshold and moving to a
proportional one · whichever wins, the losing option's measured behaviour is recorded,
not deleted · if it changes, `METHODOLOGY.md §8` is edited first and `HIST-005` re-run.
> **Closed 2026-09-09 — `ADR-015`, proportional wins.** `METHODOLOGY.md §8` edited
> first, then the code, then `HIST-005` re-run against production.
>
> **The finding was far larger than the PLTR case that surfaced it.** Measured over all
> 12 tickers, 109 levels — cluster width as a share of the level's own price:
>
> | | absolute (old) | proportional (new) |
> |---|---|---|
> | levels found | 109 | **143** |
> | span p50 / p90 | 7.0% / 19.0% | **4.5% / 10.1%** |
> | span worst | **107.0%** — WDC, at 48.50, from **52 touches** | **16.5%** |
> | wider than 20% of their own price | **10** | **0** |
>
> A level whose members span more than its own price is not describing anything. And it
> is **self-amplifying**: §8 step 3 ranks by touch count, over-merging inflates touch
> count, so the most degenerate cluster is the one the UI shows first. It survived review
> because it looks perfectly correct on AAPL (2.1× over the lookback) and MSFT (1.8×) —
> it only misbehaves where the stock moved, which is where the reader needs it most.
>
> The new rule **agrees with the old one exactly at the current price**, since the
> fraction is derived from it, so nearby levels — the ones that matter — are unchanged.
> It also finds *more* levels: the mega-clusters were absorbing genuine distinct ones.
> PLTR's top level went from a 29-touch blob at 20.22 spanning $13.68–$27.50 to
> **163.94, 12 touches, 6% below the current price**.
>
> **Both forms remain in the code and both are tested.** `mergeScale: 'absolute'`
> reproduces the table above. A decision whose alternative can no longer be run is a
> decision nobody can check.
>
> Still true and NOT changed here: §8 step 3 ranks by touch count, so on a stock that
> ranged 29× (WDC) the top entries are still distant levels with many touches. That is
> the specified ranking, it is now made of honest clusters, and how `UI-007` presents it
> is a separate question.

> **G2 review** — confirm the leakage suite genuinely tests leakage rather than passing
> vacuously. Introduce a leak on purpose and watch it fail.
>
> **Evidence assembled 2026-09-09. The gate decision is the planner's.**
>
> *Does the suite actually fail?* Four leaks were introduced into the **shipped source**
> — not into a test fixture — and the suite run each time:
>
> | Mutation | Tests that failed |
> |---|---|
> | `similarity.ts` — condition 4 becomes the obvious `d < q` | **10** |
> | `features.ts` — percentile ranks against the full history | **14** |
> | `episodes.ts` — gap measured in calendar days, not trading bars | **7** |
> | `episodes.ts` — `p̂` weighted by day, not by episode | **2** |
>
> Source restored: **233/233 pass**. The last row is the thinnest coverage in the suite
> and is worth knowing; both failing tests are direct and targeted, but a fifth
> independent check on `p̂` weighting would not be wasted.
>
> *Is it real on real data?* The full pipeline was rebuilt from raw bars, truncated at
> the query date, for **24 query dates across all 12 tickers**: every analogue set,
> similarity, `n`, `n_eff` and `p̂` came back **bit-identical**, and **no analogue's
> outcome window reached the query date**. Separately, feeding the core the leaky
> `d < q` pool over 48 production searches admitted **1,413** not-yet-closed candidates
> and the core rejected every one (`HIST-003`).
>
> *Is `n_eff` real?* Measured, not asserted: mean `n / n_eff` is **15.0x** over 36
> production searches and reaches **99x** on PLTR. Under the `n_eff < 10` gate 11 of 36
> queries are suppressed where raw `n` would have suppressed 2 (`HIST-004`).
>
> **Phase 3 is complete.** `HIST-007` closed as `ADR-015` before the gate. Nothing in
> Phase 3 is open.

---

## Phase 4 — Probability

**PROB-001** · Outcome frequency · `SONNET` · deps: HIST-004 · `DONE`
Touch and end-above, per horizon and target, episode-weighted.
✔ **Touch and end-above never share a code path or a field name** · touch ≥ end-above always holds.
> **Closed 2026-09-09.** `packages/core/src/probability.ts` + 25 tests;
> `packages/jobs/src/analogues.ts` generalised from its two-flag demonstration.
> `npm run analogues -- --ticker=NVDA --date=2026-09-04` now prints all four horizons;
> `--horizon=30` still prints one.
>
> **The surface is 4 horizons × 9 cells.** Touch carries ±5% and ±10%; ending carries
> those four plus **0**, which is `end_up0` and is what the direction score is built on
> (§6). There is no touch cell at 0 — "did it touch 0%" is not a question.
>
> **Separation is structural, not a convention.** Two target tables written out
> separately, two cell types discriminated by a `metric` literal, two arrays on the
> result, and two flag interfaces whose keys (`touchUp5` / `endUp5`) cannot collide.
> There is **no merged `probability` field** for a caller to read without having decided
> which question it asked. Serving a touch cell from an ending flag is a **compile
> error**: `flag` is `keyof TouchFlags`, and the attempt produces three TS2322/TS2345s.
>
> **What is shared, deliberately, is the episode partition.** Episodes depend on the
> analogue dates and `H`, never on the outcome, so every cell of one horizon has the same
> `n` and the same `n_eff` — asserted, because two cells of one horizon that disagree on
> `n_eff` were clustered over different day sets and are not comparable.
>
> **`touch ≥ end_above` is checked on every call**, not only in tests — a day that
> closed at or beyond the target must have traded there, so the ending flag implies the
> touch flag on the same row. No tolerance is used and none is needed: the per-episode
> rates share a denominator and IEEE addition is monotone, so an ordering that holds term
> by term survives the sum.
>
> *Measured on production*, 288 searches over all 12 tickers × 6 dates × 4 horizons =
> 2,592 cells, **1,120 touch/ending pairs, 0 violations**, mean slack 0.198 and **min
> slack exactly 0** — equality does occur, so the check is tight rather than trivially
> satisfied. Mean `n` 197.3, mean `n_eff` 25.0, ratio **7.9x**.
>
> **Four mutations, each shown to fail** — the acceptance criteria are not taken on
> trust:
>
> | Mutation | Result |
> |---|---|
> | `TOUCH_CELLS` reads `endUp5` | **does not compile** — 3 type errors |
> | `p̂` weighted by day, not episode (`episodes.ts`) | **3 tests fail** |
> | touch cells count their paired ending flag, labels unchanged | **2 tests fail** |
> | *(the same, seen by `assertTouchDominates`)* | **passes** — see below |
>
> The third row is the one worth knowing. That substitution compiles, and the runtime
> dominance guard **cannot** see it: it turns every pair into equality, and equality is
> legal — a flat series or a single episode legitimately produces it. It is caught in
> tests two other ways instead, and the limitation is written into the guard's docstring
> rather than left to be rediscovered: each cell's episode count must match the days
> whose *named* flag is true, and each target must answer strictly larger somewhere
> (measured 38, 40, 40, 40 of 40 walks; **0 of 40** under the substitution).
>
> The p̂-weighting mutation failing 3 tests here partly answers the G2 note above that
> "a fifth independent check on `p̂` weighting would not be wasted" — that mutation now
> fails 5 tests across the repository, not 2.
>
> **Nothing is written to `predictions`.** That table requires `probability`, `ci_low`,
> `ci_high` and `edge`, which are `PROB-002` and `PROB-004`. This task computes and
> reports the frequencies; it does not publish them.
>
> **A naming point for `PROB-002`/`API-00x`, flagged not decided.** `predictions.metric`
> is `'touch' | 'end_above'` (`DATA_MODEL.md §5`) and that vocabulary is kept. But for a
> negative target the ending question reads in the target's **own direction** — `end_dn5`
> is "finished at or **below** −5%" — because that is what the column stores and it is
> the only pairing under which touch dominates. Every cell therefore carries an explicit
> `direction`, so nothing downstream has to infer it from a sign, and the UI must not
> render "end_above −5%" literally.

**PROB-002** · Wilson interval + direction score · **`OPUS`** · deps: PROB-001 · `DONE`
`METHODOLOGY.md §5.3` and §6, both on `n_eff`.
✔ Wilson matches a reference table · **CI uses `n_eff`, never `n`** · score example (0.64, 41) → 59 · `n_eff=0` → 50 · score reversible.
> **Closed 2026-09-09.** `packages/core/src/wilson.ts` (26 tests) and
> `packages/core/src/score.ts` (18 tests). Every `PROB-001` cell now carries `ci`.
>
> **The reference table is not self-referential.** Checking a closed form against numbers
> generated by that same closed form proves only self-consistency, so the vectors were
> computed a different way — bisection on the interval's **defining inequality**
> `(p̂ − p₀)² ≤ z²·p₀(1−p₀)/n` in 60-digit decimal arithmetic, which knows nothing about
> §5.3's algebra. The two agree to better than **1e-40** on every row, so **§5.3's
> formula is correct**, not merely transcribed correctly. That bisection now runs in CI
> over a sweep of 14 `n` × 41 `p̂` rather than having been witnessed once, and it is how
> the vectors can be regenerated.
>
> Two rows are anchors from outside this repository: §5.3 printed **48,7%–76,9%** and
> **56,9%–70,5%** before any of this code existed, and both reproduce **to the displayed
> digit**. `81/263 → 0.2553, 0.3662` is the standard worked example for this interval.
>
> **`z = 1.96` exactly**, as §5.3 pins it — not the true quantile 1.959964. The
> difference is ~4e-5 on a bound, and using the sharper value makes the doc's printed
> intervals unreproducible; the doc is what `/methodology` is a translation of.
>
> **`n_eff` is enforced structurally.** `episodeInterval` takes **no sample-size
> parameter** — it reads `nEff` off the statistics itself, so there is nothing for `n` to
> be passed into — and it is called from exactly one place in the product, inside
> `outcomeFrequencies`, next to the code that knows what `n_eff` means.
>
> **A real finding: the interval could exclude its own point estimate.** Wilson's bounds
> lie in `[0,1]` and always contain `p̂` in exact arithmetic. In doubles both fail in the
> last bit at the edges, in both directions, because centre and half are algebraically
> equal there but computed down different expression trees — measured `low = −5.6e-17`
> at `n=1`, `+6.9e-18` at `n=41`, and `high = 0.9999999999999999` at `n=21`, which is an
> interval that **excludes `p̂ = 1`**. The bounds are now snapped to the two properties
> they are guaranteed to have, by at most an ulp and only ever toward the guarantee; a
> discrepancy larger than 1e-9 is **refused**, not tidied. Downstream can rely on
> `low ≤ p̂ ≤ high` without a tolerance.
>
> **Direction score.** `(0.64, 41) → 59` and `90% on 3 episodes → 55`, both from §6,
> reproduced exactly. `n_eff = 0 → 50`, by both routes (`p_up = null` and `shrink = 0`),
> because they are the same answer for the same reason. Reversible within the band the
> rounding leaves, `0.5/(100·shrink)` — that band is **attained**, so it is compared with
> an ulp of slack rather than strictly. §6's clamp is implemented and **provably never
> binds**: the offset is at most `50 × shrink` and `shrink < 1`. Tested against the
> unclamped formula, because the output cannot tell you whether the clamp fired.
> The score does reach 0 and 100 — at `n_eff = 1,000,000` and `p_up = 0` the value is
> 0.001 and **rounds** to 0. That is rounding, not clamping, and it is honest.
>
> *Measured on production*, 48 query dates × 12 tickers × 4 horizons, **1,728 cells**:
>
> | | |
> |---|---|
> | cells with an interval | 1,719 (9 had no episodes and correctly report none) |
> | interval contains `p̂` | **1,719 / 1,719** |
> | wider than the same cell computed on `n` | **1,719 / 1,719** |
> | width ratio `n_eff` CI ÷ `n` CI | mean **3.2×**, min 1.2×, max **52.4×** |
> | direction scores reversible within the band | **48 / 48** |
>
> **Seven mutations, each shown to fail:**
>
> | Mutation | Tests failed |
> |---|---|
> | `episodeInterval` reads `n` instead of `nEff` | **5** |
> | `z²/4n²` mistyped as `z²/4n` in the closed form | **23** |
> | normal approximation instead of Wilson | **24** |
> | `z = 1.959964` instead of the 1.96 §5.3 pins | **15** |
> | score without shrinkage — small samples allowed to shout | **8** |
> | shrink constant 10 instead of 20 | **7** |
> | direction score read off a touch cell instead of `end_up0` | 1 → **2** |
>
> The last row was **one** test, which is too thin for the headline number, so a second
> was added: the score must equal the `end_up0` cell on **40 independent datasets** and
> must differ from a touch cell on all 40 — otherwise "it reads `end_up0`" is a claim the
> suite never actually tests. Rows 2 and 3 are what the definition-agreement sweep buys:
> a transcription slip that the reference table alone could have been generated from.
>
> **`n_eff < 10` is NOT gated here.** The score still returns a number at `n_eff = 3` —
> production shows PLTR scoring 49–52 on `n_eff` of 1–4. Suppression from the payload is
> `PROB-003`, and putting the gate in both places is how one of them ends up being the
> only one.

**PROB-003** · Evidence gates · `SONNET` · deps: PROB-002 · `DONE`
✔ `n_eff<10` → probability and score **absent from the payload**, not nulled or hidden by CSS.
> **Closed 2026-09-09.** `packages/core/src/evidence.ts`, 39 tests. The analogues job
> now renders from the gated payload, so the display path never holds an ungated number.
>
> **Absence is structural.** The suppressed variants are a separate arm of a
> discriminated union with **no `probability` and no `ci` field at all** — not optional,
> not nullable, absent from the type. `JSON.stringify` cannot emit a key that does not
> exist and TypeScript will not let you read one without narrowing on `evidence` first.
> The suppressed branch is **built without the fields**, never built with them and then
> deleted: deleting is a step that can be skipped, and a partially-applied deletion looks
> exactly like a successful one. `directionScore` is spread in conditionally, so at other
> horizons the key is absent rather than present-and-`undefined`.
>
> Tests assert with `'probability' in cell` and on `JSON.stringify` output, not with
> `toBeNull` — `toBeNull` **passes** on the nulled implementation the criterion rejects.
>
> **What survives suppression**, per §7 "show the analogue count and stop": target,
> horizon, `n`, `n_eff`, evidence level. A reader told *"31 similar days, 5 independent
> episodes, not enough to claim anything"* has been told something true. `pHatDayWeighted`
> is published at **no** evidence level (`ADR-007`).
>
> *Measured on production*, 288 payloads over 12 tickers × 6 dates × 4 horizons:
>
> | | |
> |---|---|
> | STRONG / LIMITED / **INSUFFICIENT** | 101 / 117 / **70** — 24% of queries refuse to claim |
> | evidence level agrees with `n_eff` | 288 / 288 |
> | suppressed payloads carrying a probability, ci, score or `null` | **0** |
>
> Suppression lands where the history is short: **PLTR 23/24, META 14/24, AVGO 13/24,
> TSLA 11/24**, and **0/24** for AAPL, MSFT, INTC, NVDA, WDC and AMD. PLTR previously
> printed `p̂` of 72.5% and 96.0% on `n_eff` of 4–5; those numbers are now absent from
> the output entirely, which is the product working.
>
> **Five mutations, each shown to fail:**
>
> | Mutation | Tests failed |
> |---|---|
> | suppress by nulling instead of omitting | **8** |
> | the gate reads `n` instead of `n_eff` | 0 → **5** |
> | publish threshold 5 instead of 10 | **3** |
> | boundary `>` instead of `>=` | **4** |
> | the score survives suppression | **6** |
>
> ⚠ **The second row passed all 34 tests on the first attempt.** Every fixture spaced its
> analogue days more than `H` apart, so each was its own episode, `n === n_eff`, and a
> gate on either behaved identically — the suite could not see the difference. This is
> the same failure `PROB-002` guards the interval against, one layer later, and it is not
> hypothetical: PLTR at H=30 has `n = 31`, `n_eff = 5` in production, so a gate on `n`
> would publish it. Five clustered-fixture tests were added, including one pair with the
> **same `n = 36`** that is `INSUFFICIENT` at `n_eff = 3` and `LIMITED` at `n_eff = 12`.
> Worth remembering for `PROB-004` and `BACK-*`: a fixture where `n` and `n_eff`
> coincide cannot test anything that distinguishes them.

> ⚠ **Finding for the planner — `API.md §2` contradicts this task's acceptance criterion.**
> `API.md` line 82 says: *"When `evidence` is `INSUFFICIENT`, `directionScore` is `null`
> and `probability` is omitted from the payload entirely."* The two documents agree on
> the probability and **disagree on the score** — `TASKS.md` requires it *"absent from the
> payload, not nulled"*, and `METHODOLOGY.md §6` says the score is *"suppressed
> entirely"*.
>
> Implemented as **absent**, because that is this task's acceptance criterion, it is the
> stricter reading of §6 and §7, and a `null` is what invites `score ?? 50` on the client
> — which puts the suppressed claim back wearing a default. Changing a requirement is not
> an implementer's call (`AI_DEVELOPMENT.md §4` rule 5), so `API.md` line 82 is left as
> it is and flagged here. **It needs a one-word correction before `API-004`**, or that
> task will implement the contradiction.

**PROB-004** · Base rate + edge · `SONNET` · deps: IND-004 · `DONE`
`base_rates` materialised view; `edge = p̂ − base_rate` with CI.
✔ Refreshed after ingest · **backtest never reads this view** (`BACK-004` asserts it).
> **Closed 2026-09-09.** `packages/core/src/edge.ts`, migration
> `011_base_rates_full_surface.sql`, 51 tests across `evidence.test.ts` and
> `test/base-rates.test.ts`. Applied to production.
>
> **The view covered five of the nine flags.** `007` implemented the column list printed
> in `DATA_MODEL.md §8` — `touch_up5`, `touch_up10`, `touch_dn5`, `end_up0`, `end_up5` —
> leaving `touch_dn10`, `end_up10`, `end_dn5` and `end_dn10` with no base rate, so four
> of nine cells could carry a probability with no edge beside it. `METHODOLOGY.md §10`
> wants it "for every prediction" and `ADR-012` beside every probability; five of nine
> satisfies neither. `011` adds the four averages and changes nothing else.
> **`DATA_MODEL.md §8`'s printed DDL is now four columns behind the schema** — it needs
> the planner's edit, which is why it was not made here.
>
> **`BaseRates` is a required argument to `publishAnalysis`, not an optional one.** A
> published probability without its base rate is unrepresentable rather than discouraged
> — `ADR-012` says dropping edge should take four deliberate deletions, so it should not
> be droppable by omitting a parameter. It is keyed by the nine flag names, so a cell
> reads `baseRates[cell.flag]` with no mapping table to fall out of step, and a touch
> cell's `flag` cannot index an ending base rate.
>
> **The edge interval is the conditional interval shifted by the base rate.**
> `METHODOLOGY.md §10` requires "its own confidence interval" and does not say how, so
> the choice is recorded rather than assumed: this is **exact** under the stated
> assumption that the base rate is a known constant — a change of variable, not an
> approximation. Its cost is understatement, the safe direction, and the base rate rests
> on thousands of rows against `n_eff` of 4–50. **Newcombe's difference-of-proportions
> interval was rejected**: it assumes the two samples are independent, and the analogue
> set is a subset of the very history the base rate averages. ⚠ **A planner decision, not
> an implementer's** — flagged for review.
>
> **A real bug the range check caught.** `avg(bool::int)` is `NUMERIC` and `count(*)` is
> `BIGINT`, and node-postgres returns both as **strings**. Every base rate arrived as
> `"0.79257010696733159873"`. JavaScript's `-` would have coerced it and the arithmetic
> would have looked right while a string shipped in a field documented as a number;
> `edgeOf` refused it instead. Fixed with `::float8` / `::int` at the boundary, as the
> rest of the codebase already does.
>
> **Five mutations, each shown to fail** (2, 2, 2, 2 and 6 tests): edge sign reversed ·
> interval not shifted · negative edge floored at zero · an ending cell reading a touch
> base rate · the base rate leaking below the gate. `test/base-rates.test.ts` also pins
> that the view is **queried from exactly one place**, so a second reader has to be added
> deliberately — the cheap half of `BACK-004`, which still owns the backtest's own
> point-in-time base rate.
>
> ⚠ **THE EDGE NUMBER, REPORTED AS MEASURED.** 1,962 published cells over 12 tickers ×
> 6 dates × 4 horizons:
>
> | | |
> |---|---|
> | mean edge | **−0.94pp** |
> | negative | 1,097 / 1,962 (**55.9%**) |
> | interval straddles zero | 1,759 / 1,962 (**89.7%**) |
> | `touch` / `end_above` mean | **−2.69pp** / **+0.46pp** |
> | interval width preserved by the shift | 1,962 / 1,962 |
> | edge interval contains the edge | 1,962 / 1,962 |
>
> This is the acid test in `METHODOLOGY.md §10` and it currently reads as **no edge**.
> Recorded here whatever it says, per `ADR-012`. **Three reasons not to over-read it
> yet**, none of which is an excuse: (1) this is the *display* base rate over all
> history, not the point-in-time one — §10's real verdict is `G3`, from `BACK-*`, and
> nothing here substitutes for it; (2) `touch` fares much worse than `end_above`, and
> these tickers have very high unconditional touch rates (NVDA `touch_up5` at H=30 is
> **79.3%**), so there is little headroom above the base; (3) the base rate spans
> ineligible early history the analogue pool excludes — measured below. **If G3 confirms
> this, it is a finding to publish on `/performance`, not a parameter to tune.**
>
> ⚠ **Finding for the planner — the base rate is computed over a different history than
> the analogues.** `METHODOLOGY.md §10` says "over the same eligible history", but
> `DATA_MODEL.md §8`'s DDL is `FROM outcomes GROUP BY stock_id, horizon` with no
> eligibility filter, so it includes dates before bar 500 and dates with no feature
> vector — which the candidate pool excludes by conditions 1 and 2. Implemented as the
> DDL specifies. Measured difference in `base_end_up0` at H=30, eligible pool vs all
> history:
>
> | | |
> |---|---|
> | **PLTR** | 0.5664 → 0.6400, **+7.35pp** (1,460 rows → 961) |
> | AMZN | −1.12pp |
> | every other ticker | **≤ 0.60pp**, NVDA exactly 0.00 |
>
> Only PLTR is materially affected, because a third of its short history is ineligible
> and its early period is nothing like its later one — and PLTR is suppressed in 23 of
> 24 production payloads anyway. So this is not urgent, but it is a real inconsistency
> between two documents and it will matter more as `BACK-004` defines the point-in-time
> base rate.

---

## Phase 5 — Backtest · Gate **G3**

**BACK-001** · Walk-forward harness · **`OPUS`** · deps: PROB-002 · `DONE`
`METHODOLOGY.md §9`: step 5 bars, start bar 1000, store with all three versions.
✔ Live and backtest call the **same** core functions · every prediction stores its `analogue_dates` · seeded and reproducible.
> **Closed 2026-09-09.** `packages/core/src/analysis.ts`, `packages/core/src/walkforward.ts`,
> `packages/jobs/src/backtest.ts`, `packages/jobs/src/candidates.ts`, `npm run backtest`.
> 69 new tests (523 total, all passing). No schema change, no new dependency, nothing
> written to production.
>
> **"The same core functions" was made literal, not parallel.** The live path used to
> sequence `findAnalogues` → join the analogue back to its outcome row → `outcomeFrequencies`.
> Writing that sequence a second time for the backtest would have been *equivalent* code,
> and `ARCHITECTURE.md §2` asks for "the same function, differing only in the bars handed
> to it". The middle step is the dangerous one — pair an analogue with a neighbour's
> outcome row and every number downstream is confident, well-formed and false. So the
> sequence is now `analyseQuery` in `packages/core`, the outcome travels **attached** to
> its own candidate rather than joined back by date, and both callers take it whole.
> `analogues.ts` lost that code; it did not gain a twin.
>
> **The harness contains no candidate filter at all.** Not a correct one — none. The live
> SQL pre-filters `bar_index >= 500 AND end_date < q` and documents it as an optimisation;
> the harness loads a stock's whole history once per horizon and hands it over unfiltered,
> so conditions 2 and 4 exist in exactly one place and there is no second copy to get
> right. That is the leak `plans/current-plan.md` names, removed by construction rather
> than by care. `backtest.test.ts` greps the shipped file to keep it true.
>
> ⚠ **VERIFIED AS OUTPUT, NOT ONLY AS SOURCE SHAPE.** The live path and the harness were
> run against production on the **same** dates and their canonical forms compared:
> **240 predictions — 12 tickers × 5 dates spread across each walk × 4 horizons — 0
> mismatched.** Identical analogue lists, `n`, `n_eff`, `p̂` and every interval, despite
> one path pre-filtering in SQL and the other not filtering at all. That is the
> acceptance criterion measured rather than asserted, and it is also direct evidence that
> the SQL pre-filter is what it claims to be.
>
> **Reproducibility: two full runs, one digest.** The whole universe was walked twice —
> 12 tickers, 15,148 prediction dates, **60,592 searches** each — and both runs produced
> `d3f1b14ae6a6fcc9dd3d82829740fa4feb527987880784f4f64cd9f3e8c59d02`. The digest is
> SHA-256 over every query's canonical form: analogue dates, `n`, `n_eff`, the similarity
> floor, and each cell's `p̂` and interval. It deliberately **excludes** the pool counts
> (`eligible`, `rejectedNotClosed`), which change when a caller pre-filters for speed —
> including them would report an optimisation as an unreproducible run. The harness reads
> no clock and consumes no randomness; `config.seed` is recorded for `BACK-006`, not used.
>
> **The walk, measured on production** (~5 min per full run, nothing stored):
>
> | | |
> |---|---|
> | prediction dates | 15,148 (bar 1000, step 5) |
> | searches | 60,592 (× 4 horizons) |
> | evidence `STRONG` | 15,395 (**25.4%**) |
> | evidence `LIMITED` | 31,678 (**52.3%**) |
> | evidence `INSUFFICIENT` | 13,519 (**22.3%**) — publishes and stores nothing |
> | `n` / `n_eff` | 11,951,515 / 1,299,004 = **9.2×** |
> | publishable rows | 423,657, from 47,073 published searches |
>
> **Nearly a quarter of the walk publishes nothing**, and that is the gate working, not a
> defect — `METHODOLOGY.md §7`. It matters for `BACK-005`: the backtest scores **what the
> product would actually have published**, which is the only population a calibration
> curve can honestly be about. Nothing is lost by not storing the rest, because the
> schedule is a pure function of `config` and the `features` table and is recoverable
> exactly with `walkForwardSchedule`.
>
> ⚠ **THE HARNESS CANNOT STORE ANYTHING YET, BY DESIGN. `BACK-004` UNBLOCKS IT.**
> `predictions.base_rate` is `NOT NULL`, and there are exactly three ways to fill it: the
> `base_rates` view (spans all history — a look-ahead leak inside a run, `DATA_MODEL.md
> §8`), an invented constant (`AI_DEVELOPMENT.md §4.9`), or the point-in-time base rate
> **`BACK-004` owns**. So the base rate is an injected port, `BaseRateSource`, required
> exactly when a run stores — expressed as a union, so "store without a base rate" has no
> representation rather than being a runtime check — and **`BACK-001` ships no
> implementation of it**. `npm run backtest` accepts `--dry-run` only and refuses
> anything else with a message naming `BACK-004`. The storage path itself is written and
> reviewed: three versions on every row, `analogue_dates` off the search, batched inside
> one transaction per stock and horizon, and **no `ON CONFLICT`** — see the finding below.
>
> **`test/base-rates.test.ts` was extended, not duplicated.** It now also pins that the
> harness performs no SQL access to the view (prose naming it is not access) and that the
> `BaseRateSource` port is still just a port. What it cannot yet check is that the base
> rate a run uses came from data ≤ t — there is no implementation to check, and that
> assertion belongs to `BACK-004` alongside it.
>
> **Fixtures are clustered everywhere.** `n === n_eff` fixtures cannot test anything that
> distinguishes the two, and that blind spot passed 34 of `PROB-003`'s tests once. Every
> fixture here plants runs of consecutive matching days: 108 days → 12 episodes at H=30,
> and one fixture holds `n` fixed at 36 while `n_eff` moves from 12 to 36 by changing the
> horizon alone — a day-weighted `p̂` would report the same number for both.
>
> **Two fixtures were wrong in a way worth recording.** Both `clustered(13, 9)` and
> `clustered(14, 9)` produced the identical prediction, because condition 4 rejects the
> runs nearest the query date — so a test asserting "the canonical form changes when the
> prediction changes" was comparing a prediction against itself and passing. Caught by
> checking the counts rather than by trusting them.
>
> ⚠ **Finding for the planner — the unique key cannot hold a live and a backtest
> prediction for the same cell.** `predictions`'s `UNIQUE (stock_id, prediction_date,
> horizon, target, metric, model_version, feature_version)` includes neither
> `backtest_run_id` nor `dataset_version`. So (a) re-running a backtest at the same model
> and feature version fails on the second run, and (b) a live prediction for a date that
> is also on the step grid collides with the backtest's. (a) is arguably correct — the
> table is append-only, the first run's predictions are evidence and they stay
> (`DATA_MODEL.md §5`), which is why no `ON CONFLICT` clause was added to hide it — but
> (b) is unlikely to be intended. Nothing writes live predictions yet, so it is not
> urgent. Flagged rather than schema-changed.
>
> ⚠ **Finding for the planner — `BACK-003` is blocked behind `BACK-004`, not just
> `BACK-001`.** `plans/current-plan.md` draws `BACK-002`, `-003` and `-004` as siblings
> under `BACK-001`. But `BACK-003` evaluates **stored** predictions, and nothing can be
> stored until `BACK-004` supplies the base rate. `BACK-002` is unaffected — it works on
> the harness's output in memory. Suggested order: `BACK-001` → `BACK-002` → `BACK-004`
> → `BACK-003`.

**BACK-002** · Leakage test suite · **`OPUS`** · deps: BACK-001 · `DONE`
All four tests from `METHODOLOGY.md §9`.
✔ **Bit-identical prediction from truncated vs full dataset** · shuffling the future changes nothing · no analogue with `d+H ≥ t` · every feature's source bar index ≤ t.
> **Closed 2026-09-09.** `packages/core/src/backtest.leakage.test.ts` — 24 tests, and one
> sharpening of `packages/jobs/src/backtest.test.ts` that a planted mutation exposed.
> 547 tests total, all passing.
>
> **The four tests are asked of what the harness STORES**, not of a stand-in for it. The
> suite runs `bars → indicators → features → candidates → analyseQuery → publishAnalysis
> → predictionRows` — the real outcome flags, the real evidence gate, the real
> `analogue_dates`, at the real protocol constants (bar 1000, step 5, floor 0.80, bar
> 500). `HIST-006`'s `leakage.test.ts` asks the same questions of a hand-written pipeline
> that stops at `episodeStatistics` and predates `BACK-001`; **everything after
> `findAnalogues` was outside a leakage test until now.** The fixture walks 441 prediction
> dates, 183 of them publishing, with `n` roughly 13× `n_eff` — clustered, because a
> fixture where they agree cannot test anything that distinguishes them.
>
> **Test 4 is measured, not inferred.** Truncation removes the whole future at once, so
> it can say *that* something reached forward and never *how far*. Test 4 perturbs bars
> one at a time and reports the largest bar ordinal that moves the feature vector at `t`
> — the doc's sentence checked as the measurement it is written as. It asserts the
> maximum contributing ordinal is **exactly `t`**, not merely `≤ t`: "no future bar
> contributes" is also true of a function of no bars at all.
>
> ⚠ **FIVE LEAKS PLANTED IN THE SHIPPED SOURCE, EACH SHOWN TO FAIL.** Baseline 0 failures;
> source restored to 0 after every one.
>
> | Mutation | Tests that failed | of those, in the new suite |
> |---|---|---|
> | `similarity.ts` — condition 4 becomes the obvious `d < q` | **20** | 9 |
> | `similarity.ts` — condition 4 off by one day (`<=` for `<`) | **5** | 3 |
> | `features.ts` — percentile ranks against the full history | **23** | 10 |
> | `jobs/backtest.ts` — the pool SQL grows a second copy of condition 4 | **2** | — (`backtest.test.ts`) |
> | `analysis.ts` — the outcome join pairs each analogue with the NEXT date's row | **4** | **0** |
>
> **The one-character mutation is the one that matters.** `endDate <= queryDate` admits
> exactly the analogues whose window closed *on* the day being predicted — the subtlest
> leak available here, and it is caught, by three tests in this suite plus two in
> `similarity.test.ts`.
>
> **The fourth mutation found a real weakness in a `BACK-001` guard, which is now fixed.**
> `backtest.test.ts` asserted the pool SQL's `WHERE` shape with a `toMatch` over the whole
> file — but the harness has *two* queries with the identical clause, so the match was
> satisfied by the other one and a filter bolted onto the pool query slipped past it. It
> now counts occurrences and requires both. Before the fix that mutation tripped 1 test;
> after it, 2. **This is the argument for planting mutations rather than trusting greps.**
>
> ⚠ **The fifth mutation is a finding, and it is recorded because it did NOT fail here.**
> Pairing an analogue with its neighbour's outcome row broke 4 tests — 3 in
> `analysis.test.ts`, 1 in `walkforward.test.ts` — and **0 in the leakage suite.** That is
> correct, not a hole: at a query date `t` every analogue satisfies `d + H < t`, so the
> neighbour's outcome is also entirely in the past. It is a wrong answer, not a
> look-ahead, and truncating the dataset mispairs identically in both runs so no
> truncation test can see it. **The consequence: `analysis.test.ts`'s "pairs every
> analogue with its OWN date" is the only thing standing between that bug and production.
> Do not simplify it.** The same reasoning is why `HIST-006` keeps its own audit-trail test.
>
> **On production, through the same path** (`12 tickers`, `HORIZONS` × 3 schedule dates
> each, rebuilt from RAW bars — adjustment, indicators, features, outcomes, search):
>
> | | |
> |---|---|
> | truncation comparisons, full vs truncated-at-`t` | **144 · 0 mismatched** |
> | stored analogue dates checked against production `outcomes.end_date` | **22,052 · 0 whose window had not closed** |
> | the same 144 comparisons with the ranker leak planted | **126 mismatched** |
>
> The third row is the point: the production check is sensitive to a real leak, so the
> first row is evidence rather than a tautology. `end_date` was re-read from the database
> rather than taken from the search, so a leak that also corrupted the stored close date
> would not have agreed with itself. **9 of the 144 probes returned no analogue** — the
> first grid date at bar 1000 is often too thin — so those 9 comparisons are individually
> weak; the other 135 carried real analogue sets.
>
> ⚠ **A trap that caught this task and will catch the next one.** The first production
> leak run reported **0 mismatches with the leak planted**. The mutation was in `src`,
> `npx tsx` resolves `@sahamz/core` to `dist/`, and an ad-hoc verification script does
> **not** go through `assertFreshBuild` — that guard lives in `cli.ts` and protects jobs,
> not scripts. The run was measuring the old build. `npm run typecheck` first, or the
> evidence is about code that is not the code under test. Added to `HANDOFF.md`.

**BACK-003** · Outcome evaluation · `SONNET` · deps: BACK-001 · `DONE`
✔ Append-only · evaluated only after the horizon closes.
> **Closed 2026-09-09.** `packages/core/src/evaluation.ts`, `packages/jobs/src/evaluate.ts`,
> `npm run evaluate`. 34 new tests (615 total, all passing). **421,659
> `prediction_outcomes` rows stored**, 37 MB.
>
> **Was `BLOCKED` on `BACK-004`, not on its stated dependency** — it scores stored
> predictions and there were none until run 2 existed.
>
> **"Only after the horizon closes" is the JOIN, not a date comparison.** An `outcomes`
> row exists only where the full horizon is realised (`DATA_MODEL.md §4`), so a prediction
> whose window is still open has nothing to join to and is not selected. There is no
> comparison against "today" anywhere in the job and therefore no clock to get wrong: a
> live prediction becomes evaluable the moment `npm run compute` writes its outcome row,
> and not a day earlier. `core` re-checks the date, the horizon and the window on every
> row it is handed.
>
> ⚠ **THE RULE IS NOT VACUOUS, AND THE NUMBERS SHOW IT.** 1,998 of the 423,657 stored
> predictions were **declined** because their horizon has not closed:
>
> | horizon | pending | earliest pending date |
> |---|---|---|
> | 7 | 117 | 2026-08-28 |
> | 14 | 288 | 2026-08-18 |
> | 30 | 558 | 2026-07-27 |
> | 60 | 1,035 | 2026-06-11 |
>
> The count scales with the horizon and each window opens roughly `H` trading bars before
> the last bar (**2026-09-04**), which is exactly the shape the rule predicts. These are
> genuine open predictions — the walk-forward schedule runs to the last eligible date, so
> its most recent predictions are as unresolved as a live one would be. Evaluable range:
> **1984-12-26 → 2026-08-26**.
>
> **The flag mapping is read off the surface, never restated.** `METHODOLOGY.md §5.1`
> forbids answering one metric with the other, and touch dominates ending by construction
> — so scoring an `end_above` prediction against a touch column marks it correct more
> often than it was, and every metric `BACK-005` builds on it inherits the flattery.
> `outcomeFlagFor` is therefore built from `TOUCH_CELLS` and `END_ABOVE_CELLS` themselves.
> There is no `CASE` expression in the job, no flag chosen in SQL, and an unknown
> `(metric, target)` **throws** rather than falling through to a nearest match.
>
> **Verified against production, with an independent second opinion:**
>
> | check | result |
> |---|---|
> | rows · unevaluated | 421,659 · 1,998 (all open horizons) |
> | `correct` ≠ `(probability > 0.5) = target_reached` | **0** |
> | `evaluation_date` ≤ `prediction_date` | **0** |
> | `evaluation_date` ≠ `outcomes.end_date` | **0** |
> | `evaluation_date` after the stock's last bar | **0** |
> | `target_reached` ≠ a hand-written SQL `CASE` over all nine cells | **0** |
> | a realised `end_above` without its `touch` at the same target | **0** |
>
> The last two are the ones that matter. The sixth re-derives the whole mapping in SQL,
> independently of the code that produced it; the seventh is `METHODOLOGY.md §5.1`'s
> dominance property checked on **realised outcomes** rather than on probabilities, and a
> transposed pair would break it.
>
> **Append-only is the shape of the job.** `prediction_outcomes` grants `SELECT` and
> `INSERT` only and is keyed on `prediction_id`, so the job selects predictions with **no
> outcome row yet** and inserts. No `ON CONFLICT`, no upsert. **Re-running `--store`
> immediately after reported `evaluated 0 · written 0 · already evaluated 421659`** — a
> no-op because there was nothing to do, not because a conflict was swallowed. Rehearsed
> first (`--rehearse`, all 421,659 accepted then rolled back, 0 survivors).
>
> ⚠ **Finding for the planner — `actual_return` is the SPLIT-ADJUSTED return, and
> `DATA_MODEL.md §5` names the field without naming its series.** `METHODOLOGY.md §1`
> reserves `total_adj` for return statistics, but this row also carries `target_reached`,
> which is computed on `split_adj` for both metrics. A dividend-adjusted return beside it
> would produce rows that contradict themselves — `actual_return` of +4.9% next to
> `end_up5 = true`. So the stored return is the return **of the series the prediction was
> made on**, and the two always agree. `outcomes.fwd_return_ta` is untouched and remains
> the right column for a genuine return statistic: **`BACK-006`'s buy-and-hold benchmark
> is the one that needs it.**
>
> ⚠ **`correct` is 68.8% and it means almost nothing.** Only 35.8% of targets were
> reached, so a model that always answered "no" would score around 64%. `METHODOLOGY.md
> §10` is explicit that calibration is the primary metric and accuracy is not, which is
> why `formatEvaluation` never prints the figure without that sentence attached. **The
> scoreboard is `BACK-005`'s Brier score, ECE and calibration curve**, computed from
> `probability` and `target_reached` — both of which are stored.

**BACK-004** · Point-in-time base rate · `SONNET` · deps: BACK-001 · `DONE`
✔ Backtest base rate uses only data ≤ t · **asserted that `base_rates` is never queried during a backtest run**.
> **Closed 2026-09-09.** `packages/core/src/baserate.ts`, `eligibleCandidates` extracted in
> `similarity.ts`, `POINT_IN_TIME_BASE_RATES` and a runtime guard in
> `packages/jobs/src/backtest.ts`. 32 new tests (579 total, all passing). Implemented by
> `OPUS` rather than the assigned `SONNET`, because it was taken in the same session.
>
> **The base rate is not fetched — it is the candidate pool, unconditioned.**
> `METHODOLOGY.md §10` says "over the same eligible history", and the eligible history is
> exactly what `findAnalogues` was already handed. So conditions 2 and 4 were extracted
> into **`eligibleCandidates`**, and both the numerator and the denominator of edge now go
> through that one function. Nothing is re-queried and nothing is re-filtered, so the two
> populations cannot drift apart — and "uses only data ≤ t" holds because condition 4
> already means it. There is no `WHERE date <= $t` anywhere for someone to get wrong.
>
> **A source is handed no database connection, which is stronger than a test.** The port
> is now `baseRatesFor(candidates, queryDate, horizon): BaseRates` — synchronous, no
> client, no `stock_id`. An implementation *cannot* read `base_rates` because it cannot
> read anything. `BACK-001`'s union type collapsed with it: the base rate is now required
> in **both** modes, so `ADR-012` has no mode-shaped exception and a dry run computes the
> same payload a stored run would.
>
> **The assertion is enforced while the run happens, not by a grep.** Every statement a
> run issues goes through `guarded()`, which throws on SQL naming the view — the
> transaction client in `insertPredictions` included. Proved on a real run: a
> `SELECT … FROM base_rates` planted in the harness aborted `npm run backtest` with the
> message naming `DATA_MODEL.md §8`, and 6 unit tests cover selects, joins, subqueries,
> `REFRESH` and odd casing, each asserting the statement never reached the database.
> `test/base-rates.test.ts` was extended rather than duplicated, for the third time.
>
> ⚠ **WHAT THE VIEW WOULD HAVE GOT WRONG, MEASURED.** Both base rates computed at the same
> prediction dates — 12 tickers × 4 dates × 4 horizons × 9 flags:
>
> | | |
> |---|---|
> | mean \|view − point-in-time\| | **3.34pp** |
> | median · p90 · max | 1.67pp · 8.54pp · **29.93pp** |
> | differ by more than 1pp | 1,074 / 1,728 |
> | differ by more than 5pp | 405 / 1,728 |
> | the view reads **higher** | 947 / 1,728 (**54.8%**) |
> | worst tickers | PLTR 7.47pp mean · AMZN 5.45pp · META 4.42pp |
>
> **The error is roughly eleven times the effect being measured, and it does not have a
> sign.** Mean edge over the whole walk is −0.29pp; substituting the view perturbs each
> base rate by 3.34pp on average, up in 54.8% of cases and down in the rest. So it is not
> a bias that could be corrected or reasoned around — it would have replaced the acid test
> with noise an order of magnitude larger than the signal. `DATA_MODEL.md §8`'s
> prohibition is not a formality, and this is the number that says so.
>
> ⚠ **THE EDGE, ON A POINT-IN-TIME BASE RATE, REPORTED AS MEASURED.** Full walk, 12
> tickers, 15,148 prediction dates, 60,592 searches, **423,657 published cells**, 351s:
>
> | | |
> |---|---|
> | mean edge | **−0.29pp** |
> | negative | 220,714 / 423,657 (**52.1%**) |
>
> Closer to zero than `PROB-004`'s display-base-rate reading (−0.94pp, 55.9% negative) and
> pointing the same way. **This reads as no edge.** It is a sanity figure, not the verdict:
> `BACK-005` and `BACK-008` own the version that matters — per horizon, per ticker, per
> era, each with an interval, and calibration alongside it. Recorded here whatever it says
> (`ADR-012`), and printed by `npm run backtest` on every run, including when negative.
>
> **The digest did not move.** The full walk produced
> `d3f1b14ae6a6fcc9dd3d82829740fa4feb527987880784f4f64cd9f3e8c59d02`, byte-identical to
> `BACK-001`'s two runs. That is the design working: the digest is deliberately
> base-rate-free, so it confirms `BACK-004` added a number without disturbing a single
> prediction.
>
> **The sharpest test in the suite.** Let the search select everything it is allowed to —
> no top-k cut, no similarity floor — and the analogue set becomes the eligible pool
> exactly. That is one contiguous run of dates, hence one episode, so the episode-weighted
> `p̂` collapses onto the day-weighted rate, which is the base rate. **Edge is then exactly
> zero on all nine cells, with no tolerance.** A search conditioning on nothing has no
> edge, to the last bit; any tolerance there would hide a population mismatch of exactly
> the size of the tolerance.
>
> **The base rate is day-weighted, and that is the one place it should be.** Everywhere
> else the product weights by episode (`ADR-007`), because a probability from 250
> overlapping days claims evidence it does not have. The base rate is a different
> quantity — "what you would say knowing nothing" is the frequency over every eligible
> day, each appearing once. There is no selection to cluster, no `n_eff`, and no interval
> is ever computed on it; it enters the product only as a constant subtracted from `p̂`.
> An empty pool **throws** rather than returning `0`, which `edgeOf` would otherwise
> launder into a large positive edge.
>
> ⚠ **Finding for the planner — two base rates now exist, deliberately, and the docs
> should say so.** Display reads the all-history view (`METHODOLOGY.md §10` for a
> descriptive reference); the backtest computes over the eligible pool at `t`. `PROB-004`
> already flagged that `DATA_MODEL.md §8`'s DDL has no eligibility filter while §10 says
> "the same eligible history". `BACK-004` follows §10 literally, because it is the only
> leak-free reading — but the two documents still disagree about the display view, and
> `/methodology` will have to explain why the same word means two computations.
>
> ✅ **RESOLVED by `PROD-001` / `ADR-020` (2026-09-10): there is now only one.** `ADR-018`
> made the base rate the published claim, which raised the bar the view does not clear —
> it has never been measured, and it reads **7.35pp** off on PLTR at H=30 because a third
> of that ticker's outcome rows precede the bar-500 eligibility floor. Display publishes
> `pointInTimeBaseRates` at today's date. The view is kept as a diagnostic and reaches no
> user, and `/methodology` explains one computation, not two. `DATA_MODEL.md §8` is
> corrected — the DDL now shows all ten columns.
>
> **The insert path had never executed, so `--rehearse` was added and it has now.**
> `predictions`'s unique key excludes the run id, so a smoke insert over one ticker would
> permanently block the full walk from writing those same rows — the first execution had
> to be the whole thing, and there is no test database to try it on. `--rehearse` runs the
> **real** insert — same statements, same batches, same CHECK constraints, same `::date[]`
> binding, a real `backtest_runs` row for the foreign key — and rolls every transaction
> back. It differs from `--store` by one word, `COMMIT` versus `ROLLBACK`, which is what
> makes it evidence rather than a simulation.
>
> **Rehearsed on production 2026-09-09: all 423,657 rows accepted, every transaction
> rolled back, `predictions` and `backtest_runs` both back to 0.** 928s. Two harmless
> traces: `predictions_id_seq` advanced to 423,657 (sequences are not transactional) and
> the database grew 11 MB of dead tuples for autovacuum to reclaim.
>
> ✅ **STORED 2026-09-09 — `backtest_runs` id 2, `COMPLETED`, 423,657 predictions, 522 MB,
> 1033s.** The milestone's definition of done. Authorised explicitly after the rehearsal.
> The run id is 2 because the rehearsal took id 1 and deleted it; sequences are not
> transactional.
>
> | check | result |
> |---|---|
> | rows · distinct prediction dates · tickers | 423,657 · 7,295 · 12 |
> | distinct (model, feature, dataset, run) tuples | **1** — `model-v1` / `features-v1` / `rederive-2026-09-08` / run 2 |
> | `direction_score` present | 101,601 rows, **all at H=30**, absent at 7/14/60 (`§6`) |
> | rows below the evidence gate | **0** (min `n_eff` 10, min `n` 19) |
> | `ci_low ≤ p̂ ≤ ci_high` violations · outside [0,1] | 0 · 0 |
> | `cardinality(analogue_dates) ≠ n` · `n_eff > n` | 0 · 0 |
> | `edge ≠ p̂ − base_rate` beyond 1e-12 | 0 |
> | mean edge · negative | **−0.2941pp** · 220,714 |
>
> ⚠ **`METHODOLOGY.md §9` TEST 3, IN ITS LITERAL FORM, FOR THE FIRST TIME.** "Assert no
> analogue date `d` in any **stored** prediction satisfies `d + H ≥ t`" — until now there
> were no stored predictions, so `BACK-002` could only check it in memory. Run as SQL over
> all 423,657 rows, unnesting `analogue_dates` and joining `outcomes.end_date`:
> **0 rows contain an analogue whose outcome window had not closed.**

**BACK-005** · Metrics · `SONNET` · deps: BACK-003 · `DONE`
Accuracy, precision, recall, Brier, ECE, calibration bins.
✔ Each verified against a hand-computed small example.
> **Closed 2026-09-09.** `packages/core/src/metrics.ts`, `packages/jobs/src/metrics-job.ts`,
> `npm run metrics`. 33 new tests (648 total). **37 `backtest_metrics` rows stored** for
> run 2 — one pooled, 36 cells.
>
> **Every metric is asserted with `toBe`, not `toBeCloseTo`.** Every fixture probability is
> exact in binary — 0.25, 0.5, 0.75, 0.4375 — so every expected value is exact and the
> arithmetic is written out above each assertion. A tolerance is where an
> off-by-a-definition error hides. One fixture had to be rewritten for this: `0.2` is not
> representable, and a "perfectly calibrated" example built on it returned an ECE of
> 2.8e-17 rather than 0.
>
> ⚠ **THE CALIBRATION CURVE — 421,659 predictions. This is what `G3` is for.**
>
> | predicted band | n | predicted | realised | gap |
> |---|---|---|---|---|
> | 0–10% | 40,564 | 5.5% | 7.2% | **+1.6pp** |
> | 10–20% | 58,188 | 15.2% | 15.6% | +0.5pp |
> | 20–30% | 66,367 | 25.0% | 24.4% | −0.6pp |
> | 30–40% | 66,042 | 35.0% | 33.9% | −1.1pp |
> | 40–50% | 62,444 | 44.9% | 42.6% | −2.3pp |
> | 50–60% | 53,641 | 54.8% | 50.5% | −4.3pp |
> | 60–70% | 38,756 | 64.7% | 57.4% | −7.3pp |
> | 70–80% | 22,935 | 74.5% | 64.8% | −9.7pp |
> | 80–90% | 10,301 | 84.1% | 72.2% | −11.9pp |
> | 90–100% | 2,421 | 93.2% | 80.9% | **−12.3pp** |
>
> **Monotone overconfidence.** The model is honest where it says "unlikely" and
> increasingly overstates as it grows confident — the exact shape `METHODOLOGY.md §10`
> names as dangerous, in a milder form: it says 93% and is right 81%. **The product's most
> confident claims are its least trustworthy ones**, and that is a `UI-*` and `PERF-*`
> requirement, not just a statistic. Overall **Brier 0.1987, ECE 0.0295**.
>
> **The realised frequencies are strictly increasing** — 7.2 < 15.6 < 24.4 < 33.9 < 42.6 <
> 50.5 < 57.4 < 64.8 < 72.2 < 80.9 — so the ranking is right even where the level is not.
> ⚠ **That is NOT evidence of skill and must not be reported as such.** The curve pools 36
> cells whose base rates differ enormously; a model that predicted each cell's base rate
> and nothing else would produce a monotone pooled curve with no conditioning at all. What
> says whether the conditioning adds anything is edge, and edge is **−0.30pp**.
>
> ⚠ **CALIBRATION DEGRADES MONOTONICALLY WITH THE HORIZON.** The clearest structure in the
> result:
>
> | horizon | mean ECE over its 9 cells |
> |---|---|
> | 7 | **0.0456** |
> | 14 | 0.0629 |
> | 30 | 0.0837 |
> | 60 | **0.1069** |
>
> Best cell `H=7 end_above −10%` at 0.0204; worst `H=60 end_above 0%` at **0.1384** —
> nearly 7× the best. The 30- and 60-bar horizons are where the product is least honest,
> and `H=30` is the horizon the direction score is defined on (`§6`).
>
> ⚠ **POOLING FLATTERS, AND THE REPORT SAYS SO.** The pooled ECE of **0.0295 is better than
> 34 of the 36 cells** (median cell 0.0769, worst 0.1384) — opposite biases cancel.
> `METHODOLOGY.md §11.4` warns against quoting the best cell; this is the same error from
> the other direction, and `formatMetrics` prints the per-cell distribution beside the
> pooled figure so neither can be quoted alone.
>
> **The "decile" ambiguity was measured, not argued.** §10 does not say whether a decile is
> a tenth of the probability RANGE or of the SAMPLE. Equal width was implemented, because
> that is what §10's ECE formula is defined over and what a reader of the curve means. It
> turns out not to matter: ECE is **0.0295 under every scheme tested** — equal-width and
> equal-count, at 5, 10, 20 and 50 bins — moving only to 0.0297 at 50 equal-count bins.
> The reason is visible in the aggregate: mean predicted **38.25%** against realised
> **35.75%**, a near-global **+2.50pp** overstatement that no partition can hide.
>
> ⚠ **`edge_ci_low` / `edge_ci_high` ARE DELIBERATELY `NULL`, AND THIS IS AN ESCALATION.**
> `mean_edge` is a plain mean and is written. An interval around it requires deciding how
> many INDEPENDENT observations a backtest contains — and prediction dates are 5 trading
> bars apart while horizons run to 60, so consecutive predictions share up to 55/60 of
> their outcome window, and the 9 cells of one date come from one analogue set. **Treating
> 423,657 rows as independent would produce an interval roughly an order of magnitude too
> narrow: the `n` versus `n_eff` error this project has already caught twice, one level
> up.** `ADR-007`'s rule (new episode when the gap exceeds `H`) yields ONE episode per
> ticker per horizon on a uniform 5-bar grid, which may be right but is a methodology
> decision, not an implementer's (`AI_DEVELOPMENT.md §4.10`). **No interval was invented to
> fill the column.** §10's requirement that edge carry an interval is already met at the
> prediction level (`PROB-004`); what is open is the interval around their mean, and
> `BACK-008` needs the same answer per ticker and per era.
>
> ✅ **UNIT SETTLED, COMPUTATION DEFERRED — `PROD-001` / `ADR-020`, `BACK-010`.** The
> observation above that `ADR-007`'s rule yields **one** episode per ticker per horizon
> was exactly right, and `PROD-001` hit the same pathology from the other side: pointed at
> the base rate's contiguous eligible pool, `clusterEpisodes` returns `n_eff = 1` for all
> twelve tickers, measured on production. **They are one escalation.** The unit of
> independence is the **disjoint `H`-bar window** — this section's own rule (`gap > H` ⇒
> independent) applied to the length of a run rather than the gaps between runs. The
> computation here is not a Wilson interval — a mean over overlapping predictions needs a
> block or clustered resample — so it is **`BACK-010`**, pre-registered before it is run.
> The columns stay `NULL` until then and `/performance` prints no number in their place.
>
> **Accuracy is 68.8% and is never printed without the number that kills it.** The realised
> frequency is 35.8%, so "always say no" scores **64.2%**. Precision 57.5%, recall 48.8%.
> A dedicated test builds two models with *identical* accuracy and classification tables —
> one perfectly calibrated, one overstating by 18.75pp — and shows ECE and Brier telling
> them apart while nothing in the accuracy family can.
>
> **`backtest_metrics` is DELETE-then-INSERT, unlike `predictions`.** The distinction is
> deliberate: predictions are evidence about the model and are append-only (`§5`), while
> metrics are DERIVED and recomputable from them at any time, so a stale row is a stale
> row. That is also why this job has no `--rehearse`. The delete is scoped to
> `scope = 'overall'`, so `BACK-008`'s per-ticker and per-era rows survive a recomputation.
> `baseline_*` left `NULL` for `BACK-006`.

**BACK-006** · Benchmarks · `SONNET` · deps: BACK-005 · `DONE`
Base rate, always-up, always-down, seeded random, buy & hold.
✔ All computed on identical prediction dates · **base rate is the stated bar, not 50%**.
> **Closed 2026-09-09.** `packages/core/src/benchmarks.ts`, folded into
> `packages/jobs/src/metrics-job.ts`. 22 new tests (670 total). All four `baseline_*`
> columns populated on all 37 rows of run 2.
>
> 🔴 **THE ACID TEST HAS ANSWERED, AND THE ANSWER IS NO.**
>
> | benchmark | Brier (lower is better) | vs model |
> |---|---|---|
> | **model** | **0.1987** | — |
> | **base rate ← THE BAR** | **0.1890** | **model WORSE** |
> | always reached (`p=1`) | 0.6425 | model better |
> | always not reached (`p=0`) | 0.3575 | model better |
> | random, seeded | 0.3329 | model better |
> | buy & hold | **+2.90%** mean total return | *not a Brier score* |
>
> **Skill against the base rate: −5.09%.** `METHODOLOGY.md §10`: *"Beating a coin flip is
> not an achievement; beating the base rate is the bar."* The model clears the coin flip
> comfortably and **fails the bar**. It is not merely adding nothing — it is very slightly
> worse than predicting the same stock's own unconditional frequency.
>
> 🔴 **34 OF 36 CELLS HAVE NEGATIVE SKILL.** The two positive ones are `H=7 touch −10%`
> (+0.3%) and `H=7 touch +10%` (+1.4%) — both marginal, both at the shortest horizon, and
> **with 36 cells a couple of positives is what chance alone produces** (`§11.4`, multiple
> comparisons). Skill degrades monotonically with the horizon, worst at `H=60 end_above
> −5%` (**−12.4%**). This is not a cell to be found and shipped; it is a uniform result.
>
> **It is consistent with everything else measured.** Mean edge −0.30pp (`BACK-004`),
> monotone overconfidence (`BACK-005`), and now negative skill — three independent
> measurements of the same thing, all saying the similarity engine adds nothing. §10 named
> this outcome in advance: *"If `edge ≈ 0` across the backtest, the similarity engine is
> adding nothing and the product's central claim is empty."*
>
> ⚠ **This is a finding to publish, not a parameter to tune** (`AI_DEVELOPMENT.md §6`,
> `plans/current-plan.md`). `PERF-003` exists to make sure it reaches the user. **Nothing
> in this task changed a parameter, a threshold or a weight**, and `BACK-007` is the only
> place a weight change may be considered — out-of-sample, producing `features-v2` **only
> if it wins**. The planner owns the `G3` decision.
>
> **"Identical prediction dates" is structural, not checked.** Every benchmark is computed
> from the same in-memory array the model's own Brier comes from, in one pass, in
> `benchmarkScores`. There is no second query that could select different dates and no
> join that could drop one.
>
> **Why four columns cover five benchmarks — proved, not assumed.** `DATA_MODEL.md §6` has
> no `baseline_always_down`. It needs none: for outcomes in {0,1},
> `Brier(p=1) = 1 − r` and `Brier(p=0) = r`, so the two **sum to exactly 1** and either
> recovers the other. A test pins the identity on three different fixtures rather than
> trusting the algebra. Both are reported; one is stored.
>
> ⚠ **Naming, for the planner.** `baseline_always_up` stores "always predict the target is
> reached". On a down target — `touch_dn5` — that means always predicting a 5% *fall*, so
> the column name reads backwards for four of the nine cells. The stored value is right;
> the name is not. `API.md` and `/performance` should not repeat it.
>
> **Buy & hold is a RETURN and is never compared to a Brier score.** It is the mean
> `outcomes.fwd_return_ta` over the same windows — the total-return series
> `METHODOLOGY.md §1` reserves for return statistics, and the only genuine one in this
> project. It is deliberately not `prediction_outcomes.actual_return`, which is
> split-adjusted so it cannot contradict the path-based flag beside it (`BACK-003`). The
> report prints it under a line saying it is not comparable to the rows above.
>
> **The random benchmark is seeded from `backtest_runs.config.seed`**, which `BACK-001`
> recorded for exactly this, so it is reproducible from stored configuration alone
> (`METHODOLOGY.md §9`). `mulberry32` is pinned by name rather than left to
> `Math.random`, which `packages/core` cannot call anyway (`FOUND-005`).
>
> **A real reproducibility constraint surfaced and is now pinned.** Floating-point
> addition is not associative, so the mean return over the same predictions can differ in
> its last bit under a different row order — and the seeded draw depends on order outright.
> The load is `ORDER BY p.id` for that reason, and a test demonstrates the effect on
> non-dyadic returns so the ordering is understood as load-bearing rather than incidental.
> Two fixtures had to be rewritten to dyadic values (`0.125`, `−0.03125`) so the
> hand-computed expectations stay exact, the same trap `BACK-005` hit with `0.2`.

**BACK-007** · Weight validation · `OPUS` · deps: BACK-005 · `DONE`
Test whether non-equal feature weights improve out-of-sample calibration.
✔ Produces `features-v2` **only if it wins out-of-sample** · v1 untouched · negative result documented in `DECISIONS.md` and kept.
> **Closed 2026-09-10. `features-v1` stands; no `features-v2`.** `ADR-016` records the
> negative result, as `ADR-008` requires. `packages/core/src/weights.ts`,
> `packages/jobs/src/weights.ts`, `npm run weights`. 26 new tests (698 total). **Nothing
> was written to the database and `features-v1` was not touched.**
>
> **The guards were written before the result, because of when this task runs.** It
> follows `BACK-006`'s skill of −5.09%, which is exactly when a search for a better
> setting is most tempting and least trustworthy. Four, all fixed in source up front:
> the split is by **time** (fit < `2017-01-01` ≤ test), not at random; the candidate set
> is **sixteen enumerated vectors** with stated rationales, not an optimiser; `v1` is in
> the set **by identity**, so the comparison is against the shipped model; and the
> decision rule is written down with every branch shown to refuse.
>
> ⚠ **The trap this task is really about.** Weights change which analogues are selected,
> so they change `n_eff`, so they change **which predictions clear the evidence gate**. A
> candidate that suppresses its hard cases scores better on an easier set while being no
> better at anything. Every candidate is therefore scored on the set they **all**
> published — **230,328 fit and 154,962 test cells** — intersected by key rather than by
> trusting parallel arrays.
>
> **The result. Two of the three conditions passed.**
>
> | | fit Brier | test Brier | test ECE |
> |---|---|---|---|
> | `drop-fPos52w` — best on fit **and** on test | **0.19941** | **0.19012** | **0.01708** |
> | `v1-equal` | 0.20047 | 0.19065 | 0.01765 |
> | `drop-fVolume` — worst on both | 0.20141 | 0.19190 | 0.02067 |
>
> `drop-fPos52w` won the fit period and beat equal weights out of sample on **both** Brier
> and ECE. It failed the third condition: its test margin of **5.36e-4** is inside the
> **1.71e-3** spread among the rest of the field. **Nine of fifteen alternatives "beat" v1
> on test** — about half, which is what a field of indistinguishable candidates produces
> — and the whole field spans 0.9% of its own value. **Without that third condition this
> task would have shipped `features-v2` on noise.**
>
> ⚠ **AND IT WOULD NOT HAVE MATTERED.** On the same 2017-onward period the model's Brier
> is **0.19224** against the point-in-time base rate's **0.18358** — a gap of **8.66e-3**
> the wrong way. The best reweighting recovers **5.36e-4**, or **6% of that gap**.
> Reweighting is not the lever. Nothing in the candidate set comes close to closing the
> distance `BACK-006` measured.
>
> **The one signal worth keeping.** `drop-fVolume` is the worst candidate on both periods
> by a clear margin — removing the volume-regime feature reliably hurts. Weak evidence the
> feature set is not carrying dead weight, and the opposite of a result that would justify
> pruning.
>
> **A real bug, found by running one ticker.** META's history starts after the split, so
> its fit period scored nothing, every fit Brier was `NaN`, and `sort` returned whichever
> candidate came first — **a winner chosen at random and presented as one**. An empty
> period is now refused rather than resolved. It would not have fired on the full run, and
> would have been waiting for the first per-ticker analysis.
>
> ⚠ **Finding for the planner — the decision rule's third condition is a heuristic, not a
> test.** "Margin exceeds the spread of the field" is a defensible stand-in for
> significance and it is the reason this task refused, so it deserves to be named rather
> than buried. The proper test needs the interval escalated under `BACK-005`: the unit of
> independence for overlapping backtest windows. Until that is settled, `ADR-016` records
> what would change the answer.

**BACK-008** · Stability analysis · `SONNET` · deps: BACK-005 · `DONE`
By 3-year era and by ticker.
✔ Published even where unflattering.
> **Closed 2026-09-10.** Folded into `packages/jobs/src/metrics-job.ts` — same rows, same
> functions, different partition, so a per-era figure cannot disagree with the pooled one
> for any reason except the partition. 12 new tests (710 total). **64 `backtest_metrics`
> rows** for run 2: 1 pooled + 36 cells + 12 tickers + 15 eras.
>
> 🔴 **THE RESULT IS UNIFORM. THAT IS THE FINDING.**
>
> | | partitions with positive skill vs base rate |
> |---|---|
> | **by ticker** | **0 of 12** |
> | **by 3-year era** | **0 of 15** |
>
> By ticker, skill runs from **−1.9%** (AMZN) to **−8.5%** (NVDA). By era, from **−1.0%**
> (2013–2015) to **−9.3%** (1995–1997) — across 43 years containing the dot-com crash, the
> GFC and the 2020 bull market. `METHODOLOGY.md §10` asks this to catch a model that
> "works only in 2020–2021". **There is no era and no ticker where this one works.** The
> negative result of `BACK-006` is not an artefact of one regime, one name or one period,
> and that makes it much harder to explain away than a mixed result would be.
>
> ⚠ **MEAN EDGE AND SKILL DISAGREE IN SIGN ON 9 OF 15 ERAS, AND SKILL IS THE HONEST ONE.**
> Nine eras show a *positive* mean edge while every one shows negative skill. That is not a
> contradiction, it is the sharper reading: mean edge is a first-moment statistic — the
> average signed deviation from the base rate — while Brier skill is a second-moment one.
> A model can deviate from the base rate in both directions, averaging to nearly nothing,
> while **every deviation is mis-signed relative to what happened**. Expanding
> `Brier_model − Brier_base = E[(p̂ − b)(p̂ + b − 2o)]` shows it directly: negative skill
> at zero mean edge means the deviations carry no information about the outcome.
> **So `METHODOLOGY.md §10`'s "edge ≈ 0 means the engine is adding nothing" understates
> the case here** — the engine is not merely adding nothing, it is moving away from the
> base rate without information. `/performance` should report skill beside edge for this
> reason.
>
> **Calibration and skill are different things, measured here.** The best-calibrated era is
> **2019–2021 (ECE 0.0142)** and its skill is **−6.4%**. A model can be well calibrated and
> still add nothing — it is saying honest things about the unconditional distribution.
>
> **The era grid is `floor(year / 3) × 3`** — 1983–1985, 1986–1988, … — a pure function of
> the year, so eras never re-cut as new bars arrive and two runs cannot disagree about what
> an era is. Anchoring to the first or last year of the data would do exactly that.
> ⚠ **`DATA_MODEL.md §8`'s example `scope_key` is `'2015-2018'`, which spans four years**
> while §10 says three. Implemented as three; flagged for the planner.
>
> **The delete now covers every scope for the run**, because this job writes all three. A
> partial replace would leave a previous run's era rows beside this one's with nothing to
> say which was which.
>
> **Small partitions are shown, not hidden.** PLTR has 333 predictions and `1983–1985` has
> 378; both are printed with their `n` so the reader can weigh them. Dropping them would be
> a choice about which evidence counts, made silently.

**BACK-009** · Neighbourhood tightness validation · **`OPUS`** · deps: BACK-008 · `DONE`
Does a tighter analogue neighbourhood carry information the shipped one does not?
✔ Grid and decision rule **pre-registered before the first run** · one pass · result published in an ADR either way · nothing written.
> 🔴 **CLOSED 2026-09-10. It does not. `ADR-017` keeps the negative result.** The
> loose-neighbourhood explanation for Phase 5's null result is **refuted**, which means
> `G3` can now state the strong form honestly.
>
> | | k | floor | coverage | Δ Brier vs v1, **same dates** | test ECE | skill vs base |
> |---|---|---|---|---|---|---|
> | shipped | 250 | 0.80 | 100% | — | 0.01765 | **−4.72%** |
> | | 150 | 0.80 | 98.3% | +3.02e-4 | 0.01928 | **−4.42%** |
> | | 100 | 0.80 | 94.0% | −5.68e-4 | 0.02178 | **−4.74%** |
> | | 50 | 0.80 | 73.6% | **−26.66e-4** | 0.02936 | **−5.28%** |
> | | 250 | 0.85 | 78.7% | −8.31e-4 | 0.02008 | **−4.52%** |
>
> **Skill stays between −4.42% and −5.28% across a fivefold range of neighbourhood size.**
> It never approaches zero and there is no trend toward it. **And tightening makes
> calibration WORSE** — ECE 0.01765 → 0.02936 as `k` falls, because fewer analogues means
> fewer episodes and a probability from 5 episodes is noisier than one from 26. The
> evidence gate and neighbourhood tightness pull against each other.
>
> ⚠ **THE PAIRED COMPARISON CHANGED THE SIGN OF THE CONCLUSION.** `k = 50` scores
> **0.18876** against the shipped configuration's global **0.19224** — read down the
> column, a 1.8% improvement worth shipping. It is not: that number is on `k = 50`'s own
> published set, 73.6% of dates and a systematically *easier* subset (the dense regions
> where 50 tight analogues exist at all). On those same dates the shipped configuration
> scores **0.18609**, so `k = 50` is **26.66e-4 worse**. **Both pre-registered guards
> fired and either alone would have given the wrong answer**: the fit/test split caught a
> textbook overfit (`k = 50` is clearly best on fit, worst on test), and the pairing caught
> the easier-subset confound. The report now prints the paired column beside the raw one,
> because the first read of the raw column is wrong.
>
> **A reporting defect, found and fixed.** The first pass printed each candidate's Brier on
> its own set without the paired baseline, so the table read as contradicting its own
> verdict. The grid was re-run unchanged to print more of what had already been computed —
> same grid, same rule, deterministic numbers. That is not a second pass; a second *grid*
> chosen after seeing results would have been.
>
> **An infrastructure fix, not a methodology one.** The first attempt died at 46 of 48
> ticker-horizons when the SSH tunnel reaped an idle socket. `keepAlive` is now set on the
> pool in `cli.ts` and the pool load retries. IO only — the grid, the rule and every
> computation are untouched.
>
> Code committed 2026-09-10 **before the first run**: `packages/core/src/neighbourhood.ts` (the grid),
> `packages/jobs/src/neighbourhood.ts` (the rule), `npm run neighbourhood`. 19 tests.
>
> **Why this exists.** `BACK-006` measured skill of −5.09%, uniform across every ticker and
> era. A diagnostic of the stored run shows why that may not mean what it appears to:
>
> | | |
> |---|---|
> | predictions at the `k = 250` cap | **72.1%** (mean `n` 224) |
> | mean similarity of the WEAKEST analogue used | **0.828** (the floor is 0.80) |
> | predictions reaching below similarity 0.85 | **77.3%** |
>
> At 0.828 an analogue differs by roughly **17 percentile points on every one of the ten
> features at once**. A loose enough neighbourhood reproduces the unconditional
> distribution by construction — so edge ≈ 0 is what one would *predict* from this
> configuration. **Phase 5 has therefore not shown that market conditions carry no
> information; it has shown that conditioning at `k = 250` with a 0.80 floor carries none.
> Publishing the stronger claim would be overclaiming a negative.**
>
> **THE PRE-REGISTERED GRID** — five configurations, one axis plus one control:
> `k` ∈ {250, 150, 100, 50} at floor 0.80, plus `k = 250` at floor 0.85 so the two
> mechanisms can be told apart. It stops at `k = 50` because `n_eff ≈ k / 10` on this data
> and `METHODOLOGY.md §7` publishes nothing below `n_eff = 10`.
>
> **THE PRE-REGISTERED DECISION RULE.** Weights chosen on predictions before `2017-01-01`
> and judged from it onward. A configuration is adopted only if, on the TEST period, it
> **(a)** beats the shipped one on Brier, **(b)** beats it on ECE, **(c)** has **POSITIVE
> skill against the point-in-time base rate** — §10's actual bar, and far stricter than
> `BACK-007`'s, because losing by less is not a claim — and **(d)** still publishes ≥50% of
> what the shipped configuration does, since a narrower product is not a better one. Each
> candidate is paired against the shipped one on **its own published set**, because `k`
> moves `n_eff` by design and an intersection would let the tightest candidate decide the
> comparison for everyone. **One pass.**
>
> ⚠ **The most likely outcome is that this fails, and the reason is worth stating in
> advance.** Episode clustering divides `n` by ~10, so a neighbourhood tight enough to be
> meaningful may not clear the evidence gate at all. **That would itself be the finding:
> this universe does not contain enough genuinely similar days to support the claim** —
> a stronger and more defensible conclusion than the one available today.
>
> **Why this is validation and not tuning** (`AI_DEVELOPMENT.md §6`, `METHODOLOGY.md §4`'s
> "do not tune the threshold to make n look impressive"): the grid and the rule are fixed
> in source before any number exists, the bar is the base rate rather than the incumbent,
> the split is by time, the result is published either way, and it is **one pass**. A
> second grid chosen after seeing these numbers would be the search this is designed not
> to be. `k` and the floor are `METHODOLOGY.md §4` parameters, so adopting a change needs
> an ADR and is the planner's decision, not an implementer's.

---

> ## ✅ **G3 PASSED 2026-09-10 — WITH A PIVOT. `ADR-018`.**
>
> **The decision: the product reports base rates, not conditional analogues.** The
> conditional claim — `PRD.md`'s founding question, *"Ketika pasar pernah terlihat seperti
> ini…"* — is **retired as the headline**, because Phase 5 measured it and it is empty.
> What ships instead is the unconditional outcome frequency with its `n_eff` and its
> interval, plus the negative finding published on `/performance`.
>
> **The gate did its job.** It exists to catch a project tuning parameters until the
> backtest looks good. **Nothing in Phase 5 changed a parameter, a threshold or a weight**;
> two alternative explanations were pre-registered, tested out of sample and published as
> negatives (`ADR-016`, `ADR-017`); and the decision was taken on the evidence rather than
> around it.
>
> **What this does NOT invalidate — which is most of the repository.** The three-series
> adjustment, the Yahoo reconciliation, point-in-time ranking, episode clustering and
> `n_eff`, the Wilson interval, the evidence gate, three leakage suites and the
> walk-forward harness all stand. They are what makes a base rate trustworthy rather than
> a number scraped off a chart. The similarity engine is retained and still computed — it
> is demoted from the claim to a disclosed, measured negative.
>
> ✅ **`PROD-001` closed 2026-09-10. The specification is revised and Phase 6 is unblocked**
> — except that `PROD-001` found a blocker of its own: the base rate had no publishable
> `n_eff` and no interval, so `API-003` and `API-004` now depend on **`PROD-002`**. See
> `PROD-001` below and `ADR-020`.
>
> ---
>
> **G3 review** — the decisive gate. Is the edge real? Is calibration honest? **A near-zero
> edge is a valid, publishable result. Tuning parameters until the backtest looks good is
> forbidden and is the failure this gate exists to catch.**
>
> **Evidence assembled 2026-09-10. `BACK-001` … `BACK-008` all `DONE`. The gate decision
> is the planner's.**
>
> ✅ **`BACK-009` closed 2026-09-10 and the gate is no longer blocked.** It tested whether
> the null result was an artefact of a loose neighbourhood — 72.1% of predictions take the
> maximum 250 neighbours down to a mean similarity of 0.828. **It is not.** Skill stays
> between −4.42% and −5.28% across a fivefold range of tightness, and tightening makes
> calibration worse. `ADR-017`. **So `G3` may now state the strong form: it is not that
> this configuration adds nothing, it is that conditioning as this product defines it adds
> nothing — across 16 weightings, 5 neighbourhood configurations, 12 tickers and 15 eras.**
> The finding is no longer vulnerable to "you just didn't tune it right".
>
> 🔴 **IS THE EDGE REAL? No.** Over **421,659** stored walk-forward predictions (12 tickers,
> 15,148 prediction dates, 1984–2026), measured against a **point-in-time** base rate that
> the run is structurally incapable of replacing with the all-history view:
>
> | | |
> |---|---|
> | mean edge | **−0.29pp** (52.1% of cells negative) |
> | model Brier / base-rate Brier | **0.1987 / 0.1890** |
> | **skill vs base rate** | **−5.09%** |
> | cells with positive skill | **2 of 36** — both marginal, both at H=7 |
> | tickers with positive skill | **0 of 12** |
> | 3-year eras with positive skill | **0 of 15** |
> | best of 16 out-of-sample reweightings | recovers **6%** of the gap, inside the noise |
>
> `METHODOLOGY.md §10`: *"Beating a coin flip is not an achievement; beating the base rate
> is the bar."* The model clears the coin flip (Brier 0.3329) comfortably and **fails the
> bar**, uniformly, in every partition tested.
>
> **IS CALIBRATION HONEST? Partly, and it degrades exactly where it matters.** ECE 0.0295
> overall, but the curve is **monotonically overconfident**: +1.6pp at the 0–10% band,
> **−12.3pp at 90–100%**, where the model says 93% and is right 81%. Calibration degrades
> monotonically with the horizon (mean ECE 0.0456 → 0.1069 from H=7 to H=60), and the
> pooled figure is better than **34 of the 36 cells** because opposite biases cancel.
> **The product's most confident claims are its least trustworthy ones.**
>
> **WAS ANYTHING TUNED? No.** No parameter, threshold or weight was changed anywhere in
> Phase 5. `BACK-007` ran the only sanctioned weight search, out-of-sample, against a
> decision rule fixed before the result — and **refused a candidate that passed two of its
> three conditions**, because the margin was inside the noise. `ADR-016` keeps that
> negative result. `features-v1` is unedited.
>
> **CAN THE RESULT BE BELIEVED?** `BACK-002` plants five leaks in the shipped source and
> each turns the suite red; on production, 144 truncation comparisons rebuilt from raw bars
> came back identical while the same comparisons with a leak planted produced 126
> mismatches. `METHODOLOGY.md §9`'s test 3 was run as SQL over all 423,657 stored rows: **0
> predictions contain an analogue whose window had not closed.** Two full runs produce one
> digest.
>
> **What the planner has to decide**, none of which an implementer may decide:
> 1. Does the product ship with a central claim the backtest does not support, reframed
>    honestly — or not ship? `PRD.md §8` and `PERF-003` require the number be shown either
>    way; `ADR-012` makes it undroppable.
> 2. **Two escalations are open and both are methodology**: the interval around a backtest
>    mean (`BACK-005` — the unit of independence for overlapping windows) and the two
>    coexisting base-rate definitions (`BACK-004`). `BACK-007`'s third condition is a
>    heuristic standing in for the first.
>    ✅ *Both settled by `PROD-001` / `ADR-020`. They turned out to be **one** escalation:
>    the unit of independence is the disjoint `H`-bar window in both cases. `BACK-004` is
>    fully closed — display publishes the point-in-time base rate and the view is retired
>    from the display path. `BACK-005`'s computation is deferred to `BACK-010`.*
> 3. Three documentation corrections are outstanding: `API.md` line 82, `DATA_MODEL.md §8`'s
>    DDL and its `'2015-2018'` era example, and `baseline_always_up`'s name.
>    ✅ *All three done in `PROD-001`.*

---

## Pivot — specification revision after `G3`

**PROD-001** · Rewrite the product claim after `G3` · **`OPUS` (planner)** · deps: G3 · `DONE` 2026-09-10
Bring the specification into line with `ADR-018`: the product reports base rates, not
conditional analogues.
✔ `PRD.md` no longer promises a claim the backtest refuted · the negative finding is a **named feature**, not a disclaimer · every downstream doc agrees · no code changes.

**What was revised.** `PRD.md` → **v2.0** (§1 the promise, §3 one sentence, §4.1 verdict
labels, §5 information architecture, §6 display rules, §8 acceptance criteria) ·
`API.md` → **v2.0** (§2, §4, §5) · `METHODOLOGY.md` (§5.2, §6, §10, §11) ·
`DATA_MODEL.md` (§6, §8) · `DESIGN_SYSTEM.md` (§5 components) · `DECISIONS.md`
(**`ADR-019`**, **`ADR-020`**, amendments to `ADR-008`, `ADR-011`, `ADR-012`) ·
`README.md` · `HANDOFF.md`. **No code was changed and `npm run check:all` is green at 729
tests before and after.**

> **DECISION 1 — the direction score is RETIRED, not rebuilt (`ADR-019`).**
> It was `50 + (p_up − 0.5) × 100 × n_eff/(n_eff+20)` on the **conditional** `p_up`, so it
> inherited the refuted claim and could not be left standing. Rebuilding it on the base
> rate was measured on production first, and fails four ways:
>
> | | AMD | WDC | TSLA | INTC | AAPL | MSFT | AMZN | GOOGL | NVDA | META | PLTR | AVGO |
> |---|---|---|---|---|---|---|---|---|---|---|---|---|
> | base `p_up`, H=30 | .513 | .541 | .561 | .570 | .594 | .606 | .606 | .612 | .613 | .633 | .640 | .646 |
> | score it would give | 51 | 54 | 55 | 57 | 59 | 60 | 60 | 60 | 60 | 61 | 59 | 63 |
>
> 1. **Constant.** An average over 1,000–11,000 days moves ~0.01pp per day. A column
>    reading `60` for NVDA every day looks like a daily signal and is not one.
> 2. **No discrimination.** All twelve in 51–63; ten of them in a single band.
> 3. **Shrinkage inert.** `n_eff/(n_eff+20)` is 0.62–0.95 here, above 0.85 for eleven of
>    twelve — "small samples cannot shout" stops doing anything, and the `n_eff < 10`
>    override never fires.
> 4. **The cut-points would become invented weights**, which `ADR-008` forbids. Unchanged
>    they label ten of twelve identically; re-chosen after seeing where the base rates
>    fall, they are a threshold picked to make the output look informative — the exact
>    failure `G3` exists to catch.
>
> The headline becomes the base-rate sentence itself, through `<Probability>`.
> `directionScore()` stays in `evidence.ts`, still tested, still unpublishable — the stored
> backtest column has to remain readable.

> 🔴 **DECISION 2 — the base rate had no publishable interval, and this was blocking
> Phase 6 (`ADR-020`).** Found while writing `API.md §4`, and it is the substantive
> discovery of this task.
>
> `ADR-018`'s own worked claim names *"41 independent episodes, 95% CI"*. **No code path
> could produce those numbers for a base rate.** `pointInTimeBaseRates` returns a
> day-weighted point estimate with no `n_eff` and no interval — deliberately, because it
> only ever entered the product as a constant subtracted from `p̂`. And the interval
> machinery cannot be pointed at it: `clusterEpisodes` opens a new episode when the gap
> between selected days *exceeds* `H`, and the eligible pool is every consecutive trading
> bar, so the gap is always 1. **Measured on production at H=30: `n_eff = 1` for all twelve
> tickers.** Under `PRD.md §6` rule 3 that suppresses the entire product.
>
> **Settled: the unit of independence is the disjoint outcome window, `n_eff = ⌊N/H⌋`** —
> `clusterEpisodes`' own boundary rule applied to the length of a run instead of the gaps
> between runs. Across the 48 production surfaces it yields **15 (PLTR H=60) to 1,601
> (INTC H=7)**; the `n_eff ≥ 10` gate stays live rather than becoming vacuous — PLTR at
> H=60 lands in *Bukti terbatas*. **The point estimate does not change** — it is what 423,657
> stored `predictions.base_rate` values hold and what the whole `G3` evidence rests on;
> only an interval is added beside it. Implementation is **`PROD-002`**, which blocks
> `API-003` and `API-004`.

> ✅ **DECISION 3 — `BACK-004`'s two base rates are now one (`ADR-020`).** Display
> publishes `pointInTimeBaseRates` at today's date; the all-history `base_rates` view is
> **retired from the display path** and kept as a diagnostic. Two reasons: only the
> point-in-time number has ever been measured (421,659 predictions scored it; the view has
> been validated against nothing), and they differ worst exactly where it matters most —
> at H=30 the view reads 0.00pp off for NVDA and **−7.35pp off for PLTR**, a third of whose
> 1,460 outcome rows precede the bar-500 eligibility floor. `/methodology` no longer has to
> explain why one word means two computations. **Inside the backtest the view remains a
> leak and remains forbidden three ways.**

> ⚠ **DECISION 4 — `BACK-005`'s edge interval: principle settled, computation deferred to
> `BACK-010`.** It is the *same* escalation as decision 2 and takes the same unit — the
> disjoint `H`-bar window within a ticker. The computation differs: a mean over 423,657
> overlapping predictions needs a block or clustered resample, not a Wilson interval. Not
> on Phase 6's critical path — only `/performance` consumes it, via `API-006`. **Until
> `BACK-010` lands, `edge_ci_low`/`edge_ci_high` stay `NULL` and `/performance` states that
> the interval is not yet computed. It prints no number.**

> ✅ **The three documentation corrections are done.** `API.md` line 82's
> `directionScore: null` — resolved by deletion, and the "absent, never `null`" rule
> restated in §2 · `DATA_MODEL.md §8`'s `base_rates` DDL brought up to all ten columns and
> verified against production · its `'2015-2018'` four-year era example corrected to
> `'2016-2018'` with the three-year rule stated · `baseline_always_up` documented as
> misnamed, exposed through the API as `alwaysReached`, column left alone (renaming it is a
> migration against a completed run and buys nothing the alias does not).

> **What did NOT change, deliberately.** No parameter, threshold or weight. `features-v1`,
> `k = 250`, floor `0.80`, `model-v1`, the evidence gate, `episodeStatistics`,
> `clusterEpisodes`, `pointInTimeBaseRates` and all 423,657 stored predictions are
> untouched. `ADR-011` holds in full — the headline still describes evidence and never
> instructs. `PRD.md §4.2` "Level historis", §4.3 templates, §7 banned strings, §9 and §10
> are unchanged. **No third search for a setting that rescues the old claim was performed
> or proposed.**

---

**PROD-002** · The base rate becomes publishable · `SONNET` · deps: PROD-001 · `DONE` 2026-09-10
Give the base rate an `n_eff` and an interval, per `ADR-020`. **Unblocks `API-003` and
`API-004`.**
✔ `n_eff = ⌊N/H⌋` disjoint windows, computed once, beside a **byte-identical**
`pointInTimeBaseRates` point estimate · Wilson interval via the existing `episodeInterval`,
reading `nEff` off a statistics-shaped value — **no new sample-size parameter** · a test
proves the point estimate is unchanged against stored `predictions.base_rate` values · a
test proves passing `N` where `n_eff` belongs produces an interval ≈ `√H` too narrow and
fails · `n_eff` carries its unit (`disjoint_window` vs `episode`) through to the payload.

**Changed:** `packages/core/src/baserate.ts` (`publishableBaseRates`, `BaseRateStatistics`,
`PublishedBaseRate`, `PublishableBaseRates`, `NEffUnit`) · `packages/core/src/wilson.ts`
(`IntervalBasis`) · `packages/jobs/src/analogues.ts` (the live path) ·
`packages/core/src/baserate.test.ts` (+19 tests) · `test/base-rates.test.ts`.
**748 tests pass**, up from 729.

> ✅ **THE POINT ESTIMATE IS UNCHANGED, CHECKED AGAINST THE STORED EVIDENCE.** 120
> `(stock, date, horizon)` groups spread by stride across backtest run 2, **1,080 cells
> compared against `predictions.base_rate`: 0 mismatches, maximum absolute difference
> exactly 0.** Not "within tolerance" — identical. `publishableBaseRates` DELEGATES to
> `pointInTimeBaseRates` rather than recomputing, so the two cannot drift; the production
> check confirms the delegation is the whole story and that the published number is the
> quantity Phase 5 measured.

> ✅ **THE `n_eff = 1` PATHOLOGY IS UNIVERSAL ON PRODUCTION, not a fixture artefact.** In
> **120 of 120** pools checked, `episodeStatistics` over the eligible pool returns
> `n_eff = 1`. That is what `ADR-020` was written for and it is now pinned by a test at
> all four horizons.

> ✅ **THE CORRECTION IS EXACTLY THE DESIGN EFFECT `§5.2` PREDICTS.** Median ratio of the
> honest interval's width to the same interval computed on `N`, measured on production:
>
> | | H=7 | H=14 | H=30 | H=60 |
> |---|---|---|---|---|
> | measured ratio | 2.641 | 3.727 | 5.442 | 7.732 |
> | `√H` | 2.646 | 3.742 | 5.477 | 7.746 |
>
> Within **0.6%** at every horizon. The naive interval is not slightly optimistic; at H=30
> it is five and a half times more confident than the data supports, on what is now the
> product's headline number.

> ✅ **BOTH PLAUSIBLE REGRESSIONS WERE PLANTED AND EACH TURNED THE SUITE RED**, 7 failures
> apiece: `nEff = n` (the day count) and `nEff = 1` (the episode count for a contiguous
> pool). A guard that has never been shown to fail is not evidence of anything.

> ✅ **THE LIVE PATH NO LONGER READS THE VIEW** (`ADR-020`). `analogues.ts` computes the
> base rate from the candidate pool it had already loaded, through the same
> `eligibleCandidates` predicate the search uses — **no second query, and the base rate and
> the analogues are one array rather than two filters that agree today.** `base_rates` now
> has **zero readers** on any path reaching a user; it is created, granted and refreshed,
> and `test/base-rates.test.ts` asserts exactly that.

> 🔴 **THE PIVOT MAKES PLTR PUBLISHABLE FOR THE FIRST TIME, and this is the clearest
> demonstration of what `ADR-018` bought.** On 2026-09-04 the conditional figure is
> SUPPRESSED at all four horizons (`n_eff` 9, 9, 5, 4 — all below the gate). The base rate
> publishes at all four: **140 / 69 / 32 / 15 independent windows**, `STRONG` at H=7/14/30
> and `LIMITED` at H=60. The old product showed this ticker nothing at all; the new one
> shows it a measured claim with an honest interval.

> **Across all 48 production surfaces** (12 tickers × 4 horizons): **0 `INSUFFICIENT`, 1
> `LIMITED`, 47 `STRONG`**, `n_eff` from 15 (PLTR H=60) to 1,601 (INTC H=7). The gate is
> live without being vacuous — one surface sits inside it, and a newly listed ticker would
> fail it outright.

> ⚠ **`episodeInterval`'s parameter was narrowed to `IntervalBasis` — `{ pHat, nEff }` —
> and this is the one place `PROD-001`'s wording was too strong to implement literally.**
> `ADR-020` said "no second interval call site". Publishing a second quantity necessarily
> means a second CALL; what has to be preserved is that the *decision* between `n` and
> `n_eff` is made in exactly one place, and it still is — inside `episodeInterval`, which
> still has no sample-size parameter and still reads a field named `nEff`. `ADR-020` was
> corrected to say that rather than something impossible. **No count is an argument to
> `publishableBaseRates` either**: it takes the pool and the horizon and derives `⌊N/H⌋`
> itself, so there is nothing a day count could be passed into.

> ⚠ **`npm run analogues` output changed shape**, deliberately: the base rate prints
> FIRST, labelled as the published claim, and the conditional block prints below it
> labelled as the disclosed negative with its measured skill. `PRD.md §5.2` fixes that
> order and `§6` rule 6 requires it. The direction score still prints, labelled
> `RETIRED (ADR-019), shown for audit only` — it must stay auditable against
> `predictions.direction_score`, and nothing in the API or UI may serve it.

> **What did NOT change.** `pointInTimeBaseRates`, `episodeStatistics`, `clusterEpisodes`,
> `publishAnalysis`, `edgeOf`, every parameter and threshold, and all 423,657 stored
> predictions. The backtest is untouched and its base rate still comes from the same
> function it always did.

**BACK-010** · An interval for the mean edge · **`OPUS`** · deps: PROD-001 · `DONE` 2026-09-11
Fill `backtest_metrics.edge_ci_low` / `edge_ci_high`, which are `NULL` because nothing was
invented to fill them. Unit of independence settled by `ADR-020`: the disjoint `H`-bar
window within a ticker.
✔ Pre-registered before it is run, per `ADR-008`'s standard · a block or clustered
resample, not a Wilson interval on `N` · the interval is **wider** than a naive one on `N`
and the ratio is reported · published whatever it says.

> Not on Phase 6's critical path — only `API-006` and `/performance` consume it. Until it
> lands, `/performance` states the interval is not yet computed rather than printing a
> number. **An interval that straddles zero is the expected result and is publishable**;
> `METHODOLOGY.md §10` notes that skill, not edge, is the honest statistic here anyway.

> **PRE-REGISTRATION — committed 2026-09-11 before any interval was computed on stored
> predictions.** Code: `packages/core/src/edgeinterval.ts` (every constant and the rules),
> `packages/jobs/src/metrics-job.ts` (wiring), `npm run metrics`. What was looked at
> first, and only this: structural counts — 421,659 scored rows, seed `0`, a 11,713-day
> axis, predictions per ticker. **No edge value, no edge statistic.**
>
> **Estimand.** The same mean `backtest_metrics.mean_edge` already stores, over the same
> rows, for the same 64 partitions (1 pooled + 36 cells + 12 tickers + 15 eras). The point
> estimate is not recomputed differently and does not move.
>
> **Unit — `ADR-020`'s, not re-decided.** Disjoint blocks of `L` trading days. Three
> details the ADR did not address, fixed here: **(1)** the axis is the union of the run's
> own tickers' bar dates, block = `⌊dayIndex / L⌋`, so blocks never re-cut and no
> prediction date is dropped; **(2)** a row pooling horizons uses `L = max H` (60), since a
> 60-bar window overlaps every shorter prediction inside it; **(3)** a block is shared
> across tickers — each ticker's slice is still its own disjoint window, but they are
> resampled together because `METHODOLOGY.md §11.3` documents that these names co-move.
>
> **Method.** Percentile cluster bootstrap of `Σ edge / Σ count`, **B = 10,000**,
> nearest-rank bounds (replicates 250 and 9,749), `mulberry32` seeded from
> `backtest_runs.config.seed`. **Gate:** fewer than **10** blocks → columns stay `NULL` —
> `METHODOLOGY.md §7`'s threshold, reused, not invented. PLTR (≈5 blocks of 60) is expected
> to fall under it.
>
> **Reported beside the interval, never stored in its place:** the naive interval on `N`
> and the width ratio (the acceptance criterion); the bootstrap SE at `2L` and `4L`; the
> ticker-independent variant.
>
> ⚠ **Why the `2L`/`4L` check is here, stated before the result.** `ADR-020` justified the
> unit by outcome windows that stop sharing a bar after `H` bars. **An edge has no outcome
> window** — `p̂ − base rate` is computed entirely from data before `t` — so its dependence
> comes from how slowly the features move, which nothing bounds at `H`. This is most acute
> at `H = 7`, where the block is barely longer than the 5-bar prediction step. `ADR-020`
> names this exact measurement as what would change its answer. It is pre-registered so it
> cannot be chosen after seeing which way it points.
>
> **THE READING RULES.**
> - **R1** The stored interval is the bootstrap at `L`, the `ADR-020` unit. No diagnostic
>   replaces it in this task.
> - **R2** An interval narrower than the naive one, or excluding its own point estimate, is
>   a defect until explained. **The job refuses to store** — enforced in code.
> - **R3** Dependence beyond the block is declared when `SE(4L)/SE(L) − 1 > 2/√(2(G₄ₗ − 1))`
>   — two standard errors of an SE estimated from `G₄ₗ` blocks, the noise yardstick of the
>   coarser estimate, not a chosen threshold. If it fires on the pooled row, that is
>   published as a finding that the stored interval **understates** the uncertainty, with the
>   `4L` figure beside it. Amending `ADR-020` is then the owner's decision.
> - **R4** An interval excluding zero means the conditional figure sits systematically off
>   the base rate. **It is not evidence of information** — skill is that statistic (§10),
>   and a first-moment offset can come from episode-weighting `p̂` against a day-weighted
>   base rate alone. **No outcome of this task reopens `ADR-018`.**
> - **R5** Of the 63 partition rows, the count excluding zero is reported against the ~5%
>   a 95% interval excludes by chance. No single cell doing so is a finding (`§11.4`).
> - **R6** One pass. Published whatever it says, in `TASKS.md` and an ADR. A constant
>   changed after the result is the search `G3` exists to catch; `edgeinterval.test.ts`
>   pins them.
>
> **What the tests prove on fixtures where the answer is known.** Rows identical within a
> block of 10 give an interval ≈ √10 wider than naive, and resampling per day instead of
> per block collapses it back to naive — the regression. Over 300 simulated datasets with a
> true mean of 0 the clustered interval covers it > 88% of the time and the naive one
> < 75%. R3 stays quiet when dependence ends at the block and fires when it runs 4× longer.

> 🔴 **CLOSED 2026-09-11. Run once, stored, and published as `ADR-022`.** 1031 tests pass,
> up from 998. In `backtest_metrics` run 2, **63 of 64 rows carry an interval**. The era
> `2025-2027` has 8 blocks and stays `NULL` under the gate.
>
> | pooled, 421,659 predictions | mean edge | 95% interval |
> |---|---|---|
> | cluster bootstrap, 176 blocks of 60 days — **stored** | −0.30pp | **−0.67 to +0.08pp** |
> | naive on `N` | −0.30pp | −0.34 to −0.27pp — **11.4× narrower** |
>
> 🔴 **Finding 1 — the mean edge is indistinguishable from zero, and the naive interval
> would have said otherwise.** On `N` it excludes zero and reads as a measured negative
> edge. This is the `n` versus `n_eff` error one level up, and here it would have changed the
> conclusion, not just the width.
>
> 🔴 **Finding 2 — R3 FIRED. `ADR-020`'s unit is too short for edge, and the stored
> interval is a lower bound.** On the pooled row, SE(2L)/SE(L) is 1.26 and SE(4L)/SE(L) is
> **1.61**, against a noise of 0.22. It is also above noise in **36 of 36 cells** (1.30–1.76)
> and in 8 of 11 measurable tickers. The SE is still climbing at 4L, so there is no
> plateau. Eras cannot be judged, because 4L falls under the gate. The cause was stated
> before the run: an edge has no outcome window.
>
> **Finding 3.** Resampling per ticker gives an SE of 0.094pp against 0.192pp. Co-movement is
> worth 2.04×, so sharing blocks across tickers was necessary.
>
> **Finding 4 (R4, R5).** 42 of 62 intervals exclude zero (30/36 cells, 6/12 tickers, 6/14
> eras), against about 3 expected by chance. That is an upper bound, given Finding 2. These
> are offsets, not information: skill is negative in 34 of 36 cells. Nothing here reopens
> `ADR-018`.
>
> **Width against naive.** Cells are 1.4–4.4× wider, growing with the horizon (1.4–2.1×
> at H=7, 3.2–4.4× at H=60). Tickers are 2.9–7.4× (PLTR 1.0×: 32 dates in 16 blocks). Eras
> are 1.3–16.9×.
>
> **Verified.**
> - R2 did not fire: no interval is narrower than naive, and none excludes its own mean,
>   re-checked in SQL on the stored rows.
> - The other 17 columns of all 64 rows were compared against a pre-write snapshot:
>   **0 changed**.
> - A second dry run reproduced the stored report byte for byte.
> - Three regressions were planted before the commit, and each turned the suite red (7, 1
>   and 1 failures).
>
> **Disclosed.**
> - The registration expected PLTR under the gate. Its `L` is 14, because no conditional
>   prediction beyond H=14 publishes, and it has 16 blocks. The rule was applied as written.
> - The `2L` column was printed after the first dry run. It was computed from the start,
>   and `--store` re-ran the identical computation (`BACK-009`'s precedent).
>
> ⚠ **Open, for the owner — `ADR-022`.**
> 1. How `/performance` presents `edgeCi`. The recommendation is the stored interval,
>    labelled a lower bound, never the naive one, with skill still the headline.
> 2. Whether to run R3's check on the base rate's outcomes, the headline number, which this
>    task did not test.
>
> **Changed:** `packages/core/src/edgeinterval.ts` (+27 tests) · `packages/core/src/index.ts` ·
> `packages/jobs/src/metrics-job.ts` (+6 tests) · `packages/api/src/analysis.ts` (comment only) ·
> `docs/DECISIONS.md` (`ADR-022`, a pointer in `ADR-020` §3) · `METHODOLOGY.md §10` ·
> `DATA_MODEL.md §6` · `API.md` · `HANDOFF.md` · `README.md`.

**BACK-011** · Does the base rate's `⌊N/H⌋` hold for its outcomes? · **`OPUS`** · deps: BACK-010 · `DONE` 2026-09-11
Apply `BACK-010`'s dependence check (R3) to the eligible-day outcome flags behind the
published base rate, which is the product's headline number, **before `G4`**. `ADR-020` names this
exact measurement as what would change `n_eff = ⌊N/H⌋`; `ADR-022` recommended it and the
owner accepted it on 2026-09-11.
✔ Pre-registered before it is run · one pass · published whatever it says · if dependence
extends beyond `H`, the finding goes to an ADR before any published interval changes.

> **Why this is not a foregone conclusion after `BACK-010`.** An edge has no outcome window,
> which is why `ADR-020`'s argument did not apply to it. Outcomes do have one: two
> windows `H` bars apart share no bar, so `ADR-020`'s argument holds for them. The open
> mechanism is volatility clustering, which can make outcomes dependent beyond `H` even
> though their windows are disjoint. A null result here is informative and publishable.

> **PRE-REGISTRATION — committed 2026-09-11 before any production outcome was read for
> this task.** Code: `packages/core/src/baserate-dependence.ts` (constants, R1–R5),
> `packages/jobs/src/baserate-dependence.ts` (the published pool, read-only),
> `npm run base-rate-dependence`. **No direction is predicted.**
>
> **Surfaces.** 12 tickers × 4 horizons × 9 outcome flags = 432. Each uses the exact
> eligible pool the product publishes from, anchored at the stock's newest feature date.
> `p̂`, `n` and `n_eff` are checked identical to `publishableBaseRates` before anything is
> measured, and the job refuses to continue otherwise (R1).
>
> **Measurement.** `SE_pub = √(p̂(1−p̂)/⌊N/H⌋)` — what the published Wilson width rests on
> — is compared against the block-bootstrap SE of the mean. The bootstrap uses disjoint
> blocks of `H`, `2H` and `4H` pool days in bar order, B = 10,000, seed 0, and the same
> `clusterBootstrap` as `BACK-010`. Gate: 10 blocks at `4H`, otherwise the surface is
> reported as unmeasurable.
>
> **Rules.**
> - **R2** A surface's published interval is too narrow when
>   `SE(4H)/SE_pub − 1 > 2/√(2(G₄ − 1))`. Dependence extends beyond `H` when
>   `SE(4H)/SE(H) − 1` exceeds the same noise.
> - **R3** A horizon is DECLARED when more than half of its measurable surfaces are too
>   narrow. With 108 surfaces per horizon, about one in forty fires by chance.
> - **R4** A declared horizon goes to an ADR, and widening is the owner's decision. An
>   undeclared horizon keeps `⌊N/H⌋`, and that is published as a negative result.
> - **R5** One pass, with the constants pinned by a test.
>
> **What the fixtures prove.** Touch flags built from iid returns have dependence that
> ends at `H`, which is `ADR-020`'s assumption, and they are NOT called too narrow. Flags
> driven by regimes eight windows long ARE called too narrow. ⚠ **The size the check reports
> is a lower bound.** In that fixture the true understatement is about 1.7×, while the check
> reports about 1.2×, because a `4H` block is half a regime. So a surface that fires is
> understated by *at least* the reported ratio. A short pool is reported as unmeasurable
> rather than dropped. (The first draft of that test asserted > 1.3×. It failed before any
> production run, and the arithmetic above replaced a guessed threshold. No constant or rule
> changed.)

> ✅ **CLOSED 2026-09-11 — `⌊N/H⌋` STANDS. Run once, read-only, published as `ADR-023`.**
> 1084 tests pass. R1 held: every surface's `p̂`, `n` and `n_eff` were identical to
> `publishableBaseRates`.
>
> | | too narrow | median SE(H)/SE_pub | SE(2H)/SE_pub | SE(4H)/SE_pub | declared |
> |---|---|---|---|---|---|
> | H=7 | 2 of 108 | 0.72 | 0.80 | 0.87 | no |
> | H=14 | 1 of 108 | 0.70 | 0.79 | 0.86 | no |
> | H=30 | 0 of 99 | 0.69 | 0.77 | 0.83 | no |
> | H=60 | 0 of 99 | 0.68 | 0.76 | 0.80 | no |
>
> ⚠ **This is not "outcomes are independent beyond `H`."** Dependence beyond `H` is present
> in 90, 81, 54 and 29 surfaces, and the SE is still climbing at `4H`. `⌊N/H⌋` survives
> because blocks of exactly `H` give only about 0.70 of the published SE: the unit's
> conservatism absorbs the rest, out to four windows. Blocks longer than `4H` are untested.
>
> ⚠ **The thinnest margin is the downside tail.** All three surfaces that fire are
> `touchDn10`: AMZN at H=7 (1.24×) and H=14 (1.17×), and NVDA at H=7 (1.11×). Six of the
> eight largest ratios are the −10% touch, which is crash clustering. This is disclosed and
> not acted on. Widening those three cells would mean choosing cells after seeing the
> results, from a count consistent with chance. PLTR at H=30 and H=60 is unmeasurable (fewer
> than ten `4H` blocks).
>
> **Disclosed.** `FOUND-009` refused the first attempt before any connection was opened,
> because restoring the planted-regression backups had touched `core` after its build. The
> fix was `npm run typecheck`, then the one run.

---

## Phase 6 — API + Dashboard

**API-001** · Fastify + health · `SONNET` · deps: FOUND-003 · `DONE` 2026-09-10
✔ `/api/health` per `API.md §5`; 503 when DB down or data stale.

**Added:** `packages/api/` (`package.json`, `tsconfig.json`, `server.ts`, `health.ts`,
`main.ts`, `index.ts`, `health.test.ts`) · `freshness` / `weekdaysBetween` /
`STALE_AFTER_CLOSES` in `packages/core/src/calendar.ts` · `APP_VERSION` in
`@sahamz/config` · `npm run api`. **fastify ^5.1.0** is the only new dependency and it is
the locked backend choice (`ADR-005`, `ARCHITECTURE.md §2`). **785 tests pass**, up from 748.

> ⚠ **THE PROVIDER CHECK MUST NEVER CALL THE PROVIDER, and getting this wrong would have
> been quiet and expensive.** Tiingo's free tier is 50 requests/hour (`DATA-009`) and that
> budget is the whole ingestion pipeline's. A health endpoint is polled by the deploy gate,
> by systemd and by any uptime monitor — one live call per check would drain the hour in
> minutes and take ingestion down, so the endpoint whose job is reporting outages would be
> causing one. It reports **configuration only**: which provider is selected and whether a
> credential exists. A missing token is `warn`, never `fail` — it breaks the next ingestion
> run, not the API serving stored data, and 503ing the dashboard over a job's problem is
> the wrong trade. Whether the provider actually answers is `ingestion_runs`' record, which
> `/api/data-status` reads (`API-006`).

> ⚠ **`/api/health` carries NO envelope, deliberately.** `API.md §1` puts `meta` on every
> successful response, and `meta.datasetVersion` and `dataAsOf` are read from the database.
> The one endpoint that must answer while the database is down cannot carry an envelope
> that can only be filled while it is up. Flagged for `API-002`, which owns the envelope
> for every other route.

> 🔴 **"Two expected trading closes" needs a forward calendar and there isn't one — this
> was the substantive decision.** `calendar.ts`'s premise is that the calendar is DERIVED
> from observed data, so it knows which days traded in the past and nothing about which
> days will. What is knowable for free: holidays only ever REMOVE closes from a span of
> weekdays, so the weekday count is an **upper bound** on the closes in it.
>
> **Counting today was a real bug, caught by measurement.** The first implementation
> counted the `to` date, which charges the check for a close that has not happened —
> `PRD.md §2` recomputes after the US close, so the newest bar is legitimately yesterday's
> all day. Every US holiday then produced a gap of exactly 2, sitting **on** the threshold
> with no margin, so any late ingestion the following morning would have returned 503 and,
> through `DEPLOY-006`'s health gate, rolled back a good deploy. The span is now strictly
> between both dates and those cases sit at 1.

> ⚠ **KNOWN LIMITATION, found by running it against production rather than by reasoning:
> a holiday in the span makes the check fire ONE CLOSE EARLY.** On 2026-09-10 the endpoint
> returned 503 with `newestBar 2026-09-04, weekdaysSince 3`. **Monday 7 September 2026 was
> Labor Day**, so only Tue 8 and Wed 9 actually closed — two, which is not "older than
> two". Ingestion genuinely is behind, so the 503 is right in substance and one close early
> in law.
>
> **It cannot be made exact.** The derived calendar identifies a holiday by observing that
> nobody traded, and the days in question are precisely the days we have no bars for. A
> holiday table would resolve it and rot silently — the trade `calendar.ts`'s header
> refuses. The bound is one-directional and stated as the guarantee: **never late, possibly
> one close early during a holiday week.** Erring loud is `PRD.md §6` rule 4's direction.
> Pinned by tests in both `calendar.test.ts` and `health.test.ts`.

> ⚠ **FOR `DEPLOY-006`: treat `dataFreshness` separately from `database` in the health
> gate.** A data pipeline that is behind is not a reason to roll back an API deploy, and
> the two failures share a status code. Firing early needs ingestion already two closes
> behind AND a holiday in the span, so a healthy deploy is not at risk — but the gate
> should read `checks`, not the status code alone.

> 🔴 **PRODUCTION IS THREE WEEKDAYS BEHIND.** `max(date)` in `price_bars` is **2026-09-04**
> and today is 2026-09-10. This is a real operational finding, not a test artefact: no
> `npm run ingest` has run since. It does not block Phase 6 — every stored analysis is
> correct as of its own date — but the dashboard will show a stale banner until an
> ingestion runs.

> **What this task is NOT.** No envelope, no error shape, no LRU (`API-002`); no rate limit
> and no security headers (`API-007`); no data routes. `buildServer` takes injected probes
> and never opens a connection, reads a clock or touches `process.env` — `main.ts` is the
> only place the real world is wired in, which is what lets a database outage and a stale
> dataset be ordinary tests rather than staged conditions.

**API-002** · Envelope, errors, LRU · `SONNET` · deps: API-001 · `DONE` 2026-09-10
✔ `meta` on every success · cache key includes `datasetVersion` + `modelVersion`.

**Added:** `packages/api/src/cache.ts` (`Lru`, `cacheKey`, `etagFor`) · `errors.ts`
(`ApiError` and the `API.md §1` code table) · `meta.ts` (`Envelope`, `MetaSource`,
`META_SCHEMA`) · `routes.ts` (`dataRoute`) · error and not-found handlers in `server.ts` ·
`envelope.test.ts` (+31 tests). **816 tests pass**, up from 785. **No new dependency** —
the LRU is ~40 lines over `Map`, which iterates in insertion order.

> ✅ **`meta` IS NOT THE HANDLER'S JOB, which is what makes "on every success" true.** A
> handler registered through `dataRoute` receives the request, returns **`data`**, and is
> handed no `reply` — it cannot send anything. The envelope, `meta`, the cache key, the
> `ETag`, the `Cache-Control` and the 304 belong to the helper, once, for every route. A
> route that omits `meta` is not expressible, rather than being caught in review. The
> schema declares all six fields `required` with `additionalProperties: false`, so the
> wire-level half holds too.

> ✅ **A CACHE KEY CANNOT BE BUILT WITHOUT THE VERSIONS.** `CacheKey` is a branded type and
> `cacheKey()` is its only constructor; the LRU accepts nothing else, so a hand-written
> string does not compile. The versions come from the same `meta` the response carries, so
> what was cached and what the client is told it received cannot disagree. `ETag` is
> derived from the key rather than assembled a second time.
>
> **The failure this prevents is an answer computed before a re-ingest, still being served
> after one.** It is silent, it survives a deploy, and every number in it is individually
> well formed. Both regressions were planted and each turned the suite red: dropping the
> dataset version from the key (**3 failures**), and dropping `meta` from the envelope
> (**7 failures**).

> ⚠ **`INSUFFICIENT_EVIDENCE` CANNOT BE THROWN AS AN ERROR, and `ApiError` refuses it.**
> `API.md §1` is explicit that it is HTTP **200**, returned in `data.evidence`, "never as
> a bare 4xx". It is the product working — `METHODOLOGY.md §7` declining to claim
> something — and a client that receives a 4xx renders an error state for an honest
> answer. The code stays in the documented vocabulary; it is simply unreachable through
> the error class.

> ⚠ **An unexpected throw becomes `DATA_UNAVAILABLE`, never a message.** A query exception
> can carry a table name, a parameter or a fragment of SQL, and this API is
> unauthenticated. The original is logged with the request id. Pinned by a test that
> throws `relation "predictions" does not exist` and asserts neither word reaches the
> body.

> ⚠ **`status = 'COMPLETED'` in the meta query is load-bearing, not defensive.**
> `ingestion_runs` on production holds abandoned `RUNNING` rows from interrupted jobs —
> **ids 9 and 10** — so `max(id)` would name a dataset version for a run that never
> finished and then key the entire cache by it. Verified against production: the query
> returns run 12, `rederive-2026-09-08`, which matches `predictions.dataset_version`
> exactly.

> ⚠ **`MetaSource` refuses rather than guesses.** No completed ingestion run, or a
> completed run over an empty table, means the API cannot say which dataset it is serving.
> There is no safe default — inventing a version makes the cache key wrong for everything
> computed under it, and reporting the previous one attributes this dataset's numbers to a
> different ingest. It raises `DATA_UNAVAILABLE` (`API.md §1`: "Never substitute a value").

> ⚠ **`computedAt` survives a cache hit**, deliberately. It says when the answer was
> computed; a warm response that stamped itself with `now` would claim to be freshly
> computed every time it was served from memory. The whole envelope is cached, `meta`
> included.

> **`FEATURE_VERSION` moved from `packages/jobs` to `packages/core`.** The API has to name
> the feature set in every response, and importing it from `jobs` pulled the whole
> ingestion stack — providers, `pg`, the CLI — into a process budgeted at 180 MB
> (`ARCHITECTURE.md §5`). It now sits beside `FEATURE_KEYS` and `FEATURE_WEIGHTS_V1`,
> which is what `METHODOLOGY.md §12` says it versions. `jobs` re-exports it, so every
> existing importer is untouched.

> **`ARCHITECTURE.md §4`'s request flow still said "base rate (materialised view)".**
> Superseded by `ADR-020` in `PROD-002` and missed then; corrected here.

**API-003** · `/api/stocks` · `SONNET` · deps: API-002, PROB-003, **PROD-002** · `DONE` 2026-09-10
✔ One request renders the dashboard · `INSUFFICIENT` omits the probability entirely ·
**`signal.probability` is the base rate with `basis: "base_rate"`** · no `directionScore`,
no `headline`, no conditional figure on this endpoint at all (`API.md §2`, `ADR-019`).

**Added:** `packages/api/src/stocks.ts` + `stocks.test.ts` (+19 tests) · the route in
`main.ts` · `EligibilityInput` and `BaseRateCandidate` in core · the column mapping moved
to `packages/db/src/columns.ts`. **835 tests pass**, up from 816.

> ✅ **VERIFIED ON PRODUCTION.** All twelve rows, one request, every number matching the
> SQL computed independently earlier: NVDA **78.3%**, n 6,419, n_eff **213**, CI
> 72.3–83.3 · PLTR **88.6%**, n_eff 32 · GOOGL 65.7% · MSFT 64.7%. Every row `STRONG`,
> `basis: "base_rate"`, `nEffUnit: "disjoint_window"`.

> ✅ **THE RETIRED CLAIM HAS NO SLOT.** No `directionScore`, no `headline`, no conditional
> figure, no edge, no similarity — asserted against the serialised payload, not just the
> object. The schema is `additionalProperties: false` throughout and `signal` declares
> exactly `evidence` and `probability`, so the retired fields have **nowhere to land** even
> if something upstream started producing them. `basis` is an enum of one value.

> ✅ **The base rate is computed by `publishableBaseRates`, not aggregated in SQL.** A test
> asserts the endpoint's number is identical to the core function's. Aggregating it in the
> query would be a second implementation of the number that IS the product — which is what
> `ADR-020` retired the `base_rates` view for being, after it read 7.35pp off on PLTR.

> ⚠ **A REAL BUG, CAUGHT BY A TEST BEFORE PRODUCTION.** The first draft typed the query
> rows as `BaseRateCandidate` directly, but the SQL returns the nine flags FLAT while the
> core needs them nested under `outcome`. It would have thrown on the first request. The
> fix is `rowToCandidate`'s existing trick — the flags are selected under the names `core`
> already keys them by, so `outcome: row` is a structural fact rather than a mapping that
> can be written wrongly.

> ⚠ **`SELECT_OUTCOME_FLAGS` moved from `packages/jobs` to `packages/db`.** The dashboard
> needs the same nine aliases and must not depend on the ingestion stack. Re-spelling them
> in the API is exactly the failure `columns.ts`'s own header warns about: *"a rename
> between the column and the question is where a touch number gets to wear an ending
> label"* (`METHODOLOGY.md §5.1`). `jobs/candidates.ts` re-exports, so `analogues.ts` and
> `backtest.ts` are untouched.

> ⚠ **THERE IS NO DELAYED QUOTE FEED IN THIS REPOSITORY AND NO TASK CREATES ONE.**
> `PRD.md §2` promises "delayed quote, explicitly labelled `● DELAYED`" and `API.md §2`'s
> example carries `delayMinutes: 15` and `source: "tiingo"`. Filling those from an
> end-of-day bar would be inventing a number (`PRD.md` rule 1), so the endpoint serves the
> **last close, labelled as one**: `source: "eod_close"`, `marketState: "CLOSED"`, `asOf`
> the bar's own date, and **`delayMinutes` absent** rather than zero (`API.md §7`).
> `change` is against the previous close on the RAW series; the sparkline is `sa_close`,
> because `METHODOLOGY.md §1` keeps the series apart. **A planner decision is needed:
> build the quote feed, or amend `PRD.md §2` and `API.md §2` to promise the last close.**
> Tracked as `PROD-003`.

> 🔴 **COLD DASHBOARD IS 3.0 s AND WARM IS 1.7 ms — measured, and the split matters.**
>
> | phase | ms |
> |---|---|
> | query: SQL + transfer + parse of 81,356 rows | **1,715** |
> | grouping by stock | 41 |
> | **the twelve base rates themselves** | **22** |
>
> The computation is free; the cost is moving 81k rows. Server-side SQL alone is 288 ms
> (`EXPLAIN ANALYZE`), so roughly 1.4 s is transfer and parse **over the SSH tunnel to
> vps5** — which is not the production topology, where the API and Postgres are containers
> on the same host. The measurement overstates production and cannot be reproduced from
> here.
>
> **`PERF-002` asks for "< 2 s on cached data" and warm is 1.7 ms, so it passes as
> written.** The cold path is tracked separately as `PERF-004` rather than optimised here
> on the strength of a number measured through a tunnel.

---

**PROD-003** · The quote: build it or promise less · **`OPUS` (planner)** · deps: API-003 · `BACKLOG`
`PRD.md §2` and `API.md §2` promise a delayed quote. No feed exists, no task creates one,
and `API-003` ships the last close labelled `eod_close` rather than invent `delayMinutes`.
✔ Either a quote provider with a task and a rate-limit budget, or `PRD.md §2` and
`API.md §2` amended to promise the last close · `DESIGN_SYSTEM.md`'s `● DELAYED` badge
follows whichever is decided · no field is left describing something that does not exist.

> ⚠ **Tiingo's free tier is 50 requests/hour and that budget is ingestion's** (`DATA-009`).
> A quote feed polled per page view is not affordable on it, which is a fact the decision
> has to start from rather than discover later.

**PERF-004** · The cold dashboard path · `SONNET` · deps: API-003 · `BACKLOG`
Cold `/api/stocks` moves 81,356 rows to compute twelve numbers that take 22 ms. Warm is
1.7 ms and `PERF-002` passes; this is about the first request after a deploy or a TTL
expiry.
✔ Measured on the production topology FIRST — the 3.0 s figure is over an SSH tunnel and
overstates it · any SQL aggregate is verified **row for row against
`publishableBaseRates`** before it is trusted, the way `analogues.ts`'s pre-filter was
verified byte-identical over 240 production queries · **no second definition of the base
rate ships unverified** (`ADR-020`).

> The cheap mitigations, in order of preference: warm the cache at boot; narrow the
> transferred columns; aggregate in SQL under the identical eligibility predicate. Only
> the third creates a rival computation, and only with the verification above.

**API-004** · `/api/stocks/:t/analysis` · `SONNET` · deps: API-003, **PROD-002** · `DONE` 2026-09-10
✔ Matches `API.md §4` **v2.0** exactly · **returns both `touch` and `endAbove`** ·
`episodes` grouped by episode, never by day · **`signal` and `conditional` are separate
objects**, each carrying a required `basis` · `conditional.edge` ships with no `ci` — absent,
never `null`. `backtest_metrics.edge_ci_*` bounds the backtest mean, not today's edge (`ADR-022`).

**Added:** `packages/api/src/analysis.ts` + `analysis.test.ts` (+22 tests) · the route in
`main.ts` · `analogueMeanFeatures` on the live path. **The live query path moved to
`packages/db/src/analysis-query.ts`.** **857 tests pass**, up from 835.

> ✅ **THERE IS NOW ONE LIVE PATH, and that is the structural point of this task.**
> `searchAnalogues` moved from `packages/jobs` to `packages/db`, so `npm run analogues` and
> the HTTP API call the **same function** rather than two that agree today
> (`ARCHITECTURE.md §2`). A serving layer that re-implemented the load-and-orchestrate half
> would be a third copy of a sequence whose middle step — pairing an analogue with its own
> outcome row — has a wrong answer available. `packages/jobs/src/analogues.ts` keeps only
> CLI formatting. `backtest.test.ts`'s live-path comparisons follow the file.

> ✅ **VERIFIED ON PRODUCTION.** NVDA at `asOf` 2026-09-04: base rate **78.3%**, n 6,418,
> n_eff 213, CI 72.3–83.3 · conditional **68.7%** over 250 days / **28 episodes**, edge
> **−9.6pp**, `measuredSkill −4.23%`, `verdict: "no_skill"` · 28 episodes returned, grouped
> · `similarityMin` 0.865. Cold 1.26 s, warm 10 ms.

> 🔴 **THE QUERY DATE IS THE NEWEST BAR WITH FEATURES, NOT TODAY — a hard failure caught by
> running it.** The first version passed `today`, and since production sits three weekdays
> behind it returned **409 for every ticker**. The analysis conditions on a feature vector
> and there is no vector for a day that has not been ingested. It also has to be the
> vector's OWN date for condition 4 to mean what it says: a cutoff later than the query date
> admits windows that closed after the day being asked about. `asOf` is now a required field.

> 🔴 **THE DASHBOARD AND THE DETAIL PAGE DISAGREED ON THE SAME NUMBER, and now cannot.**
> `/api/stocks` anchored to `today` and `/analysis` to `asOf`, so NVDA's base rate read
> **n 6,419 on one screen and 6,418 on the other**. `/api/stocks` now anchors each row to
> that stock's own latest feature date. Verified: both endpoints return `0.7831100031162356`,
> n 6,418, n_eff 213 — identical to the last bit.

> ⚠ **THE CALIBRATION BIN WAS CHERRY-PICKED, AND THE FIRST DRAFT WAS WRONG.** It showed the
> WORST-calibrated bin, reasoning that the honest thing is the least flattering one. On
> production that selected a bin holding **7 of 11,227 predictions** — noise, presented as a
> characterisation of the model. It now reports the bin the **displayed conditional figure**
> falls in, which is the question a reader is actually asking: 0.6–0.7, predicted 0.653,
> observed 0.707, **n 3,254**. Picking a distribution's extreme is cherry-picking whichever
> way it flatters; the whole curve belongs to `/performance`.

> ⚠ **`honesty.calibration` carries `basis: "conditional"`.** The curve is the similarity
> engine's, not the base rate's. Presenting it unlabelled would attach a measurement of the
> retired claim to the published number — the exact inheritance `PROD-001` exists to prevent.

> ⚠ **`why` carries `value` and `ranked`, NOT `percentile` or `raw`.** `API.md §4` v1
> promised both. Only **seven of the ten** features are percentile ranks; `fMomentum` is
> RSI/100 and `fPos52w` / `fBbPos` are positions within a range, so a `percentile` field
> would label a scaled reading as a rank it is not. Raw indicator values belong to
> `API-005`'s `/indicators`, which exists for the technical drawer. `API.md §4` corrected.

> ⚠ **`episodes` is EMPTY when the conditional surface is suppressed.** The episodes are the
> suppressed evidence; listing them under a withheld probability invites the reader to do
> the arithmetic the gate declined to publish (`METHODOLOGY.md §7`).

> 🔴 **`levels` IS ALWAYS `[]` — NOTHING WRITES THE TABLE.** `HIST-005` built the engine and
> `npm run levels` prints them, but **no task ever put persistence in scope** and there is no
> `INSERT INTO levels` anywhere in the repository. Production holds **0 rows**. The endpoint
> reads the table and reports honestly rather than computing a second copy per request.
> **`PRD.md §4.2` ships "Level historis" and `UI-007` renders it**, so this blocks that.
> Tracked as `DATA-011`.

---

**DATA-011** · Persist the levels · `SONNET` · deps: HIST-005 · `DONE` 2026-09-11
The `levels` table has existed since `DATA_MODEL.md` and holds **0 rows**. `computeLevels`
runs in `npm run levels` and prints; nothing writes. `/api/stocks/:t/analysis` therefore
always returns `levels: []`, and `PRD.md §4.2`'s "Level historis" section has no data.
✔ `npm run compute` (or a `levels --store`) writes the current `as_of` per stock ·
idempotent — re-running changes nothing · the unique key `(stock_id, as_of, price)` is
respected rather than worked around · `ADR-015`'s proportional merge threshold is what runs.

> **Blocks `UI-007`.** It does not block `API-004`, which reads the table correctly and
> reports what is there.

> ✅ **CLOSED 2026-09-11.** `storeLevels` in `levels-job.ts`, `npm run levels -- --store`.
> Production went from **0 rows to 143** across all twelve tickers, `as_of 2026-09-04`:
> 122 support, 21 resistance, minimum touch count 3 (the `levels_min_touches` constraint).
> `/api/stocks/NVDA/analysis` now returns **13 levels** where it returned `[]`.
>
> **Idempotent, via the unique key rather than around it.** `(stock_id, as_of, price)` is
> unique, so `ON CONFLICT … DO UPDATE` upserts in place. Verified by re-running and
> comparing count, `sum(touch_count)` and `sum(price)`: **identical**.
>
> **Nothing is deleted, and a new `as_of` adds a snapshot beside the old one.** Levels are
> an observation about a date — `DATA_MODEL.md` gives the table an `as_of` column for
> exactly that — so yesterday's answer stays readable.
>
> **`--store` is opt-in**, matching every other write job: printing is the default, so a
> run meant as a look never changes production.
>
> **`position` maps to `kind` at this boundary and nowhere else.** `HIST-005` emits
> `below` / `above`, a fact about arithmetic; the connotation of "support" and
> "resistance" is applied once, on the way into storage (`ADR-011`).

**API-005** · `/bars`, `/indicators` · `SONNET` · deps: API-002 · `DONE` 2026-09-10
✔ ~~Raw for candles~~ **`split_adj` for the chart** (`ADR-021` — see below), `sa_*` for
overlays, **each labelled** · **aggregated** (not decimated) above 2000 bars.

**Added:** `packages/api/src/bars.ts` + `bars.test.ts` (+13 tests) · two routes ·
**`ADR-021`** · `METHODOLOGY.md §1` amended · `quote.change` fixed in `API-003`.
**871 tests pass**, up from 857.

> 🔴 **`METHODOLOGY.md §1` SENT CHART CANDLES TO `raw`, AND THAT DRAWS A BROKEN CHART.**
> Found by building the endpoint and checking what the two series actually do across
> NVDA's 2024-06-10 10:1 split, on production:
>
> | date | `raw` close | `split_adj` close | `sma200` (on `split_adj`) |
> |---|---|---|---|
> | 2024-06-07 | **1208.88** | 120.888 | **65.80** |
> | 2024-06-10 | 121.79 | 121.79 | 66.17 |
>
> Two failures visible on the first render: the SMA200 sits at **five per cent** of the
> candle's height, off the pane — and every overlay in `DESIGN_SYSTEM.md §6` plus every
> historical level is computed on `split_adj` — and the candles themselves show a
> **−89.9%** crash that never happened. `§1` documents that exact number as the thing
> `split_adj` exists to remove, then sent the chart the series that still contains it.
>
> **`ADR-021`: the chart is `split_adj` throughout.** A candle chart is a price path and
> `§1` already assigns path-based work there. `raw` keeps the job it is uniquely right for
> — the quoted price, shown as a number rather than plotted through time. `?basis=raw`
> still returns the tape for auditing; a caller has to ask.

> 🔴 **THE SAME BUG WAS ALREADY SHIPPED IN `API-003` AND IS FIXED HERE.** `quote.change`
> was `raw[t] − raw[t−1]`, which on a split date reports **−89.9%** as the day's move. A
> change compares two days — a path, however short — so it is computed on `split_adj`. At
> the newest bar the two series are equal by construction, so this changes no number today
> and prevents a wrong one on the next split date. Pinned by a test using NVDA's real
> split rows: **+0.75%, not −89.9%**.

> ✅ **DOWNSAMPLING AGGREGATES; IT DOES NOT DECIMATE.** Keeping every Nth bar is the
> obvious implementation and it is a lie on a candle chart — **the highs and lows are
> exactly the bars it discards**, so a volatile week renders as a calm one. A bucket keeps
> the first open, the true high, the true low, the last close and the summed volume, and is
> dated by its last trading day. Tests pin that a mid-bucket spike survives, that no bar is
> lost (volume sums to the day count), and that the whole series' extremes reach the output.
>
> Measured on production: NVDA `MAX` is **6,948 bars → 1,737 points at `barsPerPoint: 4`**,
> 180 KB, 0.45 s cold. `sma200` 196.68 against a last close of 230.36 — **the overlay and
> the candles are now in the same space**, which is the whole point of `ADR-021`.

> ⚠ **`/indicators` defaults `date` to the NEWEST ROW, not today**, for the reason
> `API-004` documents: there is no indicator row for a day that has not been ingested.
> A `null` reading means "computed, genuinely empty" — a warm-up window that has not
> filled (`SMA200` needs 200 bars) — which `API.md §7` distinguishes from absent.

**API-008** · `GET /api/stocks/:ticker` — the header · `SONNET` · deps: API-002 · `DONE` 2026-09-11
`API.md §3` — "Identity, quote, latest indicators, data status. Cheap; feeds the header."
✔ One indexed lookup and 31 bars · identity, quote, sparkline, coverage dates · latest
indicators stay on their own endpoint (`API-005`), not duplicated here.

> 🔴 **IT WAS SPECIFIED AND NEVER BUILT.** `API.md §3` has been in the contract since the
> start; `API-001` … `API-007` register four routes and this is not one of them. **Found
> by building `UI-004`**, whose section 1 is identity, price, quote badge and sparkline —
> none of which is on `/analysis`.
>
> The alternative was for the detail page to fetch `/api/stocks` and pick one row out of
> twelve, which computes **twelve base rates over ~82,000 eligible rows** to render a name
> and a price. Verified on production: NVDA, 6,948 bars, first 1999-01-22, last 2026-09-04.

**API-006** · `/performance`, `/predictions`, `/data-status`, `/methodology` · `SONNET` · deps: BACK-005, BACK-010 · `DONE` 2026-09-11
✔ `/methodology` returns **live** engine params, not hardcoded copies, **including the
`n_eff` unit per basis** · `/performance` leads with **Brier skill vs base rate**, not
with the calibration curve (`PERF-003`) · `edgeCi` from `backtest_metrics.edge_ci_*`,
presented per `ADR-022`'s open decision (1): never the naive interval, and absent below the gate · `baseline_always_up` exposed as `alwaysReached`.

> **Closed 2026-09-11.** `packages/api/src/performance.ts`, `methodology.ts`,
> `datastatus.ts` and `predictions.ts`, all registered through `dataRoute`. There are 42 new
> tests (1073 in total). Verified against production through the running API.
>
> ✅ **`/performance` opens with the finding.** `finding` is the first property of the object
> AND of the schema, and Fastify serialises in schema order. Live values:
> - skill **−5.09%**, positive in **2 of 36** cells, **0 of 12** tickers and **0 of 15** eras,
>   linking `ADR-016`/`017`/`018`;
> - pooled `edgeCi` [−0.67, +0.08]pp carrying `uncertainty: "lower_bound"`
>   (`ADR-022`, decided 2026-09-11), absent for the 2025–2027 era, and no naive interval
>   anywhere;
> - `alwaysReached`, never the column name; buy & hold kept out of the Brier block; the
>   calibration curve labelled `conditional`;
> - 199 ms cold, `max-age=3600`.
>
> ✅ **`/methodology` cannot hold a copy of a number.** Every value is imported from
> `@sahamz/core`. A test strips comments and strings from the source and fails on any
> numeric literal. The payload carries both `n_eff` units, the edge interval's block rule
> and its lower-bound label, and lists the direction score as retired (`ADR-019`).
>
> ⚠ **`/data-status` reports what is stored, unsmoothed.** Coverage comes from `computeCoverage`,
> the same function the coverage job uses. Live, it shows:
> - GOOGL's latest reconciliation `FAILED` while its status is `OK`;
> - the 6 `BLOCKING` flags (AMZN 1, META 1, WDC 4, all `reconciliation_divergence`);
> - 6 ingestion runs that never completed;
> - one missing AAPL day.
>
> It is `no-store` and not cached in process, because flags and reconciliations change
> without a new dataset version. It took 549 ms.
>
> ⚠ **`/predictions` is capped, not paginated**, because `API.md §5` specifies no
> pagination. `ticker` is required, and the newest 2,000 rows come back with `total`,
> `returned` and `truncated` (NVDA has 32,229 predictions, so its response is truncated).
> Every probability sits in `conditional` with `basis: "conditional"`, and `outcome` is
> absent while the horizon is open (90 of 144 NVDA predictions in August 2026). A
> non-calendar date returns 400 naming the field; an unknown ticker returns 404.
>
> **Four regressions were planted, and each turned the suite red:** a field placed ahead of
> `finding`, a prediction labelled `base_rate`, `k: 250` hardcoded, and acknowledged flags
> included.
>
> **For the planner:**
> 1. Full prediction history in a UI would need pagination, which is a spec change.
> 2. Whether GOOGL's `FAILED` reconciliation should surface as a UI badge (`ADR-014`).
> 3. `verdictOf` (`performance.ts`) and `skillOf` (`analysis.ts`) apply the same rule in two
>    places. This is flagged, not refactored (`AI_DEVELOPMENT.md §4.4`).

**API-007** · Rate limit + security headers · `SONNET` · deps: API-001 · `DONE` 2026-09-10
✔ 60/min per IP · ticker validated against `^[A-Z]{1,6}$` and resolved via DB.

**Added:** `packages/api/src/limit.ts` (`RateLimiter`, `SECURITY_HEADERS`) +
`limit.test.ts` (+19 tests) · an `onRequest` hook in `server.ts` · `ARCHITECTURE.md §8`
amended. **No new dependency** — `@fastify/rate-limit` would need a custom error builder
to produce `API.md §1`'s body anyway. **890 tests pass**, up from 871.

> 🔴 **THE LIMIT WAS BYPASSABLE, AND THE BYPASS WAS THE DEFAULT ALREADY SHIPPED IN
> `API-001`.** `trustProxy: true` looks correct, and the reason it is wrong sits one layer
> away in `DEPLOYMENT.md §4`: nginx forwards with `$proxy_add_x_forwarded_for`, which
> **appends** the peer to whatever the client sent. Fastify then reads the **leftmost**
> entry, so a client sending a fresh `X-Forwarded-For` per request gets unlimited quota
> and the limiter counts nothing.
>
> Now `trustProxy: ['loopback', 'linklocal', 'uniquelocal']` — private peers only — so
> `request.ip` is the entry nginx appended from `$remote_addr`, which
> `real_ip_header CF-Connecting-IP` already rewrote to the true visitor. A client cannot
> append to the right of its own header. **On a directly-reachable origin nothing is
> trusted and the socket address is used**, which a hop count would not have given: a hop
> count trusts whatever is closest, including a public peer.
>
> **Planted `trustProxy: true` and the suite went red on two tests** — the forged-header
> one, and the one asserting two genuine visitors get separate budgets. Both directions
> matter: a limiter that counts nothing, and a limiter that counts everyone as one client.

> ✅ **A SLIDING WINDOW, NOT A FIXED ONE.** A fixed window resets on the minute, so 60 at
> 0:59 and 60 more at 1:01 is 120 requests in two seconds while never exceeding the stated
> limit. Timestamps are kept per key, at most `limit` of them, pruned on access, with the
> key set bounded so a spray of addresses cannot grow memory without end. **A refused
> attempt is not counted** — counting retries would extend the penalty every time a client
> tried again, turning a limit into an indefinite ban.

> ✅ **VERIFIED ON PRODUCTION.** 65 requests: **60 × 200, then 429**, body
> `{"error":{"code":"RATE_LIMITED",…,"detail":{"limit":60,"retryAfterSeconds":57}}}` with
> `Retry-After: 57` and `cache-control: no-store`. All six security headers present on a
> success, a 404 and the 429 alike. `/api/health` kept answering throughout.

> ⚠ **`/api/health` IS EXEMPT.** It is polled by `DEPLOY-006`'s gate, by systemd and by
> uptime monitoring, and it touches one indexed query. Throttling the endpoint whose job
> is reporting an incident would make an incident look like a different one.

> ⚠ **The API sets the security headers even though nginx does too**, and that is not
> redundancy to be tidied away: these are the headers that matter when the origin is
> reached WITHOUT the proxy. **HSTS is the exception** and stays at the TLS terminator —
> it is a statement about TLS this origin does not serve, ignored at best over plain HTTP.
> CSP is `default-src 'none'`: a JSON API loads, embeds and executes nothing.

**UI-001** · Design system + 3 reference components · **`OPUS`** · deps: FOUND-006 · `DONE` 2026-09-10
Tokens as CSS vars + Tailwind config; `<Delta>`, `<Probability>`, `<EvidenceBadge>` per
`DESIGN_SYSTEM.md §5`. *Invoke the `ui-ux-pro-max` skill for this task (PRD2 §32).*
**No `<DirectionScore>` — it is not built** (`ADR-019`). Three components, not four.
✔ `<Probability>` **cannot compile without horizon, `n_eff` and the `n_eff` unit** ·
`<Delta>` is the only user of up/down tokens · all bans pass · contrast verified.

**Added:** `packages/web` as a real package — Vite + React 19 + TS, `tailwind.config.js`,
`postcss.config.js`, `vite.config.ts`, `index.html`, `app.css` · `format.ts` ·
`components/{Delta,EvidenceBadge,Probability}.tsx` · `Gallery.tsx` ·
`components.test.tsx` (+17) and `tokens.test.ts` (+5) · **`tsconfig.test.json`** ·
`npm run dev` and `npm run build -w @sahamz/web` both work. **912 tests pass**, up from 890.
Bundle **70.6 KB gzipped** against `PERF-001`'s 250 KB.

> 🔴 **NO TEST FILE IN THIS REPOSITORY WAS TYPECHECKED, AND THAT MADE THIS TASK'S MAIN
> CRITERION UNVERIFIABLE.** Every package's `tsconfig.json` excludes `src/**/*.test.ts`,
> and Vitest transpiles through esbuild, which strips types without checking them — so all
> 890 existing tests compiled nothing. `<Probability>` "cannot compile without horizon,
> `n_eff` and the unit" is a claim about the type checker, asserted with
> `@ts-expect-error`, and `@ts-expect-error` in an unchecked file asserts nothing at all.
>
> **`tsconfig.test.json` now typechecks every test file and `npm run typecheck` runs it.**
> First run surfaced **7 real type errors** across the existing suite — readonly tuples
> being `.sort()`ed in place, a property asserted `undefined` that does not exist on the
> type, and a `Map` narrowed to a literal-union key. All fixed; none was a product bug,
> which is the expected shape of a first pass.
>
> **Proved it bites**: making `nEffUnit` optional fails the build. And the three
> `@ts-expect-error` directives pass only because each genuinely errors — an unused
> directive is itself an error, so they cannot rot into decoration.

> ✅ **`<Probability>` HAS NO OPTIONAL PROPS.** `PRD.md §6` rule 1 — "there is no way to
> render a bare percentage" — is expressed as a type rather than as a convention. And
> `nEffUnit` is required because `n_eff` means two different counts since `ADR-020`: the
> component renders "213 jendela independen" or "41 episode independen" and the caller
> cannot pick the wrong word, because it does not pick the word.

> ✅ **AT `INSUFFICIENT`, NO PERCENTAGE REACHES THE DOM.** The suppressed branch is BUILT
> without the number rather than built with it and hidden — `props.value` and `props.ci`
> are not read on that path. Tested against `container.innerHTML`, not just visible text,
> so a devtools search, a text selection and a screen reader all find nothing.
> `METHODOLOGY.md §7`: "suppression is not a styling state". The interval band is absent
> too; the sample counts stay, because §7 also says to show the count and stop.

> ✅ **`--up` / `--down` BELONG TO `<Delta>` AND A TEST ENFORCES IT.** Those two colours
> mean "the price moved this way"; the moment a second component borrows them the reader
> learns to read red as bearish and is then misled by the one place it is not.
> `UI-005`'s `<ConditionalDisclosure>` is exactly where this will be tempting, and
> `DESIGN_SYSTEM.md §5` already says edge must not use `<Delta>` — a negative edge is not
> a falling price.

> ✅ **Colour is never the only carrier** (`PRD.md §6` rule 2): glyph, explicit sign and
> colour travel together, and the minus is **U+2212**, not a hyphen — at 12px in a dense
> table a hyphen-minus is easy to miss and easy to read as a dash between columns.

> ✅ **Tailwind reads the tokens and defines nothing.** `theme` rather than `theme.extend`,
> so Tailwind's own palette and scales are REPLACED: `text-red-500` and `p-5` do not exist
> rather than being discouraged. Seven spacing values, one radius, one shadow. A test
> asserts the config contains no hex at all, because a value there is one
> `scripts/check-contrast.mjs` never sees.

> ⚠ **The design guard flagged this task's own test**, correctly: an assertion that a
> class is absent still contains the banned literal. Rewritten as a pattern. Worth knowing
> before writing the next UI test.

> **From `ui-ux-pro-max`**: the `--design-system` mode was deliberately NOT used — it
> generates a product-wide visual direction, and `DESIGN_SYSTEM.md` already is one and
> overrides it. Targeted `--domain ux` searches confirmed the rules the design system
> already mandates (icon/text alongside colour, ≥4.5:1) and contributed one specific:
> an async badge should announce an atomic contextual status, not a bare number — which
> `UI-003` will need when the dashboard updates live.

**UI-002** · App shell + routing · `SONNET` · deps: UI-001 · `DONE` 2026-09-10
✔ No hero, no marketing copy, no onboarding · nav is text, not icons.

**Added:** `shell/{Shell,StaleBanner,routes}.tsx` · `App.tsx` · `pages/Placeholder.tsx` ·
`shell.test.tsx` (+20) · `test-setup.ts` · `react-router-dom@7`. **932 tests pass**, up
from 912. Bundle **85.3 KB gzipped** (router ≈ +15 KB) against `PERF-001`'s 250 KB.

> ✅ **THE BANS ARE NOW GREPS.** `DESIGN_SYSTEM.md §1` bans hero sections, marketing copy
> and onboarding "by review rather than grep" — and a ban only a reviewer can enforce
> survives exactly as long as reviewers pay attention. `shell.test.tsx` scans every
> non-test source for them, asserts the nav contains **no `<svg>` and no `<img>`**, and
> asserts there is no search box, no account menu and no notifications — there are no
> accounts in MVP (`PRD.md §2`), so there is nothing to log into and nothing to notify.

> 🔴 **I HARDCODED `meta` INTO THE SHELL AND HAD TO REMOVE IT.** The staleness banner and
> the version footer read `meta` from a real response, and with no data layer until
> `UI-003` I wired in `{ stale: true, dataAsOf: '2026-09-04', datasetVersion:
> 'rederive-2026-09-08' }` — correct on the day, and **exactly the demo data that looks
> real which `PRD.md`'s first rule bans**. It would have kept saying so after the next
> ingest. `Shell` now renders neither element when `meta` is absent, and a test asserts
> `App.tsx` contains no date literal and that no `YYYY-MM-DD` reaches the screen.

> ✅ **Routes are declared as data, once.** The nav and the router read the same
> `NAV_ROUTES`; two hand-written copies is how a route ends up reachable by URL and
> missing from the nav, or listed and 404. A test walks the list and renders each one.

> ✅ **Focus moves to `<main>` on navigation**, which is the single most common SPA
> accessibility defect — without it a router changes the DOM and leaves focus on the link
> that was clicked, so a screen-reader user hears nothing. **The first render is skipped
> deliberately**: focusing `<main>` on load steals focus from the skip link before it can
> be used, breaking the thing it exists for. `UX-006` measures this with axe-core.

> ⚠ **A REAL TEST-INFRASTRUCTURE BUG, and it can make a test pass for the wrong reason.**
> `@testing-library/react` registers its own cleanup only when the framework exposes a
> global `afterEach`, and this repository runs Vitest **without globals** — so every
> render stayed in `document.body` and `screen` queries saw the previous test's DOM. It
> surfaces as "found multiple elements", which reads like a component bug and is not one;
> the dangerous version is a query that finds an element an EARLIER test rendered.
> `packages/web/src/test-setup.ts` now runs `cleanup` and is wired in `vitest.config.ts`.
> **Every future `.test.tsx` depends on it.**

> ⚠ **An unknown URL says so; it does not redirect** (`PRD.md §6` rule 5). A silent
> redirect to the dashboard hides a broken link from whoever has to fix it. The 404 names
> the pages that do exist, as the way back.

> ⚠ **Placeholder pages render NO data** — the page's real name and the task that fills
> it. A placeholder is where "demo data that looks real" gets added casually: a fake
> table, a plausible chart, a number chosen because it looks about right. A test asserts
> a placeholder contains no table and no formatted figure.

> **`react-router-dom` is the one new dependency.** Five routes is small enough to
> hand-roll, and routing is not: history, the back button, deep linking and scroll
> restoration are exactly the things that look fine and are wrong. `BrowserRouter`, not
> `HashRouter`, because `DEPLOYMENT.md §4` serves the SPA with a `try_files` fallback, so
> `PRD.md §5.3`'s routes stay linkable and bookmarkable.

> **`/components` keeps the `UI-001` gallery reachable** and out of the nav: it renders
> the three reference components against real production values and is the fastest way to
> see a token change. A development surface, not a product one.

**UI-003** · Dashboard table · `SONNET` · deps: UI-002, API-003 · `DONE` 2026-09-11
✔ Sortable with real `aria-sort` · keyboard navigable · **no zebra striping** · numbers
monospaced and right-aligned · **every probability row carries its CI and `n_eff`** ·
no score column, no headline column, no conditional figure (`PRD.md §5.1`, §6 rule 6).

**Added:** `api/{client,useApi}.ts` · `pages/{Watchlist,WatchlistPage}.tsx` ·
`ProbabilityCells` in `Probability.tsx` · `watchlist.test.tsx` (+16) ·
`@testing-library/user-event`. **949 tests pass**, up from 932. Bundle **86.8 KB
gzipped** against `PERF-001`'s 250 KB.

> ✅ **A BARE PERCENTAGE IS STILL UNREPRESENTABLE, IN A TABLE TOO.** `PRD.md §5.1` wants
> four columns — `P · CI · n_eff · badge` — and a twelve-row table of stacked
> `<Probability>` blocks is not a table. But a hand-written `<td>{percent(x)}</td>` in the
> page is exactly the bare percentage `§6` rule 1 bans. So `ProbabilityCells` takes **the
> same `ProbabilityProps`** — not a subset, not a widened variant — and the type-level
> guarantee is identical: one props type, two layouts. A test asserts the page never calls
> `percent()` itself.

> ✅ **`basis: 'base_rate'` IS REQUIRED ON THE ROW TYPE**, narrowed to one literal. If the
> endpoint ever served a conditional figure into that slot the payload would stop matching
> the type the table renders — `§6` rule 6 enforced on the client as well as the server,
> because a dashboard column is the likeliest place for the retired claim to come back
> quietly.

> ✅ **VERIFIED END TO END through the Vite proxy against the live API.** `/api/stocks`
> returns 9,039 B; NVDA price 230,36, Δ +0,84%, base rate **78,31%**, `n_eff` **213**,
> `dataAsOf 2026-09-04`, `stale: true`. The payload's keys were checked field by field
> against `WatchlistRow` — it is a superset, and every required field is present.

> ✅ **`meta` NOW REACHES THE SHELL FOR REAL.** `UI-002` shipped with the banner and the
> version footer unrendered because hardcoding them would have been fabricated data. The
> watchlist lifts `meta` up through `onMeta`, so both render from the response the page
> already loaded rather than from a second request — which is why `API.md §1` puts `meta`
> on every payload.

> ⚠ **SORTING BY POINT ESTIMATE IS A STATED COMPROMISE, NOT AN OVERSIGHT** (`PRD.md
> §5.1`). Ranking by point estimate implies an order the intervals often do not support,
> so **the interval stays visible in every row** and the reader can see that the top row's
> lead is not significant. Sorting by interval width invents a ranking nobody asked for;
> refusing to sort removes a real affordance. **Rows with nothing to rank sink in BOTH
> directions** — a missing claim is not a low one — and ties break by ticker so a
> re-render cannot reshuffle rows.

> ⚠ **The header is a real `<button>`.** A `<th>` with `onClick` is not focusable, does
> not respond to Space, and is not announced as actionable. `aria-sort` is on the sorted
> column and `none` on the others — a test asserts exactly one column is sorted.

> ⚠ **THE DESIGN GUARD SCANS COMMENTS TOO, AND IT IS RIGHT TO.** A `⚠` in a source comment
> in `packages/web` fails the emoji ban — the guard cannot tell prose from UI and should
> not try. **Use a word, not a glyph, in web sources.**

> ⚠ **A loading state with no `<h1>` leaves the document without a heading** for as long
> as the request takes, which a screen-reader user navigating by heading experiences as an
> empty page rather than a slow one. All three states carry the page heading. Found by
> `shell.test.tsx` failing when `/` stopped being a placeholder.

**UI-004** · Stock detail layout · `SONNET` · deps: UI-002, API-004, **API-008** · `DONE` 2026-09-11
Section order fixed per `PRD.md §5.2`.
✔ **Sections 1–3 above the fold at 1440×900 — measured in a test, not judged.**

**Added:** `pages/{StockDetail,StockDetailPage}.tsx` · `pages/fold.test.ts` (+5) ·
**`playwright` + headless Chromium**. **954 tests pass**, up from 949.

> ✅ **MEASURED IN A REAL BROWSER, BECAUSE NOTHING ELSE IS A MEASUREMENT.** Every other
> test here runs in jsdom, which has **no layout engine** — `getBoundingClientRect()`
> returns zeros, so an above-the-fold assertion there passes however tall the page is.
> Arithmetic over assumed element heights is not better: it is a second model of the
> layout, and the second model is the one that is wrong when a font falls back or a line
> wraps. `fold.test.ts` drives headless Chromium at exactly 1440×900 and reads the real
> geometry.
>
> **Measured, on the real page:** identity ends at **193px**, answer at **340px**,
> distribution at **459px**, against a 900px fold. The honesty row starts below it, which
> is the design (`§5.2` descends from answer to evidence to audit) and also makes the test
> non-vacuous — if everything fitted, the assertion would pass on an empty page.

> 🔴 **THE FIRST MEASUREMENT WAS WORTHLESS AND PASSED ANYWAY.** Tailwind resolves both its
> `content` globs and its config path against `process.cwd()`. `npm run build -w
> @sahamz/web` runs in `packages/web` and finds them; **Vitest runs from the repository
> root**, found nothing, and fell back to a default config with no content — emitting an
> **empty stylesheet**. The fold tests measured an unstyled page: a layout assertion
> passing because there is no layout. The only signal was a Tailwind warning on stderr,
> which a green run buries.
>
> `postcss.config.js` now names the config file and `tailwind.config.js` resolves its
> globs against itself, so cwd stops mattering. **And the test now asserts the outcome
> rather than the configuration**: the body carries the `--bg` token and the `<h1>` is
> 15px, neither of which is true if the stylesheet never reached the page.

> ✅ **VERIFIED AGAINST THE LIVE API in a real browser.** NVDA renders
> `Pernah menyentuh +5% · 78,3% · dalam 30 hari bursa · Rentang 95%: 72,3% – 83,3% ·
> 6.418 hari layak · 213 jendela independen · Bukti kuat`, **and** the ending metric at
> 48,0%, the distribution at 48,0 / 25,1 / 26,9%, and the staleness banner from real
> `meta`.

> ⚠ **BOTH METRICS, ALWAYS** (`METHODOLOGY.md §5.1`). Touch dominates its own ending flag
> by construction, so showing only touch would overstate the result on every page.

> ⚠ **TWO REQUESTS, NOT ONE**, and that is the shape `API.md` specifies: `§3` is the cheap
> header and `§4` is the analysis. Merging them would make the identity wait on ~6,400
> eligible rows. Each failure is reported with **its own** reason — a page that collapsed
> both would tell a reader the analysis failed when the ticker simply does not exist.

> ⚠ **The quote says it is not live.** `PRD.md §2` promises a `● DELAYED` badge; no feed
> exists (`PROD-003`), so the page states "Penutupan {date} · bukan harga langsung" rather
> than borrowing a badge that would claim a feed we do not have.

> **Sections 4–9 are ordered landmarks with no numbers**, filled by `UI-005`, `UI-006` and
> `UI-007`. `SECTIONS` is exported so the order is testable as data rather than inferred
> from the JSX.

**UI-005** · Distribution + honesty row + **conditional disclosure** · `SONNET` · deps: UI-004 · `DONE` 2026-09-11
Builds `<ConditionalDisclosure>` per `DESIGN_SYSTEM.md §5`.
✔ Edge shown **including when negative** — which is what it is · CI rendered as a band
whose width reads as uncertainty · **the measured skill renders beside the edge**,
never edge alone (`METHODOLOGY.md §10`) · the block is visually quieter than the headline
and never above the fold · **`<Delta>` is NOT used for edge** — a negative edge is not a
falling price and must not be coloured like one.

**Added:** `components/ConditionalDisclosure.tsx` + `conditional.test.tsx` (+12) · the
honesty section and `<Calibration>` in `StockDetail.tsx` · one more fold assertion.
**967 tests pass**, up from 954.

> ✅ **VERIFIED AGAINST LIVE DATA in a real browser.** NVDA renders: *"Jika dikondisikan
> pada hari ini · **68,7%** (angka dasar: 78,3%) · selisih **−9,6 poin** · 250 hari serupa
> · 28 episode · Diuji pada 11.227 prediksi: skor **−4,2%** terhadap angka dasarnya
> sendiri. Mengondisikan pada keadaan hari ini tidak membantu."* Plus the calibration band
> (70,7% observed where the model said 65,3%, n 3.254) and sample quality (213 jendela
> independen dari 6.418 hari layak).

> ✅ **`ADR-012` STILL HOLDS AFTER `ADR-018`, AND THIS BLOCK IS WHY.** `ADR-012` made edge
> shipped, prominent and undroppable — "allowed to be bad, not allowed to be hidden".
> `ADR-018` made the base rate the published claim, so edge now points the other way: the
> conditional engine measured against what ships. Same requirement, opposite direction.

> ✅ **`<Delta>` IS NOT USED FOR EDGE**, asserted on the source and on the render. `<Delta>`
> owns `--up`/`--down` because they mean *the price moved that way*; a negative edge means
> *this conditioning does not work*, and colouring it red would read as a bearish signal
> about the stock. Edge renders `--text-secondary` with an explicit sign and no glyph.

> ⚠ **SKILL IS A RATIO AND EDGE IS IN POINTS, and they are formatted differently because
> they are different quantities.** Brier skill is `1 − brier_model / brier_base_rate`, a
> relative improvement — **−4,2%**. Edge is `p̂_cond − p̂_base`, a difference of two
> probabilities — **−9,6 poin**. My first draft printed skill as "poin" too, which invites
> reading −9,6 against −4,2 as one comparison of the same thing. They are not.

> ⚠ **Skill renders beside edge, never edge alone** (`METHODOLOGY.md §10`). Edge is a first
> moment and skill a second; they disagree in sign on 9 of 15 eras and skill is the honest
> one. An edge near zero shown alone reads as "no effect" when the measured answer is
> worse than that.

> ⚠ **`<Calibration>` says WHOSE calibration it is** (`basis: "conditional"`). The curve is
> the similarity engine's — monotonically overconfident, says 93% and is right 81%. Shown
> unlabelled beside the published base rate it would attach a measurement of the retired
> claim to the number that actually ships.

> 🔴 **A FOLD TEST OF MINE WAS SIMPLY WRONG AND I CORRECTED IT.** `UI-004`'s "not vacuous"
> assertion claimed section 4 sits **below** the fold and checked `top > 0`, which is
> trivially true. On the real page the honesty row measures at **614px** — comfortably
> above 900. Nothing requires it to be hidden: `§5.2` fixes the **order**, not what is
> off-screen. Replaced with `scrollHeight > 900` (the page really is taller than the fold)
> **plus a new assertion that all nine sections appear in `§5.2`'s order, measured as
> geometry** — so a reordering in the JSX cannot pass by renaming a heading.

**UI-006** · Chart · `SONNET` · deps: UI-004, API-005 · `DONE` 2026-09-11
Lightweight Charts restyled per `DESIGN_SYSTEM.md §6`.
✔ Volume **not** direction-coloured · analogue dates as axis ticks only · `<figcaption>` alternative present.

**Added:** `components/PriceChart.tsx` + `chart.test.tsx` (+15) · **SMA series on
`/bars`** · section 6 wired · a Chromium assertion that the canvas really paints ·
`price()` in `format.ts` · `lightweight-charts@4.2.3`. **985 tests pass**, up from 967.

> 🔴 **THE SMA SERIES WAS SPECIFIED AND SERVED BY NOTHING.** `DESIGN_SYSTEM.md §6` puts
> SMA20/50/200 on the chart and `PRD.md §5.2` section 6 lists them, but
> `/api/stocks/:t/indicators` returns **one row** for the technical drawer — there was no
> series anywhere. Computing them in the browser would be a second implementation of
> numbers `METHODOLOGY.md §2` pins to committed reference vectors, so `/bars` now joins
> the stored `indicators` rows. **Second endpoint gap found this way after `API-008`.**

> 🔴 **A JSON-SCHEMA TYPE ARRAY SILENTLY DROPPED A WHOLE OBJECT FROM A 200 RESPONSE.**
> `overlays` was declared `items: { type: ['number', 'null'] }` — valid JSON Schema — and
> Fastify serialises through fast-json-stringify, which does not honour it. The entire
> `overlays` key vanished: **HTTP 200, no error, no log line, no failing test.** Found only
> by reading the live payload after the endpoint "worked".
>
> `nullable: true` is the form that serialises. **A guard now walks every schema in the
> package for type arrays — and immediately found a second one**, `ANALYSIS_SCHEMA`'s
> `similarityMin`, which had been shipping since `API-004`.

> ✅ **VERIFIED IN A REAL BROWSER against live data.** 1.260 bars, canvas 1340×292, **no
> page errors**, 28 analogue dates on the axis, `sma200` 196,68 in the same price space as
> the 230,36 close. `fold.test.ts` now asserts the canvas paints at a real size — jsdom has
> no canvas, so `chart.test.tsx` mocks the library and **a chart that threw on mount would
> pass every one of those tests**.

> ⚠ **THE FIGCAPTION PRINTED RAW NUMBERS, WHICH IS WORSE THAN IT SOUNDS IN INDONESIAN.**
> It read *"Tutup 22.688 menjadi 230.36"* — and in `id-ID` the full stop is the THOUSANDS
> separator, so `22.688` reads as twenty-two thousand six hundred and eighty-eight. Added
> `price()` and a test that the caption contains `230,36` and never `230.36`.
> **Never interpolate a bare number into Indonesian prose** (`PRD.md §7`).

> ✅ **Volume is one colour** (`--border-strong`, 15% of the pane): direction is already in
> the candle, and doubling it spends the up/down channel on redundancy — those colours are
> `<Delta>`'s to mean something. A test counts the up/down uses and pins them at two each,
> both on the candles.

> ✅ **Analogues are axis ticks, never flags.** A marker on the price pane reads as
> "something happened here", which is a claim about that bar; a tick under the axis says
> only "an analogue is around here". Asserted by the absence of `setMarkers` and
> `createPriceLine`.

> ⚠ **Overlays are drawn only on `split_adj`** (`ADR-021`), and the API omits them entirely
> for `basis=raw` — verified live. An SMA200 of 65,80 over an NVDA candle at 1208,88 is
> what the other combination produces.

> ⚠ **`lightweight-charts` is Apache-2.0, not MIT.** It was MIT through v3 and relicensed
> at v4; this ships **4.2.3**. `README.md`, `PRD.md §10` and `ADR-003` all said MIT and are
> corrected. Both are permissive, but Apache-2.0 adds a patent grant and a `NOTICE`
> requirement, so the licence text travels with the distribution (`DEPLOY-005`).

> **The chart is a THIRD request and does not gate the page.** It is the heaviest payload
> and the lowest section that carries data, so making the answer wait on it would invert
> the page's argument. A failed chart leaves its section loading and never blocks above.

**UI-007** · Episodes, why, levels, technical drawer · `SONNET` · deps: UI-004, **DATA-011** · `DONE` 2026-09-11
✔ Raw analogue dates reachable in **two clicks** · drawer collapsed by default.

**Added:** sections 5, 7, 8 and 9 in `StockDetail.tsx` · `detail-sections.test.tsx` (+13).
**No new fetch** — `episodes`, `why` and `levels` already travel on the analysis payload,
because `API.md §4` is one request for the whole page. **998 tests pass**, up from 985.

> ✅ **VERIFIED LIVE.** NVDA: **10 features** with their values and match quality,
> **28 independent episodes** grouped by episode, **13 levels** with touches and dates,
> drawer closed, **no page errors**, page 2.776px tall.

> ✅ **RAW ANALOGUE DATES IN TWO CLICKS.** Watchlist row → stock page, and the episode
> dates are on the page rather than behind a further control. Asserted by the absence of a
> `<details>` in that section.

> ✅ **EPISODES SHOW A DAY COUNT, NEVER A LIST OF DAYS.** The payload's shape carries the
> statistics: a client cannot render 250 rows and imply 250 independent observations,
> because it was never sent 250 rows (`API.md §4`).

> ✅ **LEVELS ARE OBSERVATIONS AND THE COLUMN HEADINGS ARE THE LOAD-BEARING PART.**
> "di bawah harga" / "di atas harga", touches, first and last, distance. A test scans the
> whole page for `entry`, `target`, `stop`, `risk`, `reward` and `rekomendasi` — this is
> the section where an entry zone gets added without anyone noticing, and `ADR-011` kept
> the information while dropping the instruction.

> ✅ **`why` ATTRIBUTES NO WEIGHT.** `matchQuality = 1 − |f(query) − mean(f(analogues))|`
> (`METHODOLOGY.md §3.2`) — the honest answer to "why", because `ADR-008` means there are
> no weights in this product to attribute. It also says which features are point-in-time
> RANKS and which are direct scales: only seven of the ten are ranks, and labelling
> `fMomentum` (RSI/100) as a percentile would be a claim the engine does not make.

> ⚠ **The drawer is a native `<details>`**, closed by default. Keyboard operable,
> announced as a disclosure, and it works with CSS disabled — none of which a `div` with
> an `onClick` gives you.

> ✅ **Phase 6 is complete.** `API-006` closed 2026-09-11.

---

## Phase 7 — UX · Gate **G4**

**UX-001** Methodology page (translation of `METHODOLOGY.md`, **including §11 limitations**) · `SONNET` · `DONE` 2026-09-11

> **Closed 2026-09-11.** The page is `packages/web/src/pages/Methodology.tsx` and
> `MethodologyPage.tsx`, with `test-fixtures/methodology.ts` taken from production's
> `/api/methodology`. There are 19 new tests (1165 in total). Verified in Chromium against the
> live API: no page errors, and no sideways scroll at 1440 or 390px.
>
> ✅ **It is the whole document.** It renders §1–§12 in order, headed by the `G3` result that
> `PRD.md §5.3` requires, with a table of contents whose every link lands. §11 is translated in
> full as items 0–8, and item 8 is the owner's downside-tail caveat.
>
> ✅ **The engine's parameters are read live.** These all come from `/api/methodology`: `k`, the
> similarity floor, the eligibility bar, the horizons, the targets, `z`, the evidence gates, the
> backtest start and step, the edge-interval rule, the features and their weights, and both
> `n_eff` units. A test renders the page with parameters no production payload has and checks
> the page moved. Another test fails if the source holds a copy of one.
>
> ✅ **The finding is quoted from `/api/performance`.** When that request fails, the page still
> explains the method, says the numbers could not be loaded, and prints no remembered figure.
>
> ⚠ **What IS written as text:** definitions that are part of `features-v1` (RSI's 14 bars, the
> 252-bar year, the level engine's ±5 bars and 1.5 × ATR) and dated facts from recorded
> decisions (`ADR-023`'s 432 surfaces and 11–24%). `/api/methodology` does not serve them.
> Serving them would be an API change.
>
> ⚠ **A test of mine was wrong at first, and passed for the wrong reason.** It used a defaulted
> parameter, so "no finding" silently rendered the default finding. It now takes an options
> object. Worth knowing for any test helper here.
>
> ⚠ **For `G4` (`DESIGN_SYSTEM.md §10` #4):** live figures in the prose are mono. Dated figures
> inside running sentences are in the UI font. That is a readability call for a long document,
> and the review should confirm or reject it.
**UX-002** Performance page — calibration curve, edge, baselines. **Bad results as prominent as good.** · `SONNET` · `DONE` 2026-09-11
> *Closed as delivered by `PERF-003`, which built this exact page: the finding, the per-ticker, per-era and per-cell tables, the benchmarks and the calibration curve, with bad results first. What was left over is already owned elsewhere: loading and error states by `UX-004`, the phone layout by `UX-005`, and the accessibility pass by `UX-006`. Keeping a second task for the same page would only invite building it twice.*
**UX-003** Data status page · `SONNET` · `DONE` 2026-09-11

> **Closed 2026-09-11.** The page is `packages/web/src/pages/DataStatus.tsx` and
> `DataStatusPage.tsx`, with `test-fixtures/datastatus.ts` taken from production's
> `/api/data-status`. There are 16 new tests (1181 in total). Verified in Chromium against the
> live API: no page errors, no sideways scroll at 1440 or 390px, and the summary above the fold.
>
> ✅ **Everything `DATA_INTEGRITY.md §7` lists, reported as stored.**
> - The summary: dataset version, the newest trading day, the last completed ingest, **the
>   six runs that never finished** (in `--warning`), quarantine, and the open flags totalled.
> - Coverage per ticker, including **AAPL's one missing day by date**.
> - The last cross-check per ticker, including **GOOGL `FAILED` beside `OK`**, with the
>   `ADR-014` reason it can sit there.
> - **All six blocking flags**, listed by ticker and date.
>
> 🔴 **`reconciliation.maxDivergencePct` is a FRACTION, despite its name.** The job stores
> `worst.relative`, so GOOGL's `0.994` is 99.4%. Appending "%" to the raw value would have
> printed 0,99% and understated it a hundredfold. It is also the worst difference over every
> field, **volume included**, and the field is not stored. So the column is headed "harga atau
> volume", and a note says a large value there is not necessarily a price error. `API.md §5`
> carries the warning. Renaming the column is left alone: it would be a schema change.
>
> ✅ **No placeholder route remains.** `Placeholder.tsx` is deleted, and a shell test fails
> if `App.tsx` names it again.
**UX-004** All states: loading, empty, error, stale, insufficient-evidence. **No blank screens, no fabricated values.** · `SONNET` · `DONE` 2026-09-11

> **Closed 2026-09-11.** The changes are in `api/client.ts`, `api/useApi.ts`, a new
> `components/PageState.tsx`, and all five data pages. There are 16 new tests in
> `states.test.tsx` (1197 in total).
>
> 🔴 **Every page could show "Memuat…" forever.** No request had a time limit, so a server that
> accepted the connection and then said nothing left the page loading for good. That is the
> "spinner that never resolves" `PRD.md §6` rule 5 bans. `apiGet` now fails with `TIMEOUT`
> after 20 s. The limit is raced against both the response and its body, so a fetcher that
> ignores the abort signal still cannot hold the page.
>
> 🔴 **A failed chart said "Memuat grafik…" forever.** `StockDetailPage` dropped the chart's
> failure on purpose, and the section was left saying it was loading. It now states the reason.
> The answer above it is unaffected.
>
> ✅ **Every page fails the same way.** `PageLoading` and `PageError` are shared. A failure
> shows *"<page> — data tidak tersedia"*, the reason in words, the code, and a *"Muat
> ulang"* button that re-runs the request (`useApi.retry`), with no figure standing in for
> the data. Before this, only two of five error headings named their page. Empty lists are
> said in words instead of drawn as tables of headers.
>
> ⚠ **A server that is down now reads as one.** The live check, with the API stopped, showed
> *"Respons bukan JSON (HTTP 500)"*, which is accurate and means nothing to a reader. A non-JSON
> 5xx is the proxy answering for a dead server, whether nginx's 502 page or the dev proxy's 500.
> It is now `SERVER_UNAVAILABLE`, *"Server data tidak dapat dihubungi (HTTP 502)"*, and the
> status is kept.
>
> ✅ **Stale and insufficient evidence were already covered** by the banner
> (`shell.test.tsx`) and by suppression in `<Probability>` and the watchlist. They are not
> duplicated here.
>
> **A regression was planted:** the timeout race was removed from the fetch, and the suite
> turned red.
**UX-005** Responsive recomposition per `DESIGN_SYSTEM.md §9`. Mobile is recomposed, not shrunk; nothing removed. · `SONNET` · `DONE` 2026-09-11

> **Closed 2026-09-11.** The changes are in `styles/app.css` (`.stack-md` and `.touch-target`),
> a new `components/touch.ts`, and every page and table. There are 14 new tests (1211 in total):
> `responsive.test.tsx`, plus a phone suite in `fold.test.ts` that runs all five pages in
> Chromium at 390×844.
>
> 🔴 **On a phone the watchlist hid the answer.** The eight-column table squeezed into 390px and
> pushed the base rate, its interval and n_eff off the right edge. What was left on screen was
> ticker, name, price and Δ%. Tables now become stacked label/value rows below 768px
> (`DESIGN_SYSTEM.md §9`). One CSS rule does it, and every value carries a `data-label`. The
> watchlist's label is the whole claim, *"Pernah menyentuh +5% · 30 hari"*, because there is no
> column header above it. Sort controls stay visible as a row of buttons, so sorting is not lost.
>
> 🔴 **The stock page scrolled 67px sideways on a phone.** Its why, episodes and levels tables
> had no scroll container, unlike every other table. They have one now.
>
> ✅ **The chart is 240px on a phone** and 320px from 768px up.
>
> ✅ **44×44 touch targets on a phone** (`§8`) for the nav, the sort buttons, table ticker links,
> the contents links and the technical drawer. Desktop spacing is unchanged. The
> reconciliation badge grows its hit area through `::after` without redrawing it.
>
> ⚠ **Two exemptions, both stated in the test:**
> - Links inside a sentence, as WCAG 2.5.8 exempts them.
> - The chart library's attribution link. It is third-party, and its licence asks for it.
>
> ⚠ **For `UX-006`:** `display: block` on table elements can drop table semantics in some
> screen readers on a phone. The label is in the pseudo-element and the values keep their
> order, but the axe pass should check it.
>
> **Two regressions were planted, and each turned the suite red:** the watchlist table
> unstacked, and the nav without its phone padding.
**UX-006** Accessibility pass — **axe-core zero violations in CI**, keyboard, focus, reduced-motion · `SONNET` · `DONE` 2026-09-11

> **Closed 2026-09-11.** The changes are `axe-core` 4.13.0 as a **dev dependency** (see
> below), fixes in `shell/Shell.tsx` and `components/touch.ts`, and 14 new tests (1225 in
> total). There is an accessibility suite in `fold.test.ts`, and a StrictMode test in
> `shell.test.tsx`.
>
> ✅ **axe-core reports zero WCAG 2.2 A/AA violations** on all five pages, at 1440×900 and at
> 390×844, and it runs in CI inside `npm run check:all`. The first audit, against the live API,
> found exactly one: the methodology's contents links were 18px targets stacked line on line
> (WCAG 2.5.8 wants 24px). They now get 4px of padding on a desktop.
>
> 🔴 **The first Tab skipped the skip link and the whole nav.** `RouteFocus` skipped "the
> first effect run" with a boolean. React's StrictMode (`main.tsx`) runs every effect twice
> on mount: the first run cleared the flag, and the second focused `<main>` on load. It now
> moves focus only when the path differs from the last one seen, which is StrictMode-safe
> and identical in production. Planting the old version back turned the suite red.
>
> ✅ **Keyboard and focus**, measured in Chromium: the first Tab reaches the skip link, which
> is visible while focused. Enter moves focus to `<main>`. Every element among the first 14
> Tab stops shows the 2px `--focus` ring. Sort controls are real buttons, and the technical
> drawer is a native `<details>`.
>
> ✅ **Reduced motion:** the web sources contain no animation or transition at all. With
> `prefers-reduced-motion: reduce`, the measured count of elements with a non-zero duration
> is 0.
>
> **Why the new dependency:** axe-core is the standard engine behind the criterion's own
> wording. It is dev-only, injected into the test browser, and never bundled. Writing WCAG
> rules by hand would be a second, unverified accessibility checker.
>
> ⚠ **Carried from `UX-005` and not settled by axe:** stacked phone tables use `display:
> block`, which some mobile screen readers announce as plain text rather than a table. axe
> does not test that. A manual check with VoiceOver or TalkBack belongs in the `G4` review.

**API-009** · `/api/predictions` returns the FULL history, paginated · `SONNET` · deps: API-006 · `DONE` 2026-09-11
Decided by the owner 2026-09-11: "kalau bisa lengkap". Today the route returns the newest
2,000 rows with `truncated` (NVDA has 32,229).
✔ Keyset (cursor) pagination on the unique order `(prediction_date DESC, horizon, metric,
target)`. An opaque `cursor` parameter, and `limit` ≤ 2,000 · `nextCursor` present while more
rows remain and ABSENT on the last page · `total` kept · walking every page of NVDA on
production returns exactly `total` rows, with no duplicates and no gaps · never `OFFSET`,
because it gets slower with every page and can skip or repeat a row if one is written
mid-walk · `API.md §5` updated.

> **Closed 2026-09-11.** The changes are in `packages/api/src/predictions.ts`, the key
> parameters in `main.ts`, and `API.md §5`. There are 14 new tests (1130 in total).
>
> ✅ **Walked on production over real HTTP**, with the API running from the new source.
> - At `limit=2000`, NVDA took 17 pages. At `limit=997` it took 33 pages, and there the
>   boundaries fall inside a date (each date has 9–36 rows).
> - Both walks returned exactly **32,229 = `total`** with **0 duplicates**. The sequence was
>   **identical, row for row, to one ordered SQL query** over the same key.
> - The last page has no `nextCursor` key at all. The slowest page took 387 ms over the tunnel.
> - The plan is an index range on `predictions_lookup` plus an incremental sort, and it reads
>   about 2,013 rows for a 2,001-row page.
>
> ✅ **Keyset, never `OFFSET`.** The date runs descending and the rest ascending, so one row
> comparison cannot express the order. The predicate is `date <= d AND (date < d OR
> (horizon, metric, target) > (h, m, t))`, and the `<=` is what lets the index bound the scan.
> A unit walk over a fake table writes a newer row mid-walk and gets the original sequence
> back.
>
> ✅ **The cursor is validated, not trusted.** It is base64url of the four key values. A forged
> cursor (non-calendar date, unknown metric, fractional horizon, SQL in the date) is refused
> with `VALIDATION_ERROR` naming `cursor`. Live, a forged cursor and `limit=2001` both returned
> 400.
>
> 🔴 **The cache key had to carry the cursor and the limit.** `main.ts` keyed `/predictions` on
> ticker/from/to only, so the LRU would have served page one for every page. The key is now
> `predictionsKeyParams`, which is exported and tested. Live, page 2 differs from page 1, and
> a repeat of page 2 came back from the LRU in 12 ms, identical.
>
> ⚠ **`truncated` is removed.** Every page except the last is "truncated", so the flag said
> nothing. Nothing consumed it: no UI reads `/predictions` yet. `total` stays, and it is the
> whole filtered history, not what remains after the cursor.
>
> **Three regressions were planted, and each turned the suite red:**
> - cursor dropped from the cache key: 1 failure;
> - `limit` fetched instead of `limit + 1`: 7 failures;
> - `>=` instead of `>`: 1 failure, and only the assertion on the SQL text caught it. The fake
>   table cannot see Postgres's comparison, so the production walk is what proves the real
>   behaviour.
**UI-008** · A failed reconciliation is visible where the stock is shown · `SONNET` · deps: API-006, UI-004 · `DONE` 2026-09-11
Decided by the owner 2026-09-11. On production, GOOGL's latest reconciliation against Yahoo
is `FAILED` while its status is `OK`, and today only `/api/data-status` says so.
✔ `/api/stocks` rows and `/api/stocks/:ticker` carry the latest reconciliation
`{ status, runAt }`, absent when there is none · a badge beside the ticker on the watchlist
and in the detail header when the status is not `PASSED`, linking to `/data-status` · it
DESCRIBES and never instructs (`ADR-011`), and it does not suppress the base rate — status
`OK` is still what gates analysis (`ADR-014`: a failure is confirmed before it is acted on) ·
`DESIGN_SYSTEM.md` tokens only, and the design guards pass.

> **Closed 2026-09-11.** The changes are in `packages/api/src/reconciliation.ts` (new),
> `stocks.ts`, `datastatus.ts`, `packages/web/src/components/ReconciliationBadge.tsx` (new), and
> the watchlist and detail header. There are 15 new tests (1145 in total).
>
> ✅ **Verified live against production**, in Chromium through Vite's proxy.
> - `/api/stocks` reports GOOGL `FAILED` and the other eleven `PASSED`.
> - The header's `runAt` is identical to `/api/data-status`'s (`2026-09-08T18:38:35Z`).
> - Exactly one badge renders, beside GOOGL. It links to `/data`, and a click lands there.
> - GOOGL's base rate is still published: 65,7%, with its interval and `n_eff` 167.
> - On the GOOGL detail page, sections 1–3 end at 195 / 342 / 461px.
> - No overflow at 390px and no page errors.
>
> ✅ **"Latest" has one definition.** The `DISTINCT ON … run_at DESC, id DESC` query lived
> inline in `datastatus.ts`. It moved to `reconciliation.ts`, and all three routes use it, so the
> badge and the page it links to cannot name different runs. A test fails if either route
> re-spells it.
>
> ✅ **It describes and suppresses nothing.** The text is *"Rekonsiliasi gagal"*, with the date
> and a pointer to the status page for a screen reader. It is styled as `<EvidenceBadge>` is,
> with a border and no fill, in `--warning`. `PASSED` and never-reconciled render nothing. Any
> other status is named as stored.
>
> ⚠ **The link goes to `/data`, the web route.** The criterion said `/data-status`, which is the
> API path; the page that shows it is `/data`.
>
> ⚠ **The summary rides a cached route.** A new reconciliation run can therefore take up to the
> LRU's five-minute TTL to reach the badge. `runAt` travels with it, and `/api/data-status`
> stays the uncached, authoritative view. This is documented in `API.md §2`.
>
> **Three regressions were planted, and each turned the suite red:**
> - field dropped from the dashboard row: 1 failure;
> - badge shown for `PASSED`: 2 failures;
> - "latest" re-spelled inline in `/data-status`: 1 failure.
>
> **Seen in the live screenshot and outside this task:** the watchlist printed prices through
> `count()`, so `357,90` rendered as `357,9`, and the digits in a tabular column did not align.
> The detail header did the same. *Fixed 2026-09-11 at the owner's go-ahead:* both now use
> `price()`, which always prints two decimals.

> **G4 review** — answer `DESIGN_SYSTEM.md §10` honestly. If #1 reads "AI product
> launch", redesign before shipping.

### G4 — reviewed 2026-09-11: passed on everything measurable, two human checks open

All five pages were reviewed against production data at 1440×900 and 390×844. Every question
that can be measured now has a test in `fold.test.ts` (Chromium). **1238 tests pass.**

| # | Question | Answer | Evidence |
|---|---|---|---|
| 1 | Trading terminal or AI launch? | **Terminal.** Dense tables, one type scale, no hero, no marketing copy. | Screenshots of all five pages; the shell bans are grepped (`shell.test.tsx`) |
| 2 | A card wrapper around a single number? | **No.** Sections are separated by 1px borders, never boxed. | Review |
| 3 | More than four semantic hues on screen? | **No.** At most four, on the watchlist: up, down, warning, accent. | Test `#3`, every page |
| 4 | Every number monospaced and tabular? | **Now yes. The review found it was not**, see below. Uppercase labels are exempt (`§3` label typography). Identifiers such as `ADR-016` are not numbers. | Test `#4`, every page |
| 5 | Anything purely decorative? | **No.** The interval band carries the interval's width, and the chart answers "how did the price move". | Review |
| 6 | Information carried by colour alone? | **No.** Deltas carry a sign and a glyph. Badges and warnings carry words. | `components.test.tsx`, the reconciliation badge |
| 7 | Every probability with its horizon and n_eff? | **Now yes. The conditional block was missing its own**, see below. | Test `#7`, `conditional.test.tsx` |
| 8 | Beginner states the headline in 5 s? | **Not measurable by a test.** It is open for the owner, below. The layout supports it: one large number, its sentence, its interval. | Screenshot |
| 9 | Raw analogue dates in two clicks? | **Yes.** Watchlist row, then the stock page, where the episodes are listed openly. | `detail-sections.test.tsx` |
| 10 | Does it make sense with CSS disabled? | **Now yes. The nav ran together**, see below. It reads: identity, answer, distribution, honesty, in order. | Test `#10`, a screenshot with CSS removed |
| 11 | Which number is the claim, in 5 s? | **The base rate.** 78,3% is the only large figure. The conditional 68,7% is smaller, below it, under *"Baris kejujuran"*, and labelled *"Jika dikondisikan"*. | Screenshot; `conditional.test.tsx` checks the sizes |
| 12 | Every label in the past tense? | **Yes.** *"Pernah menyentuh"*, *"Pernah ditutup di"*, *"Ditutup +5% atau lebih"*. | `methodology.test.tsx`, `performance.test.tsx` |

**What the review found and fixed:**
- 🔴 **#4: data values were printed in the UI font.** This covered the date in the staleness
  banner, the interval bounds and counts in the answer block, the counts in the conditional
  block, and the figures in the performance, data and methodology prose.
  - A new `components/Prose.tsx` puts every number in a sentence into the number font, so the
    rule no longer depends on wrapping each one by hand.
  - It leaves identifiers alone.
  - The methodology uses it throughout, which settles `UX-001`'s open question: dated figures
    in prose are mono too.
- 🔴 **#7: the conditional block did not name its own horizon or target.** It leaned on the
  answer above it, which a reader scrolling to it does not see. It now reads *"Jika
  dikondisikan pada hari ini · pernah menyentuh +5% dalam 30 hari bursa"*. The target, metric
  and horizon are required props, so it cannot render without them (`PRD.md §6` rule 1).
- ⚠ **#10: with CSS off, the nav read "WatchlistPerformaMetodologiData"**, and the price line
  read "+0,84%USD". The nav is now a list, which is also announced as four items, and the price
  line has real spaces.

**Two regressions from these fixes were caught by `UX-005`'s and `UX-006`'s own tests before
landing.** Inside an `<li>`, the nav links shrank to 40px on a phone. And the mono digits
widened a methodology table until it scrolled, which made it a scroll region a keyboard could
not reach. Both are fixed: the links are `block`, and the region is focusable and labelled.

**Open, and only a person can close them:**
1. **The five-second test** (`PRD.md §8`). Show `/stocks/NVDA` to someone who does not know what
   RSI is, for five seconds, and ask what the page says. Pass: something like "it has reached +5%
   within 30 trading days about 78% of the time". Fail: they quote 68,7%, or say "it will go up".
2. **A phone screen reader** on the watchlist and the stock page: VoiceOver on iPhone or
   TalkBack on Android. `UX-005`'s stacked tables use `display: block`, which some mobile
   screen readers read as plain text, and axe cannot test that. Pass: each value is read with
   its label.

Neither blocks deployment of a personal dashboard. Both should be done before the site is
shown to anyone else.

---

## Phase 9 — The reader · opened 2026-09-14

**UX-007** · **A first real reader could not read it** · `OPUS` · deps: — · `DONE`
The owner — the product's primary user, a beginner by `PRD.md §3`'s own definition — opened
the live site and said: *"jelek banget tampilannya"*, *"saya benar-benar gapaham cara
bacanya sebagai orang awam"*, *"sangat amat pusing"*, and asked which stocks will rise and
where to put money.

> 🔴 **`PRD.md §8`'s five-second criterion FAILED on its first real test.** Not measured by a
> proxy, not inferred from a screenshot: the actual user could not state what the page says.
> Every test in this repository passes and the product still failed the one criterion that
> decides whether it is worth having. `G4` listed this check as open; this is its result.
>
> ✔ What the task must NOT do: add a recommendation, a verdict, a score, a "buy" — the thing
> the reader asked for. `ADR-011`, `ADR-018` and `ADR-019` all forbid it, and Phase 5
> measured that this product cannot know it (skill **−5.09%**). Answering it would be
> fabricating the one number the evidence refutes.
>
> ✔ What it probably must do, to be decided with the owner: say in plain Indonesian, on the
> page, **what the number is and what it is not**; lead with a sentence rather than a table;
> explain "angka dasar" where it is used instead of assuming it; and make the honest limits
> legible rather than merely present. The reader's confusion is the specification.
>
> ⚠ **The design language itself is now an open question.** "Quiet Terminal"
> (`DESIGN_SYSTEM.md`) was chosen to keep the product from looking like a marketing page,
> and the owner reads it as ugly and cold. That is a product decision for the owner, not a
> unilateral redesign: the choice is to keep the instrument aesthetic and explain it better,
> or to soften it deliberately. Either way, none of `§1`'s bans and none of `§6`'s display
> rules are negotiable.

> **Closed 2026-09-14 by `ADR-024`.** The four open questions were put to the owner in
> plain Indonesian, with the trade-offs, before any code was written. **1256 tests pass**,
> up from 1238.
>
> ✅ **The owner chose, and the owner's choices are what shipped**: a light ground; a
> sentence before the table; the refusal stated in the open on the dashboard; and everyday
> Indonesian for the terms. Each was offered against at least one alternative — keeping the
> dark instrument and explaining it better was offered first and declined.
>
> ✅ **The palette was replaced, not inverted**, and every ratio is recomputed by
> `npm run check:contrast` against the new `--bg`: `--text-primary` 17.04:1 and
> `--text-secondary` 8.74:1 (AAA), `--text-muted` 5.24:1, the four semantic hues
> 6.26–6.85:1, `--border-interactive` 4.62:1 against a 3.0 requirement. **axe-core still
> reports zero violations** on all five routes.
>
> ✅ **The type scale grew** (11/12/13/15/20/32 → 12/13/15/17/24/34) and **`UI-004`'s fold
> criterion still passes at the larger scale** — sections 1–3 above the fold at 1440×900,
> measured in Chromium.
>
> ✅ **The reader's question is answered by refusing it, with the measurement attached.**
> Not "we do not do that" — *"diuji pada 421.659 perkiraan … pada 12 dari 12 saham, dan pada
> 15 dari 15 rentang tiga tahunan"*. `orientation.test.tsx` pins those counts, not just the
> refusal: **a refusal with its evidence stripped out reads as timidity and invites someone
> to add the answer back.**
>
> ✅ **Nothing in `ADR-011`, `ADR-018` or `ADR-019` is weakened.** No recommendation, no
> score, no verdict, no imperative verb. `PRD.md §6`'s seven rules are untouched — every
> probability still renders through `<Probability>` with horizon, `n_eff`, unit and interval
> required at the type level. The plain restatement beside the percentage (*"kira-kira 78
> dari 100 kali"*) is computed from `value` on the same line, so it has no second source to
> drift from.
>
> 🔴 **TWO GUARDS HAD QUIETLY STOPPED WORKING, AND ONLY ONE OF THEM FAILED.** Both had
> copied a token value instead of reading `tokens.css`. `fold.test.ts`'s styled-page
> assertions failed loudly, which is the good case. Its **"at most four semantic hues"
> assertion did not fail — it passed while matching nothing at all**, because none of the
> five rgb triples it had memorised existed on the page any more. A test that silently
> stops testing is worse than one that breaks. Both now read `tokens.css`, and the hue
> assertion additionally requires at least one hue, so it cannot pass vacuously again.
> **Do not re-introduce a literal colour or size in a test. Read the token.**
>
> ⚠ **One quantity had acquired two names on one screen.** `StockDetail`'s sample-quality
> box spelled the `n_eff` unit itself, so after the rewrite the page read "213 periode
> terpisah" in section 2 and "213 jendela independen" in section 4 — the exact confusion
> this task exists to remove. `UNIT_LABEL` and `UNIT_TOTAL` are now exported from
> `<Probability>` and `detail-sections.test.tsx` pins it. **Import them; do not retype them.**
>
> ⚠ **`PRD.md §5.1`'s "No hero section. No welcome copy." is amended, not ignored.** The
> line existed to serve §8's five-second criterion and on the first real test it defeated
> it. `DESIGN_SYSTEM.md §1` now states where the line is, and what would make
> `<Orientation>` the banned thing: an adjective about Sahamz, a figure presented as a claim
> rather than an example, a button, or anything that must be dismissed.
>
> 🔴 **THE LIGHT GROUND WAS REVERSED THE SAME DAY (`ADR-025`).** The owner saw the light
> build on the live site and rejected it — *"gila terang bener"*. The palette is back at its
> `G4` values. **The type scale, the sentence above the table, the plain-language rewrite
> and the refusal all stayed**: those answered *"pusing"* and *"gapaham cara bacanya"*, and
> the reversal answered *"too bright"*. Different complaints.
>
> ⚠ **`ADR-024` bundled four changes behind one question, and that is the lesson.** The
> owner was asked to choose a design language and got a readability rewrite attached to it,
> so when the ground turned out to be wrong there was no clean way to say "just that part".
> It was separable in the code by luck, not by design. **Ask one question per variable.**
>
> ✅ **The two repaired guards paid for themselves within the hour.** Reverting the palette
> took **zero test edits** — `fold.test.ts` reads `tokens.css`, so it followed the values
> back on its own. Before the repair the same reversal would have broken six tests and
> silently disarmed a seventh.
>
> ⚠ **THE CRITERION ITSELF IS STILL OPEN, and it can only be closed by a person.**
> `PRD.md §8` asks that a beginner correctly describe the headline in under five seconds.
> That was measured once, on the owner, and it failed; this task is the response to that
> measurement, not a re-measurement of it. **Run it again — on the owner, and better on
> someone who has not seen the product before.** No test in this repository can close it,
> which is the whole lesson of the task: 1,238 tests were green at the moment it failed.

**UX-008** · A plain-language "how to read this" surface · `SONNET` · deps: UX-007 · `BACKLOG`
Whatever `UX-007` decides, a reader arriving with no background needs one place that explains
the product in their own words — what the number means, why there is no recommendation, and
what the negative finding implies for them. `/methodology` is a translation of a technical
document and is not that place.

> **Partly delivered 2026-09-14**, after the owner asked *"kenapa ga pakai bahasa-bahasa yang
> mudah dimengerti anak 10 tahun sih"*. The owner chose the scope: plain Indonesian on the
> dashboard, the stock page and every badge; `/methodology` stays technical but opens with a
> plain summary. What shipped:
>
> - **`<ReconciliationBadge>` no longer says "Rekonsiliasi gagal"** — it says *"Harga tidak
>   cocok"* with a sentence, to a screen reader and to a mouse alike, explaining that the
>   price was cross-checked against a second source and some days did not match.
> - **The stock page's section headings are sentences**: "Baris kejujuran" → *"Uji jujur:
>   apakah ini membantu"*, "Mengapa cocok" → *"Kenapa hari-hari itu dianggap mirip"*,
>   "Episode serupa" → *"Masa-masa yang mirip"*, "Level historis" → *"Harga yang sering
>   disentuh"*, "Kualitas sampel" → *"Seberapa banyak buktinya"*. **The section IDs and the
>   ORDER are untouched** — `PRD.md §5.2` fixes the order and it is the product's argument.
> - **`/methodology` opens with four plain sentences** in an `<aside>`, using no term the
>   dashboard has not already used. It is an `<aside>` and not a `<section>` on purpose:
>   two tests pin `article > section` to exactly the thirteen sections of `METHODOLOGY.md`,
>   and a summary that joined that list would make "every section is here" stop meaning
>   anything.
>
> ⚠ **The badge says LESS than the owner's own example did, deliberately.** The example was
> *"beda tipis … sudah diketahui sebabnya"*, and `DATA-012` establishes neither: the cause is
> a suspect, not a finding, and the stored divergence figure is a fraction over every compared
> field including volume. `reconciliation.test.tsx` now asserts the ABSENCE of that
> reassurance, because it is exactly what will creep back.
>
> **Still open**: `/performance` and `/data` keep their technical vocabulary, and there is
> still no single "cara membaca" page. That was the owner's choice of scope, not an oversight.

---

## Phase 8 — Deploy

**DEPLOY-001** Cloudflare DNS (`DEPLOYMENT.md §1`) — **user action** · `DONE` 2026-09-14
Both records proxied. The apex was missing on the first attempt — `www` resolved and
`sahamz.space` did not — and was added after the check caught it.
**DEPLOY-002** Origin certificate + install (§3) — **user action**, key shown once · `DONE` 2026-09-14
Cloudflare Origin CA, RSA 2048, `sahamz.space` + `*.sahamz.space`, valid to 2041. The
certificate and key were verified to be a matching pair by modulus, and their permissions
tightened to `600 root:root` — they arrived world-readable.
**DEPLOY-003** ufw 443 + nginx site (§4). **Never touch `portfolio-globe`.** `nginx -t` before reload. · `SONNET` · `DONE` 2026-09-14

> **Closed 2026-09-14.** `ufw` now allows 443, and `/etc/nginx/sites-available/sahamz` is a
> NEW file, symlinked into `sites-enabled`. Nothing else on the box was edited.
>
> 🔴 **`nginx -t` rejected the runbook's own config.** `DEPLOYMENT.md §4` used `http2 on;`,
> which is nginx 1.25.1 and later; this box runs **1.24**, where http2 is a `listen`
> parameter. Because the test runs before the reload, `amruhar.space` never saw a broken
> config. The runbook is corrected.
>
> ✅ **Verified at the origin**, by resolving the domain to the box itself — the public DNS
> for the apex is not in place yet:
> - `https://sahamz.space/` → 200, serving the built SPA;
> - `https://sahamz.space/api/health` → `ok`, and `/api/stocks` → 12 tickers;
> - `http://` → 301 to https, `www` → 301 to the apex;
> - **`amruhar.space` → 200**, untouched.
>
> ⚠ **The origin certificate is Cloudflare's Origin CA**, which browsers do not trust
> directly — only Cloudflare does. Testing the origin needs `curl -k`; a browser must come
> through the proxy. `set_real_ip_from 0.0.0.0/0` is the runbook's starting point and §7's
> tightening to Cloudflare ranges is still open.
**DEPLOY-004** Full (strict) + edge settings + `/api/*` cache bypass (§5) — **user action** · `DONE` 2026-09-14
Verified from outside: the site answers 200 over HTTPS end to end, and `/api/*` comes back
`cf-cache-status: DYNAMIC` — not served from the edge, which is what §5 asks for.
**DEPLOY-005** App deploy + systemd timers (§6) · `SONNET` · `DONE` 2026-09-14

> **Closed 2026-09-14.** The API runs on the box and the scheduled jobs are installed and
> enabled. Verified on `vps5` against production data.
>
> 🔴 **`docker/Dockerfile.api` was from Phase 0 and could not have worked.** It copied the
> manifests of four workspaces — `api` and `jobs` did not exist yet — so `npm ci` had nothing
> to install them from, and its `CMD` named `packages/api/dist/server.js`, which is the file
> that builds a server and starts none. It now copies every manifest, compiles every
> workspace with `tsc --build`, and runs `main.ts`'s output, the one place the real world is
> wired in.
>
> 🔴 **`DATABASE_URL` in `/opt/sahamz/.env` points at `127.0.0.1:5433`**, which is right for a
> shell on the host and wrong inside a container, where `127.0.0.1` is the container. The
> compose file now sets `db:5432` for the API service only, so one `.env` serves both.
>
> ✅ **The pipeline ran in production**, with the same command lines the timers use: `ingest
> --daily` added 48 bars (the box had been idle since 2026-09-08), `compute` rebuilt 87,752
> indicator rows, `evaluate --store` scored **306** predictions whose horizon had closed, and
> `levels --store` wrote 150 rows. `/api/health` went from `unhealthy` (data five weekdays
> behind) to `ok`.
>
> ✅ **Timers are enabled**: `sahamz-daily` at 09:30 WIB, after the US close, and
> `sahamz-reconcile` on Sunday at 03:00 WIB. The timezone is named in the unit, because the
> schedule must not drift with daylight saving. `systemctl list-timers` shows both.
>
> ⚠ **There is no backtest timer, deliberately.** `ARCHITECTURE.md §3` lists one weekly, but
> `backtest --store` is not repeatable at the same versions — `predictions` is append-only and
> the unique key excludes the run id, so it fails on its first insert. A weekly timer would
> fail every week and train whoever reads the logs to ignore them. The reasoning is in
> `docker/systemd/README.md`.
>
> ⚠ **`evaluate` refuses to run without a mode**, and the first version of the unit called it
> bare. Caught before it ever ran; it is `--store`, which is idempotent.
>
> ⚠ **The frontend is built off the box.** The server has no Node and does not need one: it
> serves a directory of static files. `npm run build -w @sahamz/web` then rsync.
**DEPLOY-006** `deploy.yml` with health gate and **automatic rollback** (§8) · `SONNET` · `DONE` 2026-09-14

> **Closed 2026-09-14.** `.github/workflows/deploy.yml` plus `docker/deploy.sh`, which holds
> the logic so it can be read and run by hand.
>
> ✅ **It only runs after CI passes.** `workflow_run` on the CI workflow, and the job refuses
> anything but `conclusion == 'success'`.
>
> 🔴 **REOPENED AND RE-CLOSED 2026-09-14: the flow had never actually run, and the reason
> was in `ci.yml`, not here.** `npm ci` installs the Playwright **package**; the browser
> binary is a separate download, and CI was never doing it. So `fold.test.ts` threw at
> launch, 55 tests were reported skipped, **CI went red on every push since the browser
> tests landed**, and `deploy.yml`'s `workflow_run` gate — correctly — refused to deploy a
> non-success conclusion. The gate was doing its job perfectly on a signal that meant
> nothing about the code.
>
> ⚠ **Two things hid it.** `DEPLOY-006` was closed on a rehearsal of `deploy.sh` **run by
> hand on the box**, which is the right way to rehearse a rollback and says nothing about
> whether GitHub can reach it. And the three secrets were outstanding, so a skipped Deploy
> looked like the expected consequence of that rather than of a red CI. **A deploy that has
> never run once is not a deploy that works.**
>
> **Three defects were between this flow and its first successful run, and each one only
> became visible once the one before it was fixed.**
>
> 🔴 **1 — CI never installed the browser.** `npm ci` installs the Playwright package; the
> binary is a separate download. `fold.test.ts` threw at launch and 55 tests reported as
> skipped. `ci.yml` now runs `npx playwright install --with-deps chromium`.
>
> 🔴 **2 — the test server bound to `localhost`, and that is not one address.** With the
> browser present, every `page.goto` got `ERR_CONNECTION_REFUSED`. Vite binds to
> `localhost`; on this developer's machine that is `127.0.0.1`, on a GitHub runner it is
> `::1` first — so the server listened on IPv6 loopback while the test asked for IPv4.
> **It passed locally and failed in CI, which reads as flakiness and is not.** The test
> now binds `127.0.0.1` explicitly and still takes an OS-assigned port.
>
> 🔴 **3 — the health gate used `curl -f`, which made it do the opposite of what its own
> comment promised.** The comment says, at length, that the gate reads `checks.database`
> rather than the overall status, because `/api/health` answers **503 when the DATA is
> behind** and an un-ingested pipeline is not a reason to reject a deploy. `-f` makes curl
> fail and print nothing on any status ≥ 400 — so on exactly that 503 the body never
> arrived, the grep never matched, and a good deploy would have been **rolled back for
> having stale data**. `deploy.yml`'s "Report what is live" had the same flag and would
> have failed the job after a deploy that had already passed its gate and published.
> Removed from all three; `-sS` still fails on a refused connection, which is the case that
> must fail. **Not caught by the rehearsal**, because the rehearsal pointed the gate at a
> dead port — which tests a connection failure, never a 503 with a body.
>
> ⚠ **`scripts/verify-deploy.sh` was already correct** — `-s`, no `-f`. The two scripts
> disagreed and the wrong one was the one holding the gate.
>
> 🔴 **4 — a WCAG target-size guarantee that was a coincidence of font metrics.** With the
> first three fixed, CI got far enough to run the phone checks and found the nav link
> **"Data" at 43px wide** on five routes. The links reached 44 by `px-2` plus however wide
> the word happened to render, and `--font-ui` names 'Inter Tight', which neither this
> machine nor a GitHub runner has — so the two fall back to different fonts and measure
> differently. **It passed here and failed there, and the code was wrong in both places.**
> `app.css` now gives a standalone control a real `min-width: 44px`, inside the phone media
> query, so nothing about the desktop nav changes.
>
> ⚠ **This one is older than `UX-007` and nothing to do with it** — "Data" was always the
> shortest word in the nav, and at the old `--text-sm: 12px` it was narrower still. CI had
> simply never reached the assertion. `fold.test.ts`'s own header had named the failure
> mode in advance: *"the second model is the one that is wrong when a font falls back or a
> line wraps."*

> ✅ **The health gate and the rollback were REHEARSED on the box, not just written.**
> - A normal deploy: build, forward-only migrate, restart, green in about a second.
> - A failing gate, pointed at a port nothing serves: the script rolled the image back and
>   **exited 1**, which is what fails the job. Measured directly — piping it through `tail`
>   reports `tail`'s status, which said 0 and meant nothing.
> - The API was healthy after both drills.
>
> ⚠ **The gate reads `checks.database`, not the overall status.** `/api/health` answers 503
> when the data is behind (`API-001`), and a pipeline that has not ingested yet is not a
> reason to reject a deploy. A database the API cannot reach is.
>
> ⚠ **Migrations are never rolled back**, only the image. The database holds every bar and
> every stored prediction, and a prediction history cannot be regenerated
> (`DEPLOYMENT.md §10`).
>
> ⚠ **The workflow has not run yet**: it needs `SSH_PRIVATE_KEY`, `SSH_HOST` and `SSH_USER` in
> the repository's secrets, which is the owner's action. The server half of it has been
> rehearsed end to end.
**DEPLOY-008** Database backups (§11) · `SONNET` · `DONE` 2026-09-14
Added by the planner during Phase 8: `DEPLOYMENT.md §11` specifies backups and no task owned
them, so nothing was backing up a database that holds evidence which cannot be regenerated.
✔ `docker/backup.sh`, daily at 02:00 by cron — 02:00 because the box already runs an
unrelated backup at 03:00 · a dump is only given its real name after `gzip -t` passes AND it
ends with pg_dump's completion marker, so a truncated file cannot masquerade as a good one ·
14 days kept.

> **Closed 2026-09-14, and the RESTORE was rehearsed, not assumed** (`§11` asks for exactly
> that). The dump is **103 MB** and takes 60s. Restored into a separate scratch database on
> the same server — production untouched — it replayed with **zero errors**, and the row
> counts matched exactly: **predictions 423,657**, prediction_outcomes 421,965,
> price_bars 87,752, backtest_metrics 64. The scratch database was dropped afterwards.
>
> ⚠ **Price history is replaceable and the prediction history is not.** Bars can be
> re-ingested from the provider. `predictions` and `prediction_outcomes` are a record of what
> the model said before the outcome was known, and a restore is the only way to recover them
> (`METHODOLOGY.md §12`).

**DEPLOY-007** Verification (§9) — **including reboot survival and `amruhar.space` still up** · `SONNET` · `DONE` 2026-09-14
`scripts/verify-deploy.sh` runs every §9 check, prints PASS/FAIL per line and exits non-zero
if any failed. `ORIGIN_ONLY=1` skips the public half.

> **Closed 2026-09-14. `https://sahamz.space` is live.** All fourteen checks pass, and they
> passed again after a reboot.
>
> ✅ **In a real browser, against the live site:** the watchlist renders 12 rows; NVDA reads
> *"Pernah menyentuh +5% · 78,3% · dalam 30 hari bursa · Rentang 95%: 72,3% – 83,3%"* over
> 6,422 eligible days; `/performance` opens with the finding. **Zero console errors and zero
> failed requests** on all three. No staleness banner — the data is current.
>
> ✅ **Restart survival**: after `sudo systemctl reboot`, SSH was back in ~85s and
> `sahamz-api`, `sahamz-db` and the unrelated `9router` all came back **healthy on their
> own**, with both timers still scheduled. `amruhar.space` answers 200 from the public
> internet.
>
> 🔴 **What actually blocked the launch was not ours: inbound 443 never reached the box.**
> nginx served TLS correctly on the loopback and the private address, `ufw` allowed 443, and
> the box's own public IP timed out on 443 exactly as it did on a port where nothing listens.
> It was the provider's firewall, and the owner opened it.
>
> ⚠ **A reachability probe from the developer's laptop claimed 443 was open — and claimed a
> dead port was open too.** That network answers every port. Calibrate against a port nothing
> listens on, or probe from the box.
>
> ⚠ **Two checks of mine were wrong before the system was.** The cache check demanded
> `BYPASS` where §9 accepts `DYNAMIC` too, and two exit codes were read through a `tail`
> pipeline, which reports `tail`'s status. Measure the exit code of the thing you are
> measuring.

> 🔴 **INBOUND 443 IS BLOCKED UPSTREAM OF THE BOX — the owner's VPS console, not our config.**
> Cloudflare answers 522 for `www`. Measured from the box itself: its own public IP answers on
> **80** and times out on **443**, exactly as it does on **444**, where nothing listens, while
> the same nginx answers TLS perfectly on `127.0.0.1` and on the private address. `ufw` allows
> 443. So nginx, the certificate and the key are all correct and something in front of the
> machine drops 443 — the Tencent Cloud security group.
>
> ⚠ **A probe from the developer's laptop said port 443 was open, and it was lying.** The same
> probe "connected" to port 444. Something on that network answers every port. Calibrating
> against a port nothing listens on is what turned a wrong conclusion into the right one; do
> it before trusting any reachability test from there.
>
> 🔴 **`sahamz.space` (the apex) still has no DNS record.** `www` resolves; the apex does not,
> so `DEPLOY-001` is only half done.
>
> ⚠ **Do not "solve" this by leaving Cloudflare on Flexible.** The origin redirects HTTP to
> HTTPS, so Flexible would put the browser in a redirect loop — Cloudflare would fetch over
> HTTP, get the 301, and come back. The fix is to open 443 and use Full (strict).

---

## Ongoing

**PERF-001** Bundle < 250 KB gzipped · **PERF-002** Dashboard and detail < 2s on cached data

**PERF-003** · **PROMOTED by `PROD-001` — the negative finding is a named feature** ·
**`OPUS`** · deps: UI-005, API-006 · `DONE` 2026-09-11
✔ Edge vs base rate visible on every stock page and on `/performance` · **`/performance`
opens with the finding, above the fold**: conditioning was tested and does not work,
skill **−5.09%**, 0 of 12 tickers, 0 of 15 eras, with links to `ADR-016`, `ADR-017`,
`ADR-018` · **skill reported beside edge, never edge alone** · per-ticker and per-era
breakdowns shown in full, including the partitions with few predictions, with their `n`.

> `PERF-003` was already listed as a task because omitting it is the most tempting failure
> this project has. **After `G3` it is no longer a guardrail — it is the product's most
> defensible claim.** Most tools in this category never compute this number, which is why
> they can always look useful. This one computed it, lost, and says so on the page.
> Burying it at the bottom of `/performance` fails the task.

> **Closed 2026-09-11.** `packages/web/src/pages/Performance.tsx`, `PerformancePage.tsx`,
> `components/CalibrationCurve.tsx`, and `test-fixtures/performance.ts`, which holds production's
> `/api/performance` exactly as the running API served it. There are 32 new tests (1116 in total).
> Verified in Chromium against the live API through Vite's proxy.
>
> ✅ **The finding opens the page, and that was measured, not judged.** At 1440×900 the whole
> finding block ends at **532px**. It holds the verdict, skill −5,09%, the edge with its
> lower-bound interval, 0 of 12 / 0 of 15 / 2 of 36, and the ADR links. On a 390×844 phone the
> skill ends at 512px and the edge at 604px. `fold.test.ts` asserts both viewports, and also
> asserts that the page runs far past the fold, so the check is not vacuous.
>
> ✅ **Skill is beside edge, never alone.** The page shows 64 edges (pooled + 12 + 15 + 36).
> A DOM walk asserts that each one has a skill in the same block or row, and that the skill
> comes first. `<Delta>` is not used, and no `--up`/`--down` class reaches the page.
>
> ✅ **The edge interval is labelled `batas bawah ketidakpastian`** in the finding and in every
> table header, and it links `ADR-022`. Era 2025–2027 says *"tidak dihitung: kurang dari 10
> blok"* and prints no number. The page computes no interval of its own, and a test fails on
> `1.96`, `Math.sqrt` or `wilson` in its source.
>
> ✅ **Every partition is shown in full, with its `n`**: 12 tickers (PLTR's 333 included),
> 15 eras and 36 cells, each row checked against the payload. The pooled ECE is put in its
> place (*"lebih rendah daripada 34 dari 36 sel"*).
>
> ✅ **No figure is written in the source.** A test fails on any decimal literal in
> `Performance.tsx`. The verdict sentence renders from `verdict`, and a positive-skill fixture
> flips it.
>
> ⚠ **The ADR links land on this page, not on GitHub.** The repository is private, so a link
> to `docs/DECISIONS.md` would be dead for every reader. `#decisions` summarises `ADR-016`,
> `017` and `018`, plus `ADR-022`, which the lower-bound label cites. The Chromium test clicks
> one link and checks that it lands. `UX-001`'s `/methodology` may be a better home for the full
> records later.
>
> 🔴 **Two defects outside this page, both found by measuring it.** They had shipped since
> `UI-001`/`UI-002`:
> 1. The shell header had no `flex-wrap`. At 390px the dataset version pushed the body **38px
>    sideways** on every page that has `meta`. Only 768px had ever been measured.
> 2. Tailwind's preflight does not reset `<th>`. **Every table header in the product rendered at
>    700**, which `DESIGN_SYSTEM.md §3` bans.
>
> Both are fixed, with one class and one base rule, and `fold.test.ts` now measures both.
>
> ⚠ **The calibration curve has one series and no legend, and uses text tokens only.** The
> table beside it carries every point. The SVG is `aria-hidden` and has a `<figcaption>`. The
> text says the rising shape is not evidence of skill.
>
> ⚠ **Buy & hold is a return, shown outside the Brier table** and not through `<Delta>`. It is a
> benchmark average, not a price move, and colouring it green would read as good news.
>
> ⚠ **`PerformancePage` lifts `meta` in an effect.** The watchlist and detail pages still call
> `onMeta` during render. This is flagged, not refactored (`AI_DEVELOPMENT.md §4.4`).
>
> **`DESIGN_SYSTEM.md §10`, honestly answered.**
> - #1: terminal, not a launch page.
> - #2: no card wrappers.
> - #3: hues on screen are `--warning` (skill and the stale banner), `--accent` (active nav) and
>   `--focus`.
> - #4: every number is mono and tabular.
> - #6: every sign is explicit.
> - #11: there is one claim on this page, and it is the finding.
> - #12: cell labels are past tense.
>
> Bundle **147.1 KB** gzipped, against `PERF-001`'s 250 KB.
>
> **For the planner:** `UX-002` ("calibration curve, edge, baselines") is now substantially built
> by this task. What remains is the loading and error states (`UX-004`), the responsive work
> (`UX-005`) and the axe pass (`UX-006`). Consider closing or narrowing `UX-002`.
