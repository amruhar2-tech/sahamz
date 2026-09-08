# Decision Log

Each entry: what was decided, why, what was rejected, and what would change the answer.
Reopening a decision means adding an entry that supersedes it — not editing history.

---

### ADR-001 · Tiingo free tier as the primary data source
**Accepted** · 2026-09-08

Verified: Tiingo returns raw OHLCV **and** adjusted OHLCV **and** per-row `divCash` and
`splitFactor`, using the **CRSP** standard — the academic reference for adjusted prices.
30+ years of history. Free tier: 50 req/hr, 1,000 req/day, 500 symbols/month.

The deciding property is not the free tier — it is that returning both raw and adjusted
prices *alongside the corporate actions that produced them* makes the provider
**auditable**. We can rebuild the adjustment and check their arithmetic against their own
inputs. A provider returning only `adjClose` cannot be checked by anyone.

Usage at 12 tickers is ~4% of the daily limit.

**Rejected:** Alpha Vantage (25 req/day; adjusted endpoint now premium) · Polygon free
(2 years — too short for analogue search) · Twelve Data (thinner US free tier; IDX needs
Pro+) · **Stooq (verified dead — now behind a JS proof-of-work challenge)** · Yahoo as
primary (undocumented, breaks without notice, personal-use ToS).

**Revisit if:** the universe passes ~40 tickers, or Tiingo changes its free tier.
**Constraint:** free tier is personal use only. This deployment must stay a personal
dashboard — not marketed, monetised, or offered to others.

---

### ADR-002 · US-only MVP; Indonesia designed in, built later
**Accepted** · 2026-09-08

Both markets were wanted. No free IDX source meets this product's data bar, and EODHD —
the good option, confirmed to cover `JK`/`XIDX` with ~962 tickers, splits, dividends,
history from 2000 — is $19.99/mo, which was over budget for now.

Rather than build US-only and retrofit, the schema carries `exchange`, `currency`,
`timezone`, `lot_size`, and a **derived** trading calendar (`DATA_INTEGRITY.md §4.4`)
from day one. The calendar derives itself from observed data, so IDX needs no Indonesian
holiday table written.

Adding Indonesia later: subscribe to EODHD, write an `EodhdProvider` against the existing
interface, set an env var, insert ~10 stock rows, run ingestion. No schema migration, no
refactor of the analytics.

**Rejected:** IDX now via Yahoo (fails the "super valid" requirement, which was the
explicit priority) · waiting to build until both markets are affordable.

---

### ADR-003 · TradingView is a renderer, never a data source
**Accepted** · 2026-09-08

Researched because it was a reasonable assumption worth checking. **TradingView sells no
data API to developers at any price.** A paid subscription buys the website and app, not
an API key. What they publish is Lightweight Charts (MIT), the Charting Library (free
after approval), the Datafeed *specification*, and embeddable widgets — all of which
require you to supply the data.

So: Lightweight Charts renders our Tiingo data. The chart looks like TradingView because
it is TradingView's renderer. No TradingView data is touched.

**Rejected:** third-party "TradingView API" resellers — scrapers of private endpoints,
in breach of TradingView's terms, and banned by both source PRDs.

---

### ADR-004 · Vite SPA, not Next.js
**Accepted** · 2026-09-08

Decided by measurement, not preference. The target VPS has ~2.4 GB RAM free across
2 vCPUs and already runs two unrelated workloads. A Next.js server costs 200–400 MB
resident to provide SSR that this product does not need — no SEO requirement, no
first-paint HTML requirement, an interactive data dashboard behind a chart library.

A static Vite build served by the nginx already running costs zero additional RAM.

**Revisit if:** public SEO becomes a goal, or the host is upgraded past ~8 GB.

---

### ADR-005 · No Redis, no Python, no microservices
**Accepted** · 2026-09-08

Redis: the hot set is a few hundred KB. An in-process LRU plus Postgres serves it. Saves
a service and ~50 MB. Python: the entire method is arithmetic over arrays — distances,
frequencies, a Wilson interval, a Brier score. A second runtime would add ~300 MB and a
serialisation boundary to compute a square root.

**Revisit if:** real ML lands (`PRD.md §9`) — and even then as a batch job writing to the
same tables, never a service in the request path.

---

### ADR-006 · Three price series, used for three different jobs
**Accepted** · 2026-09-08

`raw` for display · `split_adj` for indicators, features, and price-path outcomes ·
`total_adj` (split + dividend) for return statistics.

The usual approach — one adjusted series for everything — produces two errors that
partly cancel and are therefore hard to notice. Dividend adjustment creates gaps that
never appeared on any chart, so "did price touch +5%" computed on a dividend-adjusted
series counts moves nobody saw. Conversely, split-only series understate true return.

