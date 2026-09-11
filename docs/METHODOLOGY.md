# Methodology

**Model version** `model-v1` · **Feature version** `features-v1`

Every number the product displays is defined here. If a number cannot be traced to a
rule in this document, it is a bug. This file is also the source text for the public
`/methodology` page — that page is a translation of this, not a marketing summary of it.

> **For implementers:** this is the highest-risk document in the repository. The errors
> it guards against — look-ahead leakage, overlapping-window sample inflation, wrong
> indicator smoothing — do not announce themselves. They produce beautiful, confident,
> wrong output that passes naive tests. Read `AI_DEVELOPMENT.md §3` before starting
> Phase 3–5.

---

## 1. Price series — three of them, never mixed

Tiingo returns raw OHLCV, CRSP-adjusted OHLCV, plus `divCash` and `splitFactor` per
row. We derive and store **three** series and use each for exactly one job.

| Series | Adjusted for | Used for | Never used for |
|---|---|---|---|
| `raw` | nothing — as printed on the day | **Display only.** The quoted price — what a share actually changed hands at | Any calculation, and anything plotted through time |
| `split_adj` | splits only | **Indicators, features, price-path outcomes, support/resistance, and the chart** — candles, volume, overlays, level lines | Return statistics |
| `total_adj` | splits + dividends (Tiingo `adjClose`) | **Return statistics, benchmark comparison** | Anything path-based |

**Why the split between the last two.** A dividend ex-date produces a real gap in
`total_adj` that never happened on a chart. If you compute "did price touch +5%" on a
dividend-adjusted series you count moves that no observer ever saw. Conversely, if you
compare cumulative performance on a split-only series you understate the true return.
Both errors are small for mega-cap tech and both are avoidable, so we avoid them.

**Deriving `split_adj` from Tiingo.** Walk the rows **newest → oldest** carrying a
cumulative factor `F`, starting at 1.0:

```
F = 1.0
for row in reversed(rows):          # newest first
    row.split_adj = row.close * F
    F = F / row.splitFactor         # AFTER the row, so the split date keeps its new price
```

Two details that are easy to get backwards, both verified against live data:

- **Divide, do not multiply.** `F ← F / splitFactor`. Tiingo reports `splitFactor` as the
  multiple of new shares per old share (10.0 for a 10:1), so older prices must be
  *divided* to reach today's scale. Multiplying produces a series that looks plausible
  and is wrong by orders of magnitude in early history.
- **Apply after, not before.** `splitFactor` is reported **on** the split date — the first
  day trading at the new price. That bar is already post-split, so it must not be scaled;
  only bars strictly older than it are.

Verified 2026-09-08 against NVDA's 2024-06-10 10:1 split: raw close goes 1208.88 → 121.79
(a −89.9% discontinuity), while derived `split_adj` moves 120.89 → 121.79, a +0.75% day.

⚠ **The chart moved to `split_adj` in `ADR-021`** (2026-09-10), and the row above is the
reason. This table originally sent chart candles to `raw`, which put a −89.9% crash that
never happened into the picture and drew an SMA200 of **65.80** against a candle at
**1208.88** — the overlays are all computed on `split_adj`, and so are the levels. A candle
chart is a price path, and this table already assigns path-based work to `split_adj`. A
**change** between two days is a path too, however short, so `quote.change` is computed
there as well; the quoted price itself stays `raw`.

Store `F` per row so the derivation is auditable. Validate: on any date with
`splitFactor = 1`, `split_adj / close` must be constant across adjacent rows.

**Split factors are not always integers.** Tiingo reports AAPL's 2014-06-09 7:1 split as
`7.000007`. Never assert that a split factor is a whole number, and never round one —
carry it as given, or the derived series drifts.

**Never re-adjust an already-adjusted value.** The single most common corruption in
this class of system. `DATA_INTEGRITY.md §4` specifies the assertion that catches it.

---

## 2. Indicators — exact variants, not "the usual"

The most common source of "our numbers don't match TradingView" is smoothing choice.
These are pinned. Each must match its committed reference vector to **1e-6**
(`IND-002`). All computed on `split_adj`.

