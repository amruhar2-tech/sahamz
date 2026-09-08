# MarketLens

## Product Requirements Document & AI Development Specification

**Version:** 1.0
**Status:** Development Planning
**Product Type:** Historical Stock Analysis & Probability Dashboard
**Primary Users:** Beginner investors, retail investors, analysts, and technically curious users
**Primary Language:** Indonesian
**Initial Market Coverage:** US Stocks + Indonesian Stocks

---

# 1. Product Overview

MarketLens adalah dashboard analisis saham berbasis data historis yang bertujuan menjawab pertanyaan sederhana:

> **"Berdasarkan kondisi saham hari ini, apa yang biasanya terjadi pada kondisi yang mirip di masa lalu?"**

MarketLens tidak ditujukan untuk menggantikan keputusan investasi manusia.

Produk ini juga tidak boleh memberikan kesan bahwa prediksi merupakan kepastian.

Fokus utama produk adalah:

1. Mengumpulkan data historis saham.
2. Menghitung indikator teknikal.
3. Mencari kondisi historis yang mirip dengan kondisi saat ini.
4. Mengukur hasil yang terjadi setelah kondisi tersebut.
5. Menghasilkan probabilitas berbasis historical evidence.
6. Melakukan walk-forward backtesting.
7. Mengukur seberapa sering prediksi benar.
8. Mengukur calibration dari probabilitas yang diberikan.
9. Menampilkan hasil dalam bahasa sederhana sehingga dapat dipahami pengguna non-teknis.

Prinsip utama:

> **Evidence first, prediction second.**

MarketLens tidak boleh menjual "AI prediction" sebagai sesuatu yang ajaib.

---

# 2. Product Philosophy

MarketLens harus terasa seperti:

* financial research tool
* analytical dashboard
* professional terminal yang disederhanakan
* evidence-based decision support

MarketLens tidak boleh terasa seperti:

* crypto gambling dashboard
* "AI stock guru"
* trading bot
* flashy AI SaaS
* dashboard penuh gradient dan glassmorphism
* aplikasi yang memberikan angka probabilitas tanpa menjelaskan asalnya

Hindari:

* "AI POWERED"
* "BUY NOW"
* "GUARANTEED"
* "95% ACCURACY"
* confidence score tanpa definisi
* prediksi tanpa sample size
* probability tanpa time horizon

---

# 3. Target User

## Primary User

Orang yang ingin mengetahui:

> "Kalau kondisi saham sekarang pernah terjadi sebelumnya, biasanya setelah itu harganya bagaimana?"

Tetapi tidak ingin membaca:

* RSI divergence
* MACD histogram
* ATR
* Bollinger Band
* stochastic oscillator

tanpa penjelasan.

## Secondary User

Pengguna yang sudah memahami technical analysis dan ingin membuka detail perhitungan.

---

# 4. Core User Experience

Ketika user membuka suatu saham, informasi utama harus dapat dipahami dalam beberapa detik.

Contoh:

## NVIDIA

### Historical Direction

**Cenderung naik**

**72 / 100**

Berdasarkan kondisi historis yang mirip dengan kondisi saat ini.

### Apa yang biasanya terjadi?

Dalam 30 hari setelah kondisi serupa:

* Naik ≥ 5%: **64%**
* Bergerak ±5%: **21%**
* Turun ≥ 5%: **15%**

### Probability

**64%**

Probability harga mencapai +5% dalam 30 hari.

### Historical Evidence

**1,284 kondisi historis yang mirip**

### Prediction Track Record

Prediksi dengan probabilitas 60–70% sebelumnya:

**67% benar**

### Important

Probabilitas bukan jaminan.

---

# 5. Core Product Question

Semua fitur utama harus mendukung pertanyaan:

> "Apa yang biasanya terjadi setelah kondisi seperti sekarang muncul?"

Bukan:

> "Apakah saham ini pasti naik?"

---

# 6. MVP Scope

MVP harus fokus pada beberapa saham terlebih dahulu.

Initial watchlist:

### US