Both errors are small for mega-cap tech. Both are avoidable, and the requirement was
that computed movement not differ from what actually happened.

**Cost:** more storage and a derivation step. **Benefit:** the assertions in
`DATA_INTEGRITY.md §4.3` become possible, which is what makes the claim checkable.

---

### ADR-007 · Effective sample size via episode clustering
**Accepted** · 2026-09-08 · **The most important decision here.**

Overlapping forward windows are not independent observations. 30-day windows starting on
consecutive days share 29 of 30 days. Reporting `n = 187` from such a set and computing
a confidence interval on it yields an interval roughly **√H times too narrow** — a claim
far more confident than the evidence supports.

Analogue dates are clustered into episodes (gap > H bars starts a new one). `p̂` is the
mean over episodes; every confidence interval uses `n_eff` = episode count. Both numbers
are displayed: *"187 hari serupa · 41 episode"*.

**Rejected:** Newey-West style adjustment (correct, but not explainable to the intended
user) · ignoring the problem (universal in retail tools, and the reason their confidence
numbers are not trustworthy).

**Consequence, accepted deliberately:** the product's confidence intervals are visibly
wider than competitors'. They are also honest. Expect real `n` in the 40–250 range —
**not** the illustrative `1,284` in `docs/source/PRD2.md`.

---

### ADR-008 · Direction Score has no invented weights
**Accepted** · 2026-09-08

PRD2 §16 forbade arbitrary weights. Rather than invent some and label them provisional,
the score is a transformation of one measured quantity:
`50 + (p_up − 0.5) × 100 × n_eff/(n_eff + 20)`.

Shrinkage toward neutral is automatic: a 90% rate on 3 episodes scores 55, not 90. Small
samples cannot shout. Reproducible, reversible, and there is no weight to argue about.

Feature weights are equal in `features-v1` for the same reason. Non-equal weights ship
only if `BACK-007` shows they improve **out-of-sample** calibration.

---

### ADR-009 · Deterministic templates instead of an LLM
**Accepted** · 2026-09-08

PRD1 wanted LLM-phrased explanations; PRD2 deferred them. MVP fills deterministic
sentence templates from computed values — no LLM in the request path.

Not a compromise: reproducible, instant, free, and structurally incapable of
hallucinating a number. In a product whose entire claim is "every number is traceable",
a generative layer between the computation and the reader is a liability.

**Revisit:** post-MVP, only as a rephrasing of an already-rendered deterministic
sentence — never as a source of fact.

---

### ADR-010 · Cloudflare Origin Certificate instead of Let's Encrypt
**Accepted** · 2026-09-08

The domain is proxied through Cloudflare, so an Origin CA certificate is simpler: 15-year
validity, no renewal timer to silently expire, no HTTP-01 challenge to route around the
proxy. Combined with **Full (strict)**, the visitor→CF and CF→origin hops are both
encrypted.

**Rejected:** Let's Encrypt (renewal machinery for no gain while proxied) · Cloudflare
Flexible (leaves CF→origin in plaintext — acceptable as a temporary state during setup,
not as an end state).

**Revisit if:** the Cloudflare proxy is ever turned off — an Origin cert is not publicly
trusted, so a direct-to-origin setup must switch to Let's Encrypt.

---

### ADR-011 · Verdict labels describe evidence; they never instruct
**Accepted** · 2026-09-08

PRD1 wanted `BUY` / `ACCUMULATE` / `SELL`. PRD2 banned them. PRD1's underlying insight is
right — a beginner needs one unmistakable headline — but an imperative verb is a claim
the evidence cannot support.

Resolution: keep the prominence, drop the imperative. *"Cenderung naik"* describes what
the data did. *"BUY"* tells someone what to do with their money.

PRD1's entry/exit/stop-loss section becomes **"Level historis"** — the same price levels,
with touch counts and dates, framed as observations. The information survives; the
instruction does not.

---

### ADR-012 · Edge vs base rate is a shipped, prominent feature
**Accepted** · 2026-09-08

Every probability is displayed alongside the **unconditional** frequency of the same
outcome — what you would say knowing nothing about today's conditions — and the
difference between them.

If that difference is ~0, the similarity engine adds nothing and the product's central
claim is empty. Most tools in this category never compute this number, which is why they
can always look useful.

**This number is allowed to be bad. It is not allowed to be hidden.** It has a database
column (`backtest_metrics.mean_edge`), an API field, a UI slot, and a task (`PERF-003`),
specifically so that dropping it requires deliberately deleting all four.