| Indicator | Exact definition |
|---|---|
| `SMA(n)` | Arithmetic mean of the last `n` closes. |
| `EMA(n)` | α = 2/(n+1). **Seeded with `SMA(n)` at bar `n`**, not with the first close. |
| `RSI(14)` | **Wilder's RMA**, not EMA. First avg gain/loss = SMA of first 14. Then `avg ← (avg×13 + current)/14`. `RSI = 100 − 100/(1+avg_gain/avg_loss)`. If `avg_loss = 0` → 100. |
| `ATR(14)` | **Wilder's RMA** of True Range. `TR = max(H−L, |H−C_prev|, |L−C_prev|)`. First TR uses `H−L`. |
| `MACD` | `EMA(12) − EMA(26)`; signal `= EMA(9)` of the MACD line; histogram `= MACD − signal`. |
| `Bollinger(20, 2)` | `SMA(20) ± 2σ` where **σ is the population standard deviation** (divide by N). TradingView uses population; using sample (N−1) shifts the bands visibly. |
| `HV(30)` | Sample stdev (N−1) of daily **log** returns over 30 bars, annualised `× √252`. |
| `OBV` | Cumulative: `+volume` if `close > close_prev`, `−volume` if `<`, `0` if equal. |
| `RVOL` | `volume / SMA(volume, 50)`. |
| `52w high/low` | Rolling max/min of `high`/`low` over **252 trading bars**, not 365 calendar days. |
| `ROC(n)` | `close/close[n] − 1`. |

**Warm-up.** An indicator is `NULL` until it has its full window. `NULL` is stored, not
zero, not forward-filled. A date is eligible for analysis only when every feature in
§3 is non-null — in practice **252 bars minimum**, and §4 raises this to 500.

---

## 3. Feature vector — what "similar" means

Ten features, computed at every eligible date `t`, each mapped to `[0,1]`.

| # | Feature | Raw form | Mapping to [0,1] |
|---|---|---|---|
| 1 | Momentum | `RSI(14)` | `/100` |
| 2 | Trend, medium | `close/SMA50 − 1` | percentile rank |
| 3 | Trend, long | `close/SMA200 − 1` | percentile rank |
| 4 | Trend structure | `SMA50/SMA200 − 1` | percentile rank |
| 5 | Short return | `ROC(21)` | percentile rank |
| 6 | Medium return | `ROC(63)` | percentile rank |
| 7 | Volume regime | `ln(RVOL)` | percentile rank |
| 8 | Volatility regime | `ATR14/close` | percentile rank |
| 9 | 52-week position | `(close − low252)/(high252 − low252)` | already `[0,1]`, clamped |
| 10 | Band position | `(close − BB_lower)/(BB_upper − BB_lower)` | clamped to `[0,1]` |

### 3.1 Percentile ranking is point-in-time — this is a leak point

The percentile of a value at date `t` is its rank **among that same stock's values on
dates ≤ t only.** Ranking against the full history — including the future — is a
look-ahead leak, it is invisible in output, and it inflates results. It is the single
easiest mistake to make here.

Implementation: maintain an ordered structure over the expanding window; percentile at
`t` = `count(values ≤ v among dates ≤ t) / count(dates ≤ t)`. Tested by `HIST-006`,
which recomputes features for a date using a truncated dataset and asserts the vector
is **bit-identical**.

### 3.2 Feature weights

`features-v1` uses **equal weights (1.0)** on all ten. This is deliberate: PRD2 §16
forbids inventing weights, and we have no validation yet that would justify any other
number. Weight tuning is a Phase 5 activity (`BACK-007`), it must be validated
out-of-sample, and it produces `features-v2` — it never silently edits v1.

---

## 4. Similarity search

For a query date `q` on stock `s`:

**Candidate pool.** All dates `d` on stock `s` such that:
1. `d` has a complete feature vector (§2 warm-up), **and**
2. `d` is at least the 500th bar of the stock's history (percentile stability), **and**
3. `d + H` trading bars exists in the data — the outcome is fully realised, **and**
4. `d + H < q` — *the analogue's entire outcome window closed before the query date.*

