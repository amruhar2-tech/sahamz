import {
  type Edge, type Interval, type PublishableBaseRates, type PublishedAnalysis,
} from '@sahamz/core'
import {
  searchAnalogues, searchAnalogueSurface,
  type AnalogueLookup, type AnalogueQuery, type AnalogueSurface,
} from '@sahamz/db'

/**
 * CLI rendering for `npm run analogues`.
 *
 * The loading and orchestration moved to `@sahamz/db` (`analysis-query.ts`) in `API-004`,
 * so the CLI and the HTTP API run the ONE live path rather than two that agree today.
 * What is left here is formatting, and it is deliberately a developer tool rather than a
 * product surface — `API.md §1` keeps display prose in the frontend locale file.
 */

export {
  searchAnalogues, searchAnalogueSurface,
  type AnalogueLookup, type AnalogueQuery, type AnalogueSurface,
}

const pct = (v: number | null): string => (v === null ? '   -  ' : `${(v * 100).toFixed(1)}%`.padStart(6))
const target = (v: number): string => `${v > 0 ? '+' : ''}${(v * 100).toFixed(0)}%`
/**
 * A probability is never printed without its interval — `README.md` rule 2, and the
 * reason `PROB-002` exists. There is no format here that omits it.
 */
const ci = (interval: Interval | null): string =>
  interval === null ? 'no interval — no episodes' : `95% CI ${pct(interval.low)}–${pct(interval.high)}`
/**
 * `ADR-012`: this number is allowed to be bad and is not allowed to be hidden. It is
 * printed next to every probability, with its interval, including when it is negative
 * and including when the interval straddles zero.
 */
const edgeOf = (edge: Edge): string =>
  `base ${pct(edge.baseRate)}  edge ${(edge.value >= 0 ? '+' : '')}${(edge.value * 100).toFixed(1)}pp` +
  ` [${(edge.ci.low * 100).toFixed(1)}, ${(edge.ci.high * 100).toFixed(1)}]`

/**
 * The published claim: the base rate for every cell, with its `n_eff` and its interval.
 *
 * PRINTED FIRST, ABOVE THE CONDITIONAL BLOCK, and that ordering is the point rather than
 * a formatting preference. `ADR-018` retired the conditional figure as the claim after
 * Phase 5 measured it at −5.09% skill against exactly this number; `PRD.md §5.2` fixes
 * the order answer → evidence → audit, and `§6` rule 6 forbids the conditional figure
 * from being rendered as the answer. This is a developer tool rather than the product
 * surface, but it is the only thing in the repository that currently displays anything,
 * so it displays them in the order the product will.
 *
 * `n_eff` is labelled `windows`, not `episodes`. Both are `n_eff` and they are different
 * counts (`ADR-020`); a reader who cannot tell which one a number is cannot judge the
 * interval that was computed from it.
 */
function formatBaseRates(baseRates: PublishableBaseRates): string[] {
  const lines = [
    `  BASE RATE — the published claim (ADR-018) · point-in-time, day-weighted` +
    ` · n ${baseRates.n} eligible days · n_eff ${baseRates.nEff} independent windows` +
    ` (⌊n/H⌋, ADR-020) · evidence ${baseRates.evidence}`,
  ]
  if (baseRates.evidence === 'INSUFFICIENT') {
    lines.push(
      `    n_eff ${baseRates.nEff} is below 10 — the base rate is SUPPRESSED, not hidden` +
      ` (METHODOLOGY.md §7). ${baseRates.n} eligible days is fewer than 10 windows at H=${baseRates.horizon}.`)
    return lines
  }
  lines.push('    touch — reached the target at any point, over ALL eligible windows')
  for (const cell of baseRates.touch) {
    lines.push(`      ${target(cell.target).padStart(4)}  ${pct(cell.pHat)}  ${ci(cell.ci)}`)
  }
  lines.push('    end_above — finished at or beyond the target, over ALL eligible windows')
  for (const cell of baseRates.endAbove) {
    lines.push(`      ${target(cell.target).padStart(4)}  ${pct(cell.pHat)}  ${ci(cell.ci)}`)
  }
  return lines
}

/**
 * The frequency block for one horizon, rendered FROM THE GATED PAYLOAD.
 *
 * It takes `PublishedAnalysis`, not `OutcomeFrequencies`, so below `n_eff = 10` there
 * is no probability in scope for it to print even by accident — which is the whole
 * point of `METHODOLOGY.md §7` and the reason suppression is not a formatting concern.
 *
 * Touch and ending are printed as two separate blocks under two separate headings, and
 * neither block is reachable from the other's loop. A reader who takes a number from
 * this output has already had to read which question it answers.
 *
 * No Indonesian badge strings here: `API.md §1` keeps display prose in the frontend
 * locale file, and this is a developer tool, not the product surface.
 */
