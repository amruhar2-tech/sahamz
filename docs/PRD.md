# Sahamz — Product Requirements

**Version** 2.0 · **Status** Approved, canonical · **Supersedes** `docs/source/PRD1.md`, `docs/source/PRD2.md`

> **v2.0 revises §1, §4.1, §5 and §6 after `G3`** (`ADR-018`, `ADR-019`, `ADR-020`;
> `PROD-001`, 2026-09-10). v1.0 promised a *conditional* claim — "when the market looked
> like this". Phase 5 measured whether that conditioning carries information, over 421,659
> walk-forward predictions, and **it does not**: skill against the stock's own base rate is
> **−5.09%**, negative in 12 of 12 tickers and 15 of 15 three-year eras. The claim was
> retired rather than shipped anyway. What the product reports is the base rate itself,
> with its effective sample size and its interval, and the negative finding is published as
> a named feature. It also touches one sentence in §3 and one
> criterion in §8. **§2, §4.2–4.5, §7, §9 and §10 are unchanged from v1.0.**

This document is the single source of truth for *what* the product is.
`ARCHITECTURE.md` covers *how*. `METHODOLOGY.md` covers *the math*. Do not duplicate
those here.

---

## 1. The promise

Sahamz answers exactly one question, and refuses to pretend it answers any other:

> **"Seberapa sering saham ini benar-benar bergerak seperti itu, dan berapa banyak bukti yang ada di baliknya?"**

It is a *historical evidence* tool, not a prediction tool. The distinction is the entire
product. Every screen, every number, every sentence must survive the question
**"where did this come from?"** with a concrete answer.

### What was promised in v1.0, and why it is gone

v1.0 asked *"ketika kondisi saham pernah terlihat seperti sekarang, biasanya apa yang
terjadi setelahnya?"* — find historical days whose indicators resemble today's, report what
followed. That is the product almost everyone in this category sells. This one measured it
first (`METHODOLOGY.md §10`, Phase 5) and the conditioning turned out to carry no
information: the similarity engine scores **worse than the stock's own unconditional
frequency**, in every ticker and every era tested, and is systematically overconfident where
it is most sure. `ADR-018` retired the claim; `ADR-016` and `ADR-017` record the two
alternative explanations that were pre-registered, tested out of sample and eliminated first.

**The engine still runs and its number is still shown** — as a disclosed, measured negative
next to the base rate, never as the claim. Deleting it would hide the finding, and the
finding is the most valuable thing this project has produced.

### What Sahamz says
- "NVDA menyentuh +5% dalam 30 hari bursa pada 78% dari 213 jendela historis independen (6.419 hari)."
- "Rentang kepercayaan 95%: 72,3%–83,3%. Bukti kuat."
- "Kami menguji apakah kondisi hari ini mengubah angka itu. Tidak — mesin kemiripan mencetak −5,1% terhadap angka dasar ini sendiri. Angkanya tetap kami tampilkan."

### What Sahamz never says
- "AI memprediksi naik." · "BUY." · "Peluang 82%!" · "Saham ini akan naik."
- Any probability without a horizon. Any probability without an effective sample size.
- Any probability without its confidence interval.
- **Any number the backtest has not measured.** This now excludes the all-history
  `base_rates` view, which was never validated against anything (`ADR-020`).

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

**Primary — the beginner.** Wants to know if a stock looks interesting and how often it has
actually done the thing they are hoping for. Does not know what RSI is and should never need
to — and after v2.0 does not need to care what an analogue is either.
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

### 4.1 Verdict labels — **PRD2 wins on language, PRD1 wins on prominence** · *revised v2.0*

PRD1 wanted `STRONG BUY / BUY / ACCUMULATE / WAIT / REDUCE / SELL`. PRD2 banned
`BUY NOW` outright. PRD1's real insight is correct — a beginner needs *one*
unmistakable headline. But an imperative verb is a claim the evidence cannot support.

**Resolution, unchanged.** One large headline, phrased as a *description of evidence*,
never an instruction. No imperative verbs anywhere in the product (`ADR-011`).

**What changed in v2.0.** v1.0 built that headline out of a 0–100 **Direction Score**,
mapped to five verbal bands. The score was `50 + (p_up − 0.5) × 100 × n_eff/(n_eff + 20)`
on the **conditional** `p_up` — the quantity `ADR-018` retired. **The score is retired with
it and is not rebuilt on the base rate** (`ADR-019`, which carries the measurement: on the
base rate all twelve tickers score 51–63, effectively constant day to day, and the band
cut-points would become the invented weights `ADR-008` forbids).

