# Sahamz

**Historical-evidence stock dashboard.** Answers one question honestly:

> "Seberapa sering saham ini benar-benar bergerak seperti itu, dan berapa banyak bukti
> yang ada di baliknya?"

*The original question was "ketika pasar pernah terlihat seperti ini, biasanya apa yang
terjadi setelahnya?" — conditioning on today's market state. Phase 5 measured whether that
conditioning carries information and it does not, so it was retired as the claim rather
than shipped anyway. [ADR-018](docs/DECISIONS.md).*

Target deployment: **https://sahamz.space** — *the API and the scheduled jobs run on the server; the domain is not answering yet, pending the Cloudflare steps in [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) §1–§3.*

**Status: Phases 0–7 complete — the API and all five pages are built.** G1, G2 and G3
passed, G3 with a pivot ([ADR-018](docs/DECISIONS.md)). G4 was reviewed 2026-09-11 and passed
on everything measurable, with two human checks open. Phase 8, putting it online, is next.
73 of 83 tasks done — [TASKS.md](TASKS.md) is the authority, this line is a summary.

---

## What this repository currently contains

The planning documents below, which are the contract, **and the pipeline that implements
Phases 0–4**: ingestion, adjustment, indicators, forward outcomes, similarity search,
episode clustering, outcome frequency, Wilson intervals on `n_eff`, the direction score
(computed, tested, and **no longer published** — [ADR-019](docs/DECISIONS.md)),
the evidence gates and edge vs base rate — **plus the walk-forward harness** (`BACK-001`),
its leakage suite (`BACK-002`) and the point-in-time base rate the backtest measures edge
against (`BACK-004`) and the evaluation of what actually happened (`BACK-003`). What is
🔴 **The central claim has been measured and it does not hold.** Over 421,659
walk-forward predictions the model scores a Brier of **0.1987 against the base rate's
0.1890** — **skill −5.09%, negative in 34 of 36 cells** — with a mean edge of −0.30pp and
systematic overconfidence above 50%. `METHODOLOGY.md §10` anticipated this: *"if edge ≈ 0
across the backtest, the similarity engine is adding nothing and the product's central
claim is empty."* It is a finding to publish, not a parameter to tune. Neither re-weighting the features ([ADR-016](docs/DECISIONS.md)) nor tightening the
analogue neighbourhood ([ADR-017](docs/DECISIONS.md)) rescues it, and the result is
**uniform**: positive skill in **0 of 12 tickers and 0 of 15 three-year eras**. See the
`G3` evidence in [TASKS.md](TASKS.md). **`G3` passed on 2026-09-10 with a pivot**: the
product reports base rates and publishes this finding rather than shipping a claim the
backtest refuted ([ADR-018](docs/DECISIONS.md)). **`PROD-001` closed 2026-09-10**: `PRD.md` is at **v2.0** and `API.md` at **v2.0**, the
direction score is retired rather than rebuilt ([ADR-019](docs/DECISIONS.md)), and the
base rate now has one definition and a publishable interval
([ADR-020](docs/DECISIONS.md)). **`PROD-002` closed the same day**: the base rate now
carries `n_eff = ⌊N/H⌋` and a Wilson interval, verified against the stored predictions at
**0 mismatches**. *(Since then: Phase 6 built the API and the pages, and Phase 7 finished them —
methodology, data status, every loading and error state, the phone layout, and an
accessibility pass with zero axe-core violations.)*

Production data lives in PostgreSQL on `vps5`: **87,752 real bars** for 12 US tickers
(1980–2026, newest 2026-09-11), 84,739 feature rows at `features-v1`, reconciled against Yahoo, and
**423,657 stored walk-forward predictions** from the first backtest run, 421,659 of them
scored against what actually happened. See
[HANDOFF.md](HANDOFF.md) for how to reach it — the database is behind an SSH tunnel and
nothing works without it.

**Read in this order.**

