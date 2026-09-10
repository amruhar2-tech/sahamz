# Architecture

Decided against the real target machine, not against a generic ideal.

**Target VPS (`vps5`, 43.156.80.41), measured Sep 2026:**
Ubuntu 24.04 · **2 vCPU** · 3.6 GB RAM (**~2.4 GB free**) · 41 GB disk free ·
Docker 29.6.2 + Compose v5.3.1 · nginx 1.24 active · **no TLS anywhere yet** ·
port 80 and 22 open, **443 closed in ufw** · one unrelated container (`9router`,
`127.0.0.1:20128`) and one unrelated site (`amruhar.space`) that must keep working.

Every choice below traces to those numbers.

---

## 1. Stack

| Layer | Choice | Reason |
|---|---|---|
| Frontend | **Vite + React 18 + TypeScript**, static build | Zero server RAM. SSR buys nothing for a data dashboard. |
| Charts | **TradingView Lightweight Charts** (MIT) | ~45 KB, TradingView's real renderer, our data |
| Styling | **Tailwind**, tokens only — no arbitrary values | Design tokens enforceable by lint (`DESIGN_SYSTEM.md`) |
| Components | Hand-built primitives. **shadcn/ui only for Dialog, Popover, Tooltip** | Those three are accessibility-hard. The rest of shadcn's look is exactly the slop we are avoiding. |
| Backend | **Fastify + TypeScript**, one process | Fast, schema-first, ~180 MB resident |
| Database | **PostgreSQL 16**, tuned small | Relational queries, reproducibility, no separate analytics store |
| Cache | **Postgres + in-process LRU. No Redis.** | Saves a service and ~50 MB. The hot set is a few hundred KB. |
| Jobs | **CLI commands in the API image**, run by systemd timer | No idle worker process burning RAM |
| Migrations | Plain numbered SQL + a tiny runner | Reviewable, no ORM magic over a schema this deliberate |
| Tests | **Vitest** everywhere | One runner, node + jsdom |
| Proxy | **Existing host nginx**, new server block | Reuses what runs; does not disturb `amruhar.space` |

**Not used, deliberately:** Next.js (RAM), Redis (unnecessary), an ORM (the queries are
analytical, not CRUD), pgvector (75k rows brute-forces in <100 ms), a message queue,
Kubernetes, a separate Python service (§5).

---

## 2. Repository layout

npm workspaces monorepo. One `tsconfig` base, strict everywhere.

```
sahamz/
├─ docs/  plans/  TASKS.md  README.md
├─ packages/
│  ├─ core/        ← pure functions. NO IO, NO db, NO fetch, NO Date.now()
│  │  ├─ indicators/     sma, ema, rsi, macd, atr, bollinger, hv, obv, rvol
│  │  ├─ features/       vector construction, point-in-time percentile ranking
│  │  ├─ similarity/     distance, selection, episode clustering
│  │  ├─ probability/    outcome frequency, Wilson interval, direction score †
│  │  ├─ levels/         swing detection, clustering
│  │  └─ stats/          brier, ECE, calibration bins, base rate
│  ├─ db/          ← migrations/*.sql, typed query functions
│  ├─ providers/   ← MarketDataProvider: tiingo | yahoo | mock
│  ├─ api/         ← Fastify routes, schemas, health
│  ├─ jobs/        ← CLI: ingest · indicators · outcomes · backtest · reconcile
│  └─ web/         ← Vite React app
├─ docker/         ← Dockerfile.api, compose files, postgres tuning
└─ .github/workflows/
```

### `core` is pure, and this is load-bearing

`packages/core` may not import `pg`, `node:fs`, `fetch`, or read the clock. Every
function is `(data, params) => result`. Enforced by an ESLint `no-restricted-imports`
rule and a CI check (`FOUND-005`).

Three things fall out of this, all of which the methodology depends on:
1. **The math is unit-testable** against committed reference vectors with no fixtures,
   no database, no network.
