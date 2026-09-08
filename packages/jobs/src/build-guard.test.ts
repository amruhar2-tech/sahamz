import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  assertFreshBuild, formatStaleError, isStale, readBuildStates, type PackageBuildState,
} from './build-guard.js'

const state = (over: Partial<PackageBuildState> = {}): PackageBuildState =>
  ({ name: 'core', newestSource: 2000, newestBuild: 3000, ...over })

describe('isStale', () => {
  it('is stale when a source is newer than the build', () => {
    expect(isStale(state({ newestSource: 5000, newestBuild: 3000 }))).toBe(true)
  })

  it('is fresh when the build is newer, or exactly as new', () => {
    expect(isStale(state({ newestSource: 2000, newestBuild: 3000 }))).toBe(false)
    // Equal mtimes mean the build captured that edit. Treating equality as stale would
    // make the guard fire on every fast rebuild.
    expect(isStale(state({ newestSource: 3000, newestBuild: 3000 }))).toBe(false)
  })

  it('is stale when there are sources but no build at all', () => {
    expect(isStale(state({ newestBuild: null }))).toBe(true)
  })

  it('is fresh when there are no sources to be out of date with', () => {
    // A built image with src/ stripped, or a package that emits nothing.
    expect(isStale(state({ newestSource: null, newestBuild: null }))).toBe(false)
    expect(isStale(state({ newestSource: null, newestBuild: 3000 }))).toBe(false)
  })
})

describe('formatStaleError', () => {
  it('names the packages, the fix, and the task', () => {
    const message = formatStaleError([state({ newestSource: 5000, newestBuild: 3000 })])
    expect(message).toContain('core')
    expect(message).toContain('npm run typecheck')
    expect(message).toContain('FOUND-009')
    // The reason has to be in the message: the person reading it is about to wonder
    // why a green test suite did not catch whatever this is.
    expect(message).toContain('dist/')
  })

  it('reports a never-built package as such rather than printing a bogus date', () => {
    expect(formatStaleError([state({ newestBuild: null })])).toContain('never built')
  })
})

describe('readBuildStates against a real tree', () => {
  let root: string
  const write = (path: string, mtimeSeconds: number) => {
    mkdirSync(join(root, path, '..'), { recursive: true })
    writeFileSync(join(root, path), '// x')
    utimesSync(join(root, path), mtimeSeconds, mtimeSeconds)
  }

  beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'sahamz-guard-')) })
  afterEach(() => { rmSync(root, { recursive: true, force: true }) })

  it('detects an edited source against an older build', () => {
    write('core/src/index.ts', 5000)
    write('core/dist/index.js', 3000)
    expect(readBuildStates(root).filter(isStale).map((p) => p.name)).toEqual(['core'])
    expect(() => assertFreshBuild(root)).toThrow(/refusing to run/)
  })

  it('passes when the build is newer', () => {
    write('core/src/index.ts', 3000)
    write('core/dist/index.js', 5000)
    expect(readBuildStates(root).filter(isStale)).toEqual([])
    expect(() => assertFreshBuild(root)).not.toThrow()
  })

  it('ignores test files, which tsc does not emit', () => {
    // Without this the guard would fire every time a test was touched, and a guard that
    // cries wolf gets an escape hatch added to it within a week.
    write('core/src/index.ts', 3000)
    write('core/dist/index.js', 4000)
    write('core/src/index.test.ts', 9000)
    expect(readBuildStates(root).filter(isStale)).toEqual([])
  })

  it('ignores .d.ts on the source side and counts it on the build side', () => {
    write('core/src/index.ts', 3000)
    write('core/dist/index.d.ts', 4000)
    expect(readBuildStates(root).filter(isStale)).toEqual([])
  })

  it('finds sources nested arbitrarily deep', () => {
    write('core/src/index.ts', 1000)
    write('core/dist/index.js', 3000)
    write('core/src/indicators/deep/compute.ts', 9000)
    expect(readBuildStates(root).filter(isStale).map((p) => p.name)).toEqual(['core'])
  })

  it('flags a package that was never built', () => {
    write('core/src/index.ts', 5000)
    expect(readBuildStates(root).filter(isStale).map((p) => p.name)).toEqual(['core'])
  })

  it('passes a tree with no src at all — a built image', () => {
    write('core/dist/index.js', 5000)
    expect(() => assertFreshBuild(root)).not.toThrow()
  })

  it('checks every workspace package, not just core', () => {
    write('core/src/a.ts', 1000); write('core/dist/a.js', 2000)
    write('db/src/b.ts', 9000); write('db/dist/b.js', 2000)
    expect(readBuildStates(root).filter(isStale).map((p) => p.name)).toEqual(['db'])
  })

  it('does not throw on a missing directory', () => {
    expect(readBuildStates(join(root, 'nope'))).toEqual([])
    expect(() => assertFreshBuild(join(root, 'nope'))).not.toThrow()
  })
})
