# AI STOCK INTELLIGENCE DASHBOARD

## Master PRD + Autonomous Implementation Instructions

You are acting as a senior full-stack engineer, DevOps engineer, product designer, and UI/UX designer.

Your job is to DESIGN, IMPLEMENT, TEST, COMMIT, PUSH, BUILD, and DEPLOY this application directly from my VSCode environment.

Do not merely give me code snippets or instructions.

You are expected to inspect the existing environment, make the changes directly in the workspace, test them, commit them to GitHub, configure CI/CD, and deploy the production application to my VPS.

---

# 1. PRODUCT

Build a premium stock intelligence dashboard focused on making stock-market information understandable to an ordinary person, including someone with very little financial knowledge.

The dashboard should monitor stocks such as:

* Google / Alphabet (GOOGL, GOOG)
* NVIDIA (NVDA)
* Intel (INTC)
* Apple (AAPL)
* Microsoft (MSFT)
* Amazon (AMZN)
* Meta (META)
* Tesla (TSLA)

The architecture MUST allow additional symbols to be added later without rewriting the application.

The product should answer, in extremely simple language:

> "What is happening?"

> "Is this stock currently interesting?"

> "Where could an entry make sense?"

> "Where could an exit make sense?"

> "What has happened historically?"

> "What is the current momentum?"

> "What are the possible next movements?"

The product must NOT pretend that predictions are certain.

Use probability, confidence, scenarios, historical statistics, and clearly stated assumptions.

Never display a recommendation as guaranteed profit.

---

# 2. IMPORTANT DATA POLICY

DO NOT scrape TradingView.

DO NOT reverse engineer TradingView websocket connections.

DO NOT use undocumented TradingView APIs.

DO NOT use TradingView data as a hidden backend feed for an automated decision engine.

TradingView should be treated primarily as a DISPLAY / CHARTING integration.

If TradingView widgets are used, use their official embedding mechanism.

For the analytical backend, use a legitimate market-data provider/API that explicitly permits the intended usage.

The market-data provider must be abstracted behind an internal interface such as:

MarketDataProvider

so that the provider can be changed later.

Example:

interface MarketDataProvider {
getQuote(symbol)
getHistoricalPrices(symbol, timeframe)
getIntradayPrices(symbol, timeframe)
getFundamentals(symbol)
}

Do not tightly couple the application to a single provider.

If no API credentials currently exist:

1. Build the complete provider abstraction.
2. Implement a mock/demo provider for development.
3. Make production configuration require environment variables.
4. Do NOT hardcode API keys.
5. Do NOT invent live data.

TradingView charts/widgets may be used independently for visual market display.

---

# 3. DOMAIN

Production domain:

https://dashboard.amruhar.space

Use this as the primary production URL.

Do not use:

https://amruhar.space/dashboard

unless there is a technical reason discovered during deployment that makes the subdomain impossible.

Configure HTTPS.

Configure the reverse proxy appropriately.

The application must work correctly through the domain rather than only through localhost.

---

# 4. USER EXPERIENCE PRINCIPLE

The most important requirement is:

## NO AI SLOP.

Do not create a generic AI dashboard.

Avoid:

* excessive cards
* excessive rounded rectangles
* purple AI gradients
* random glassmorphism
* unnecessary glowing effects
* giant headings
* excessive icons
* meaningless decorative graphs
* fake metrics
* meaningless "AI-powered" badges
* generic SaaS dashboard layouts
* excessive text
* fake precision

The interface should feel like a serious modern financial product.

Design inspiration:

* Linear
* Vercel
* Stripe
* Bloomberg Terminal, but simplified
* Robinhood, but more professional
* modern fintech products
* premium data visualization products

However:

DO NOT copy any company's interface.

Create an original design language.

---

# 5. DESIGN DIRECTION

Use a premium dark interface.

Characteristics:

* near-black background
* charcoal surfaces
* subtle borders
* restrained accent colors
* excellent typography
* high information density without visual clutter
* strong spacing system
* subtle animations
* responsive layout
* excellent desktop experience
* usable mobile experience

The interface should prioritize INFORMATION HIERARCHY over decoration.

Use color semantically.

Example:

Green:
positive / bullish / improving