| # | Document | What it decides | Read when |
|---|---|---|---|
| 1 | [docs/PRD.md](docs/PRD.md) | Product scope, users, what we will and will not claim | Always, first |
| 2 | [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Stack, services, repo layout, runtime topology | Before any code |
| 3 | [docs/METHODOLOGY.md](docs/METHODOLOGY.md) | **The statistics.** Similarity, probability, sample size, backtest | Before Phase 3–5 |
| 4 | [docs/DATA_INTEGRITY.md](docs/DATA_INTEGRITY.md) | **The data contract.** Adjustment math, validation, reconciliation | Before Phase 1–2 |
| 5 | [docs/DATA_MODEL.md](docs/DATA_MODEL.md) | PostgreSQL schema + DDL | Before Phase 1 |
| 6 | [docs/API.md](docs/API.md) | HTTP contracts between backend and frontend | Before Phase 6 |
| 7 | [docs/DESIGN_SYSTEM.md](docs/DESIGN_SYSTEM.md) | **Anti-slop visual law.** Tokens, components, hard bans | Before any UI |
| 8 | [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) | VPS + Cloudflare + TLS runbook for sahamz.space | Phase 8 |
| 9 | [docs/AI_DEVELOPMENT.md](docs/AI_DEVELOPMENT.md) | Which model runs which task, and why | Always |
| 10 | [docs/DECISIONS.md](docs/DECISIONS.md) | Architecture decision log with rationale | When changing a decision |

**Tracking:** [TASKS.md](TASKS.md) is the single board. Every task has an ID, a model
assignment, dependencies, and acceptance criteria. **Update it as you go — it is the
only place task status lives.**

**Active work:** [plans/current-plan.md](plans/current-plan.md) holds the detail for the
milestone in flight. Finished milestones are archived unmodified in
[plans/completed/](plans/completed/).

Original inputs are archived unmodified in [docs/source/](docs/source/). They are historical
context, not requirements — where they conflict with `docs/PRD.md`, **`docs/PRD.md` wins.**

---

## The decisions that are already locked

These came from research and from the environment, not from preference. Changing one
means editing [docs/DECISIONS.md](docs/DECISIONS.md) first.

| Decision | Choice | Why |
|---|---|---|
| Market (MVP) | **US only** | Free data of verified quality exists. IDX does not have that. |
| Market (Phase 2) | **Indonesia (IDX)**, schema-ready today | Costs $19.99/mo when you want it; no rewrite |
| Data provider | **Tiingo free tier** | CRSP-standard adjustments, 30+ yr history, raw *and* adjusted OHLC, $0 |
| Cross-check | **Yahoo Finance**, read-only reconciliation | Independent second opinion; never the primary |
| Charts | **TradingView Lightweight Charts** (Apache-2.0 from v4) | TradingView's real engine, legally, free, fed by our own data |
| Liveness | **EOD analytics + delayed quote**, labelled | Daily bars are what the statistics are valid on |
| Frontend | **Vite + React + TS**, static build | VPS has 2.4 GB free RAM; SSR buys nothing here |
| Backend | **Fastify + TS**, single process | One service, no microservices |
| Database | **PostgreSQL 16**, tuned small | Relational queries + reproducibility |
| Cache | **Postgres + in-process LRU. No Redis.** | Saves a service and ~50 MB for no measurable loss |
| Design | **Quiet Terminal** | Chosen; specified as enforceable rules in DESIGN_SYSTEM.md |
| The claim | **Base rates, not conditional analogues** | Phase 5 measured the conditioning and it does not work ([ADR-018](docs/DECISIONS.md)) |
| Headline number | **No direction score** | Its input was the refuted conditional `p_up`; rebuilding it on the base rate needs invented cut-points ([ADR-019](docs/DECISIONS.md)) |

---

## The three rules that override everything

1. **Never fabricate a number.** No placeholder probabilities, no invented sample
   sizes, no demo data that looks real. If it cannot be computed, the UI says so.
2. **Never publish a probability without its horizon and its effective sample size.**
   `64%` is not a claim. `78% to touch +5% within 30 trading days, 213 independent
   windows, 95% CI 72,3–83,3%` is a claim. Since [ADR-018](docs/DECISIONS.md) this rule
   is not a guardrail on the product — it **is** the product.
3. **Never let a backtest see the future.** Every historical prediction uses only bars
   that existed on its own prediction date. This is tested, not assumed.

---

## Getting started

Read [HANDOFF.md](HANDOFF.md) first — it carries the things that are not obvious, the
tunnel included.

```bash
npm install
npm run check:all                                    # typecheck, lint, 3 guards, 1238 tests
ssh -f -N -L 5433:127.0.0.1:5433 vps5                # nothing below works without this
npm run analogues -- --ticker=NVDA --date=2026-09-04 # analogues + outcome frequency
npm run levels                                       # historical levels, all OK tickers
npm run backtest -- --dry-run                        # walk-forward, ~6 min, writes nothing
npm run backtest -- --rehearse                       # real inserts, all rolled back, ~15 min
npm run evaluate -- --dry-run                        # score stored predictions, writes nothing
npm run metrics -- --dry-run                         # calibration curve, Brier, ECE
```

`npm run api` starts Fastify on `API_PORT` (8080). It serves `/api/health` (`API-001`)
the envelope, the error shape and the LRU (`API-002`), `/api/stocks` — the whole dashboard
in one request (`API-003`) — and `/api/stocks/:ticker/analysis`, the detail page with the
base rate as the answer and the conditional engine as a disclosed negative (`API-004`). `npm run dev` starts the Vite dev server, which proxies `/api` to the Fastify process and
serves the app shell (`UI-002`) and the watchlist table against the live API (`UI-003`);
the remaining pages land with `UI-004` onward, and `/components` shows the three reference
components (`UI-001`).

From an empty database instead:

```bash
cp .env.example .env      # TIINGO_API_TOKEN is already provisioned in .env (gitignored)
docker compose --env-file .env -f docker/compose.prod.yml up -d db
npm run db:migrate && npm run seed:stocks
npm run ingest -- --full  # first backfill; Tiingo free tier is 50 requests/hour
npm run compute           # indicators, forward outcomes, features
```

Not financial advice. This product describes what has happened before. It does not
know what will happen next, and it is built to keep saying so.
