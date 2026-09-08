# Sahamz — Product Requirements

**Version** 1.0 · **Status** Approved, canonical · **Supersedes** `docs/source/PRD1.md`, `docs/source/PRD2.md`

This document is the single source of truth for *what* the product is.
`ARCHITECTURE.md` covers *how*. `METHODOLOGY.md` covers *the math*. Do not duplicate
those here.

---

## 1. The promise

Sahamz answers exactly one question, and refuses to pretend it answers any other:

> **"Ketika kondisi saham pernah terlihat seperti sekarang, biasanya apa yang terjadi setelahnya?"**

It is a *historical evidence* tool, not a prediction tool. The distinction is the entire
product. Every screen, every number, every sentence must survive the question
**"where did this come from?"** with a concrete answer.

### What Sahamz says
- "Dari 187 kondisi historis yang mirip — mengelompok jadi 41 episode berbeda — harga menyentuh +5% dalam 30 hari bursa pada 64% kasus."
- "Rentang kepercayaan 95%: 48,7%–76,9%. Bukti sedang."
- "Tanpa melihat kondisi apa pun, angka dasarnya 57%. Jadi kondisi saat ini menambah sekitar +7 poin."

### What Sahamz never says
- "AI memprediksi naik." · "BUY." · "Peluang 82%!" · "Saham ini akan naik."
- Any probability without a horizon. Any probability without a sample size.
- Any confident-sounding number derived from fewer than 10 independent episodes.

---

## 2. Scope

### MVP — US equities only

| | |
|---|---|
| **Universe** | 12 tickers (below) |
| **Data** | Daily OHLCV, split & dividend adjusted, full available history (Tiingo, 30+ yr) |
| **Analysis** | EOD. Recomputed once per trading day after US close. |
| **Live price** | Delayed quote, explicitly labelled `● DELAYED`. Never presented as real-time. |
| **Language** | Indonesian UI. English code, identifiers, docs, commit messages. |

**Universe (MVP):** `NVDA` `GOOGL` `AAPL` `MSFT` `AMZN` `META` `TSLA` `AMD` `AVGO` `INTC` `PLTR` `WDC`

Adding a ticker must be a database row plus one ingestion run — **never a code change.**
This is an acceptance criterion, tested in `DATA-006`.

### Phase 2 — Indonesia (IDX), designed for today, built later

The schema, the trading-calendar abstraction, and the provider interface are
multi-market **from day one**. Turning IDX on later is: buy EODHD All-World
($19.99/mo), add an env var, insert ~10 stock rows, run ingestion. No refactor.

Why not now: no free IDX source meets this product's data bar. See
[DECISIONS.md ADR-002](DECISIONS.md).

### Explicitly out of MVP scope
Intraday bars · options · implied volatility · news · sentiment · fundamentals ·
earnings analysis · portfolio tracking · alerts · broker integration · **LLM-generated
explanations** (see §7) · machine learning (see §9) · user accounts · watchlist editing in UI.

---

## 3. Users

**Primary — the beginner.** Wants to know if a stock looks interesting and what usually
happened in situations like this. Does not know what RSI is and should never need to.
Must reach a correct understanding of the headline in **under 5 seconds**.

**Secondary — the technical user.** Wants to audit the calculation: which analogues,
which features, what threshold, what the calibration looks like. Must be able to reach
raw numbers within **two clicks**, and must find nothing hidden from them.

The design rule that follows: **progressive disclosure, never dumbing down.** The
beginner's view is a *summary of the same numbers*, not a simplified different number.

---

## 4. Conflict resolutions (PRD1 vs PRD2)

The two source documents disagree in five places. These resolutions are final; reopen
them only via `DECISIONS.md`.

### 4.1 Verdict labels — **PRD2 wins on language, PRD1 wins on prominence**

PRD1 wanted `STRONG BUY / BUY / ACCUMULATE / WAIT / REDUCE / SELL`. PRD2 banned
`BUY NOW` outright. PRD1's real insight is correct — a beginner needs *one*
unmistakable headline. But an imperative verb is a claim the evidence cannot support.