Red:
negative / bearish / deteriorating

Yellow:
uncertain / caution

Neutral:
normal market conditions

Do not use color as the only indicator.

Always combine color with:

* labels
* icons
* numbers
* text
* direction indicators

---

# 6. HOME / MARKET OVERVIEW

The landing page should immediately communicate the current market situation.

Top navigation:

* Dashboard
* Watchlist
* Signals
* History
* Methodology

Top-right:

* market status
* last data update
* data source
* system status

Main area:

## MARKET PULSE

Display a concise summary such as:

"Markets are mixed."

"Technology stocks are showing positive momentum."

"Volatility is elevated."

Do not generate vague AI prose.

Every statement should be backed by measurable data.

---

# 7. STOCK SELECTOR

Provide a clean stock selector.

Default watchlist:

GOOGL
NVDA
INTC
AAPL
MSFT
AMZN
META
TSLA

Each item should show:

* ticker
* company name
* current price
* daily change
* percentage change
* trend state

Example:

NVDA
NVIDIA
$XXX.XX
+2.41%
Bullish

Make switching between stocks extremely fast.

URL state should ideally support:

/stocks/NVDA

/stocks/GOOGL

etc.

---

# 8. STOCK DETAIL PAGE

This is the most important screen.

Example:

/stocks/NVDA

At the top:

NVIDIA

NVDA

Current Price

$XXX.XX

+X.XX%

Market status:

OPEN

or

CLOSED

Last update:

XX seconds ago

---

# 9. SIMPLE STOCK VERDICT

Create a very clear primary decision panel.

Example:

┌─────────────────────────────┐
│ CURRENT OUTLOOK             │
│                             │
│        ACCUMULATE           │
│                             │
│ Confidence: 72%             │
│                             │
│ Momentum: Positive          │
│ Trend: Bullish              │
│ Volatility: Medium          │
└─────────────────────────────┘

Possible states:

* STRONG BUY
* BUY
* ACCUMULATE
* WAIT
* REDUCE
* SELL
* STRONG SELL

BUT:

Never imply this is guaranteed.

Label it clearly:

"Model-based market signal"

and include:

"Not financial advice."

---

# 10. MAKE IT UNDERSTANDABLE TO A CHILD

The dashboard should have two levels of explanation.

## SIMPLE MODE

Use extremely simple language.

Example:

"NVDA is going up."

"More buyers than sellers have appeared recently."

"The stock is moving faster than usual."

"Historically, similar situations resulted in a higher price over the next 5 trading days 63% of the time."

Avoid:

"RSI divergence indicates bullish continuation."

Instead:

"Buying pressure is stronger than usual."

---

## DETAIL MODE

Allow the user to expand the technical explanation.

Show:

* RSI
* MACD
* EMA
* SMA
* ATR
* volume
* volatility
* support
* resistance
* trend
* momentum
* relative strength
* historical return statistics

The user should never need to understand these metrics to use the application.

---

# 11. ENTRY ZONE

Create an ENTRY section.

Example:

ENTRY ZONE

Current price:
$180.25

Possible entry:
$176 - $180

Preferred entry:
$177.50

Why?

"Historically, this area has acted as support."

"Momentum remains positive."

"Entering closer to support reduces the distance to the invalidation level."

Do not present this as guaranteed.

---

# 12. EXIT / RISK ZONE

Create:

TARGET

$195

INVALIDATION

$171

RISK / REWARD

2.4 : 1

Explain in simple language:

"If the price falls below this level, the current bullish idea becomes weaker."

Never call this a guaranteed stop-loss.

---

# 13. NEXT MOVEMENT

Create a very visual section:

## WHAT COULD HAPPEN NEXT?

Three scenarios:

### Bullish

Probability:
58%

Possible range:
+4% to +9%

Explanation:
"Momentum continues and price remains above support."

### Neutral

Probability:
27%

Possible range:
-2% to +3%

Explanation:
"Price moves sideways while buyers and sellers remain balanced."

### Bearish

Probability:
15%

Possible range:
-6% to -10%

Explanation:
"Price loses support and selling pressure increases."

IMPORTANT:

Probabilities must be derived from an actual defined methodology.

Do not fabricate probabilities.

If there is insufficient historical data:

Display:

"Not enough evidence"

instead of inventing a number.

---

# 14. HISTORICAL SIMILARITY

Create a section:

## WHEN THIS HAPPENED BEFORE

Find historical situations with similar characteristics.

Show:

Similar situations:
127

Positive:
78

Negative:
49

Average 5-day return:
+3.2%

Median:
+2.1%

Best:
+14.3%

Worst:
-11.2%

Probability of positive return:
61.4%

These numbers must be calculated from actual historical data.

Never fabricate them.

---

# 15. PRICE CHART

Use a professional interactive chart.

Required:

* candlesticks
* volume
* timeframe selector

Timeframes:

1D
5D
1M
3M
6M
1Y
5Y

Optional overlays:

* EMA 20
* EMA 50
* EMA 200
* support/resistance

The chart should remain visually clean.

If TradingView's official widget is used, integrate it according to TradingView's official documentation.

Do not scrape or manipulate TradingView's underlying data connection.

---

# 16. LIVE MOVEMENT

Create a section called:

## LIVE MARKET

Show:

Current price

Price change

Bid/ask if legitimately available from the selected data provider

Volume

Today's high

Today's low

Opening price

Previous close

Market status

Last update

Use a subtle live indicator.

Example:

● LIVE

But do not fake real-time behavior.

If the provider is delayed:

Display:

● DELAYED

and clearly show the delay.

---

# 17. MARKET MOVEMENT VISUALIZATION

Create a simple visual indicator:

VERY BEARISH
BEARISH
NEUTRAL
BULLISH
VERY BULLISH

The user should understand it instantly.

Avoid complicated technical-analysis dashboards.

---

# 18. NEWS / EVENTS

If a legitimate provider is available, display relevant events:

* earnings
* major company announcements
* major market news
* analyst changes
* significant price events

Do not automatically treat headlines as truth.

Use source attribution.

---

# 19. FUNDAMENTALS

Show simple fundamental information:

Revenue

Revenue growth

EPS

EPS growth

P/E

Market cap

Profit margin

Free cash flow

Debt

Cash

Dividend yield if applicable

Explain each metric in simple language.

Example:

P/E

"How much investors currently pay for each $1 of annual earnings."

---

# 20. SIGNAL ENGINE

Create a deterministic and explainable signal engine.

Do NOT simply ask an LLM:

"Should I buy NVDA?"

The core signal should come from measurable data.

Potential inputs:

* trend
* momentum
* volatility
* volume
* moving averages
* RSI
* MACD
* support/resistance
* historical patterns
* market regime
* relative performance

Example conceptual scoring:

Trend: 25%
Momentum: 20%
Volume: 15%
Volatility: 10%
Technical structure: 15%
Historical pattern: 15%

The exact weighting must be documented and configurable.

The model must output:

signal
score
confidence
supporting factors
negative factors
historical evidence
scenario probabilities

The result must be reproducible.

---

# 21. AI USAGE

AI may be used for:

* explaining numerical results
* simplifying technical language
* summarizing evidence
* generating human-readable explanations

AI must NOT invent market data.

AI must NOT invent probabilities.

AI must NOT manufacture technical indicators.

AI must NOT override deterministic calculations without explicit documentation.

The underlying numerical calculations must come from the backend.

Think:

DATA → ANALYSIS → SIGNAL → AI EXPLANATION

NOT:

DATA → LLM GUESS → BUY

---

# 22. DATABASE

Use a database only where useful.

Potential entities:

stocks
price_history
market_snapshots
technical_indicators
signals
signal_history
news
system_settings

Store historical signals so the application can answer:

"What did the system say last week?"

and evaluate:

"Was that signal correct?"

---

# 23. SIGNAL HISTORY

Create:

## SIGNAL HISTORY

Example:

NVDA

Sep 8
BUY
$177
Confidence 72%

Sep 4
ACCUMULATE
$171
Confidence 68%

Aug 28
WAIT
$166
Confidence 54%

Allow the user to inspect previous signals.

---

# 24. PERFORMANCE / SELF-EVALUATION

The application should eventually evaluate its own historical signals.

Metrics:

Signal accuracy

Bullish prediction accuracy

Bearish prediction accuracy