**There is no Direction Score, and no score-to-label table.** The headline is the
measurement itself:

> **NVDA menyentuh +5% dalam 30 hari bursa pada 78% dari 213 jendela historis independen**
> *Rentang kepercayaan 95%: 72,3%–83,3% · Bukti kuat*

Rendered through `<Probability>` (§6 rule 1), which cannot compile without the horizon, the
effective sample size and the interval. What was previously a *band* of the answer is now
the answer. The five-second comprehension criterion in §8 is unchanged and still binds:
the sentence must be understood, not merely displayed.

**The one gate that survives from the table** is its last row. At `n_eff < 10` the headline
is **Bukti tidak cukup** and the probability is not rendered at all — suppressed, not
greyed (`METHODOLOGY.md §7`, §6 rule 3 below). It now carries the whole gating job.

**Below the headline, always, never above it:** the conditional figure, its difference from
the base rate, and the measured skill of that difference (§5.2 section 4, `ADR-012`).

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

## 5. Information architecture · *revised v2.0*

### 5.1 Dashboard (`/`)

```
Market state · last ingest · data freshness
Watchlist table — 12 rows, sortable, keyboard navigable
  ticker · name · price · Δ% · P(target|horizon) · CI · n_eff · evidence badge
Data status strip — last successful ingest per source, reconciliation failures, stale warnings
```

~~No hero section. No welcome copy. No onboarding modal. The table *is* the page, and it
is the fastest way to see all twelve at once.~~ **Amended 2026-09-14 by `ADR-024`.**

**The dashboard opens with a sentence, then the table.** The line above served §8's
five-second criterion, and on the product's first real reader it defeated it: twelve rows
of percentages with no sentence anywhere is fast for someone who already knows what the
columns mean and opaque to everyone else. Above the table now: what the number in the
column is, a worked reading of it with no ticker attached, and — in the reader's own
words, because they asked — that this product does not say which stock will rise or where
to put money, with the measurement behind that refusal (`ADR-018`). Below the table: what
each column means. **No hero, no marketing copy, no onboarding modal, nothing to dismiss**
— those three bans stand, and `DESIGN_SYSTEM.md §1` says where the line is.

The rest of §5.1 is unchanged: the table is still the whole answer, still twelve rows,
still sortable, and still carries the interval and `n_eff` in every row.

**The `direction score` and `headline` columns are gone** (`ADR-019`). The probability
column is the base rate for the default cell (touch +5% within 30 bars), and it carries its
interval and `n_eff` in the row — a probability never appears alone, in a table least of all.
**Sorting by probability is allowed; sorting must not reorder by point estimate alone where
the intervals overlap** — the column sorts on the point estimate and the interval stays
visible in every row, so the reader can see that the top row's lead is not significant.

### 5.2 Stock detail (`/stocks/:ticker`) — the primary screen

Order is fixed. It descends from *answer* to *evidence* to *audit*.

```
1  Identity + price + delayed-quote badge + sparkline
2  ANSWER          base rate · horizon · target · n_eff · CI · evidence badge
3  DISTRIBUTION    what happened over all eligible windows — 3 outcome buckets
4  HONESTY ROW     conditional figure · its edge vs this base rate · its measured skill · calibration · sample quality
5  WHY             feature table: value, historical percentile, how it shaped the (demoted) match
6  CHART           candles + volume + SMA20/50/200, with analogue dates marked
7  EPISODES        the analogue episodes, each with its own outcome, clickable
8  LEVELS          historical support/resistance observations (see §4.2)
9  ▸ TECHNICAL     collapsed: raw indicators, model version, similarity params, raw JSON
```

Sections 1–3 must fit above the fold at 1440×900. This is a measured acceptance
criterion (`UI-004`), not an aspiration.

**Section 2 is the base rate**, not the conditional probability. **Section 4 is where the
conditional engine appears**, and it is a disclosure, not a competing answer: the
conditional `p̂`, its difference from the number in section 2, and the sentence that the
difference has been measured across 421,659 predictions and is worse than useless.
`ADR-012` required edge to be prominent and undroppable; this satisfies it in the only
direction still meaningful once the base rate *is* the published number.

