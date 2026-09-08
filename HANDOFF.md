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
- **`@sahamz/core` resolves to `dist/`, not `src/`.** Vitest imports core by relative
  path so tests always see your edits, but every CLI job — `ingest`, `rederive`,
  `compute` — imports the *built* package. Editing `packages/core` and running
  `npm run compute` without a build silently computes with the old code and writes the
  result to production. `npm run check:all` builds first, so the documented workflow is
  safe; running a job on its own is not. **Run `npm run typecheck` after touching core,
  before any job.** Found 2026-09-09 during `HIST-002`, where it made a leak probe
  report a clean result that was not real.

## Current position

Gate **G1 passed** 2026-09-09. Phase 0 and Phase 1 complete: 87,704 real bars for 12 US
tickers (1980–2026) in Postgres on vps5, all adjustment assertions passing, reconciled
against Yahoo at 0.00% divergence on the recent 500-day census.

Phase 2 complete. Phase 3 underway: `HIST-001` and `HIST-002` done 2026-09-09.
Production now holds 87,704 indicator rows, 349,484 outcome rows and **84,691 feature
rows** at `features-v1`. The point-in-time percentile ranking is in and proved — 348
stored vectors across all 12 tickers reproduce bit-identically from a dataset truncated
at their own date, and three deliberately leaky rankers each fail the suite.

Next: **`HIST-003`, similarity search** — marked `OPUS`. The trap is `METHODOLOGY.md §4`
condition 4: the candidate filter is **`d + H < q`**, not the obvious `d < q`. With
`d < q` an analogue from ten days ago still has an outcome window running into the
future relative to the query date, which is a direct leak that passes every naive test.
Same rule live and in backtest, no special cases.

Two things now exist that `HIST-003` should use rather than rebuild: `outcomes.end_date`
is stored precisely so condition 4 is a stored-column comparison rather than an
off-by-one at query time, and `features.bar_index` is 1-based so condition 2 ("at least
the 500th bar") is literally `bar_index >= 500`.