Average return after signal

5-day performance

20-day performance

Maximum drawdown

False positive rate

False negative rate

This is extremely important.

Do not claim the model is good merely because it produces confident-looking recommendations.

---

# 25. TECHNOLOGY

Before coding:

Inspect the current repository.

Determine whether an existing frontend/backend architecture exists.

Do NOT unnecessarily replace the existing stack.

Prefer stable, maintainable technologies.

Suggested architecture if starting from scratch:

Frontend:

Next.js
TypeScript
Tailwind CSS
shadcn/ui only where appropriate
Recharts or another suitable visualization library
TradingView official widget integration where appropriate

Backend:

Node.js
TypeScript

API:

REST initially.

Database:

PostgreSQL.

Infrastructure:

Docker
Docker Compose

Reverse proxy:

Nginx

CI/CD:

GitHub Actions

But do NOT blindly use this stack if the repository already has an appropriate architecture.

First inspect the repository.

---

# 26. CODE QUALITY

Requirements:

* TypeScript strict mode where applicable
* clear architecture
* reusable components
* no duplicated business logic
* validation
* error handling
* loading states
* empty states
* retry handling
* API timeout handling
* rate-limit handling
* logging
* health endpoint

Never commit:

* API keys
* passwords
* SSH credentials
* tokens
* secrets

Use environment variables.

Create:

.env.example

---

# 27. SECURITY

Implement:

* HTTPS
* secure headers
* CORS configuration
* rate limiting where appropriate
* input validation
* API authentication if required
* secure cookies if authentication is added
* no secrets in frontend
* no secrets in GitHub
* no secrets in Docker images

Never expose market-data provider API keys to the browser unless the provider explicitly requires and permits it.

---

# 28. DOCKER

Create production-ready Docker configuration.

Prefer:

docker-compose.yml

with services such as:

frontend
backend
postgres

Only add services when genuinely necessary.

Use health checks.

Use restart policies where appropriate.

Persist database data.

---

# 29. VPS DEPLOYMENT

Target VPS:

Host:
vps5

Use the existing SSH configuration/environment available in VSCode.

IMPORTANT:

Do not hardcode or store SSH passwords/passphrases in source code.

If authentication is already configured through SSH keys/agent, use that.

If credentials are required and unavailable, STOP and tell me exactly what is missing instead of storing credentials in the repository.

Before modifying production:

1. Inspect current server.
2. Inspect currently running applications.
3. Inspect ports.
4. Inspect Nginx configuration.
5. Inspect Docker containers.
6. Inspect disk/RAM/CPU usage.
7. Determine whether ports/domain are already used.
8. Do not destroy unrelated applications.

---

# 30. DOMAIN DEPLOYMENT

Production:

dashboard.amruhar.space

Configure:

DNS
Nginx
HTTPS
reverse proxy
Docker application

Expected architecture:

Internet
↓
dashboard.amruhar.space
↓
Nginx
↓
Frontend
↓
Backend API
↓
PostgreSQL
↓
Market Data Provider

Do not expose PostgreSQL publicly.

---

# 31. GITHUB

Create a clean Git repository if one does not already exist.

Repository structure should be professional.

Use:

main
develop

or another sensible branching strategy.

Do not randomly push everything directly to main if the existing repository uses pull requests.

Before pushing:

* run tests
* run lint
* run build
* check git diff
* inspect changed files

Then:

git status
git diff
git log

Make a meaningful commit.

Push to GitHub.

---

# 32. CI/CD

Create GitHub Actions.

At minimum:

.github/workflows/ci.yml

and, if appropriate:

.github/workflows/deploy.yml

CI should perform:

* install dependencies
* lint
* typecheck
* unit tests
* build
* Docker build validation

Deployment should happen only after CI succeeds.

Production deployment strategy:

GitHub
↓
CI
↓
Build
↓
Deploy
↓
VPS
↓
Docker Compose
↓
Health check
↓
Production

Never deploy a build that failed CI.

---

# 33. ZERO-DOWNTIME / SAFE DEPLOYMENT

Deployment should be conservative.

Before replacing production:

* backup relevant configuration
* preserve database
* pull new code/image
* build new container
* run health check
* switch/restart safely

Never run destructive commands such as:

docker system prune -a
rm -rf
database DROP
database reset

unless explicitly approved.

---

# 34. TESTING

Create tests for:

Market data parsing

Technical indicators

Signal scoring

Probability calculation

Historical similarity

API endpoints

Stock selector

Error states

Loading states

At minimum test:

* valid data
* missing data
* stale data
* API failure
* malformed response
* market closed
* market open
* zero-volume situations
* insufficient historical data

---

# 35. UI STATES

Every major component must have:

Loading state

Success state

Empty state

Error state

Stale-data state

Offline/API failure state

Do not leave blank screens.

---

# 36. RESPONSIVE DESIGN

Desktop:

Primary experience.

Tablet:

Fully functional.

Mobile:

Readable and usable.

Do not simply shrink the desktop UI.

Recompose the information hierarchy for mobile.

---

# 37. ACCESSIBILITY

Implement:

* semantic HTML
* keyboard navigation
* visible focus states
* readable contrast
* accessible chart descriptions where practical
* aria labels where needed
* no information conveyed only through color

---

# 38. PERFORMANCE

Optimize:

* bundle size
* API calls
* database queries
* chart rendering
* polling frequency
* caching

Do not constantly poll an API unnecessarily.

Use WebSocket/SSE only if the chosen market-data provider legitimately supports it and the usage terms permit it.

Otherwise use appropriate polling intervals.

---

# 39. OBSERVABILITY

Create:

/health

and ideally:

/api/health

The health endpoint should verify:

application
database
market-data provider connectivity

Do not expose secrets.

Add structured logs.

Make production errors easy to diagnose.

---

# 40. README

Create a high-quality README containing:

Project overview

Architecture

Technology stack

Local development

Environment variables

Database setup

Market-data provider setup

TradingView integration

Testing

Docker

CI/CD

Deployment

Production architecture

Troubleshooting

---

# 41. ENVIRONMENT VARIABLES

Create .env.example.

Example categories:

DATABASE_URL=
MARKET_DATA_API_KEY=
MARKET_DATA_BASE_URL=
AI_API_KEY=

Only include variables actually required.

Never commit real values.

---

# 42. METHODOLOGY PAGE

Create a transparent page explaining:

How signals are calculated

What indicators are used

How historical probability is calculated

How confidence is calculated

What data source is used

How frequently data updates

Limitations

Potential errors

No financial-advice disclaimer

The user should be able to understand why the dashboard produced a signal.

---

# 43. PRODUCT LANGUAGE

Avoid:

"AI says BUY!"

Instead:

"Model signal: BUY"

Avoid:

"Guaranteed 82% chance!"

Instead:

"Historical positive outcome rate: 82%"

Avoid:

"Stock will rise."

Instead:

"Current evidence favors an upward scenario."

Avoid:

"This stock is definitely going up."

Instead:

"Current momentum is positive, but downside risk remains."

---

# 44. VISUAL QUALITY BAR

Before considering the project complete, compare the UI against this checklist:

Does it look like a real fintech product?

Does it look intentionally designed?

Does every element have a purpose?

Are there too many cards?

Are there too many colors?

Are there too many rounded containers?

Does it look like an AI-generated dashboard?

Does typography feel premium?

Is information hierarchy obvious?

Can a child understand the main signal?

Can an experienced user inspect the technical details?

Does the dashboard remain useful without the AI explanation?

If any answer is poor, redesign before declaring completion.

---

# 45. DEVELOPMENT PROCESS

Follow this sequence.

## PHASE 1 — INSPECT

Inspect:

* repository
* existing code
* package manager
* framework
* git remote
* branches
* existing deployment
* existing VPS services
* DNS assumptions
* Nginx
* Docker
* database

Do not start coding before understanding the environment.

---

## PHASE 2 — PLAN

Create:

ARCHITECTURE.md

containing:

* frontend architecture
* backend architecture
* database architecture
* market data flow
* signal engine
* deployment architecture
* CI/CD architecture
* security model

Then create:

PRD.md

from this specification.

---

## PHASE 3 — DESIGN

First create the visual system:

* typography
* spacing
* colors
* components
* navigation
* cards
* charts
* signal indicators
* responsive rules

Do not immediately generate dozens of components.