**Resolution.** One large headline, phrased as a *description of evidence*, never an
instruction. No imperative verbs anywhere in the product.

| Direction Score | Headline (id) | |
|---|---|---|
| 65–100 | **Cenderung naik** | |
| 55–64 | **Sedikit cenderung naik** | |
| 45–54 | **Tidak ada kecenderungan jelas** | |
| 36–44 | **Sedikit cenderung turun** | |
| 0–35 | **Cenderung turun** | |
| *any, n_eff < 10* | **Bukti tidak cukup** | overrides all of the above |

The score's definition is in `METHODOLOGY.md §6`. It is not a weighted opinion — it is
a transformation of the measured outcome frequency, shrunk toward neutral by evidence
strength. There are no hand-picked weights anywhere in this product.

### 4.2 Entry / exit / stop-loss — **information kept, instruction dropped**

PRD1 §11–12 specified an entry zone, a preferred entry price, a target, an invalidation
level, and a risk/reward ratio. That is trade advice. Sahamz does not give trade advice.

**Resolution.** Ship a section named **"Level historis"** containing only observations:
price levels where this stock has historically reversed (computed by swing-point
clustering, `METHODOLOGY.md §8`), how many times each level held, and how far the
analogue episodes actually travelled up and down. No "preferred entry". No R:R ratio.
No stop-loss. The user draws their own conclusion from real numbers.

### 4.3 AI explanations — **deterministic templates in MVP, no LLM**

PRD1 §21 wanted an LLM to phrase results in plain language. PRD2 §59 deferred it.

**Resolution.** MVP generates explanation sentences from **deterministic templates**
filled with computed values. No LLM call in the request path.

This is not a compromise — it is better: reproducible, instant, free, and structurally
incapable of hallucinating a number. An LLM layer may be added post-MVP **only** as a
rephrasing of an already-rendered deterministic sentence, never as a source of fact.

### 4.4 Fundamentals and news — **deferred**

PRD1 §18–19 wanted both. Tiingo's free tier does not provide fundamentals of adequate
depth, and news requires a separate paid feed and an editorial stance on source
trustworthiness. Both are Phase 2.

### 4.5 Framework — **Vite SPA, not Next.js**

PRD1 suggested Next.js; PRD2 suggested Vite. The deciding factor is the environment,
not preference: the target VPS has ~2.4 GB RAM free and 2 vCPUs. A Next.js server
costs 200–400 MB resident to deliver SSR benefits this product does not need — it is
an authenticated-feel data dashboard, not a page that needs SEO or first-paint HTML.
A static Vite build served by the nginx already running costs zero additional RAM.

---

## 5. Information architecture

### 5.1 Dashboard (`/`)

```
Market state · last ingest · data freshness
Watchlist table — 12 rows, sortable, keyboard navigable
  ticker · name · price · Δ% · direction score · headline · P(target) · n_eff · evidence badge
Data status strip — last successful ingest per source, reconciliation failures, stale warnings
```

No hero section. No welcome copy. No onboarding modal. The table *is* the page, and it
is the fastest way to see all twelve at once.

### 5.2 Stock detail (`/stocks/:ticker`) — the primary screen

Order is fixed. It descends from *answer* to *evidence* to *audit*.

```
1  Identity + price + delayed-quote badge + sparkline
2  ANSWER          headline · direction score · P(target|horizon) · CI · evidence badge
3  DISTRIBUTION    what happened after similar conditions — 3 outcome buckets
4  HONESTY ROW     edge vs base rate · calibration of past predictions · sample quality
5  WHY             feature table: value, historical percentile, how it shaped the match
6  CHART           candles + volume + SMA20/50/200, with analogue dates marked
7  EPISODES        similar historical episodes, each with its own outcome, clickable
8  LEVELS          historical support/resistance observations (see §4.2)
9  ▸ TECHNICAL     collapsed: raw indicators, model version, similarity params, raw JSON
```

Sections 1–3 must fit above the fold at 1440×900. This is a measured acceptance
criterion (`UI-004`), not an aspiration.

### 5.3 Other routes