> Condition 4 is stricter than the obvious `d < q` and it is the one that matters.
> With `d < q` alone, an analogue from 10 days ago has an outcome window that runs
> into the future relative to `q`. In a backtest that is a direct leak of the future.
> Same rule live and in backtest — no special cases.

**Distance.** Weighted Euclidean over the ten `[0,1]` features:
`d(q,c) = √( Σ wᵢ (fᵢ(q) − fᵢ(c))² )`, with `wᵢ = 1` in v1.

**Similarity.** Max possible distance in a unit 10-cube is `√10`, so
`sim = 1 − d/√10`, giving `sim ∈ [0,1]`. Displayed as a percentage.

**Selection.** Take the `k = 250` nearest, then drop any with `sim < 0.80`.
Report the count actually used. If fewer than 30 survive, the UI degrades per §7.

> **Expect n in the 40–250 range, not 1,284.** The `1,284` in `docs/source/PRD2.md`
> was illustrative. A 25-year daily history is only ~6,300 bars, and we cap at 250
> neighbours. **Do not tune the threshold to make n look impressive.** The honest
> number is the number.

**Pool scope.** v1 searches **the same stock only.** A cross-stock "peer pool" would
multiply n, but mega-cap tech names are highly correlated — the extra samples are
substantially the same market days wearing different tickers, which inflates apparent
evidence without adding information. Peer pooling may ship later as an explicitly
labelled, separately calibrated mode. It is not the default and never silently mixed in.

---

## 5. Outcomes, and the sample size that is actually real

### 5.1 Outcome definitions

Horizons `H ∈ {7, 14, 30, 60}` trading bars. Targets `T ∈ {+5%, +10%, −5%, −10%}`.
Both computed on `split_adj`, both stored:

- **Probability of touch** — `max(high[d+1 … d+H]) / close[d] − 1 ≥ T` for positive `T`
  (`min(low …) ≤ T` for negative). "Did it get there at any point?"
- **Probability of ending above** — `close[d+H] / close[d] − 1 ≥ T`. "Was it there at the end?"

These are different questions with different answers and **must never be shown
interchangeably.** Touch probability is always the larger of the two; presenting a
touch number where an ending number is implied overstates the result. The API returns
both under distinct keys and the UI labels which is which (`API.md §4`).

### 5.2 Effective sample size — the correction nobody makes

Take 30-day forward windows starting on consecutive days: they share 29 of 30 days.
They are not independent observations. Reporting `n = 187` from such a set and
computing a confidence interval on it produces an interval roughly **√H times too
narrow** — a claim far more confident than the evidence supports.

**Episode clustering.** Sort the selected analogue dates ascending. Walk them; start a
new *episode* whenever the gap from the previous analogue exceeds `H` trading bars.

```
analogue dates:  2019-03-04, 2019-03-05, 2019-03-06, 2021-11-18, 2021-11-19, 2023-06-02
H = 30 bars      └──────── episode 1 ────────┘  └──── episode 2 ────┘  └─ episode 3 ─┘
n = 6 matching days  →  n_eff = 3 independent episodes
```

- **Point estimate.** `p̂ = mean over episodes of (that episode's success rate)`.
  Each independent episode gets equal weight — not each correlated day.
- **`n_eff` = episode count.** Every confidence interval uses `n_eff`, never `n`.
- **Both are displayed.** "187 hari serupa · 41 episode berbeda". The gap between the
  two numbers is itself informative and users should see it.

**The same principle for a base rate, which is a different shape of population** (`ADR-020`,
added after `G3`). Episode clustering asks "how many independent events did this
*selection* of days touch?" and reads the gaps *between* selected days. A base rate is not a
selection — it is the whole eligible pool, every consecutive trading bar, so the gap is
always 1 and clustering returns exactly **one** episode. Measured on production at `H = 30`:
`n_eff = 1` for all twelve tickers. That is the wrong question asked of the right data.

The right question is how many **disjoint outcome windows** the history contains, which is
this section's own boundary rule (`gap > H` ⇒ independent, because at a gap of `H` the
windows no longer share a bar) applied to the *length of a run* rather than to the gaps
between runs:

```
contiguous eligible pool of N days, horizon H   →   n_eff = ⌊N / H⌋
```

NVDA has 6,419 eligible days at `H = 30` → **213 independent windows**, not 1 and not 6,419.
Across the 48 production surfaces the figure runs from **15** (PLTR at `H = 60`) to
**1,601** (INTC at `H = 7`), so the `n_eff ≥ 10` gate in §7 stays live rather than becoming
vacuous: one surface is *Bukti terbatas* and none is suppressed.

**The point estimate is unaffected and must stay unaffected.** The base rate is
day-weighted — every eligible day is in it exactly once, and it is the number 423,657
stored predictions carry. Only its *variance* is taken on `n_eff`. That pairing, a point
estimate over `N` correlated observations with an interval on `n_eff` independent units, is
the same design-effect correction as everywhere else in this section; it is only written
differently because the population is contiguous rather than scattered.

**Tested against its own outcomes (`BACK-011`, `ADR-023`).** Over 432 surfaces, a block
bootstrap over blocks of `H`, `2H` and `4H` days found dependence beyond `H` in most of them,
so volatility clustering is real here. But the SE at `4H` stays below the one `⌊N/H⌋`
implies, at a median of 0.80–0.87 of it. The `H` overlapping windows inside a block are
not perfectly correlated, and the unit's conservatism absorbs the rest. No horizon was
declared too narrow. Three surfaces were, all `touchDn10` at short horizons on AMZN and
NVDA. **`⌊N/H⌋` stands.** The margin is thinnest for the downside tail at short horizons, and
the test says nothing about blocks longer than `4H`.

### 5.3 Confidence interval

**Wilson score interval** at 95% (`z = 1.96`) on `n_eff` — chosen over the normal
approximation because it stays inside `[0,1]` and behaves correctly at small `n`, which
is exactly our regime.

```
center = (p̂ + z²/(2n)) / (1 + z²/n)
half   = z/(1 + z²/n) · √( p̂(1−p̂)/n + z²/(4n²) )
CI     = [center − half, center + half]        with n = n_eff
```

**Worked example — and why `n_eff` is the whole point.** Take `p̂ = 0.64` from 187
matching days that cluster into 41 episodes:

| Computed on | Interval | Reads as |
|---|---|---|
| `n_eff = 41` (correct) | **48,7% – 76,9%** | "somewhere between a coin flip and quite likely" |
| `n = 187` (wrong) | 56,9% – 70,5% | "confidently better than even" |

Same data, same point estimate. The second interval is the one almost every retail tool
would print, and it claims knowledge the data does not contain. **Both rows are committed
as test vectors in `PROB-002`** — the wrong one is included so a regression toward it
fails loudly rather than silently.

The interval is **not optional decoration**. `<Probability>` requires it (`PRD.md §6`).

---

## 6. Direction Score — **RETIRED** (`ADR-019`, 2026-09-10)

**There is no Direction Score in this product.** This section is kept, rather than deleted,
because a stored `direction_score` exists in code and in `walkforward` output and a reader
needs to know what it was and why it stopped being published.

**What it was.** A single 0–100 number for the headline, containing no invented weights —
a transformation of one measured quantity, shrunk by evidence strength:

```
p_up   = P(close[d+30] > close[d])           over episodes, per §5.2
shrink = n_eff / (n_eff + 20)
score  = round( 50 + (p_up − 0.5) × 100 × shrink )      clamped to [0, 100]
```

**Why it is retired.** `p_up` here is the **conditional** probability over the selected
analogues. `ADR-018` retired that conditioning as a claim — it scores −5.09% against the
stock's own base rate, in 0 of 12 tickers and 0 of 15 eras. The score therefore inherited a
refuted input, and could not be left standing.

**Why it was not rebuilt on the base rate.** Measured, not argued (`ADR-019`): on the
unconditional `p_up` all twelve tickers score 51–63, ten of them in one band; the value is an
average over thousands of days so it barely moves from one day to the next while looking
like a daily signal; the shrinkage term that justified the formula goes inert at
`n_eff` in the hundreds; and re-choosing the 65/55/45/36 band cut-points to fit that
collapsed spread would be inventing exactly the weights `ADR-008` forbade.

