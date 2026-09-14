# Design System — "Quiet Terminal"

**Thesis.** The interface is an instrument, not a presentation. Nothing on screen exists
to impress; everything on screen exists because a number needs a place to be read. When
in doubt, remove it.

> 🔴 **The ground went LIGHT with `ADR-024` and came back DARK with `ADR-025`, the same
> day.** The owner chose light from a description, saw it live, and rejected it — "gila
> terang bener". The palette is what it was through `G4`.
>
> **What did NOT come back with it, and this is the part that matters:** the larger type
> scale, the sentence above the table, and the plain-language rewrite. Those answered
> *"sangat amat pusing"* and *"gapaham cara bacanya"*; the reversal answered *"too
> bright"*. Three different complaints, and only one of them was about the ground.
>
> The thesis above is unchanged and so is every ban in `§1`. `PRD.md §8`'s five-second
> criterion was run on the product's first real reader and failed — "an instrument" was
> never meant to mean "unreadable by the person it is for", and that is still the finding
> `ADR-024` was written about.

The brief was explicit: **do not let this become AI slop.** Prose cannot enforce that —
"be tasteful" is not a constraint a model can fail loudly. So this document is written
as **hard limits with CI enforcement**. A violation breaks the build, not someone's mood.

---

## 1. Hard bans — enforced, not advised

`FOUND-006` adds a CI step that greps `packages/web/src/**` and fails on any hit.

| Banned | Why | Detection |
|---|---|---|
| `gradient` of any kind | The single strongest slop marker | grep `gradient` |
| `backdrop-blur`, `bg-opacity`, glassmorphism | Decoration pretending to be depth | grep |
| `shadow-*` except `shadow-overlay` | Cards do not float. Borders separate. | grep `shadow-` allowlist |
| `rounded-lg` `rounded-xl` `rounded-2xl` `rounded-full`\* | Radius > 3px reads consumer-app | grep |
| Emoji in UI source | PRD2 §30, explicit | unicode range grep |
| `animate-pulse`, `animate-bounce`, `animate-spin`\*\* | Motion as decoration | grep |
| Arbitrary Tailwind values `[13px]`, `[#hex]` | Escape hatch out of the token system | regex `\[[^\]]*\]` in `class` |
| Raw hex colours in components | Same | regex `#[0-9a-fA-F]{3,8}` outside tokens |
| `AI-powered`, `magic`, `guaranteed`, `pasti`, `dijamin`, `cuan` | `PRD.md §7` | grep, case-insensitive |
| Purple / violet / indigo hues | The AI-dashboard cliché. Not in the palette. | palette is closed |

\* `rounded-full` permitted **only** on the live/status dot, which is genuinely a circle.
\*\* `animate-spin` permitted **only** in `<Spinner>`, which is one file.

**Also banned, by review rather than grep:** hero sections · marketing copy ·
onboarding modals · decorative icons next to every label · a card wrapper around a
single number · "Insights" or "Overview" as a section title when the section has a real
name · any chart that does not answer a stated question.

⚠ **`<Orientation>` on the dashboard is not the banned hero, and the line is worth being
precise about** (`ADR-024`, `UX-007`). It is prose above the table: the definition of the
number in the column, a worked reading with no ticker attached, and the product's central
negative finding with its counts. It has no image, no call to action, nothing to dismiss,
and it makes no claim about the product. **What would make it the banned thing**: an
adjective about Sahamz itself, a figure presented as a claim rather than as an example, a
button, or anything that has to be closed before the table can be used.
`orientation.test.tsx` asserts the first three.

---

## 2. Colour

A closed palette. Adding a colour is a change to this file, reviewed — not a decision
made inside a component.