**Sections 5, 6 and 7 stay, and stay in place.** They describe the demoted engine and are
the audit trail for the finding. A reader who wants to check that the analogues really do
not help must be able to see them. They are not the answer and must not be laid out as one.

### 5.3 Other routes

| Route | Purpose |
|---|---|
| `/methodology` | The full public explanation of §METHODOLOGY in plain Indonesian, **including §11 limitations and the `G3` result** |
| `/performance` | Backtest results, calibration curve, benchmark comparison — **including when we lose, which is the headline here** |
| `/data` | Per-ticker ingestion status, coverage, gaps, reconciliation log |

`/performance` must display poor results as prominently as good ones. Hiding a bad
calibration curve is a product bug, and is listed as one in `TASKS.md`.

**`/performance` leads with the negative finding** (`PERF-003`, promoted by `PROD-001`).
Not a footnote at the bottom of a calibration page: the top of the page states that the
product tested whether conditioning on today's state helps, and that it does not — with
the skill figure, the per-ticker and per-era breakdown, and a link to `ADR-016`,
`ADR-017` and `ADR-018`. A dashboard that shows probabilities but hides whether they beat
a base rate is the most tempting failure available to this project.

---

## 6. Mandatory display rules · *revised v2.0*

These are enforced in code by a shared component, not by author discipline.

**Rule 1 was a guardrail on the product. It is now the product.** Once the claim is a base
rate, "a probability without its horizon and its effective sample size" is not a
presentation defect — it is the entire remaining substance of the thing, missing.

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
6. **The conditional figure is never rendered as the answer.** It appears only inside the
   honesty row (§5.2 section 4), always beside the base rate it is being compared against,
   and never in the dashboard table, never above the fold on the detail page, and never
   through the same component as the headline. New in v2.0 — the whole point of `PROD-001`
   is that the retired claim must not survive into the shipped UI by inheriting its slot.
7. **`n_eff` for a base rate is the disjoint-window count, never the day count.** `⌊N/H⌋`,
   per `ADR-020`. Passing `N` where `n_eff` belongs produces an interval about `√H` too
   narrow — the exact error `METHODOLOGY.md §5.2` exists to prevent, and it is more
   dangerous here than anywhere else because this interval is now the headline.

---

## 7. Language

UI is Indonesian. Numbers are Indonesian-formatted (`1.284` thousands, `64,2%` decimal).
Dates are `8 Sep 2026`. Code, identifiers, comments, commits, and these documents are English.

**The UI's Indonesian is the reader's, not the methodology's** (`ADR-024`, `UX-007`). The
product surfaces say `periode terpisah` and `masa serupa yang terpisah` where
`METHODOLOGY.md §5.2` says `jendela independen` and `episode`. **The quantities, the units
and rule 7 are unchanged** — only the words are. `/methodology` carries both spellings, in
one place, so a reader following a term from the dashboard lands on the same idea. A term
the reader cannot understand is not carrying the meaning it was chosen to carry.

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
inspection) · every probability carries horizon, n, n_eff, and CI · **the published base
rate is the point-in-time one and its `n_eff` is the disjoint-window count** (`ADR-020`).

**Backtest** — walk-forward runs end to end · look-ahead test suite passes ·
calibration curve computed · **edge vs base rate computed and displayed even if it is
negative** · benchmarks (base rate, always-up, random) computed. ✅ *All of this ran in
Phase 5. The edge is negative and the model loses to the base rate; `G3` passed on that
evidence with the pivot in `ADR-018`. This criterion is met — it asked for the measurement,
not for a good result.*

**UX** — a person who does not know what RSI is correctly describes the headline in
under 5 seconds · a technical user reaches the raw analogue list in two clicks ·
keyboard navigable · axe-core reports zero violations · no probability appears anywhere
without horizon and n_eff · **the conditional figure never appears without the base rate
beside it** (§6 rule 6) · **`/performance` states the negative finding above the fold**
(`PERF-003`).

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
TradingView Lightweight Charts, which is a rendering library only; **no
TradingView data is accessed, scraped, or embedded.**

**Its licence is Apache-2.0, not MIT.** Lightweight Charts was MIT through v3 and
relicensed at **v4**; this project ships **4.2.3**, so the earlier note here was wrong.
Both are permissive and neither changes what may be built, but Apache-2.0 carries a patent
grant and a `NOTICE`/attribution requirement that MIT does not — so the licence text
travels with the distribution (`DEPLOY-005`). Corrected 2026-09-11 while installing it
(`UI-006`).