**What replaced it.** The headline is the base rate itself, with its horizon, its `n_eff`
(§5.2, disjoint windows) and its interval (§5.3). `PRD.md §4.1`.

**What survives here.** §7's gate, below, unchanged: at `n_eff < 10` the headline is
**"Bukti tidak cukup"** and the number is suppressed rather than styled. `directionScore()`
remains in `packages/core/src/evidence.ts` and remains covered by its tests — nothing was
deleted, because `evidence.ts` is also what withholds it, and because a stored backtest
column must stay readable. **Nothing may publish it.**

---

## 7. Evidence quality gates

| `n_eff` | Badge | Behaviour |
|---|---|---|
| ≥ 30 | **Bukti kuat** | Full display |
| 10–29 | **Bukti terbatas** | Probability shown with a widened-CI warning |
| < 10 | **Bukti tidak cukup** | **Probability and score are suppressed, not greyed.** Show the analogue count and stop. |

Suppression is not a styling state. The number does not reach the DOM.

---

## 8. Historical levels (support / resistance)

Replaces PRD1's entry/exit zones with observation only (`PRD.md §4.2`).

1. Find swing points on `split_adj`: a bar whose high is the max of a ±5-bar window
   (swing high), or whose low is the min (swing low). Lookback: 3 years = **756 trading
   bars**, per the §2 convention. A bar within 5 bars of the end of the series is not
   yet a confirmed swing — nothing has printed after it — and treating it as one would
   be a look-ahead of the kind §9 forbids.
2. Cluster swing prices with 1-D agglomerative clustering (**centroid linkage** — single
   linkage chains a run of near-threshold gaps into one cluster many multiples of the
   threshold wide). Merge threshold is **1.5 × ATR14 expressed as a fraction of the
   current price**, and that fraction is applied at every price level:

   ```
   r = 1.5 × ATR14(today) / close(today)
   merge two clusters when  |c₁ − c₂| / midpoint(c₁, c₂)  <  r
   ```

   **This is proportional, not a fixed distance in currency — see ADR-015.** At today's
   price the two forms are the same number; they diverge only for swings far from it.
   A fixed distance calibrated on today's price is ±32% of price on a stock that has
   since risen 8×, which collapses a wide price region into a single "level" carrying a
   touch count it never earned. Measured on the real universe, the fixed form produced a
   WDC level whose members spanned **107% of the level's own price**.
3. Keep clusters with ≥ 3 touches. Rank by touch count, then recency.
4. Report per level: price, touch count, first and last touch date, and whether it sits
   above or below the current price.

Displayed as observations — *"harga berhenti di sekitar 172,40 sebanyak 6 kali sejak
2023"* — never as an instruction to act.

---

## 9. Walk-forward backtesting

The product's honesty depends on this being correct. `BACK-002` is the leakage test
suite; it is not optional and it is not "nice to have coverage".

**Protocol.**
```
for each stock s:
  for each prediction date t, stepping 5 trading bars, starting at bar 1000:
      features(t)  ← bars ≤ t only            (§3.1)
      analogues    ← dates d with d + H < t   (§4, condition 4)
      prediction   ← p̂, n, n_eff, CI, score  (§5, §6)
      store with model_version, feature_version, dataset_version
  later:
      outcome(t)   ← evaluated at t + H, from data that existed by then
```

Step of 5 bars, not 1: consecutive predictions would be near-duplicates and would
inflate the evaluation set the same way overlapping windows inflate `n`.
Start at bar 1000: ~4 years of history before the first prediction, so the earliest
predictions are not made on a thin percentile base.

**Leakage tests (`BACK-002`), all must pass:**
1. Truncate the dataset at `t` and regenerate the prediction for `t`. It must be
   **bit-identical** to the prediction generated from the full dataset. This single
   test catches nearly every leak.
2. Shuffle all bars after `t`. The prediction for `t` must not change.
3. Assert no analogue date `d` in any stored prediction satisfies `d + H ≥ t`.
4. Assert every feature's contributing bar index is `≤ t`.