function formatFrequencies(analysis: PublishedAnalysis): string[] {
  const lines = [
    `  CONDITIONAL — disclosed negative, NOT the claim (ADR-018: skill −5.09% vs the base` +
    ` rate above, 0 of 12 tickers, 0 of 15 eras)`,
    `  outcome frequency — episode-weighted · n ${analysis.n} · n_eff ${analysis.nEff}` +
    ` independent episodes · evidence ${analysis.evidence}`,
  ]
  if (analysis.evidence === 'INSUFFICIENT') {
    // §7: show the analogue count and stop. The numbers are not in this scope.
    lines.push(
      `    n_eff ${analysis.nEff} is below ${10} — probability, interval and score are` +
      ` SUPPRESSED, not hidden (METHODOLOGY.md §7)`,
      `    targets still on the surface: touch ${analysis.touch.map((c) => target(c.target)).join(' ')}` +
      ` · end_above ${analysis.endAbove.map((c) => target(c.target)).join(' ')}`)
    return lines
  }
  lines.push('    touch — reached the target at any point in the window')
  for (const cell of analysis.touch) {
    lines.push(`      ${target(cell.target).padStart(4)}  p̂ ${pct(cell.probability)}  ${ci(cell.ci)}  ${edgeOf(cell.edge)}`)
  }
  lines.push('    end_above — finished at or beyond the target on the closing bar')
  for (const cell of analysis.endAbove) {
    lines.push(`      ${target(cell.target).padStart(4)}  p̂ ${pct(cell.probability)}  ${ci(cell.ci)}  ${edgeOf(cell.edge)}`)
  }
  if (analysis.directionScore !== undefined) {
    // RETIRED AND NOT PUBLISHED (`ADR-019`). Still computed, so still printed in the
    // developer tool where it can be audited against `predictions.direction_score` —
    // labelled for what it is, because it is built on the conditional `p_up` above and
    // therefore inherits the claim `ADR-018` retired. Nothing in the API or the UI may
    // serve it.
    lines.push(`    direction score ${analysis.directionScore} / 100  — RETIRED (ADR-019),` +
               ` shown for audit only; built on the conditional p_up`)
  }
  return lines
}

export function formatAnalogues(lookup: AnalogueLookup): string {
  const lines = [
    `${lookup.ticker} ${lookup.queryDate} · H=${lookup.horizon} bars`,
    `  pool ${lookup.poolSize} eligible · n = ${lookup.n}` +
    (lookup.similarityMin === null ? '' : ` · weakest similarity ${(lookup.similarityMin * 100).toFixed(1)}%`),
  ]
  if (lookup.n === 0) {
    lines.push('  no analogue clears the similarity floor — reported as it is')
    return lines.join('\n')
  }
  lines.push('  nearest analogues:')
  for (const a of lookup.analogues.slice(0, 10)) {
    lines.push(`    ${a.date}  sim ${(a.similarity * 100).toFixed(1)}%  d ${a.distance.toFixed(4)}  window closed ${a.endDate}`)
  }
  if (lookup.n > 10) lines.push(`    … ${lookup.n - 10} more`)

  lines.push(...formatBaseRates(lookup.baseRates))
  lines.push(...formatFrequencies(lookup.published))
  const longest = [...lookup.frequencies.touch[0]!.episodes].sort((a, b) => b.days - a.days)[0]
  if (longest) {
    lines.push(`    longest episode ${longest.startDate} → ${longest.endDate}, ${longest.days} days, counted once`)
  }
  return lines.join('\n')
}

/** The whole surface: the analogue set per horizon, then its frequency block. */
export function formatSurface(surface: AnalogueSurface): string {
  const lines = [`${surface.ticker} ${surface.queryDate} — horizon × target × metric (PROB-001)`, '']
  for (const lookup of surface.byHorizon) {
    lines.push(
      `  H=${String(lookup.horizon).padStart(2)} bars · pool ${lookup.poolSize} · n ${lookup.n}` +
      ` · n_eff ${lookup.published.nEff}` +
      (lookup.similarityMin === null ? '' : ` · weakest similarity ${(lookup.similarityMin * 100).toFixed(1)}%`),
    )
    if (lookup.n === 0) {
      lines.push('    no analogue clears the similarity floor — reported as it is', '')
      continue
    }
    lines.push(...formatBaseRates(lookup.baseRates).map((l) => `  ${l}`))
    lines.push(...formatFrequencies(lookup.published).map((l) => `  ${l}`), '')
  }
  return lines.join('\n')
}