```css
/* Ground */
--bg:              #0B0D0F;   /* near-black, faintly cool. Not #000 (harsh), not #0A0A0A (default) */
--surface:         #111417;   /* panels */
--surface-raised:  #171B1F;   /* hover, active row, popover */

/* Lines. There are no shadows; borders do all separation. */
--border:          #1F2429;   /* default hairline */
--border-strong:   #2A3138;   /* section boundary */
--border-interactive: #5A626A;/* control boundary — 3.14:1, meets WCAG 1.4.11 */

/* Text */
--text-primary:    #E6E9EC;   /* 15.97:1  AAA */
--text-secondary:  #9AA4AD;   /*  7.68:1  AAA */
--text-muted:      #78828B;   /*  4.97:1  AA — labels and meta only, never a number */

/* Semantic. Exactly four. */
--up:              #3FB950;   /*  7.66:1  AAA */
--down:            #F85149;   /*  5.81:1  AA  */
--warning:         #D8A227;   /*  8.45:1  AAA — stale data, limited evidence */
--accent:          #5B9BD5;   /*  6.58:1  AA  — see budget below */
--focus:           #58A6FF;   /*  7.71:1  AAA */
```

**A light palette is a REPLACEMENT, never an inversion**, and `ADR-024` is kept in the log
with its measured values for whoever tries again. Contrast against white and contrast
against near-black are different problems; inverting a dark palette yields washed-out
mid-tones that meet no ratio in particular.

Every ratio above is measured against `--bg`, not estimated. Re-verify with
`npm run check:contrast` after any change (`FOUND-006`).

**Accent budget: two uses per screen, maximum.** Accent marks the active nav item and
the primary interactive affordance. Nothing else. A colour used everywhere marks nothing.

**Colour is never the only signal.** `--up`/`--down` always ship with a sign (`+`/`−`)
and a direction glyph (`▲`/`▼`). Enforced inside `<Delta>`, which is the only component
permitted to use those two tokens — so an author cannot colour a number green by hand.

**One ground, done properly — there is no theme toggle.** A half-hearted second theme is
worse than one good one, and that held in both directions when the ground changed twice in
a day: each change was a `:root` block and nothing else, which is what the token structure
was for. If a toggle is ever wanted, it is a product decision with its own entry, not a
convenience someone adds while editing a component.

---

## 3. Typography

Two families. No third.

```css
--font-ui:  'Inter Tight', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
--font-num: 'JetBrains Mono', ui-monospace, 'SF Mono', Menlo, monospace;
```

**Every number renders in `--font-num` with `font-variant-numeric: tabular-nums`.**
Prices, percentages, counts, dates, sample sizes, axis labels. No exceptions. This is
the single choice that makes the product read as an instrument: digits align in columns
and a changing price does not reflow its neighbours.

**Six sizes. That is the whole scale.**

| Token | Size / line-height | Use |
|---|---|---|
| `--text-xs` | 12px / 18px | table meta, axis labels, footnotes |
| `--text-sm` | 13px / 20px | labels, secondary values, badges |
| `--text-base` | 15px / 24px | body, table cells |
| `--text-md` | 17px / 26px | section headings, emphasised values |
| `--text-lg` | 24px / 32px | the headline figure |
| `--text-xl` | 34px / 40px | current price. **One per screen.** |

The scale grew with `ADR-024` and **stayed grown under `ADR-025`** — it was
11/12/13/15/20/32, sized for a dense instrument read by someone who already knew what the
columns meant. Six sizes still, same roles. It answers a different complaint from the one
the palette answers, so it did not move when the palette moved back.
**`UI-004`'s fold criterion is re-measured at the new scale and still passes**: sections
1–3 fit above the fold at 1440×900, in Chromium, in `fold.test.ts`.

Labels: `--text-xs`, `--text-muted`, `letter-spacing: 0.06em`, uppercase.
Sentence case everywhere else — no Title Case Headings.
Weights: 400 body, 500 emphasis, 600 headline. **No 700, no 800.**

---

## 4. Space and line

4px base. Seven values, and no others: `4 · 8 · 12 · 16 · 24 · 32 · 48`.

```css
--radius: 2px;   /* the only radius. Not a scale — a value. */
```

**No shadows** except `--shadow-overlay: 0 8px 24px rgba(0,0,0,0.5)` for popovers and
dialogs, which genuinely float. Panels are separated by a 1px `--border` and background
difference. Nothing else.