**Reproducibility.** Same dataset version + same model version ⇒ byte-identical output.
Any randomness carries an explicit seed. Asserted in CI.

---

## 10. Evaluation — including the number that could kill the product

**Calibration** is the primary metric, not accuracy. Bin predictions by decile of
predicted probability; within each bin compare predicted mean to realised frequency.
Report the curve, plus **Brier score** `(1/N)Σ(pᵢ − oᵢ)²` and **ECE**
`Σ (nᵦ/N)·|pred_ᵦ − obs_ᵦ|`.

A model that says 70% and is right 70% of the time is *useful and honest*. A model that
says 90% and is right 60% of the time is *dangerous*, even though it sounds better.

### Edge vs base rate — the acid test · **it has been run, and the answer is no**

For every prediction, also compute the **unconditional** frequency of that same outcome
for that stock over the same eligible history — what you would say knowing nothing
about today's conditions.

```
edge = p̂_conditional − p̂_base_rate
```

If `edge ≈ 0` across the backtest, **the similarity engine is adding nothing** and the
product's central claim is empty. This is displayed on `/performance` and on every
stock detail page.

> This number is allowed to be bad. It is not allowed to be hidden. Shipping without it,
> or quietly dropping it because it looks unflattering, is the most serious failure mode
> available to this project. `PERF-003` exists to prevent that.

**Benchmarks** (`BACK-006`): base rate · always-up · always-down · random (seeded) ·
buy & hold. Beating a coin flip is not an achievement; beating the base rate is the bar.

**Stability** (`BACK-008`): break results by 3-year era and by ticker. A model that
works only in 2020–2021 is a model that learned one bull market.

#### The result, 2026-09-10 — 421,659 walk-forward predictions

| | |
|---|---|
| mean edge | **−0.29pp**, 52.1% of cells negative |
| model Brier / base-rate Brier | 0.1987 / **0.1890** |
| **skill vs base rate** | **−5.09%** |
| tickers with positive skill | **0 of 12** |
| 3-year eras with positive skill | **0 of 15** |
| calibration | monotonically overconfident — says 93%, right 81% |
| 16 pre-registered reweightings, out of sample | none helped (`ADR-016`) |
| 5 neighbourhood configurations, out of sample | none helped (`ADR-017`) |

The model clears the coin flip (Brier 0.3329) and **fails the bar**, in every partition
tested. `ADR-018` retired the conditional claim on this evidence; `PRD.md §1` now promises
the base rate instead.

⚠ **Mean edge understates it, and skill is the honest statistic.** Edge is a first moment
and Brier skill is a second moment; they disagree in sign on 9 of 15 eras. The model
deviates from the base rate in *both* directions, averaging to nearly nothing, while the
deviations carry no information about the outcome. So "edge ≈ 0 means the engine adds
nothing" is too kind — the engine moves away from the base rate without information.
**`/performance` reports skill beside edge**, never edge alone.

#### What "base rate" means, in one computation only (`ADR-020`)

It is `pointInTimeBaseRates`: the unconditional frequency over the **eligible pool at the
query date** — conditions 1–4 of §4, unconditioned — computed by the same
`eligibleCandidates` the search uses, so edge's numerator and denominator are one
population under one predicate.

**This is now also the number the product publishes.** Until `G3` there were two: display
was to read the all-history `base_rates` materialised view, and only the backtest computed
point-in-time. `ADR-020` retired the view from the display path, because only the
point-in-time number has ever been measured, and because the two differ by **7.35pp** on
PLTR — the youngest ticker, a third of whose history precedes the bar-500 eligibility
floor. Using the view inside the backtest remains a look-ahead leak and remains forbidden
three ways (`BACK-004`: no connection, a runtime guard, and `test/base-rates.test.ts`).

#### The interval on a backtest mean (`BACK-010`, `ADR-022`)