| Route | Purpose |
|---|---|
| `/methodology` | The full public explanation of §METHODOLOGY in plain Indonesian |
| `/performance` | Backtest results, calibration curve, benchmark comparison — **including when we lose** |
| `/data` | Per-ticker ingestion status, coverage, gaps, reconciliation log |

`/performance` must display poor results as prominently as good ones. Hiding a bad
calibration curve is a product bug, and is listed as one in `TASKS.md`.

---

## 6. Mandatory display rules

These are enforced in code by a shared component, not by author discipline.

1. **Every probability renders through `<Probability>`**, which requires `value`,
   `target`, `horizonDays`, `sampleSize`, `effectiveSampleSize`, `ci`. Missing any
   prop is a TypeScript error. There is no way to render a bare percentage.
2. **Every price change renders through `<Delta>`**, which always emits a sign and a
   direction glyph alongside the colour. Colour is never the only carrier of meaning.
3. **Evidence badge is always present** next to any probability:
   `n_eff ≥ 30` → *Bukti kuat* · `10–29` → *Bukti terbatas* · `< 10` → *Bukti tidak cukup*,
   and at `< 10` the probability itself is **not rendered at all** — the number is
   suppressed, not greyed out.
4. **Stale data is loud.** If the newest bar is older than the last expected trading
   close, a persistent banner states the age. Analysis still renders, dated.
5. **Failure never fabricates.** A failed computation renders `Data tidak tersedia`
   plus the reason. Never `0`, never `—`, never a spinner that never resolves.

---

## 7. Language

UI is Indonesian. Numbers are Indonesian-formatted (`1.284` thousands, `64,2%` decimal).
Dates are `8 Sep 2026`. Code, identifiers, comments, commits, and these documents are English.

**Banned strings** — CI greps for these in `src/**` and fails the build:
`AI-powered` · `powered by AI` · `magic` · `guaranteed` · `pasti` · `dijamin` ·
`BUY` · `SELL` · `beli sekarang` · `jual sekarang` · `cuan` · `rekomendasi`

**Required tone.** State the measurement, then its limit, in that order.
Good: *"64% dari 41 episode serupa. Rentang 48,7–76,9% — sampelnya belum besar."*
Bad: *"Peluang bagus 64%!"*

---

## 8. Acceptance criteria for MVP

The MVP is done when **all** of these hold. Not "mostly".

**Data** — 12 tickers, full history ingested · every bar passes OHLC validation ·
re-running ingestion changes nothing (idempotent) · Yahoo reconciliation run with
divergences either zero or individually explained in the log.

**Analytics** — every indicator matches its committed reference vector to 1e-6 ·
similarity engine returns analogues with zero future leakage (proven by test, not
inspection) · every probability carries horizon, n, n_eff, and CI.

**Backtest** — walk-forward runs end to end · look-ahead test suite passes ·
calibration curve computed · **edge vs base rate computed and displayed even if it is
negative** · benchmarks (base rate, always-up, random) computed.

**UX** — a person who does not know what RSI is correctly describes the headline in
under 5 seconds · a technical user reaches the raw analogue list in two clicks ·
keyboard navigable · axe-core reports zero violations · no probability appears anywhere
without horizon and n_eff.

**Production** — `https://sahamz.space` serves over valid TLS · `/api/health` green ·
containers survive `reboot` · a fresh `git clone` + documented steps reproduces the
environment.

---

## 9. Machine learning

Not in MVP, and gated behind a rule: an ML model ships only if it beats **base rate,
logistic regression, and the historical-frequency method** in out-of-sample walk-forward
testing, on calibration as well as accuracy. If it cannot, the simpler method stays.

A beautiful chart displaying statistically questionable nonsense is still nonsense,
just with better typography.

---

## 10. Legal posture

Not financial advice; a persistent, non-dismissable footer says so. No claim of
accuracy, profit, or suitability. Data attributed to Tiingo per their terms. Tiingo
free tier is **personal use only** — the deployment is a personal dashboard and must
not be marketed, monetised, or presented as a service to others. Charting uses
TradingView Lightweight Charts (MIT), which is a rendering library only; **no
TradingView data is accessed, scraped, or embedded.**
