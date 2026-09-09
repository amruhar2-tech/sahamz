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