421,659 overlapping predictions are not 421,659 independent observations. Treating them as
such would be the `n` vs `n_eff` error of §5.2 committed one level up. `backtest_metrics.
edge_ci_low` / `edge_ci_high` therefore hold a **percentile cluster bootstrap** over
disjoint blocks of `L` trading days. That is `ADR-020`'s unit, with `L` = the longest
horizon in the row, and blocks shared across tickers because of §11.3. It was
pre-registered before it was run, and no interval is stored on fewer than 10 blocks (§7).

| pooled | mean edge | 95% interval |
|---|---|---|
| cluster bootstrap, 176 blocks of 60 days | **−0.30pp** | **−0.67 to +0.08pp** |
| naive, every row independent | −0.30pp | −0.34 to −0.27pp — 11.4× narrower |

**The mean edge is indistinguishable from zero.** The naive interval would have reported a
significant negative edge. The error would have changed the conclusion, not just the width.

⚠ **The stored interval is a LOWER BOUND on the uncertainty.** An edge has no outcome
window: `p̂ − base rate` is computed from data before `t`, so its dependence comes from how
slowly the features move, and nothing bounds that at `H`. The pre-registered check found
the bootstrap SE still rising at `2L` and `4L`: 1.61× at `4L` on the pooled row, and above
its noise in all 36 cells. So the `H`-bar unit is too short for edge. `/performance` presents
the interval as a lower bound and never prints the naive one. Sizing it properly is
`ADR-022`'s open decision. An interval excluding zero is an offset from the base rate, not
information; skill is that statistic.

---

## 11. Known limitations — published, not buried

These appear verbatim on `/methodology`.

0. **Conditioning does not work here, and we measured it.** The similarity engine — the
   feature vector, the neighbourhood, the analogue selection — does not beat each stock's
   own unconditional frequency. Skill **−5.09%** over 421,659 walk-forward predictions,
   negative in every ticker and every era. It is still computed and still shown, as a
   disclosed negative. The number the product publishes is the base rate. This is the
   first limitation because it is the largest, and because `ADR-018` chose to publish it
   rather than ship the claim it refutes.
1. **Survivorship bias.** The universe is 12 companies that succeeded. Their history
   systematically excludes failure. Probabilities are conditional on "this company is
   still a mega-cap in 2026" — a fact not available at the analogue's date.
2. **Non-stationarity.** A 2008 analogue may describe a market that no longer exists.
   v1 applies no recency weighting; era breakdown is published instead so the user can
   judge.
3. **Correlated universe.** These names co-move heavily. Cross-stock evidence would be
   less independent than it looks — which is why §4 restricts to same-stock pools.
4. **Multiple comparisons.** 4 horizons × 4 targets × 12 tickers = 192 combinations.
   Some will look excellent by chance alone. Calibration across all of them, not the
   best cell, is the honest scoreboard.
5. **Regime coverage.** Daily bars from ~2000 include roughly three major drawdowns.
   That is a small sample of *market regimes*, however many bars it contains.
6. **Not causal.** Similar indicator readings are not a cause of subsequent returns.
   This is pattern frequency, and nothing here identifies a mechanism.
7. **Adjustment dependency.** Everything rests on Tiingo's corporate action data being
   right. `DATA_INTEGRITY.md` specifies the independent reconciliation that checks it.
8. **Big falls come in bunches, so the downside-tail intervals have the least margin.**
   The published intervals treat outcome windows more than one horizon apart as
   independent. Tested over 432 surfaces (`ADR-023`), that holds with room to spare almost
   everywhere. But crashes cluster. For the −10% touch at short horizons on the most
   volatile names — AMZN and NVDA at 7 and 14 trading days — the true uncertainty is at
   least 11–24% wider than the interval shown. Read those intervals as narrower than the
   truth. Added 2026-09-11 at the owner's request.

---

## 12. Versioning

Every stored prediction carries `model_version`, `feature_version`, `dataset_version`.

Bump `model_version` when scoring, selection, or probability logic changes.
Bump `feature_version` when the feature set, mapping, or weights change.
`dataset_version` is the ingestion run id.

**Never mutate or delete historical predictions.** A wrong past prediction is evidence
about the model and it stays. Superseding is done by writing a new version alongside
(`PRD2 §56`, retained in full).