* NVDA
* GOOGL
* WDC
* AMD
* AVGO
* TSLA
* PLTR
* AMZN
* META

### Indonesia

* BBCA
* BBRI
* BMRI
* TLKM
* MUTU
* ANTM
* GOTO
* MDKA
* BRPT
* PTBA

Jumlah awal:

**10–20 saham.**

Jangan membangun sistem untuk seluruh pasar pada tahap pertama.

---

# 7. Historical Data

Historical data merupakan fondasi utama sistem.

Data harus disimpan secara lokal dalam database.

Dashboard tidak boleh mengambil seluruh historical data langsung dari external API setiap kali user membuka halaman.

Architecture:

External Data Provider
→ Data Ingestion
→ Validation
→ Normalization
→ PostgreSQL
→ Indicator Engine
→ Historical Analysis
→ Backtesting
→ Dashboard

---

# 8. Data Requirements

Minimal daily OHLCV:

* Date
* Open
* High
* Low
* Close
* Adjusted Close
* Volume

Jika tersedia:

* Dividend
* Split
* Corporate action

Data harus memperhatikan stock split dan dividend adjustment.

Historical data harus memiliki timestamp/date yang konsisten.

---

# 9. Data Provider

Data provider harus dipisahkan dari application logic menggunakan adapter/interface.

Contoh:

```text
MarketDataProvider
    ├── AlphaVantageProvider
    ├── TwelveDataProvider
    └── FutureProvider
```

Tujuannya agar provider dapat diganti tanpa mengubah seluruh aplikasi.

Provider harus mendukung:

* historical daily data
* OHLCV
* corporate actions jika tersedia
* ticker metadata

Data provider harus memiliki rate-limit handling.

---

# 10. Database

Use:

**PostgreSQL**

Core tables:

```text
stocks
price_history
indicators
historical_patterns
predictions
prediction_results
backtest_runs
backtest_metrics
data_sources
model_versions
```

## stocks

```text
id
ticker
exchange
name
currency
sector
active
created_at
updated_at
```

## price_history

```text
id
stock_id
date
open
high
low
close
adjusted_close
volume
source
created_at
```

Unique constraint:

```text
(stock_id, date)
```

## indicators

```text
id
stock_id
date

sma20
sma50
sma200

ema20
ema50

rsi14
macd
macd_signal
macd_histogram

atr14
volatility30

relative_volume

bb_upper
bb_middle
bb_lower

return_7d
return_14d
return_30d

distance_from_52w_high
distance_from_52w_low
```

---

# 11. Technical Indicators

MVP:

## Trend

* SMA 20
* SMA 50
* SMA 200
* EMA 20
* EMA 50

## Momentum

* RSI 14
* MACD
* Rate of Change

## Volatility

* ATR 14
* Historical Volatility
* Bollinger Bands

## Volume

* Volume
* Average Volume
* Relative Volume
* OBV

## Position

* 52-week high
* 52-week low
* Distance from 52-week high
* Distance from 52-week low

---

# 12. Indicator Philosophy

Indicators are not predictions by themselves.

For example:

RSI = 72

does NOT mean:

> "There is a 72% probability the stock will fall."

Instead:

> "RSI is currently high, which historically may correspond to certain subsequent price behavior."

The system must distinguish:

```text
Indicator
↓
Historical condition
↓
Historical outcomes
↓
Probability
```

---

# 13. Historical Similarity Engine

The core analytical engine.

The system identifies historical dates where the market condition resembles the current condition.

Example current state:

```text
RSI = 67
Price above SMA50
SMA50 above SMA200
Volume = 1.4x average
30D return = +8%
Volatility = high
```

Search historical data for similar states.

The similarity engine should use normalized features rather than exact values.

Example:

```text
RSI similarity
Trend similarity
Momentum similarity
Volume similarity
Volatility similarity
Price-position similarity
```

Each historical observation receives a similarity score.

Example:

```text
Historical Date     Similarity
2024-03-12          94%
2023-08-19          91%
2022-06-14          89%
...
```

---

# 14. Outcome Definitions

