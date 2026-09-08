import { readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

/**
 * Refuses to run a job against a stale `dist/` (FOUND-009).
 *
 * `@sahamz/core` resolves to `dist/`, not `src/`. Vitest imports core by relative path,
 * so the tests always see your edits — but every CLI job imports the BUILT package.
 * Editing `packages/core` and running `npm run compute` without a build therefore
 * computes with the old code and writes the result to production, with the test suite
 * green the whole time.
 *
 * This was found on 2026-09-09 during `HIST-002`, where it made a leakage probe report
 * a clean result that was not real. In a project whose entire claim is that the numbers
 * are traceable, a job silently running code that is not the code in the repository is
 * the most expensive kind of quiet failure available.
 *
 * WHY THIS IS A RUNTIME CHECK AND NOT AN npm `pre` SCRIPT. A `precompute` script only
 * fires for `npm run compute`. Every direct `npx tsx packages/jobs/src/cli.ts compute`
 * — which is how these jobs actually get run while developing — walks straight past it.
 * The guard has to sit where the job does.
 *
 * IT FAILS RATHER THAN REBUILDING. An implicit rebuild would fix the symptom and hide
 * the cause, and a job that sometimes silently takes twenty seconds longer is its own
 * small mystery. The error says exactly what to run.
 */

export interface PackageBuildState {
  readonly name: string
  /** Newest mtime among shipped sources, in ms. `null` when there are none. */
  readonly newestSource: number | null
  /** Newest mtime among build outputs, in ms. `null` when the package was never built. */
  readonly newestBuild: number | null
}

/**
 * A package is stale when a shipped source is newer than everything in its `dist/`, or
 * when it has sources and no `dist/` at all.
 *
 * A package with no sources, or one with no `dist/` because it emits nothing, is not
 * stale — there is nothing to be out of date with.
 */
export function isStale(pkg: PackageBuildState): boolean {
  if (pkg.newestSource === null) return false
  if (pkg.newestBuild === null) return true
  return pkg.newestSource > pkg.newestBuild
}

/**
 * Newest mtime under `dir`, in ms, or `null` if nothing matches.
 *
 * Test files are excluded from the source side because `tsc --build` does not emit for
 * them — counting them would report a stale build every time a test was touched, and a
 * guard that cries wolf gets an escape hatch added to it within a week.
 */
function newestMtime(dir: string, matches: (file: string) => boolean): number | null {
  let newest: number | null = null
  let entries: string[]
  try { entries = readdirSync(dir) } catch { return null }
  for (const entry of entries) {
    if (entry === 'node_modules') continue
    const path = join(dir, entry)
    const stat = statSync(path)
    if (stat.isDirectory()) {
      const nested = newestMtime(path, matches)
      if (nested !== null && (newest === null || nested > newest)) newest = nested
    } else if (matches(entry) && (newest === null || stat.mtimeMs > newest)) {
      newest = stat.mtimeMs
    }
  }
  return newest
}

const isShippedSource = (file: string): boolean =>
  /\.ts$/.test(file) && !/\.test\.ts$/.test(file) && !/\.d\.ts$/.test(file)
const isBuildOutput = (file: string): boolean => /\.(js|d\.ts)$/.test(file)

/** Inspects every workspace package under `packagesDir`. */
export function readBuildStates(packagesDir: string): PackageBuildState[] {
  let names: string[]
  try { names = readdirSync(packagesDir) } catch { return [] }
  return names
    .filter((name) => {
      try { return statSync(join(packagesDir, name)).isDirectory() } catch { return false }
    })
    .map((name) => ({
      name,
      newestSource: newestMtime(join(packagesDir, name, 'src'), isShippedSource),
      newestBuild: newestMtime(join(packagesDir, name, 'dist'), isBuildOutput),
    }))
}

export function formatStaleError(stale: readonly PackageBuildState[]): string {
  const lines = [
    '',
    `✖ refusing to run: ${stale.length} package(s) have sources newer than their build.`,
    '',
    '  CLI jobs import @sahamz/* from dist/, not src/. Running now would compute with',
    '  the OLD code and write the result to the database, while the tests stay green.',
    '',
  ]
  for (const pkg of stale) {
    lines.push(`  ${pkg.name.padEnd(12)} ${pkg.newestBuild === null ? 'never built' : 'built ' + new Date(pkg.newestBuild).toISOString()}`)
    if (pkg.newestSource !== null) lines.push(`  ${''.padEnd(12)} edited ${new Date(pkg.newestSource).toISOString()}`)
  }
  lines.push('', '  Fix:  npm run typecheck', '  See:  FOUND-009 in TASKS.md', '')
  return lines.join('\n')
}

/**
 * Throws unless every workspace package's build is at least as new as its sources.
 *
 * A checkout with no per-package `src` directory — a built Docker image, say — has
 * nothing to compare and passes.
 */
export function assertFreshBuild(packagesDir: string): void {
  const stale = readBuildStates(packagesDir).filter(isStale)
  if (stale.length > 0) throw new Error(formatStaleError(stale))
}