2. **Reproducibility is structural.** A function that cannot read the clock or the
   network cannot accidentally depend on today's date — which is precisely how
   look-ahead leaks get in.
3. **The backtest and the live path run identical code.** Not "equivalent" code. The
   same function, differing only in the bars handed to it.

---

## 3. Runtime topology

```
                    Internet
                       │  HTTPS
                       ▼
              Cloudflare (proxied)          ← TLS, WAF, cache. sahamz.space
                       │  HTTPS, Origin Cert
                       ▼
              host nginx :443              ← also serves amruhar.space, untouched
                  ├── /            → /var/www/sahamz/dist   (static SPA)
                  └── /api/*       → 127.0.0.1:8080
                                          │
                       ┌──────────────────┴───────────────┐
                       ▼                                  ▼
              api container :8080  ────────────►  postgres container
              (Fastify, ~180 MB)                  (:5433 host-bound,
                       ▲                           127.0.0.1 only, ~320 MB)
                       │
              jobs (one-shot, systemd timer)
                       │
                       ▼
              Tiingo (primary) · Yahoo (reconciliation only)
```

**Postgres is bound to `127.0.0.1:5433`** — not 5432, which the dormant `hermes-stack`
compose file claims. Avoiding that collision costs nothing now and prevents a confusing
outage if that stack is ever brought back up.

**Resource budget**

| | Steady | Peak |
|---|---|---|
| postgres | 320 MB | 400 MB |
| api | 180 MB | 250 MB |
| jobs | 0 | ~400 MB (backtest, nightly) |
| nginx | +5 MB | +5 MB |
| **Total** | **~505 MB** | **~1.05 GB** |
| Available | 2.4 GB | 2.4 GB |

Comfortable, including during the backtest. Postgres tuning
(`shared_buffers=192MB`, `work_mem=8MB`, `max_connections=20`,
`effective_cache_size=768MB`) is committed in `docker/postgres.conf`, not left default —
default Postgres assumes a machine much larger than this one.

**Scheduling** (systemd timers, US market closes 16:00 ET):

| Job | When | Cost |
|---|---|---|
| `ingest --daily` | 22:30 ET / 09:30 WIB | 12 requests |
| `indicators`, `outcomes`, `predict` | after ingest | seconds |
| `reconcile` | Sunday 03:00 | ~12 requests |
| `backtest` | Sunday 04:00 | minutes, ~400 MB |

---

## 4. Request flow

Everything the stock page needs arrives in **one** response.

```
GET /api/stocks/NVDA/analysis?horizon=30&target=0.05
  → in-process LRU (5 min TTL, keyed incl. dataset_version)   hit → return
  → miss:
      load latest bar + features        (indexed, ~1 ms)
      load candidate feature vectors    (~6k rows, ~15 ms)
      distance + select top-k           (core, pure, ~10 ms)
      cluster into episodes             (core, pure, <1 ms)
      join precomputed outcomes         (indexed, ~5 ms)
      Wilson CI + direction score †     (core, pure, <1 ms)
      base rate (point-in-time, from    (core, pure, <1 ms)
        the same pool — ADR-020)
  → ~35 ms cold, <1 ms warm
```

Forward outcomes are **precomputed** into a table at ingest time, per
`(stock, date, horizon)`. Computing them per request would mean scanning forward
windows for every candidate on every page load. Precomputing turns the expensive part
of the query into a join.

Cache keys include `dataset_version` and `model_version`, so a new ingest or a model
bump invalidates everything relevant without an explicit purge.

Implemented in `API-002`: `cacheKey()` is the only thing that produces a `CacheKey`, and
it cannot be called without the versions — a hand-written key does not typecheck. The
versions come from the same `meta` the response carries, so what was cached and what the
client is told it received cannot disagree. `ETag` is derived from the key rather than
assembled separately, for the same reason.

The base rate no longer reads the materialised view. `ADR-020` made the point-in-time
base rate the published claim, and it is computed from the candidate pool the search
already loaded — one array, not a second query.

---

## 5. Statistics stay in TypeScript