Every prediction must have an explicit target.

Example:

### Target

"Probability of reaching +5% within 30 trading days."

Possible outcomes:

```text
+5% reached
+5% not reached
```

Additional outcomes:

```text
+10% reached
-5% reached
-10% reached
```

Time horizons:

* 7 trading days
* 14 trading days
* 30 trading days
* 60 trading days

Do not present probability without specifying the time horizon.

---

# 15. Probability of Touch

MarketLens should distinguish:

## Probability of Touch

Probability that price reaches a specific target at any point during the selected horizon.

Example:

> Probability of touching +5% within 30 trading days: 64%.

## Probability of Ending Above

Probability that price finishes the period above the target.

These are different metrics and must never be mixed.

---

# 16. Direction Score

MarketLens should provide a simplified score:

```text
Direction Score: 72 / 100
```

The score summarizes historical evidence.

Possible inputs:

* historical pattern outcomes
* trend
* momentum
* volume
* volatility
* support/resistance
* price position

However:

**Weights must not be arbitrarily invented.**

Weights should eventually be determined through historical validation/backtesting.

The system must store:

```text
model_version
feature_version
weight_version
```

for every prediction.

---

# 17. Prediction Output

Every prediction record should contain:

```text
stock
prediction_date
horizon
target
direction
probability
sample_size
model_version
feature_version
```

Example:

```text
NVDA
2026-09-08
30 trading days
+5%
UP
64%
1284
model-v1
features-v1
```

---

# 18. Walk-Forward Backtesting

This is mandatory.

Historical data must be treated as if the system were living in the past.

Example:

```text
Historical Date: 2023-01-10

Use data available until:
2023-01-10

Generate prediction.

Then move forward 30 trading days.

Evaluate actual outcome.

Repeat.
```

Never use future information when generating historical predictions.

This prevents look-ahead bias.

---

# 19. Prediction Evaluation

Every historical prediction becomes a record.

Example:

```text
prediction:
probability = 70%
target = +5%
horizon = 30 days
```

After 30 trading days:

```text
actual result:
+7.3%

correct = true
```

Store:

```text
prediction_id
actual_return
actual_direction
target_reached
correct
evaluation_date
```

---

# 20. Metrics

Do not use accuracy alone.

The system should calculate:

### Accuracy

Percentage of predictions that were correct.

### Precision

Of predictions classified as UP, how many actually went UP?

### Recall

How many actual UP situations were successfully identified?

### Win Rate

Percentage of positive outcomes.

### Calibration

If the model says:

```text
60–70%
```

then the actual success rate should ideally be close to:

```text
60–70%
```

Example:

```text
Predicted probability    Actual success

50–59%                   54%
60–69%                   65%
70–79%                   72%
80–89%                   84%
```

This is more meaningful than simply saying:

> "Our model is 72% accurate."

---

# 21. Sample Size

Every probability must show its sample size.

Bad:

> 68% probability.

Good:

> 68% probability
> Based on 1,284 similar historical cases.

Very small samples must be explicitly warned.

Example:

```text
Probability: 80%

⚠ Limited evidence
Based on only 12 historical cases.
```

---

# 22. Benchmarking

Backtesting must compare MarketLens against simple baselines.

Minimum:

```text
MarketLens
Buy & Hold
Always Up
Always Down
Random
```

For Indonesian stocks, optionally:

```text
IHSG benchmark
```

For US stocks:

```text
S&P 500 benchmark
```

The system must not claim superiority merely because its prediction accuracy is above 50%.

---

# 23. Dashboard Information Architecture

Main stock page:

```text
Stock Header

↓
Current Direction

↓
Historical Outcome Summary

↓
Target Probability

↓
Historical Evidence

↓
Why?

↓
Price Chart

↓
Technical Indicators

↓
Backtest Performance

↓
Detailed Data
```

---

# 24. Main Dashboard

Main dashboard contains:

```text
Watchlist
Market Overview
Top Historical Opportunities
Recent Signals
Prediction Performance
Data Status
```

Each stock card should show:

```text
Ticker
Price
Direction Score
Historical Direction
Probability
Target
Horizon
Sample Size
```

---

# 25. Stock Detail Page

Example:

```text
NVDA

$XXX.XX

Historical Direction
72 / 100
Cenderung naik

Probability
64%
Mencapai +5% dalam 30 hari

Evidence
1,284 kondisi historis

Historical Accuracy
67%

--------------------------------

Apa yang biasanya terjadi?

[Outcome Distribution]

--------------------------------

Kenapa?

Trend: Positif
Momentum: Positif
Volume: Tinggi
Volatility: Tinggi

--------------------------------

Price Chart

--------------------------------

Historical Similar Cases

--------------------------------

Backtest

--------------------------------

Technical Details
```

---

# 26. Explain Mode

Every complex metric should have a simple explanation.

Example:

### RSI 67

Technical explanation:

> RSI mengukur seberapa kuat pergerakan harga naik dibandingkan turun dalam periode tertentu.

Beginner explanation:

> Bayangkan harga saham seperti bola yang terus didorong. RSI mencoba mengukur seberapa kuat dorongan ke atas dibandingkan dorongan ke bawah.

---

# 27. Probability Explanation

Example:

```text
64% probability
```

Clicking it should show:

> Dalam 1.284 kondisi historis yang mirip dengan kondisi sekarang, harga mencapai target +5% dalam 30 hari sebanyak sekitar 64% dari kasus tersebut.

This is much better than:

> AI predicts 64%.

---

# 28. Accuracy Explanation

Example:

```text
67% historical accuracy
```

Explanation:

> Dari prediksi sebelumnya dengan probabilitas 60–70%, sekitar 67% menghasilkan outcome yang sesuai dengan prediksi.

Also display:

```text
Sample size: 312 predictions
```

---

# 29. Technical Details

Advanced users can expand:

```text
RSI
MACD
SMA20
SMA50
SMA200
ATR
Volatility
RVOL
52W Position
Support
Resistance
```

Technical information should be hidden behind progressive disclosure.

Beginner users should not be forced to understand technical analysis.

---

# 30. UI/UX Design Direction

Design target:

**Professional financial research dashboard.**

Visual references:

* Bloomberg-style information density
* Linear-style clarity
* Stripe-style visual hierarchy
* Modern financial analytics applications

Do not copy any specific product.

Design characteristics:

* restrained
* professional
* dense but readable
* strong typography
* neutral background
* subtle borders
* limited shadows
* restrained colors
* clear hierarchy
* minimal animation

Avoid:

* purple AI gradients
* glassmorphism
* excessive rounded cards
* giant hero sections
* excessive badges
* floating blobs
* excessive animation
* emoji icons
* "AI MAGIC" branding

---

# 31. Design System

Use semantic design tokens.

Examples:

```text
background
surface
surface-raised
border
text-primary
text-secondary
text-muted

positive
negative
warning
info

accent
focus
selection
```

Typography must prioritize readability.

Spacing should follow a consistent scale.

Icons should come from one consistent SVG icon system.

---

# 32. UI/UX Skills

Development should use:

1. `frontend-design`
2. `ui-ux-pro-max`

Responsibilities:

### frontend-design

Responsible for:

* visual direction
* design language
* typography
* color system
* visual hierarchy
* distinctive product identity

### ui-ux-pro-max

Responsible for:

* accessibility
* interaction behavior
* responsive layout
* chart UX
* table UX
* states
* keyboard navigation
* UX quality checks

These skills are complementary rather than redundant. UIUX Pro Max explicitly recommends combining UX/interaction guidance with frontend-design's aesthetic direction.

---

# 33. Technology Stack

## Frontend

```text
React
TypeScript
Vite
Tailwind CSS
shadcn/ui
Lightweight Charts
```

## Backend

```text
Node.js
TypeScript
Fastify or Express
```

Prefer Fastify if performance and structured APIs become important.

## Database

```text
PostgreSQL
```

## Statistical / Backtesting

Initially:

```text
TypeScript
```

If statistical complexity increases:

```text
Python
```

