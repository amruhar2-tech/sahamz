# AI Development Workflow

You asked which steps need a stronger model. Here is the honest answer, per task,
with reasons.

---

## 1. Roles

**Fable / Opus — planner, architect, reviewer.** Owns this document set. Decides
architecture, resolves ambiguity, reviews milestones, replans when reality disagrees
with the plan. **Not the default implementer** — using it for CRUD is a waste, and it
is no better at boilerplate than Sonnet.

**Sonnet — primary implementer.** Writes code against an approved task. Follows the
plan. Does not reinterpret the product. Escalates rather than inventing architecture.

**Opus — implementer for the tasks marked `MODEL: OPUS` in `TASKS.md`.** Not because
they are large, but because they are **silently wrong-able**: the failure mode produces
plausible, confident, well-formatted output that passes casual tests. Those are the
tasks where a stronger model earns its cost.

---

## 2. The workflow

```
docs/ (this set)  →  plans/current-plan.md  →  one task  →  implement  →  test
                                                                            ↓
                          next task  ←  update TASKS.md  ←  review  ←──────┘
```

**One task at a time.** Never "implement Phase 2". A task is done when its acceptance
criteria pass and `TASKS.md` says `DONE`.

**Context per task** — do not paste this whole document set for every task:

| Task type | Give the implementer |
|---|---|
| Data / ingestion | `DATA_INTEGRITY.md` + `DATA_MODEL.md` + the task |
| Indicators / stats | `METHODOLOGY.md §1–3` + the task + reference vectors |
| Similarity / probability / backtest | `METHODOLOGY.md` **entire** + `DATA_MODEL.md` + the task |
| API | `API.md` + `DATA_MODEL.md` + the task |
| UI | `DESIGN_SYSTEM.md` + `API.md` + `PRD.md §5–7` + the task |
| Infra / deploy | `DEPLOYMENT.md` + `ARCHITECTURE.md §3` |

---

## 3. Which tasks need Opus, and why

### `MODEL: OPUS` — 9 tasks

These share one property: **a wrong implementation looks exactly like a right one.**
No test you would think to write by default catches them. That is what justifies the
stronger model — not difficulty, but *undetectability*.

| Task | The failure mode you will not notice |
|---|---|
| `IND-001` Indicator core | Wilder's RMA vs EMA for RSI/ATR; population vs sample stdev for Bollinger. Output looks completely reasonable and is quietly ~3–5% off TradingView forever. |
| `DATA-004` Adjustment engine | Double-adjusted or off-by-one-day split factors. Charts look fine. Every historical return is wrong. |
| `HIST-002` Point-in-time percentile ranking | Ranking against full history is a look-ahead leak, invisible in output, and it **improves** apparent results — so it feels like success. |
| `HIST-003` Similarity + candidate filter | Condition 4 (`d + H < q`) is subtle. The obvious `d < q` leaks the future and passes every naive test. |
| `HIST-004` Episode clustering / `n_eff` | The correction that stops the product overstating confidence. Get it wrong and every CI in the product is too narrow. |
| `PROB-002` Wilson interval + direction score | Boundary behaviour at small n is where naive implementations silently produce nonsense. |
| `BACK-001` Walk-forward harness | The single highest-risk file in the repository. |
| `BACK-002` Leakage test suite | The tests that catch everything above. Written wrong, they pass and prove nothing. |
| `UI-001` Design system + 3 reference components | Restraint is genuinely harder for a model than production. Left to defaults, output drifts to cards, gradients, and rounded corners. Once tokens and three correct components exist, extending them is mechanical. |

### `MODEL: SONNET` — everything else (roughly 40 tasks)

Scaffolding, Docker, CI, migrations, provider adapters, ingestion loop, validators,
CRUD endpoints, the remaining UI components against an established system, tests,
deploy scripts, documentation. These are well-specified with checkable output — Sonnet
is the right tool and Opus adds nothing but cost.

### Escalate mid-task when

Architecture must change · schema needs redesign · the methodology is ambiguous or
appears wrong · **backtest results look too good** (that is a leak until proven
otherwise) · calibration is badly off · the same bug survives two fix attempts · a
design decision is not covered by `DESIGN_SYSTEM.md`.

**"Results look great" is an escalation trigger, not a celebration.** In this class of
system, unexpectedly good numbers are evidence of a bug far more often than evidence of
a discovery.

---

## 4. Rules for the implementer

1. Read the relevant docs and existing files **before** editing.
2. Follow the existing architecture. `packages/core` stays pure (`ARCHITECTURE.md §2`).
3. No new dependency without justification in the task report.
4. No unrelated refactors. No opportunistic cleanup.
5. Never change a product requirement. Escalate instead.
6. Run the relevant tests. Report what ran and what failed.
7. Report changed files, tests executed, and unresolved issues.
8. Update `TASKS.md` status. It is the only place status lives.
9. **Never fabricate a number to make output look complete.** Not in a fixture, not in
   a placeholder, not in a demo. If it cannot be computed, render the failure state.
10. If a task requires an architectural decision the plan does not cover, **stop and
    report** rather than inventing one.

---

## 5. Definition of done

```
[ ] Acceptance criteria in TASKS.md all satisfied
[ ] Relevant tests pass; new behaviour has new tests
[ ] No regression in existing tests
[ ] No new dependency without justification
[ ] Design-system greps pass (UI tasks)
[ ] Leakage suite passes (any task touching features/similarity/backtest)
[ ] No secrets added
[ ] Docs updated if behaviour changed
[ ] TASKS.md status set to DONE
```

---

## 6. Review gates

Four points require a planner review before the next phase starts. Skipping them means
discovering the problem several phases later, when it is embedded.

| Gate | After | Reviewer checks |
|---|---|---|
| **G1** | Phase 1 (data) | Reconciliation actually ran; adjustment assertions pass on real data; golden splits verified |
| **G2** | Phase 3 (similarity) | **Leakage suite genuinely tests leakage** rather than passing vacuously; `n_eff` is real |
| **G3** | Phase 5 (backtest) | Calibration honest; edge vs base rate computed and **reported whatever it says** |
| **G4** | Phase 7 (UX) | `DESIGN_SYSTEM.md §10` checklist answered honestly |

**G3 is the one that matters most.** It is where the project finds out whether the
central claim holds. If edge is ~0, that is a finding to publish on `/performance` and
to state plainly — not a reason to tune parameters until the number improves.
Tuning until the backtest looks good, on data you have already seen, is how this class
of product becomes a lie with good typography.