**Layout.** 12-column grid, 16px gutters, page max-width 1600px, page padding 24px
(16px below 768px). Density target: the stock detail page shows **sections 1–3 above
the fold at 1440×900** (`PRD.md §5.2`). Measured in `UI-004`, not eyeballed.

---

## 5. Components — the four that carry the product

Specified because getting these wrong is how the product becomes dishonest, not just ugly.

### `<Delta>` — any change value

```
▲ +2,41%      colour --up,   glyph ▲, explicit +
▼ −1,08%      colour --down, glyph ▼, explicit −
  0,00%       colour --text-secondary, no glyph
```
Monospace, tabular. **The only component allowed to use `--up`/`--down`.**

### `<Probability>` — every probability, everywhere

Props are all required; omitting one is a TypeScript error, so a bare percentage is
unrepresentable (`PRD.md §6`).

```
PERNAH MENYENTUH +5%                         ← what, including the target
78,3%                                        ← --text-lg, mono
dalam 30 hari bursa                          ← horizon. Never separated from the number.
Rentang 95%: 72,3% – 83,3%                   ← --text-xs, --text-muted
6.419 jendela · 213 independen · Bukti kuat  ← n, n_eff, badge
```

**Past tense in the label, always.** `PERNAH MENYENTUH`, not `KEMUNGKINAN MENYENTUH`. The
number is a historical frequency, and a label that opens with *"kemungkinan"* turns it into
a forecast in the reader's head before they reach the interval. `PRD.md §1`.

**`n_eff` is labelled for what it counts.** A base rate counts *disjoint windows*
(`⌊N/H⌋`, `ADR-020`); the conditional figure counts *episodes* (`METHODOLOGY.md §5.2`).
The component takes the unit as a required prop and renders the right word — "213
jendela independen" or "41 episode". Both are `n_eff`; neither is the day count, and a
reader must never have to guess which of the two a number is.

The confidence interval also renders as a **thin horizontal band** with a tick at the
point estimate — the width of that band is the honest visual, and a wide band should
look uncertain at a glance, before any number is read.

At `evidence === 'INSUFFICIENT'` the component renders the analogue count and the
sentence *"Bukti belum cukup untuk menyebut angka."* — **and no percentage reaches
the DOM.**

### `<EvidenceBadge>`

`Bukti kuat` (n_eff ≥ 30) `--text-secondary` · `Bukti terbatas` (10–29) `--warning` ·
`Bukti tidak cukup` (<10) `--text-muted`. 11px, uppercase, 1px border, 2px radius,
no fill. Never a pill, never a coloured chip.

### ~~`<DirectionScore>`~~ — **not built** (`ADR-019`, `PROD-001`)

There is no Direction Score in the product, so there is no component for it. The
headline is `<Probability>` above, at `--text-lg`. `UI-001` builds three reference
components, not four.

### `<ConditionalDisclosure>` — the demoted engine, `PRD.md §5.2` section 4

The conditional figure, its edge against the published base rate, and the measured skill
of that edge. Renders **only** below the fold on the detail page and never on the
dashboard (`PRD.md §6` rule 6).

```
JIKA DIKONDISIKAN PADA HARI INI               ← --text-xs, --text-muted
64,2%  (angka dasar: 78,3%)                  ← --text-base, mono, NOT --text-lg
selisih −14,1 poin                           ← <Delta> is NOT used here — see below
187 hari serupa · 41 episode
Diuji pada 421.659 prediksi: skor −5,1%      ← --warning
terhadap angka dasarnya sendiri.
```

**`<Delta>` is not used for the edge**, and this is the one place a signed number does not
go through it. `<Delta>` is the only component allowed `--up`/`--down` because it means *the
price moved*. A negative edge is not a price falling; colouring it red would read as a
bearish signal when it means "this conditioning does not work". Edge renders in
`--text-secondary` with an explicit sign, and the skill line in `--warning`.

The block must be **visually quieter than the headline** — smaller type, no accent colour
on the number itself. It is a disclosure, not a competing answer. A layout where the reader
has to work out which of two percentages is the claim has reintroduced exactly what
`ADR-018` retired.