Do not create microservices unnecessarily.

---

# 34. Architecture

```text
                External Data Providers
                         │
                         ▼
                  Data Ingestion
                         │
                         ▼
                    Validation
                         │
                         ▼
                   PostgreSQL
                         │
              ┌──────────┴──────────┐
              ▼                     ▼
       Indicator Engine      Historical Engine
              │                     │
              └──────────┬──────────┘
                         ▼
                 Probability Engine
                         │
                         ▼
                  Backtest Engine
                         │
                         ▼
                      API
                         │
                         ▼
                    React App
```

---

# 35. Backend Principles

Backend must separate:

```text
Data acquisition
Data normalization
Indicator calculation
Historical analysis
Prediction
Backtesting
API
```

Do not put all business logic inside API controllers.

---

# 36. Data Pipeline

Pipeline:

```text
Fetch
↓
Validate
↓
Normalize
↓
Deduplicate
↓
Store
↓
Calculate indicators
↓
Generate historical features
↓
Run analysis
↓
Run backtest
```

Every pipeline stage should be repeatable.

---

# 37. Data Validation

Validate:

* missing dates
* duplicate records
* invalid OHLC
* negative volume
* impossible price relationships
* missing trading days
* suspicious price jumps
* split adjustments
* stale data

Example:

```text
Low <= Open
Low <= Close
High >= Open
High >= Close
```

---

# 38. API

Example:

```text
GET /api/stocks
GET /api/stocks/:ticker
GET /api/stocks/:ticker/price
GET /api/stocks/:ticker/indicators
GET /api/stocks/:ticker/probability
GET /api/stocks/:ticker/history
GET /api/stocks/:ticker/backtest
GET /api/predictions
GET /api/system/data-status
```

---

# 39. API Response Principle

API should return explainable structured data.

Example:

```json
{
  "ticker": "NVDA",
  "direction": "UP",
  "directionScore": 72,
  "probability": {
    "target": 0.05,
    "horizonDays": 30,
    "value": 0.64,
    "sampleSize": 1284
  }
}
```

---

# 40. Model Versioning

Every prediction must have:

```text
model_version
feature_version
data_version
```

Example:

```text
model-v1
features-v1
dataset-2026-09-08
```

This allows historical results to remain reproducible.

---

# 41. Reproducibility

The same input dataset + same model version must produce the same output unless randomness is explicitly part of the model.

Random processes must use deterministic seeds where practical.

---

# 42. Security

Never expose:

* API keys
* database credentials
* provider credentials

Frontend must never directly access private market-data API credentials.

Use:

```text
.env
.env.example
```

`.env.example` must contain placeholders only.

---

# 43. Performance

MVP target:

* dashboard initial load < 2 seconds on cached data
* stock detail page < 2 seconds on cached data
* charts should not request thousands of rows unnecessarily
* expensive calculations run asynchronously
* indicators are precomputed

Do not calculate all historical indicators every time the user opens a page.

---

# 44. Caching

Cache:

* stock metadata
* latest price
* indicators
* probability calculations
* backtest results

Invalidate cache when:

```text
new market data arrives
model version changes
feature version changes
```

---

# 45. Development Strategy

Development is intentionally divided into:

```text
Planning
Implementation
Verification
Review
```

The project will use two AI roles.

---

# 46. AI Development Architecture

## Fable

Role:

**Planner / Architect / Senior Reviewer**

Fable is responsible for:

* understanding the PRD
* decomposing features
* deciding implementation sequence
* defining architecture
* identifying dependencies
* identifying risks
* generating implementation plans
* reviewing major architectural decisions
* reviewing completed milestones
* replanning when requirements change

Fable should NOT be the default implementation model.

---

# 47. Sonnet

Role:

**Primary Implementation Agent**

Sonnet is responsible for:

* writing code
* modifying files
* implementing planned tasks
* writing tests
* fixing straightforward bugs
* refactoring
* implementing UI components
* implementing API endpoints
* implementing database migrations
* running tests
* reporting implementation status

Sonnet must follow Fable's approved plan.

