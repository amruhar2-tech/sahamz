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
an API key. What they publish is Lightweight Charts (MIT through v3, **Apache-2.0 from
v4** — this project ships 4.2.3; corrected in `UI-006`), the Charting Library (free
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
**Accepted** · 2026-09-08 · **Superseded by `ADR-019` 2026-09-10** — the score is retired, because its input
(conditional `p_up`) was refuted by `ADR-018` and rebuilding it on the base rate would
have required exactly the invented cut-points this entry forbids. **The second paragraph
below still stands in full**: feature weights remain equal in `features-v1`, and
`BACK-007` refused `features-v2` (`ADR-016`).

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
**Accepted** · 2026-09-08 · **Amended 2026-09-10 (`ADR-019`)** — the principle is unchanged and
unweakened; the evidence being described changed. There is no longer a score-to-label
table: the headline is the measured base rate with its horizon, `n_eff` and interval.
"Never instruct" now binds a sentence rather than a label, and `PRD.md §7`'s banned
strings are untouched. **"Level historis" below is unaffected** — it never depended on
the similarity engine.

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
**Accepted** · 2026-09-08 · **Amended 2026-09-10 (`ADR-018`, `PROD-001`)** — this entry got the
answer it was built to survive. The base rate is now the *published* probability, so edge
against it is 0 by construction and is not displayed as such. Edge keeps its meaning and
its prominence in the other direction: **the conditional figure is shown against the
published base rate**, with the difference and the measured skill beside it. The four
artifacts this entry demanded all survive — `backtest_metrics.mean_edge`, an API field
(now `signal.conditional`), a UI slot, and `PERF-003`, which `PROD-001` promoted from a
footnote to a headline feature of `/performance`.

Every probability is displayed alongside the **unconditional** frequency of the same
outcome — what you would say knowing nothing about today's conditions — and the
difference between them.

If that difference is ~0, the similarity engine adds nothing and the product's central
claim is empty. Most tools in this category never compute this number, which is why they
can always look useful.

**This number is allowed to be bad. It is not allowed to be hidden.** It has a database
column (`backtest_metrics.mean_edge`), an API field, a UI slot, and a task (`PERF-003`),
specifically so that dropping it requires deliberately deleting all four.

---

### ADR-013 · `split_adj` adjusts for share-count events, not just reported splits
**Accepted** · 2026-09-09 · *Found by reconciliation, which is the point of reconciliation.*

Alphabet's April 2014 Class C distribution gave holders one Class C share per Class A
share. Tiingo reports it as `divCash = 567.97` against a `close` of 571.50 — a
**stock** distribution wearing a cash dividend's clothing. Yahoo reports the same event
as a 2:1 split.

Adjusting only for `splitFactor` therefore left a **phantom −49.65% day** in GOOGL's
split-adjusted series. Since `METHODOLOGY.md §1` uses `split_adj` for indicators,
features and price-path outcomes, every RSI, ATR and touch-probability around April 2014
was being computed off a crash that never economically happened — and the similarity
engine would have found "analogues" of it.

**Decision.** `split_adj` exists for *price-path continuity*, so it adjusts for anything
that changes the share count: reported splits **and** stock distributions. Ordinary cash
dividends stay out — those are a real, if small, price drop the market actually
experienced. The correction takes GOOGL's 2014-04-03 from −49.65% to **+0.39%**, which
is the true economic return.

**Threshold, calibrated against the whole dataset rather than chosen.** Ranking every
bar with `divCash > 0` by `divCash / close` gives three regimes with two enormous gaps:

| | ratio | |
|---|---|---|
| GOOGL 2014-04-03 | **0.9938** | 1-for-1 Class C distribution |
| MSFT 2004-11-15 | **0.1124** | the $3.08 special **cash** dividend |
| all 87,702 others | **≤ 0.0169** | ordinary dividends |

`0.5` sits in the wider gap with an 8× margin below and 2× above.

**The first attempt was wrong, and reconciliation caught it.** It used 10% of the
*prior* close, which swept up MSFT's special dividend and silently rescaled MSFT's entire
1986–2004 history by a constant 0.8989. Nothing in the internal assertions could see
this — the series was perfectly self-consistent, just wrong. The Yahoo comparison
returned 113 divergences all sharing that identical constant ratio, which is what made
it findable. Measuring against the *same-day* close is what separates the regimes: a
1-for-1 distribution makes `divCash ≈ close`.

**Known limitation, accepted.** We derive the factor as `(close + divCash) / close`
= 1.9938, from the provider's own reported value. The true share ratio was exactly 2.0,
which is what Yahoo uses, so our pre-2014 GOOGL levels sit ~0.2% below theirs. This is a
**constant scale factor over a contiguous span**, so it cancels in every return, ratio
and normalised indicator — the analytics are unaffected. Only the one cross-boundary
day differs (+0.39% ours vs +0.70% theirs), and ours is the one consistent with the
provider's own valuation of the distribution. Reconciliation flags the ~110 affected
GOOGL dates; they are acknowledged rather than suppressed.

**Alternatives rejected.** Rounding the implied factor to a "plausible" ratio (fragile,
and absorbs real market movement into the adjustment). Deriving it from the price move
(circular — it would erase the day's genuine return). Switching GOOGL to a provider that
reports the event as a split (does not generalise, and gives up the auditability that
ADR-001 was chosen for).

---

### ADR-014 · A failing reconciliation is confirmed before it is acted on
**Accepted** · 2026-09-09

Yahoo is an undocumented endpoint and is not stable between calls. During development
MSFT returned 0 close divergences on one run and 113 on the next, against unchanged
stored data.

**Decision.** A `FAILED` verdict triggers one re-fetch. If both fetches agree, the
divergence is real and the ticker is marked `RECONCILIATION_FAILED`. If they disagree,
the reference is unstable for that run and the result becomes `SKIPPED` — **never
silently promoted to `PASSED`**. A checker that disagrees with itself cannot condemn a
ticker, and it also cannot clear one.

This is why `SKIPPED` is a first-class status rather than an error: absence of a
comparison is not evidence of agreement.

---

### ADR-015 · The levels merge threshold is proportional to price, not a fixed distance
**Accepted** · 2026-09-09 · *Supersedes the "1.5 × ATR14 at current price" reading of `METHODOLOGY.md §8`.*
*Found by running the engine on the real universe, which is the only place it was visible.*

`METHODOLOGY.md §8` merged swing prices at `1.5 × ATR14` **at current price** — one
absolute distance in currency, calibrated on today's price, applied across a three-year
lookback. On a stock whose price has not moved much this is fine. On one that has, it is
not a level threshold at all.

**Measured across all 12 tickers, 109 levels.** Cluster width as a share of the level's
own price:

| | absolute (old) | proportional (new) |
|---|---|---|
| levels found | 109 | **143** |
| span, median | 7.0% | **4.5%** |
| span, p90 | 19.0% | **10.1%** |
| span, worst | **107.0%** (WDC, 52 touches) | **16.5%** |
| levels wider than 20% of their own price | **10** | **0** |

The failure is concentrated exactly where the stock moved: WDC ranged 29.7× inside the
lookback, PLTR 15.2×, INTC 8.1×. PLTR's worst was a "level" at 20.22 whose 29 touches
spanned $13.68–$27.50. AAPL (2.1×) and MSFT (1.8×) were never affected, which is why
this survived review — it looks correct on most of the universe.

**It is also self-amplifying.** §8 step 3 ranks levels by touch count, and over-merging
inflates touch count. So the most degenerate cluster is the one the UI would show first.

**Decision.** Convert `1.5 × ATR14` into the **fraction of current price** it represents,
and apply that fraction at every price level: merge when
`|c₁ − c₂| / midpoint < 1.5 × ATR14(today) / close(today)`.

The key property is that **the two rules agree exactly at the current price** — the
fraction is derived from it — so this preserves §8's calibration where §8 was sound and
diverges only where it was measured to fail. Nearby levels, which are the ones a reader
actually cares about, are unchanged.

The proportional form also finds **more** levels (143 vs 109): the mega-clusters were
absorbing genuine, distinct levels and reporting them as one.

**Rejected: keep the absolute threshold.** Defensible on the grounds that a horizontal
line on a linear chart is an absolute distance. But the numbers above are not a matter of
taste — a "level" spanning 107% of its own price is not describing anything, and it
carries the highest touch count in the ticker.

**Rejected: use ATR at the swing's own date.** More faithful in principle — volatility
then, not now. It needs the ATR series inside the clustering loop, makes the merge
criterion position-dependent in a second way, and adds a parameter to explain on
`/methodology` for a refinement the measurements above do not show is needed. Revisit if
a ticker appears whose volatility regime changed independently of its price level.

**Both forms remain in the code.** `MergeScale` is `'relative' | 'absolute'`, the losing
option is still tested, and the table above is reproducible with
`findHistoricalLevels(bars, indicators, { mergeScale: 'absolute' })`. A decision whose
alternative can no longer be run is a decision nobody can check.

**Revisit if:** the universe gains a ticker with a flat price and a genuinely changing
volatility regime, or `BACK-008`'s era breakdown shows levels behaving differently by era.

---

### ADR-016 · Feature weights stay equal — `features-v2` does not ship
**Accepted** · 2026-09-10 · *Confirms `ADR-008` and `METHODOLOGY.md §3.2` against the measurement they asked for.*
*A negative result, kept as `ADR-008` requires.*

`ADR-008` fixed equal weights in `features-v1` and set one condition for changing them:
*"Non-equal weights ship only if `BACK-007` shows they improve **out-of-sample**
calibration."* `BACK-007` ran that test. They do not.

**The test.** Sixteen pre-registered weight vectors — `features-v1`, ten leave-one-outs,
five group emphases — each re-running the whole walk-forward search, over 12 tickers and
4 horizons. Weights chosen on predictions before **2017-01-01**, judged on predictions
from it onward. Scored on the **230,328 fit** and **154,962 test** cells that *every*
candidate published, because weights change `n_eff` and therefore change which
predictions clear the evidence gate — a candidate that suppressed its hard cases would
otherwise score better on an easier set.

**The result.**

| | fit Brier | test Brier | test ECE |
|---|---|---|---|
| `drop-fPos52w` — best on fit **and** on test | **0.19941** | **0.19012** | **0.01708** |
| `v1-equal` — the shipped model | 0.20047 | 0.19065 | 0.01765 |
| `drop-fVolume` — worst on both | 0.20141 | 0.19190 | 0.02067 |

**Two of the three conditions passed.** `drop-fPos52w` won the fit period, and it beat
equal weights out of sample on Brier *and* on ECE. It failed the third: its test margin
of **5.36e-4** sits inside the **1.71e-3** spread among the rest of the field. Nine of the
fifteen alternatives "beat" v1 on test — about half, which is what a set of
indistinguishable candidates produces. The best of sixteen being best twice is not
evidence when the whole field spans 0.9% of its own value.

**Decision.** `features-v1` stands, unedited. No `features-v2`.

**What the number would have to look like to change this.** On the same 2017-onward
period the model's Brier is **0.19224** against the point-in-time base rate's **0.18358**
— a gap of **8.66e-3** the wrong way (`BACK-006`). The best reweighting recovers
**5.36e-4**, or **6% of that gap**. Reweighting is not the lever: an improvement worth
shipping would have to be roughly an order of magnitude larger, and would have to survive
a significance test the project cannot currently perform — the interval around a backtest
mean needs a unit of independence for overlapping windows, which is escalated under
`BACK-005` and still open.

**What was rejected.** A continuous optimiser over the ten weights. Its best result is a
maximum over an unbounded number of implicit comparisons, and after `BACK-006` returned a
skill of −5.09% the temptation to keep searching until something wins is exactly what
`G3` exists to catch (`AI_DEVELOPMENT.md §6`). Sixteen enumerated vectors, each with a
stated rationale, fixed in source before any result was seen, is a hypothesis. A search
is not.

**The one signal worth recording.** `drop-fVolume` is the worst candidate on both periods
by a clear margin — removing the volume-regime feature reliably hurts. That is weak
evidence the feature set is not carrying dead weight, and it is the opposite of the result
that would justify pruning.

**What would change the answer.** A candidate that beats equal weights out of sample by
more than the field spread, on both Brier and ECE — or a proper significance test, once
the independence question under `BACK-005` is settled, showing that a margin this size is
not chance. Either reopens this as a new entry; neither edits `features-v1`.

---

### ADR-017 · The analogue neighbourhood stays at `k = 250`, floor `0.80`
**Accepted** · 2026-09-10 · *Closes the "the configuration is too loose" reading of Phase 5's null result.*
*A negative result, kept. Pre-registered before the run.*

`BACK-006` measured a skill of −5.09% against the point-in-time base rate, uniform across
12 tickers and 15 eras. Before that could be published as *"conditioning on market
conditions adds nothing"*, one confound had to be removed: the search was barely
conditioning at all.

**The diagnostic that motivated the test.** Over the 423,657 stored predictions, **72.1%
take the maximum `k = 250` neighbours** and reach down to a mean similarity of **0.828**
against a floor of 0.80 — an "analogue" differing by roughly 17 percentile points on every
one of the ten features simultaneously. A loose enough neighbourhood reproduces the
unconditional distribution by construction, so edge ≈ 0 was what that configuration would
*predict*. Publishing the strong negative without testing this would have been overclaiming.

**The test.** Five pre-registered configurations — `k` ∈ {250, 150, 100, 50} at floor 0.80,
plus `k = 250` at floor 0.85 to separate the two mechanisms — each re-running the entire
walk over 12 tickers and 4 horizons. Chosen on predictions before **2017-01-01**, judged
from it onward. Each candidate paired against the shipped configuration **on its own
published set**, because `k` moves `n_eff` by design.

| | k | floor | coverage | test Brier | v1, same set | Δ | test ECE | v1 ECE here | skill |
|---|---|---|---|---|---|---|---|---|---|
| shipped | 250 | 0.80 | 100% | 0.19224 | 0.19224 | — | 0.01765 | 0.01765 | **−4.72%** |
| | 150 | 0.80 | 98.3% | 0.19122 | 0.19152 | +3.02e-4 | 0.01928 | 0.01775 | **−4.42%** |
| | 100 | 0.80 | 94.0% | 0.19084 | 0.19028 | −5.68e-4 | 0.02178 | 0.01766 | **−4.74%** |
| | 50 | 0.80 | 73.6% | 0.18876 | **0.18609** | **−26.66e-4** | 0.02936 | 0.01871 | **−5.28%** |
| | 250 | 0.85 | 78.7% | 0.19016 | 0.18933 | −8.31e-4 | 0.02008 | 0.01791 | **−4.52%** |

**Decision.** `k = 250` and floor `0.80` stand. `METHODOLOGY.md §4` is unchanged.

**Three findings, in order of importance.**

1. **Tightening does not help.** Skill against the base rate stays between **−4.42% and
   −5.28%** across a fivefold range of neighbourhood size. It never approaches zero, and
   there is no trend toward it. The loose-neighbourhood explanation is refuted, and Phase
   5's null result can now be stated in its strong form.
2. **Tightening makes calibration WORSE.** Every configuration's ECE is worse than the
   shipped one's on the same predictions — 0.01765 → 0.01928 → 0.02178 → 0.02936 as `k`
   falls. Fewer analogues means fewer episodes, and a probability from 5 episodes is
   noisier than one from 26. The evidence gate and neighbourhood tightness pull against
   each other, and `ADR-007`'s correction is what makes that visible.
3. ⚠ **The paired comparison changed the sign of the conclusion, and would have been
   missed.** `k = 50` scores **0.18876** against the shipped configuration's global
   **0.19224** — read down the column, a 1.8% improvement worth shipping. It is not. That
   number is scored on `k = 50`'s own published set, 73.6% of dates and a systematically
   *easier* subset: the dense regions where 50 tight analogues exist at all. On those same
   dates the shipped configuration scores **0.18609** — `k = 50` is **26.66e-4 worse**.

**What was rejected.** Comparing candidates on a common intersection, as `BACK-007` did.
`k` moves `n_eff` by design, so the intersection would collapse to whatever the tightest
configuration publishes and let the smallest candidate decide the comparison for everyone.

**Both guards earned their place.** The fit/test split caught a textbook overfit — `k = 50`
is clearly best on the fit period (0.19439) and worst on test. The pairing caught the
easier-subset confound. Either alone would have produced the wrong answer.

**What would change the answer.** A configuration with **positive** skill against the
point-in-time base rate, out of sample, paired, without losing more than half its
coverage. Nothing in a fivefold range of tightness comes close, so the next candidate
would need a different mechanism — a different feature set, a different universe, or a
different definition of similarity — not a different setting of this one. That is a new
entry, not an edit to this one.

---

### ADR-018 · The product reports base rates, not conditional analogues — `G3` decision
**Accepted** · 2026-09-10 · *Supersedes the central claim of `PRD.md §1` and `§4.1`.*
*The `G3` gate decision. Taken by the planner on the Phase 5 evidence.*

`PRD.md` promised one thing: *"Ketika pasar pernah terlihat seperti ini, biasanya apa yang
terjadi setelahnya?"* — condition on today's market state, report what followed. Phase 5
tested whether that conditioning carries information. **It does not.**

**The evidence, in one line each.** Over **421,659** walk-forward predictions across 12
tickers and 1984–2026, scored against a point-in-time base rate the run is structurally
incapable of replacing with a future-informed one:

| | |
|---|---|
| skill vs base rate | **−5.09%** — the engine loses to its own unconditional frequency |
| tickers with positive skill | **0 of 12** |
| 3-year eras with positive skill | **0 of 15** |
| 16 feature weightings, out of sample | none helped (`ADR-016`) |
| 5 neighbourhood configurations, out of sample | none helped (`ADR-017`) |
| calibration | monotonically overconfident: says 93%, right 81% |

Two independent explanations were tested and eliminated before this decision: that the
weights were wrong, and that the neighbourhood was too loose. **Nothing in Phase 5 changed
a parameter, a threshold or a weight**, which is what makes the result worth acting on.

**Decision.** The product reports **unconditional outcome frequencies** — base rates —
with their effective sample size and confidence interval, and publishes the finding that
conditional analogues did not beat them. The conditional claim is retired as the headline.

*"NVDA reached +5% within 30 trading days in 79% of eligible windows — 41 independent
episodes, 95% CI 48,7–76,9%"* is a claim this project can defend. *"When conditions looked
like today, 68%"* is not.

**What survives, which is most of it.** The three-series adjustment, Yahoo reconciliation,
point-in-time percentile ranking, episode clustering and `n_eff`, the Wilson interval, the
evidence gate, the leakage suites and the walk-forward harness are all unaffected — they
are what make a base rate trustworthy rather than a number scraped off a chart. The
similarity engine is retained and still computed, but **demoted from the claim to a
disclosed, measured negative** on `/performance`.

**What was rejected.**
- *Shipping the conditional claim anyway.* It is measurably empty. `PRD.md`'s first rule
  is "never fabricate a number"; shipping a probability the backtest says is worse than
  useless is the same failure wearing better typography.
- *Stopping the project.* One layer failed. The data layer is verified and the honest
  product is a real one.
- *More searching.* Sixteen weightings and five neighbourhoods were pre-registered,
  validated out of sample, and published as negatives. A third search chosen after seeing
  these results would be the failure `G3` exists to catch (`AI_DEVELOPMENT.md §6`).

**What would change the answer.** Positive out-of-sample skill against the point-in-time
base rate, from a **different mechanism** — a different feature set, a different universe,
a different definition of similarity — not a different setting of this one. That is a new
entry, and it would have to clear the same bar: pre-registered, out of sample, published
either way.

**Consequences, all planner work before Phase 6 starts.** `PRD.md §1`, `§4.1` and `§6`;
`ADR-011`'s verdict labels; `API.md §4`'s response shape; and `PERF-003`, which becomes
more central rather than less — the negative finding is now a headline feature of
`/performance`, not a footnote. Tracked as `PROD-001`.

---

### ADR-019 · The Direction Score is retired, not rebuilt on the base rate
**Accepted** · 2026-09-10 · *Supersedes `ADR-008` and the label table in `PRD.md §4.1`.*
*`PROD-001`, the specification revision `ADR-018` required.*

`METHODOLOGY.md §6` defined the headline number as
`score = 50 + (p_up − 0.5) × 100 × n_eff/(n_eff + 20)`, where `p_up` is the **conditional**
probability of an up close over the selected analogues. `ADR-018` retired that conditional
quantity as a claim, so the score inherits a refuted input and cannot simply be left
standing. The choice was: rebuild it on the unconditional base rate, or retire it.

**Decision: retire it.** There is no 0–100 score in the product. The headline is the
measured base rate itself, rendered with its horizon, its effective sample size and its
interval.

**Why rebuilding on the base rate fails, measured rather than argued.** The unconditional
`p_up` at `H = 30` over each ticker's eligible pool, on production:

| | AMD | WDC | TSLA | INTC | AAPL | MSFT | AMZN | GOOGL | NVDA | META | PLTR | AVGO |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| base `p_up` | .513 | .541 | .561 | .570 | .594 | .606 | .606 | .612 | .613 | .633 | .640 | .646 |
| `n_eff` (windows) | 347 | 315 | 118 | 372 | 366 | 322 | 228 | 167 | 213 | 102 | 32 | 125 |
| score under §6 | 51 | 54 | 55 | 57 | 59 | 60 | 60 | 60 | 60 | 61 | 59 | 63 |

Four things break at once, and the fourth is disqualifying.

1. **It would be constant.** A base rate is an average over 1,000–11,000 eligible days;
   one more day moves it by about 0.01pp. A dashboard column reading `61` for NVDA every
   day looks like a daily signal and is not one. The old score at least moved.
2. **It does not discriminate.** All twelve land in 51–63 — two adjacent bands of a
   five-band table, and ten of the twelve in one of them. Every ticker in the universe is above 50, which restates the equity
   risk premium and says nothing about the stock.
3. **Its shrinkage goes inert.** `n_eff/(n_eff + 20)` is 0.62–0.95 at these sample sizes, and above 0.85 for
   eleven of the twelve,
   so "small samples cannot shout" — the property `ADR-008` built the formula around —
   stops doing anything. The `n_eff < 10` override never fires either.
4. **The cut-points would become invented weights, which `ADR-008` forbids.** With the
   spread collapsed into 51–64, the 65 / 55 / 45 / 36 boundaries alone decide the label.
   They were chosen for the spread of a shrunk conditional quantity. Re-choosing them now,
   having seen where the twelve base rates fall, is picking a threshold to make the output
   look informative — the failure `G3` exists to catch (`AI_DEVELOPMENT.md §6`). And they
   cannot be left alone: unchanged, they label ten of the twelve tickers identically.

**What replaces it.** `PRD1`'s insight — a beginner needs one unmistakable headline —
survives; the instrument does not. The headline becomes the base-rate sentence for the
selected cell, rendered through `<Probability>`, which cannot compile without horizon and
`n_eff` (`PRD.md §6`):

> *"NVDA menyentuh +5% dalam 30 hari bursa pada 78% dari 213 jendela historis independen.
> Rentang kepercayaan 95%: 72,3%–83,3%."*

That is one sentence, comprehensible in five seconds, and it is the measurement rather
than a banding of it. `PRD.md §8`'s five-second criterion is unchanged and still applies.

**What was rejected.**
- *Keeping the score on conditional `p_up`.* It is the refuted quantity. Displaying it as
  the headline is `ADR-018` undone by omission.
- *Rebuilding on the base rate.* The four reasons above.
- *A coarse verbal band with no number* ("historisnya lebih sering naik"). Same cut-point
  problem in cheaper clothing, and it discards the interval — which is the part that makes
  the sentence honest.

**What survives.** `ADR-011` in full: the headline describes evidence and never instructs.
No imperative verbs; `PRD.md §7`'s banned strings are unchanged. The evidence badge and
the `n_eff < 10` suppression (`METHODOLOGY.md §7`) are untouched and now carry the whole
gating job.

**What would change the answer.** A headline scalar built on a quantity that varies day to
day *and* has demonstrated out-of-sample skill against the point-in-time base rate. There
is no such quantity in this repository today, and finding one is a new entry, not a
setting.

---

### ADR-020 · The published base rate is the point-in-time one, and its unit of independence is the disjoint outcome window
**Accepted** · 2026-09-10 · *Settles the `BACK-004` escalation. Partly defers `BACK-005`.*
*`PROD-001`. Supersedes the display half of `DATA_MODEL.md §8`'s caveat.*

`ADR-018` made the base rate the product. Two questions that were tolerable while it was
merely the subtrahend in `edge` are now blocking, and neither has an implementation.

**1. Which base rate is published.** Two coexist by design (`BACK-004`): the all-history
`base_rates` materialised view, which display was to read, and `pointInTimeBaseRates`,
computed over the eligible pool at `t`, which the backtest is structurally forbidden from
replacing with the view.

**Decision: display publishes `pointInTimeBaseRates` at today's date. The view is retired
from the display path.** Two reasons.

- *Only one of them has been measured.* 421,659 walk-forward predictions scored the
  point-in-time number. The view has never been validated against anything. Publishing the
  unmeasured one as the headline would ship a number no evidence covers.
- *They differ, and worst where it matters most.* The view averages over every `outcomes`
  row; the eligible pool starts at bar 500, where the expanding percentile base is stable.
  That is a fixed 499-day difference, so it is negligible for a long history and large for
  a short one. At `H = 30`, on production:

  | | NVDA | TSLA | AVGO | AMD | MSFT | AAPL | INTC | **PLTR** |
  |---|---|---|---|---|---|---|---|---|
  | view − point-in-time | 0.00pp | +0.05pp | +0.16pp | +0.23pp | +0.39pp | −0.60pp | −0.51pp | **−7.35pp** |

  PLTR has 1,460 outcome rows and 961 eligible days: a third of its history is pre-bar-500.
  The youngest ticker — the one whose base rate is thinnest and most needs to be right — is
  where the two definitions disagree by 7pp.

`base_rates` is kept as a diagnostic and reconciliation artifact, and `/methodology` no
longer has to explain why one word means two computations in the product. It means one.

**2. What `n_eff` a base rate has — and this one blocks Phase 6.** `ADR-018`'s own worked
claim names *"41 independent episodes, 95% CI"*. **No code path can produce those numbers
for a base rate.** `pointInTimeBaseRates` returns a day-weighted point estimate, no `n_eff`
and no interval, deliberately — it entered the product only as a constant subtracted from
`p̂`. And the interval machinery that does exist cannot be pointed at it: `clusterEpisodes`
starts a new episode when the gap between selected days *exceeds* `H`, and the eligible pool
is every consecutive trading bar, so the gap is always 1. Measured on production, at `H = 30`:
**`n_eff = 1` for all twelve tickers.** Under `PRD.md §6` rule 3 that suppresses the entire
product.

That is not a bug in clustering. Clustering answers *"how many independent events did this
**selection** of days touch?"*, which is the right question for scattered analogues and the
wrong shape of question for a contiguous population.

**Decision: the unit of independence is the disjoint outcome window.** For a contiguous
eligible pool of `N` days at horizon `H`, `n_eff = ⌊N / H⌋` — the number of non-overlapping
`H`-bar windows the history contains. This is `clusterEpisodes`' own boundary rule
(`gap > H` ⇒ independent, because at a gap of `H` the windows no longer share a bar) applied
to the length of a run instead of to the gaps between runs. It is one principle, two
computations, and both follow from `METHODOLOGY.md §5.2`.

It yields publishable numbers — 32 to 372 windows at `H = 30`, and **15 to 1,601 across
the 48 production surfaces** — and the `n_eff ≥ 10` gate stays live rather than becoming
vacuous: PLTR at `H = 60` has 15 windows, which is inside the *Bukti terbatas* band, and a
newer listing would fail the gate outright.

**Two constraints on the implementation, both load-bearing.**

- **The point estimate does not change.** `pointInTimeBaseRates` stays day-weighted and
  byte-identical. It is the quantity 423,657 stored `predictions.base_rate` values hold and
  the whole `G3` evidence rests on; re-weighting it would silently restate Phase 5. Only an
  interval is added beside it — the same design-effect shape `§5.2` already uses, a point
  estimate over `N` correlated days with its variance taken on `n_eff` independent units.
- **No second place where `n` versus `n_eff` is decided.** `episodeInterval` takes no
  sample-size parameter on purpose — it reads `nEff` off a statistics object so `n` has
  nowhere to get in. The base rate must therefore arrive as a statistics-shaped value
  carrying its own `nEff`, not as a new function that takes `n` as an argument.

  *Corrected during `PROD-002`, which found this clause unimplementable as first written.*
  It originally said "no second interval **call site**". Publishing a second quantity
  necessarily means a second call; `episodeInterval` now has two callers, and its parameter
  was narrowed to `IntervalBasis` — `{ pHat, nEff }` — so both statistics shapes satisfy it
  structurally. What actually had to survive, and did, is that the **decision** is made in
  exactly one place, that the field is named `nEff` rather than passed positionally, and
  that `publishableBaseRates` takes the candidate pool and the horizon rather than any
  count, so there is no parameter a day count could enter through.

Tracked as `PROD-002`, which blocks `API-003` and `API-004`.

**Implemented and verified 2026-09-10 (`PROD-002`).** On production: 1,080 cells compared
against stored `predictions.base_rate` — **0 mismatches, maximum absolute difference exactly
0**, so the published number is the quantity Phase 5 measured. `n_eff = 1` confirmed in
**120 of 120** pools, so the pathology above is universal rather than a fixture artefact.
The interval correction measured against `√H`: 2.641/3.727/5.442/7.732 versus
2.646/3.742/5.477/7.746 at H=7/14/30/60 — within 0.6% at every horizon. Across the 48
production surfaces: 0 `INSUFFICIENT`, 1 `LIMITED`, 47 `STRONG`. **PLTR, whose conditional
figure is suppressed at all four horizons, publishes a base rate at all four** — the
clearest thing this decision bought.

**3. `BACK-005`'s interval on the backtest mean — principle settled, computation deferred.**
`backtest_metrics.edge_ci_low` / `edge_ci_high` are `NULL` because 423,657 overlapping
predictions are not 423,657 independent observations, and nothing was invented to fill the
column. **It is the same escalation as (2)** and takes the same answer: the independent unit
is the disjoint `H`-bar window within a ticker. The *computation* is not the same — a mean
over predictions needs a block or clustered resample, not a Wilson interval — so it is
deferred to `BACK-010` rather than settled here. It is not on Phase 6's critical path: only
`/performance` consumes it, via `API-006`. **Until `BACK-010` lands the columns stay `NULL`
and `/performance` says the interval is not yet computed.** It does not print a number.

*Implemented 2026-09-11 (`BACK-010`) — see `ADR-022`.* The pooled interval straddles zero.
The pre-registered check also found that this unit is **too short for edge**. An edge has
no outcome window, so the reason given above for the unit does not apply to it, and the
stored interval is a lower bound. That finding concerns edge only. It does not test the
base rate's `⌊N/H⌋`, and `ADR-022` recommends testing that separately. *`BACK-011` then
tested it, and `⌊N/H⌋` stands at every horizon — see `ADR-023`.*

**What was rejected.**
- *Publishing the day-weighted base rate with no interval.* Violates `PRD.md §6` rule 1 and
  the README's second overriding rule. The base rate is a probability; it ships with its
  interval or it does not ship.
- *Using `n` for the interval.* `√H` too narrow — the exact error `§5.2` exists to prevent,
  committed one level up.
- *Changing `clusterEpisodes` so runs decompose into windows.* It would restate every
  published conditional interval and the backtest's `n_eff`, which is a `model_version`
  bump (`METHODOLOGY.md §12`), for a path `ADR-018` has demoted. Not worth it, and not a
  change to make while its only motivation is that a different quantity needs a number.
- *Filling `edge_ci_*` with a normal approximation on `N`.* Same error, and it would make
  a wrong interval look settled.

**What would change the answer.** A measured demonstration that `⌊N/H⌋` is the wrong
design effect for this data — for instance an autocorrelation estimate showing eligible-day
outcomes remain dependent beyond `H` bars. That widens the interval; it does not restore
the conditional claim.

---

### ADR-021 · Chart candles are `split_adj`, not `raw` — `raw` is the quoted price
**Accepted** · 2026-09-10 · *Amends `METHODOLOGY.md §1`'s table. Found by `API-005`.*

`METHODOLOGY.md §1` assigns `raw` to "Display only. Prices shown to the user, **chart
candles**" and `split_adj` to "Indicators, features, price-path outcomes,
support/resistance". Serving a chart that way produces a broken picture, and the size of
the breakage is not marginal.

**The measurement.** NVDA's 10:1 split on 2024-06-10, from production:

| date | `raw` close | `split_adj` close | `sma200` (computed on `split_adj`) |
|---|---|---|---|
| 2024-06-07 | **1208.88** | 120.888 | **65.80** |
| 2024-06-10 | 121.79 | 121.79 | 66.17 |

Two failures, both visible on the first render:

1. **The overlay does not line up with the candles.** An SMA200 of 65.80 drawn against a
   candle at 1208.88 sits at five per cent of the candle's height — off the pane. Every
   overlay in `DESIGN_SYSTEM.md §6` (SMA20/50/200, Bollinger) is computed on `split_adj`,
   and so is every historical level (`§1` assigns support/resistance there too).
2. **The candles themselves show a crash that never happened**: −89.9% on 2024-06-10.
   `§1` documents that exact number as the thing `split_adj` exists to remove, and then
   sends the chart the series that still contains it.

**Decision.** A candle chart is a **price path**, and `§1` already assigns path-based work
to `split_adj`. The chart — candles, volume, overlays, level lines — is `split_adj`
throughout. `raw` keeps the job it is uniquely right for: **the quoted price**, what
actually traded on the day, shown as a number rather than plotted through time.

`§1`'s table row for `raw` becomes *"Display only. The quoted price — what a share
actually changed hands at on the day"*, and `chart candles` moves to the `split_adj` row.
Nothing else in `§1` changes: the three series still exist, are still never mixed, and
`total_adj` still owns return statistics.

**A second instance of the same mistake, fixed with it.** `API-003`'s `quote.change` was
`raw[t] − raw[t−1]`. Across a split that reports **−89.9%** as the day's move. A change is
a comparison of two days — a path, however short — so it is computed on `split_adj`. The
price itself stays `raw`; at the newest bar the two are equal by construction, because the
cumulative factor starts at 1.0 walking newest → oldest, so this changes no number today
and prevents a wrong one on the next split date.

**What was rejected.**
- *Serving `raw` candles as written and letting the client rescale.* The client would need
  the cumulative split factor and would be re-deriving `split_adj` in TypeScript in a
  browser — a fourth copy of the one derivation `DATA_INTEGRITY.md §4` exists to protect.
- *Adjusting the overlays to `raw` instead.* Indicators would then be computed on a series
  containing a −89.9% discontinuity, which is the error `§1` was written to prevent, and
  it would invalidate every stored feature.
- *Offering only `split_adj` and dropping `raw` from `/bars` entirely.* An auditor
  comparing against a broker statement needs the tape. `/bars` takes an explicit
  `basis=raw`, defaulting to `split_adj`, and the response states which it returned — so
  reaching the unadjusted series is deliberate rather than accidental.

**What would change the answer.** Nothing about corporate actions. If the product ever
plots something whose meaning is per-share-as-traded over time — an unadjusted volume
study, say — that series states its own basis, and the rule "one chart, one basis" is what
has to hold.

---

### ADR-022 · The mean edge has an interval: it straddles zero, and `ADR-020`'s unit is too short for edge
**Accepted** · 2026-09-11 · *Closes `ADR-020` §3 and the `BACK-005` escalation. `BACK-010`.*
*Pre-registered before the run and published whatever it said, to `ADR-008`'s standard.
One finding in it is an open decision for the owner, stated at the end.*

`backtest_metrics.edge_ci_low` / `edge_ci_high` were `NULL` because 421,659 overlapping
predictions are not 421,659 independent observations, and nothing was invented to fill
them. `ADR-020` settled the unit (the disjoint `H`-bar window within a ticker) and deferred
the computation. This entry records it.

**The pre-registration.** Committed as `e756341` before any interval was computed on stored
predictions; only structural counts had been looked at. `packages/core/src/edgeinterval.ts`
holds every constant and six reading rules (R1–R6). A percentile cluster bootstrap of
`Σ edge / Σ count`, B = 10,000, seeded from `backtest_runs.config.seed`, over disjoint
blocks of `L` trading days. Three details `ADR-020` did not address were fixed there:
the time axis is the union of the run's own tickers' bar dates, so no prediction is dropped;
a row pooling horizons blocks on the longest, `L = 60`; and a block is shared across
tickers, because `METHODOLOGY.md §11.3` documents that they co-move. Fewer than 10 blocks
and no interval is stored — `§7`'s gate, reused. Beside it, never in its place: the naive
interval on `N`, the SE at `2L` and `4L`, and the per-ticker variant.

**The result, pooled over 421,659 predictions.**

| | mean edge | 95% interval | width |
|---|---|---|---|
| **cluster bootstrap, 176 blocks of 60 days — stored** | **−0.30pp** | **−0.67 to +0.08pp** | — |
| naive, every row independent | −0.30pp | −0.34 to −0.27pp | 11.4× narrower |

**Finding 1 — the mean edge is indistinguishable from zero, and the naive interval would
have said otherwise.** On `N` the interval excludes zero and reads as *"the engine
measurably understates the base rate"*. That is the `n` versus `n_eff` error of `§5.2`
committed one level up, and here it would have changed the conclusion, not just the width.
The honest reading agrees with everything `G3` measured: no edge. Across partitions the
interval is 1.4–4.4× wider than naive in the cells (growing with the horizon), 2.9–7.4× by
ticker and up to 16.9× by era.

**Finding 2 — `ADR-020`'s unit is too short for edge, and the stored interval is a lower
bound on the uncertainty.** Rule R3 compares the bootstrap SE at `4L` with the one at `L`
and declares dependence beyond the block when the ratio exceeds `1 + 2/√(2(G₄ₗ − 1))`, the
noise of the coarser estimate. It fired on the pooled row and in **every one of the 36
cells**:

| | SE(2L) / SE(L) | SE(4L) / SE(L) | noise at 4L | fires |
|---|---|---|---|---|
| pooled, `L = 60` | 1.26 | **1.61** | 0.22 | yes |
| 36 cells | 1.20–1.33 | 1.30–1.76 | 0.07–0.23 | **36 of 36** |
| 11 measurable tickers | 0.97–1.32 | 0.93–1.65 | — | 8 of 11 |
| eras | — | — | — | not measurable: `4L` falls under the gate |

The SE is **still climbing from `2L` to `4L`**, so even the `4L` figure has not reached a
plateau. The reason was stated in the pre-registration before the number existed: `ADR-020`
derived the unit from outcome windows, which stop sharing a bar after `H` bars. **An edge has
no outcome window.** `p̂ − base rate` is computed entirely from data before `t`, so its
dependence comes from how slowly the features and the eligible pool move, and nothing bounds
that at `H` — least of all at `H = 7`, where the block barely exceeds the 5-bar prediction
step and the dependence measurably runs past 28 days. `ADR-020`'s unit is right for what it
was derived for and wrong for this.

For scale only — a normal approximation, not the stored figure: the pooled SE is 0.192pp at
`L` and 0.309pp at `4L`, which would put the interval near −0.91 to +0.30pp. The conclusion
of Finding 1 does not move; it strengthens.

**Finding 3 — resampling blocks together was necessary.** Resampling each ticker's blocks
independently gives a pooled SE of 0.094pp against 0.192pp. Co-movement is worth **2.04×**
in width, and treating twelve correlated names as twelve independent ones would have halved
the interval.

**Finding 4 — most partitions sit systematically off the base rate, and that is not
information.** 42 of the 62 partitions that publish an interval exclude zero (30 of 36
cells, 6 of 12 tickers, 6 of 14 eras), against about 3 expected by chance (R5). Two
qualifications, both pre-registered. The count is an **upper bound**, because Finding 2 says
every interval is too narrow. And an interval excluding zero means the conditional figure is
*offset* from the base rate — touch-up cells below it, deep end-above-down cells above it —
**not that it carries information about the outcome**. That is skill's question, and skill
is negative in 34 of 36 cells (R4). **Nothing here reopens `ADR-018`.**

**What is stored.** R1: the bootstrap at `L`, the `ADR-020` unit, as registered. 63 of 64
rows carry an interval. The era 2025–2027 has 8 blocks and stays `NULL`. None is narrower
than naive and none excludes its own point estimate, so R2's refusal did not fire. Every
other column of the 64 rows was compared against a snapshot taken before the write: 0
changed. A second dry run reproduced the stored report byte for byte.

**Disclosed departures from the pre-registration.**
- *An expectation was wrong.* The registration expected PLTR under the gate at about 5
  blocks of 60. PLTR publishes no conditional prediction beyond `H = 14`, so its `L` is 14
  and it has 16 blocks. The rule was applied as written; only the forecast of its effect
  was wrong.
- *A column was printed after the first dry run.* The `2L` SE was computed from the start,
  as registered, but the first report printed only the `4L` ratio. The column was added
  before `--store`, which re-ran the identical computation. That is BACK-009's precedent:
  printing more of what was computed, not computing something new.

**What was rejected.**
- *Storing the `4L` interval because R3 fired.* R1 fixed the stored unit before the run.
  Switching after seeing which way the check pointed is choosing the unit from the result,
  and `4L` has not plateaued either, so it would still be the wrong number, only larger.
- *Storing the naive interval, or leaving the columns `NULL`.* The first is the error this
  task exists to avoid. The second withholds a measured lower bound that already settles
  the question `/performance` asks.

**Open — the owner's decision, not taken here.**
1. **How `/performance` presents `edgeCi` (`API-006`).** *Recommendation:* serve the stored
   interval with its block count and block length, labelled **a lower bound on the
   uncertainty**. Never serve the naive interval. Keep skill as the headline, as `PERF-003`
   already requires. A properly sized interval needs the block length at which the SE
   plateaus. That is a new pre-registered measurement over a longer grid, not a tweak to
   this one.
2. **Whether the same check should run on the base rate — the product's headline number.**
   `BACK-010` did not test it and this entry does not claim it. Outcomes do have an
   `H`-bar window, so `ADR-020`'s argument holds for them in a way it does not for edge.
   But volatility clustering is a known mechanism for dependence beyond `H`. And `ADR-020`
   names exactly this measurement as what would change `⌊N/H⌋`. *Recommendation:* a
   pre-registered task that applies R3's check to eligible-day outcomes before `G4`.

**Decided 2026-09-11 — the owner accepted both recommendations.**
1. `/performance` serves `edgeCi` as stored and marks it a **lower bound**. It never serves
   the naive interval, and skill stays the headline. The block count and block length
   are not stored per row, so `/api/methodology` states the block rule instead
   (`API-006`).
2. The base-rate check is **`BACK-011`**: pre-registered, one pass, before `G4`.

**What would change the answer.** For Finding 1, nothing plausible: widening only
strengthens it. For Finding 2, a longer grid showing the SE plateaus. The plateau length
then becomes the unit for edge, in a new entry that amends `ADR-020` for this quantity
only.

---

### ADR-023 · The base rate's `⌊N/H⌋` stands — tested against its own outcomes
**Accepted** · 2026-09-11 · *`BACK-011`, pre-registered as `b137598`, run once, read-only.*
*Confirms `ADR-020` §2 against the measurement that ADR named. A negative result, kept.*

`ADR-020` gave the published base rate `n_eff = ⌊N/H⌋` and named what would change it: a
measured demonstration that eligible-day outcomes stay dependent beyond `H` bars. `ADR-022`
recommended running exactly that, because `BACK-010` had just found the same unit too short
for edge, and the owner accepted.

**The test.** 432 surfaces (12 tickers × 4 horizons × 9 outcome flags), each over the exact
pool the product publishes from. `p̂`, `n` and `n_eff` were checked identical to
`publishableBaseRates` before anything was measured. The SE the published Wilson interval
rests on, `√(p̂(1−p̂)/⌊N/H⌋)`, was compared with a block-bootstrap SE over disjoint blocks of
`H`, `2H` and `4H` pool days, with B = 10,000 and seed 0. A surface is too narrow when
`SE(4H)/SE_pub − 1` exceeds the noise of its `4H` estimate. A horizon is declared when a
majority of its surfaces are too narrow.

**The result: no horizon is declared.**

| | too narrow | median SE(H)/SE_pub | SE(2H)/SE_pub | SE(4H)/SE_pub | largest at 4H |
|---|---|---|---|---|---|
| H=7 | 2 of 108 | 0.72 | 0.80 | 0.87 | 1.24 |
| H=14 | 1 of 108 | 0.70 | 0.79 | 0.86 | 1.17 |
| H=30 | 0 of 99 | 0.69 | 0.77 | 0.83 | 1.09 |
| H=60 | 0 of 99 | 0.68 | 0.76 | 0.80 | 1.06 |

Three of 432 surfaces fire. A one-sided two-standard-error rule fires on about one test in
forty even with no understatement at all, so this is chance level. PLTR at H=30 and H=60
has fewer than ten `4H` blocks and is reported as unmeasurable.

**Decision.** `⌊N/H⌋` stands for the base rate at every horizon. No published interval
changes.

**Why it holds — which is not the same as "outcomes are independent beyond `H`".** Two
findings point in different directions, and both are real.
1. **Dependence does extend beyond `H`.** The SE keeps rising from `H` to `2H` to `4H` in
   most surfaces: 90 of 108 at H=7, then 81, 54 and 29 at the longer horizons. Volatility
   clustering is present in this data.
2. **`⌊N/H⌋` has slack, and the slack absorbs it.** Blocks of exactly `H` give a bootstrap
   SE of only about 0.70 of `SE_pub`. The `H` overlapping windows inside one block are not
   perfectly correlated, so the unit counts as one observation something that carries
   somewhat more. At `4H` the median is still 0.80–0.87. That conservatism was never
   designed to cover dependence beyond `H`. Measured, it does, out to four windows.

**Where the margin is thinnest — disclosed, not acted on.** All three surfaces that fire are
`touchDn10`: AMZN at H=7 (1.24×) and H=14 (1.17×), and NVDA at H=7 (1.11×). Six of the eight
largest ratios are the −10% touch. The downside tail at short horizons, for the most
volatile names, is where crashes cluster, which is the mechanism this test was written for.
Those three intervals understate by at least the ratio shown, because the reported size is
a lower bound (the fixtures prove it). Short-horizon touch flags have the least slack
overall, with a median of 0.93 at H=7.

**What this does not establish.** The SE has not plateaued at `4H`, so the test cannot say
the published interval is adequate for longer blocks. What it does show is that the slack
covers dependence out to four windows.

**Disclosed.** The first attempt to run was refused by `FOUND-009` before any connection
was opened. Restoring the planted-regression backups had touched `core` after its last
build. The fix was `npm run typecheck`, followed by the one run.

**What was rejected.**
- *Widening only the three surfaces that fired.* That is choosing cells after seeing the
  results, from a count consistent with chance.
- *Declaring on the number of surfaces above 1.00* (11 at H=7). That is not the registered
  rule, which measures each surface against the noise of its own estimate.

**Optional, for the owner.** The downside-tail caveat could be added to `/methodology`'s
limitations (`METHODOLOGY.md §11`). That would be a documentation change, not an interval
change, and nothing in the rule requires it. *Decided 2026-09-11: the owner asked for it, and
it is `METHODOLOGY.md §11` item 8.*

**What would change the answer.** A new pre-registered measurement over longer blocks,
showing `SE(L)/SE_pub` above 1 for a majority of one horizon's surfaces. The most plausible
candidate is the H=7 touch flags.

---

### ADR-024 · The palette is light, the type is larger, and the dashboard opens with a sentence — the reader decided
**Accepted** · 2026-09-14 · *Amends `DESIGN_SYSTEM.md §1`, `§2` and `§3`, and `PRD.md §5.1`.*
*`UX-007`. Taken by the owner, on the evidence of the owner reading the live site.*

`PRD.md §8`'s five-second criterion — *"a person who does not know what RSI is correctly
describes the headline in under 5 seconds"* — was the only acceptance criterion in this
project that no test could settle. `G4` listed it as an open human check. On 2026-09-14 it
was run, on the product's first real reader, and it **failed**: the owner, who is the
beginner `§3` is written for, opened `https://sahamz.space` and said *"jelek banget
tampilannya"*, *"saya benar-benar gapaham cara bacanya sebagai orang awam"*, *"sangat amat
pusing"*, and asked which stocks would rise and where to put money.

**1,238 tests were green and the product had failed the criterion that decides whether it
is worth having.** Nothing was broken. Every number on screen was correct, sourced and
defensible. It was unreadable to the person it was built for, which the test suite is
structurally incapable of noticing.

**Decision, taken by the owner after being shown the trade-offs in plain Indonesian.**

| | Chosen | Rejected |
|---|---|---|
| Ground | **Light** — a new measured palette | keep the dark instrument and explain it better |
| First thing on the dashboard | **A sentence, then the table** | keep the table first with column tooltips |
| The question the reader asked | **Answered by refusing it, in the open, on the dashboard** | a footnote; a separate page only |
| Vocabulary | **Everyday Indonesian, same numbers** | keep the terms and add a glossary |

**The dark palette was not inverted — it was replaced.** Contrast against white and
contrast against near-black are different problems, and an inverted dark palette produces
washed-out mid-tones. Every token is a new value, measured by `scripts/check-contrast.mjs`
against the new `--bg`: `--text-primary` 17.04:1, `--text-secondary` 8.74:1 (both AAA),
`--text-muted` 5.24:1, the four semantic hues 6.26–6.85:1, `--border-interactive` 4.62:1
against a 3.0 requirement. Token names, the closed palette, the two-use accent budget and
every ban in `§1` are untouched.

**The type scale grew** from 11/12/13/15/20/32 to 12/13/15/17/24/34. Still six sizes, same
roles. 13px body on a twelve-row, eight-column table is part of *"sangat amat pusing"*, and
the size was chosen for a dense instrument read by someone who already knew the columns.
**`UI-004`'s fold criterion still passes at the larger scale** — sections 1–3 fit above the
fold at 1440×900, measured in Chromium, not assumed.

**`PRD.md §5.1`'s "No hero section. No welcome copy. The table *is* the page." is amended,
and its reasoning is what amends it.** That line exists to serve §8's five-second
criterion, and on the first real test it defeated it. What now sits above the table is a
definition of the number in the column, a worked reading with no ticker attached, and the
product's central negative finding. There is no image, no call to action, nothing to
dismiss, and no claim about the product. `DESIGN_SYSTEM.md §1`'s bans on marketing copy,
onboarding and decoration are unchanged and still enforced.

**The reader's actual question is answered by refusing it, on the dashboard, with the
measurement attached.** *"Halaman ini tidak menyebut saham mana yang akan naik, dan tidak
menyebut ke mana uang sebaiknya ditaruh"* — followed by why: the engine that would answer
it was built, tested on 421,659 predictions across 1984–2026, and lost to the plain
historical figure on 12 of 12 tickers and 15 of 15 eras (`ADR-018`). **A refusal with the
evidence stripped out reads as timidity and invites someone to add the answer back**, so
`orientation.test.tsx` pins the counts, not just the refusal.

**Nothing in `ADR-011`, `ADR-018` or `ADR-019` is weakened.** No recommendation, no score,
no verdict, no imperative verb. `PRD.md §6`'s seven display rules are untouched: every
probability still renders through `<Probability>` with horizon, `n_eff`, unit and interval
required at the type level, and rule 7's `⌊N/H⌋` unit is still named on every figure — in
different words. The plain restatement beside the percentage (*"kira-kira 78 dari 100
kali"*) is computed from `value` on the same line, so it has no second source to drift from.

**What was rejected.**
- *Adding the answer the reader asked for.* It is the one thing this product measured
  itself unable to do. `ADR-018`.
- *Keeping the dark palette and writing better copy.* Offered first, and declined by the
  owner. The choice was the owner's to make: `DESIGN_SYSTEM.md`'s thesis is a product
  position, not a measurement, and the one person the product is for could not read it.
- *A theme toggle.* `DESIGN_SYSTEM.md §2`'s own reasoning — *"a half-hearted light theme is
  worse than one good dark theme"* — applies in both directions. One ground, done properly.
- *Dropping the interval or the sample sizes to simplify the table.* That is `PRD.md §6`
  rule 1, and after `ADR-018` the interval is not a qualifier on the claim, it is most of
  what the claim is worth.

**Two guards were found to have quietly stopped working**, and both were tests that had
copied a token value instead of reading it. `fold.test.ts`'s styled-page assertions failed
loudly on the palette change, which is fine; its **"at most four semantic hues" assertion
did not fail — it passed while matching nothing at all**, because none of the five rgb
triples it had memorised existed on the page any more. Both now read `tokens.css`, and the
hue assertion additionally requires at least one hue, so it cannot pass vacuously again.

**What would change the answer.** The same criterion, run again on a real beginner who has
not seen the product before. It is a human check by construction (`PRD.md §8`), it is the
only one that matters, and it has now failed once — so it gets run, not assumed.

---

### ADR-025 · The ground is dark again — the palette only, not the readability work
**Accepted** · 2026-09-14 · *Reverses the palette half of `ADR-024`, the same day.*
*Taken by the owner, on the live site.*

`ADR-024` turned the ground light because the product's first real reader could not read
the dark instrument. The light build went out through the first successful automatic
deploy, the owner opened it, and rejected it: *"gila terang bener itu frontend, mending
buat gelap lagi"*.

**Decision. The palette returns to its `G4` values, exactly.** `--bg` `#0B0D0F` through
`--focus` `#58A6FF`, every ratio as measured before: `--text-primary` 15.97:1 and
`--text-secondary` 7.68:1 AAA, `--text-muted` 4.97:1, the four semantic hues 5.81–8.45:1,
`--border-interactive` 3.14:1. Nothing was re-derived; the values were correct and the
owner's objection was to the ground, not to any of them.

**What does NOT revert, and this is the substance of the entry.**

| Complaint | What answered it | Reverted? |
|---|---|---|
| *"jelek banget tampilannya"* | the light ground | **yes** |
| *"sangat amat pusing"* | the larger type scale | no |
| *"gapaham cara bacanya sebagai orang awam"* | the sentence above the table, the plain-language rewrite, the column guide | no |
| *"saham mana yang akan naik"* | the refusal stated in the open, with its measurement | no |

**`ADR-024` bundled four changes behind one question, and that was the mistake worth
naming.** The owner was asked to choose a design language and got a readability rewrite
attached to it, so when the ground turned out to be wrong there was no way to say "that
part" without appearing to reject the rest. **A reversal should be able to move one
variable.** It can here only because the four changes happened to be separable in the
code; that was luck, not design.

**`ADR-024` stays in the log with its measured light palette.** It is not deleted and not
marked a mistake. If a light ground is ever wanted again, those nine values are already
measured against a light `--bg`, and re-deriving them is the expensive part.

**The two guards `ADR-024` repaired paid for themselves immediately.** Reverting the
palette required **zero test edits** — `fold.test.ts` reads `tokens.css` for the
styled-page assertions and for the five semantic hues, so it followed the values back on
its own. Before that repair, this reversal would have broken six tests and silently
disarmed a seventh.

**What was rejected.**
- *Reverting `ADR-024` wholesale.* The owner objected to one of its four changes. Undoing
  the other three would re-open `UX-007`, which was closed on a measured failure.
- *Adding a theme toggle so both exist.* `DESIGN_SYSTEM.md §2`: a half-hearted second
  theme is worse than one good one, and that reasoning does not weaken because the ground
  changed twice in a day. If a toggle is wanted it is its own entry.
- *Softening the dark palette as a compromise.* Not asked for, and it would replace a set
  of measured values with a set chosen to split a difference.

**What would change the answer.** The owner asking for it, or `PRD.md §8`'s five-second
criterion failing again on a reader who names the ground as the reason. That criterion is
still open and still needs a person who has not seen the product before.