PRD2 §33 allowed Python if complexity demanded it. It does not. The whole method is
arithmetic over arrays: distances, frequencies, a Wilson interval, a Brier score. Adding
Python would mean a second runtime, a second dependency tree, a serialisation boundary,
and ~300 MB on a 3.6 GB box — to compute a square root.

Revisit only if real ML lands (`PRD.md §9`), and even then as a batch job writing to the
same tables, never as a service in the request path.

---

## 6. Configuration

All config from environment. `.env.example` committed with placeholders; `.env` never.

```
DATABASE_URL=postgresql://sahamz:CHANGEME@localhost:5433/sahamz
TIINGO_API_TOKEN=                      # free at tiingo.com
MARKET_DATA_PROVIDER=tiingo            # tiingo | mock
RECONCILIATION_PROVIDER=yahoo          # yahoo | none
API_PORT=8080
NODE_ENV=production
LOG_LEVEL=info
PUBLIC_BASE_URL=https://sahamz.space
```

Secrets live only in `/opt/sahamz/.env` on the server (mode `600`) and in GitHub
Actions secrets. Never in the image, never in the repo, never in the frontend bundle —
CI greps the built bundle for the token pattern and fails if it appears (`FOUND-007`).

`MARKET_DATA_PROVIDER=mock` runs the whole system from committed fixtures, with no
network and no API key. That is what CI uses.

---

## 7. Observability

`GET /api/health` — `{status, version, uptime, checks:{database, dataFreshness, provider}}`.
Returns 503 if the database is unreachable or the newest bar is older than two expected
trading closes. No secrets, no connection strings.

Structured JSON logs (pino) with a request id. Every ingestion and backtest run gets a
database row with timing, counts, and errors — `/data` reads from those rows, so
operational truth and displayed truth are the same records.

---

## 8. Security

TLS terminated at Cloudflare *and* at origin (Full Strict — `DEPLOYMENT.md §4`).
Postgres bound to loopback, never exposed. HSTS, CSP, `X-Content-Type-Options`,
`Referrer-Policy` set at nginx **and by the API itself** — a header that lives only in a
config file one layer up is absent exactly when that layer is (a misrouted port, a
`DEPLOY-003` mistake, `npm run api` in development). HSTS is the exception and stays at
the TLS terminator, because it is a statement about TLS this origin does not serve.

Rate limit 60 req/min per IP on `/api/*`, in process — one process, so no Redis
(`ADR-005`). A sliding window: a fixed one resets on the minute and would allow 60
requests at 0:59 and 60 more at 1:01. `/api/health` is exempt, because throttling the
endpoint whose job is reporting an incident makes an incident look like a different one.

🔴 **The limit is keyed on the RIGHTMOST forwarded address, and this is the part that is
wrong by default.** `DEPLOYMENT.md §4` has nginx forward
`proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for`, which **appends** the peer
to whatever the client already sent. Fastify's `trustProxy: true` reads the **leftmost**
entry — the one the client wrote — so a fresh forged value per request buys unlimited
quota. The API trusts **private ranges only** (`['loopback', 'linklocal', 'uniquelocal']`),
so `request.ip` is the entry nginx appended from `$remote_addr`, which
`real_ip_header CF-Connecting-IP` has already rewritten to the true visitor. A client
cannot append to the right of its own header, and on a directly-reachable origin nothing
is trusted at all and the socket address is used. Proved by planting `trustProxy: true`
and watching the suite go red (`API-007`).

All input validated by Fastify JSON Schema at the boundary — ticker params matched against
`^[A-Z]{1,6}$` and resolved against the database, never interpolated. No user accounts
in MVP, so no session or password surface exists at all.

---

† **`directionScore` is computed and stored but no longer published** (`ADR-019`, `PROD-001`). It was built on the conditional `p_up` that `ADR-018` retired. The code stays — `evidence.ts` is also what withholds it, and `predictions.direction_score` has to remain readable — but nothing in the API or the UI may serve it. `PRD.md §4.1`, `METHODOLOGY.md §6`.