---

# 48. AI Workflow

Standard workflow:

```text
PRD
 ↓
Fable
 ↓
Architecture
 ↓
Feature Breakdown
 ↓
Implementation Plan
 ↓
Sonnet
 ↓
Implementation
 ↓
Tests
 ↓
Verification
 ↓
Fable Review
 ↓
Next Plan
```

Do NOT send the entire project to Sonnet with:

> "Build everything."

Instead:

```text
Plan → Task → Implement → Test → Review → Next Task
```

---

# 49. Fable Output Contract

Every Fable planning session should produce:

```text
PLAN.md
```

Containing:

```text
Objective
Scope
Dependencies
Files to create
Files to modify
Database changes
API changes
UI changes
Tests
Acceptance criteria
Risks
Implementation order
```

Fable should avoid unnecessary code unless code is required to clarify architecture.

---

# 50. Sonnet Input Contract

Sonnet receives:

```text
PRD
Relevant architecture documentation
Current implementation plan
Specific task
Acceptance criteria
Relevant files
```

Sonnet should not reinterpret the entire product.

Its job is to execute the task.

---

# 51. Sonnet Rules

Sonnet must:

1. Read relevant existing files before editing.
2. Follow existing architecture.
3. Avoid unnecessary dependencies.
4. Avoid unrelated refactors.
5. Avoid changing APIs without justification.
6. Run relevant tests.
7. Report changed files.
8. Report tests performed.
9. Report unresolved issues.
10. Never silently change product requirements.

---

# 52. When to Escalate from Sonnet to Fable

Escalate to Fable when:

* architecture must change
* database schema requires major redesign
* multiple modules conflict
* requirements are ambiguous
* performance problem requires architectural changes
* backtesting methodology changes
* probability methodology changes
* model versioning changes
* major UI information architecture changes
* Sonnet repeatedly fails the same problem

Do not waste expensive planning/reasoning on trivial bugs.

Humanity has somehow invented meetings for this exact problem. We can do better.

---

# 53. Development Phases

## Phase 0 — Foundation

Deliver:

* repository
* project structure
* TypeScript
* React
* Tailwind
* shadcn/ui
* PostgreSQL
* environment configuration
* CI
* basic documentation

---

## Phase 1 — Data Layer

Deliver:

* stocks table
* price_history
* provider adapter
* ingestion script
* validation
* historical data import
* data status dashboard

Acceptance:

* all initial stocks have valid historical data
* duplicate records impossible
* invalid OHLC rejected
* ingestion can be rerun safely

---

## Phase 2 — Indicator Engine

Implement:

* SMA
* EMA
* RSI
* MACD
* ATR
* Bollinger Bands
* volatility
* RVOL
* 52-week position
* returns

Acceptance:

* calculations verified against known references
* deterministic
* stored in database

---

## Phase 3 — Historical Similarity

Implement:

* feature normalization
* similarity scoring
* historical matching
* configurable similarity threshold
* sample size calculation

Acceptance:

* current state can retrieve historical analogues
* no future data leakage

---

## Phase 4 — Probability Engine

Implement:

* probability of touch
* probability of ending above target
* +5%
* +10%
* -5%
* -10%
* 7D
* 14D
* 30D
* 60D

Acceptance:

Every probability contains:

```text
target
horizon
sample size
calculation method
```

---

## Phase 5 — Backtesting

Implement:

* walk-forward simulation
* prediction storage
* outcome evaluation
* accuracy
* precision
* recall
* calibration
* benchmark comparison

Acceptance:

* no look-ahead bias
* historical predictions reproducible
* sample size displayed
* model version stored

---

## Phase 6 — Dashboard

Implement:

* watchlist
* stock detail
* direction score
* probability
* historical outcomes
* explain mode
* charts
* indicators
* backtest performance

---

## Phase 7 — UX Polish

Apply:

* frontend-design
* ui-ux-pro-max
* accessibility
* responsive layout
* loading states
* error states
* empty states
* keyboard navigation
* chart usability
* visual consistency

---

# 54. Testing Strategy

