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
  1. README.md          — peta dokumen dan keputusan yang sudah terkunci
  2. TASKS.md           — status semua task, ini satu-satunya sumber status
  3. plans/current-plan.md — milestone yang sedang berjalan
  4. docs/DECISIONS.md  — ADR, jangan buka ulang keputusan di sini tanpa alasan baru

Lalu baca dokumen yang relevan untuk task berikutnya saja (lihat
docs/AI_DEVELOPMENT.md §2 untuk konteks apa yang dibutuhkan per jenis task).

Database produksi sudah jalan di vps5 dengan 87.704 bar real.
Buka tunnel dulu:  ssh -f -N -L 5433:127.0.0.1:5433 vps5
Kredensial ada di .env (Tiingo) dan .env.vps5 (Postgres) — keduanya gitignored.

Verifikasi state sebelum mulai:
  npm run check:all
  psql "$DATABASE_URL" -f packages/db/assertions.sql

Kerjakan task berikutnya yang BACKLOG di TASKS.md, ikuti docs/AI_DEVELOPMENT.md §4.
Jangan mulai task lain sebelum yang sekarang DONE dan ter-commit.
```

## What the new window needs to know that is not obvious

- **Tunnel required.** The database lives on vps5, bound to `127.0.0.1:5433` there.
  Without `ssh -f -N -L 5433:127.0.0.1:5433 vps5`, every DB command fails.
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

**`PROB-003` closed 2026-09-09.** Below `n_eff = 10` the probability, interval and score
are absent from the payload. 70 of 288 production payloads suppress — PLTR 23/24, and
0/24 for AAPL, MSFT and NVDA.

Next: **`PROB-004`**, base rate and edge — the last task in Phase 4. `edge = p̂ − base_rate`
with its own interval, `base_rates` refreshed after ingest, and **the backtest must never
read that view** (`DATA_MODEL.md §8`; `BACK-004` asserts it).

What already exists and should not be rebuilt:
- `episodeStatistics()` returns `n`, `n_eff`, episode-weighted `p̂`, and
  `pHatDayWeighted` — the last one carried *only* so the wrong number stays visible.
  Nothing may publish it as a probability.
- `packages/core/src/probability.ts` owns the surface. `outcomeFrequencies(days, H)`
  returns `{ n, nEff, touch[], endAbove[] }` — **two arrays, two cell types, no merged
  `probability` field**, and `flag` is `keyof TouchFlags` so serving a touch cell from an
  ending flag does not compile. Every cell carries `ci`.
- **`episodeInterval` takes no sample-size parameter** — it reads `nEff` off the
  statistics, so `n` has nowhere to get in — and the product constructs an interval in
  exactly one place, inside `outcomeFrequencies`. Do not add a second call site.
- **`z = 1.96` exactly**, not 1.959964. `METHODOLOGY.md §5.3` pins it and the doc's two
  printed intervals only reproduce at 1.96.
- `wilsonInterval` snaps its bounds into `[0,1]` and around `p̂`, by at most an ulp,
  because in doubles the interval can otherwise **exclude its own point estimate**
  (`high = 0.9999999999999999` at `p̂ = 1, n = 21`). Anything past 1e-9 is refused, not
  clamped. So `low ≤ p̂ ≤ high` holds without a tolerance — rely on it.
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