Establish a coherent design system first.

---

## PHASE 4 — IMPLEMENT

Build:

1. application shell
2. navigation
3. stock selector
4. market overview
5. stock detail
6. chart
7. live market section
8. signal engine
9. historical analysis
10. scenario analysis
11. fundamentals
12. signal history
13. methodology
14. backend
15. database
16. data provider
17. monitoring

---

## PHASE 5 — TEST

Run:

npm test

npm run lint

npm run build

or the equivalent commands for the actual stack.

Fix every meaningful error.

Do not suppress errors merely to make CI green.

---

## PHASE 6 — GIT

Inspect:

git status
git diff

Review all changes.

Then commit.

Commit message should describe the actual implementation.

Push to GitHub.

---

## PHASE 7 — CI

Implement GitHub Actions.

Verify CI passes.

Do not deploy if CI fails.

---

## PHASE 8 — DEPLOY

Connect to VPS using the existing secure SSH configuration.

Inspect the server first.

Deploy using Docker.

Configure Nginx.

Configure HTTPS.

Verify:

https://dashboard.amruhar.space

---

# 46. PRODUCTION VERIFICATION

After deployment verify:

Homepage loads.

Stock selector works.

Stock detail works.

API works.

Database works.

Market-data provider works.

Chart loads.

No console errors.

No failed network requests.

HTTPS works.

Nginx works.

Mobile layout works.

Health endpoint works.

Docker containers remain healthy after restart.

Restart the application and verify persistence.

---

# 47. IMPORTANT: DO NOT STOP AFTER CODING

The task is NOT complete when the source code exists.

The task is complete only when:

CODE
→ TEST
→ GIT
→ GITHUB
→ CI
→ DOCKER
→ VPS
→ NGINX
→ HTTPS
→ DOMAIN
→ PRODUCTION VERIFICATION

has been successfully completed.

If something prevents deployment, clearly report:

1. What failed
2. Why it failed
3. What you already attempted
4. What exact credential/configuration/action is required

Do not hide deployment failures.

---

# 48. CHANGE REPORT

At the end provide a concise report containing:

## Files created

List every file.

## Files modified

List every file.

## Files deleted

List every deleted file, if any.

## Dependencies added

List every dependency.

Explain why each dependency was necessary.

## Database changes

State:

* migration required: YES/NO
* tables added
* indexes added
* SQL/migration files

Never silently modify production database structure.

## Infrastructure changes

List:

* Docker
* Nginx
* DNS assumptions
* HTTPS
* firewall/ports
* system services

## Git

Repository:

Branch:

Commit:

Push status:

CI status:

## Deployment

Domain:

Status:

Health check:

Container status:

---

# 49. CRITICAL SAFETY RULES

Never:

* expose secrets
* commit secrets
* hardcode API keys
* scrape TradingView
* bypass TradingView restrictions
* fabricate market data
* fabricate probabilities
* fabricate live prices
* claim guaranteed returns
* delete unrelated VPS applications
* overwrite unrelated Nginx configurations
* destroy databases
* run destructive cleanup commands without approval

If a required external API is unavailable, build the correct abstraction and mock implementation rather than inventing data.

---

# 50. FINAL PRODUCT GOAL

The finished product should feel like:

"Bloomberg information architecture simplified for a normal human."

A user should be able to open:

https://dashboard.amruhar.space

select:

NVDA

and understand within approximately 5 seconds:

PRICE
↓
MOVEMENT
↓
CURRENT SIGNAL
↓
WHY
↓
POSSIBLE NEXT MOVEMENT
↓
RISK
↓
HISTORICAL EVIDENCE

without needing to understand technical analysis.

The product should be:

simple enough for a child to understand,
deep enough for a technical user to investigate,
professional enough to look like a real fintech product,
and honest enough to clearly distinguish evidence from prediction.

Do not optimize for "AI-looking."

Optimize for:

CLARITY
EVIDENCE
SPEED
TRUST
READABILITY
PROFESSIONAL DESIGN

Begin by inspecting the existing VSCode workspace and repository.

Do not ask me to manually create files that you can create yourself.

Do not provide a tutorial instead of implementing the application.

Start with PHASE 1 — INSPECT.