## Unit Tests

For:

* indicator calculations
* probability calculations
* similarity scoring
* outcome calculations

## Integration Tests

For:

* ingestion
* database
* API
* prediction pipeline

## Backtest Tests

Verify:

* no future data access
* correct horizon
* correct target
* correct outcome
* correct sample size

## Frontend Tests

Verify:

* dashboard rendering
* filters
* charts
* loading states
* error states

---

# 55. Acceptance Criteria

The MVP is considered complete when:

### Data

* 10–20 stocks available
* historical daily data stored
* data validated
* ingestion repeatable

### Analytics

* indicators calculated
* historical similarity working
* probability calculation working
* sample size displayed

### Backtesting

* walk-forward backtest working
* predictions stored
* outcomes stored
* accuracy calculated
* calibration calculated
* benchmarks calculated

### UX

* beginner can understand main result
* technical details remain available
* no unexplained probability
* no misleading confidence claims
* responsive dashboard
* professional visual design

---

# 56. Important Product Constraints

Never:

* claim certainty
* present probability without horizon
* present probability without sample size
* call raw score "confidence"
* hide poor historical performance
* delete failed predictions
* modify historical predictions without versioning
* use future information in backtesting
* fabricate data
* silently change methodology

---

# 57. Transparency

The dashboard must make it possible to answer:

> "Where did this number come from?"

For every probability:

```text
Probability
↓
Number of historical cases
↓
Similarity criteria
↓
Outcome definition
↓
Time horizon
↓
Model version
```

---

# 58. Failure States

If data is insufficient:

```text
Insufficient historical evidence.
```

If sample size is small:

```text
Limited evidence.
Only 12 similar historical cases found.
```

If data is stale:

```text
Market data may be outdated.
Last updated: ...
```

If calculation fails:

Never show a fabricated value.

Show:

```text
Data unavailable.
```

---

# 59. Future Features

Not part of MVP:

* intraday data
* options
* implied volatility
* news sentiment
* earnings analysis
* SEC filings
* financial statement analysis
* portfolio management
* alerts
* broker integration
* automated trading
* ML models
* LLM-generated investment reports

These may be added only after the historical engine is validated.

---

# 60. Future Machine Learning

ML should NOT be added simply because it sounds impressive.

Before adding ML, compare it against:

* historical frequency
* logistic regression
* simple statistical models
* baseline strategies

If a complex ML model cannot outperform simple baselines after proper out-of-sample testing, keep the simpler model.

---

# 61. Documentation Structure

Repository should contain:

```text
/docs
    PRD.md
    ARCHITECTURE.md
    DATA_MODEL.md
    API.md
    BACKTESTING.md
    METHODOLOGY.md
    DESIGN_SYSTEM.md
    AI_DEVELOPMENT.md
    DECISIONS.md

/plans
    current-plan.md
    completed/

/src
...
```

---

# 62. Decision Log

Architectural decisions should be recorded in:

```text
/docs/DECISIONS.md
```

Example:

```text
Decision:
Use PostgreSQL for historical market data.

Reason:
Need structured queries, reproducibility, relational integrity,
and local analytical workloads.

Alternatives:
DuckDB
SQLite
Supabase

Status:
Accepted
```

---

# 63. AI Task Management

Tasks should use IDs:

```text
DATA-001
DATA-002

IND-001
IND-002

HIST-001
HIST-002

PROB-001

BACK-001

UI-001

API-001
```

Each task contains:

```text
ID
Title
Objective
Dependencies
Files
Implementation notes
Acceptance criteria
Tests
Status
```

---

# 64. Task Status

Allowed states:

```text
BACKLOG
PLANNED
IN_PROGRESS
BLOCKED
REVIEW
DONE
```

Only Fable may substantially change task scope.

Sonnet may mark a task blocked if implementation requires architectural clarification.

---

# 65. AI Token Optimization Strategy

Primary objective:

**Use expensive reasoning only where it creates value.**

Fable:

* architecture
* decomposition
* difficult reasoning
* methodology
* review
* replanning

Sonnet:

