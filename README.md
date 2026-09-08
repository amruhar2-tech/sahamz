# Sahamz

**Historical-evidence stock dashboard.** Answers one question honestly:

> "Ketika pasar pernah terlihat seperti ini, biasanya apa yang terjadi setelahnya?"

Production: **https://sahamz.space** · Status: **planning complete, implementation not started**

---

## What this repository currently contains

Planning documents only. No application code yet. The documents below are the
contract that implementation must follow.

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
milestone in flight.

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
| Charts | **TradingView Lightweight Charts** (MIT) | TradingView's real engine, legally, free, fed by our own data |
| Liveness | **EOD analytics + delayed quote**, labelled | Daily bars are what the statistics are valid on |
| Frontend | **Vite + React + TS**, static build | VPS has 2.4 GB free RAM; SSR buys nothing here |
| Backend | **Fastify + TS**, single process | One service, no microservices |
| Database | **PostgreSQL 16**, tuned small | Relational queries + reproducibility |
| Cache | **Postgres + in-process LRU. No Redis.** | Saves a service and ~50 MB for no measurable loss |
| Design | **Quiet Terminal** | Chosen; specified as enforceable rules in DESIGN_SYSTEM.md |

---

## The three rules that override everything

1. **Never fabricate a number.** No placeholder probabilities, no invented sample
   sizes, no demo data that looks real. If it cannot be computed, the UI says so.
2. **Never publish a probability without its horizon and its effective sample size.**
   `64%` is not a claim. `64% to touch +5% within 30 trading days, 47 independent
   episodes, 95% CI 48,7–76,9%` is a claim.
3. **Never let a backtest see the future.** Every historical prediction uses only bars
   that existed on its own prediction date. This is tested, not assumed.

---

## Getting started (once implementation begins)

```bash
cp .env.example .env      # TIINGO_API_TOKEN is already provisioned in .env (gitignored)
docker compose up -d db
npm install
npm run db:migrate
npm run ingest -- --full  # first backfill, ~15 requests
npm run dev
```

Not financial advice. This product describes what has happened before. It does not
know what will happen next, and it is built to keep saying so.