**Tables** are the primary layout, not a fallback. Zebra striping is banned; a 1px
`--border` between rows and a `--surface-raised` hover is enough. Numeric columns are
right-aligned and monospace. Headers are `--text-xs` uppercase `--text-muted`. Sortable
headers carry a real `aria-sort`.

---

## 6. Charts

TradingView Lightweight Charts, restyled to these tokens — its defaults are not ours.

Candles: up `--up`, down `--down`, **no border, no wick colour variation.** Volume: a
histogram in `--border-strong` at 15% of pane height, not coloured by direction —
direction is already in the candle, and doubling it is noise. Grid: horizontal lines
only, `--border`, no verticals. Crosshair: 1px `--text-muted` dashed. SMA overlays:
1px, `--text-secondary` at 20/40/60% opacity for 20/50/200 — no separate hues.

Analogue episode dates are marked as **small ticks on the time axis**, not as flags or
labels on the price pane. They are context, not annotation.

Every chart has a text alternative: a `<figcaption>`, visually hidden, stating the range
and the net change. A chart is not the only carrier of any fact.

---

## 7. Motion

Duration ≤ 150ms. Properties: `opacity` and `transform` only. Easing:
`cubic-bezier(0.2, 0, 0, 1)`. No spring, no bounce, no stagger, no entrance animation
on page load, no number count-up.

A price that updates flashes its background at 8% `--up`/`--down` for 400ms, then
returns. That is the only animation tied to data, and it exists because a change that
happens silently gets missed.

`@media (prefers-reduced-motion: reduce)` disables all of it, including the flash.

---

## 8. Accessibility — acceptance criteria, not aspirations

Keyboard reachable in a sensible order · visible focus everywhere:
`outline: 2px solid var(--focus); outline-offset: 2px` — **never `outline: none`** ·
semantic HTML (`<table>` for tables, `<button>` for buttons, one `<h1>`) ·
`aria-live="polite"` on the quote so updates are announced without stealing focus ·
all text ≥ 4.5:1 (§2, measured) · **axe-core reports zero violations in CI** (`UX-006`) ·
44×44px minimum touch targets on mobile.

## 9. Responsive

**Desktop (≥1280px)** is the primary experience: two-column detail layout, full tables.
**Tablet (768–1279px)**: single column, tables keep all columns and scroll horizontally
inside their own container — the page body never scrolls sideways.
**Mobile (<768px)**: recomposed, not shrunk. The answer (§2 of the detail page) becomes
a full-width block; the chart drops to 240px; tables become stacked label/value rows;
the technical drawer stays collapsed. Nothing is removed — a phone user gets every
number a desktop user gets.

---

## 10. Review gate

Before any UI task is `DONE`, answer these. A "no" means it is not done.

1. Would this look at home in a professional trading terminal, or in an AI product launch?
2. Is there a card wrapper around something that is just a number?
3. Count the colours on screen. More than four semantic hues?
4. Is every number monospaced and tabular?
5. Does any element exist only for decoration?
6. Is any information carried by colour alone?
7. Does every probability show its horizon and effective sample size?
8. Can a beginner state the headline correctly in 5 seconds?
9. Can a technical user reach raw analogue dates in two clicks?
10. Does the page still make sense with CSS disabled?
11. **Can a reader tell in 5 seconds which number is the claim?** If the base rate and the
    conditional figure read as two competing percentages, `ADR-018` did not survive into
    the product. Added by `PROD-001`; it is `G4`'s version of question #1.
12. **Is every label in the past tense?** *"Pernah menyentuh"*, not *"kemungkinan
    menyentuh"*. `ADR-011` allowed *"cenderung naik"* because it described what the data
    did; with the conditional claim retired there is no present-tense subject left to
    describe, so the grammar should say "this is history" before the reader reaches the
    number (`PRD.md §1`). Not a banned-string rule — §7's list is unchanged — a review
    question.

If the honest answer to #1 is "AI product launch", redesign. Do not ship it and plan to
fix it later — visual debt in this product is not repaid, it is normalised.