* implementation
* routine debugging
* tests
* CRUD
* UI components
* migrations
* refactoring

Avoid sending the complete PRD repeatedly if unnecessary.

Use hierarchical context:

```text
PRD
 ↓
Architecture
 ↓
Feature Plan
 ↓
Task
 ↓
Relevant Files
```

For normal implementation tasks, Sonnet should receive only the context required for that task.

---

# 66. Context Management

Maintain concise source-of-truth documents.

Recommended hierarchy:

```text
PRD.md
    ↓
ARCHITECTURE.md
    ↓
METHODOLOGY.md
    ↓
current-plan.md
    ↓
task
```

Do not create huge duplicated documents.

The same requirement should have one canonical location.

---

# 67. Fable Planning Prompt Contract

Fable should behave as:

```text
You are the senior product architect and planning agent.

Your job is NOT to implement the entire project.

Your job is to:
1. Understand the PRD.
2. Inspect the current repository.
3. Determine the current project state.
4. Identify the smallest useful next milestone.
5. Break it into executable tasks.
6. Identify dependencies and risks.
7. Define acceptance criteria.
8. Produce an implementation plan for Sonnet.
9. Avoid unnecessary architectural complexity.

Do not invent requirements.

When requirements are ambiguous, identify the ambiguity
and choose the smallest safe assumption.

Prefer simple architecture over premature abstraction.
```

---

# 68. Sonnet Execution Prompt Contract

Sonnet should behave as:

```text
You are the implementation agent.

Follow the approved implementation plan.

Before editing:
1. Inspect the relevant files.
2. Understand existing patterns.
3. Confirm the task scope.

During implementation:
1. Make the smallest correct change.
2. Follow existing architecture.
3. Avoid unrelated refactoring.
4. Do not introduce dependencies unless necessary.
5. Preserve backward compatibility where practical.

After implementation:
1. Run relevant tests.
2. Fix failures caused by your changes.
3. Report modified files.
4. Report tests executed.
5. Report unresolved issues.
6. Do not change requirements.

If implementation requires architectural decisions outside
the approved plan, stop and report the issue rather than
inventing a new architecture.
```

---

# 69. Definition of Done

A task is DONE only when:

```text
[ ] Implementation complete
[ ] Acceptance criteria satisfied
[ ] Relevant tests pass
[ ] No obvious regression
[ ] No unnecessary dependencies
[ ] Documentation updated if necessary
[ ] Code follows existing architecture
[ ] No secrets exposed
```

---

# 70. Product Success Metrics

MVP success should NOT be measured by:

> "How accurate is the prediction?"

alone.

Measure:

### Data quality

* data completeness
* ingestion success rate
* validation failure rate

### Prediction quality

* calibration
* accuracy
* precision
* recall
* benchmark performance

### Statistical reliability

* sample size
* out-of-sample performance
* stability across periods
* performance across stocks

### UX

* time to understand a stock
* percentage of users who understand probability explanation
* dashboard error rate

---

# 71. Final Product Principle

MarketLens should always prefer:

```text
Evidence > Hype
Historical data > Guess
Calibration > Marketing accuracy
Simple explanation > Technical jargon
Reproducibility > Magic
Validation > Assumption
```

The system is not designed to predict the future with certainty.

It is designed to answer:

> **"When the market looked like this before, what usually happened next?"**

That is the central product promise.

---

# 72. Initial Development Order

The recommended implementation order is:

```text
1. Repository + project foundation

2. PostgreSQL schema

3. Market data provider

4. Historical data ingestion

5. Data validation

6. Indicator engine

7. Historical feature generation

8. Historical similarity engine

9. Probability engine

10. Walk-forward backtesting

11. Prediction evaluation

12. API

13. Dashboard shell

14. Stock detail page

15. Explain Mode

16. Backtest visualization

17. UX/accessibility pass

18. Performance optimization

19. Final validation
```

Do not build the beautiful dashboard before the data and methodology are trustworthy.

A beautiful chart displaying statistically questionable nonsense is still nonsense, just with better typography.
