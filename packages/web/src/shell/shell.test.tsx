import { describe, expect, it } from 'vitest'
import { StrictMode } from 'react'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { App } from '../App.js'
import { StaleBanner } from './StaleBanner.js'
import { NAV_ROUTES, STOCK_ROUTE } from './routes.js'

/**
 * UI-002 acceptance: **no hero, no marketing copy, no onboarding** · **nav is text, not
 * icons**.
 *
 * `DESIGN_SYSTEM.md §1` bans those "by review rather than grep", and a ban only a
 * reviewer can enforce survives exactly as long as reviewers pay attention. So they are
 * greps here.
 */

const at = (path: string) =>
  render(<MemoryRouter initialEntries={[path]}><App /></MemoryRouter>)

function sources(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry === 'dist') continue
    const p = join(dir, entry)
    if (statSync(p).isDirectory()) sources(p, out)
    else if (/\.tsx?$/.test(entry) && !/\.test\.tsx?$/.test(entry)) out.push(p.replace(/\\/g, '/'))
  }
  return out
}
const FILES = sources('packages/web/src')

describe('every route in the nav resolves, and every route resolves once', () => {
  it.each(NAV_ROUTES.map((r) => [r.path, r.title] as const))('%s renders %s', (path, title) => {
    at(path)
    // `/` is a real data page since `UI-003`; its first state is loading, and it carries
    // the heading in every state so the document is never without one.
    expect(screen.getByRole('heading', { level: 1 }).textContent).toContain(title.split(' ')[0])
  })

  it('the stock detail route takes a ticker', () => {
    // Real since `UI-004`: the heading is the ticker itself, in every state, so the
    // document is never without one while two requests are in flight.
    at('/stocks/NVDA')
    expect(screen.getByRole('heading', { level: 1 }).textContent).toContain('NVDA')
    expect(screen.getByRole('status').textContent).toContain('Memuat')
  })

  it('the nav and the router read ONE list — a link cannot 404', () => {
    // Two hand-written copies is how a route ends up in the nav and missing from the
    // router. `App.tsx` maps over the same `NAV_ROUTES` the header does.
    const app = readFileSync('packages/web/src/App.tsx', 'utf8')
    expect(app).toContain('STOCK_ROUTE')
    for (const route of NAV_ROUTES) {
      if (route.path === '/') continue
      expect(app, route.path).toContain(`path="${route.path}"`)
    }
  })

  it('an unknown URL says so rather than redirecting (PRD.md §6 rule 5)', () => {
    const { container } = at('/tidak-ada')
    expect(screen.getByRole('heading', { level: 1 }).textContent).toContain('tidak ditemukan')
    // A silent redirect to the dashboard would hide a broken link from whoever must fix
    // it. Scoped to `<main>`: the dashboard's name is also a nav link, and an unscoped
    // query would pass on the chrome alone.
    expect(container.querySelector('main')?.textContent).toContain(NAV_ROUTES[0]!.label)
  })
})

describe('the chrome is chrome, not a landing page (DESIGN_SYSTEM.md §1)', () => {
  it('has no hero, no marketing copy and no onboarding, anywhere in the source', () => {
    const banned = /\b(hero|onboarding|get started|mulai sekarang|coba gratis|sign up|daftar sekarang|testimonial|pricing)\b/i
    for (const file of FILES) {
      const body = readFileSync(file, 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n')
      expect(body, file).not.toMatch(banned)
    }
  })

  it('the nav is text — four words, no icons and no image', () => {
    const { container } = at('/')
    const nav = container.querySelector('nav')
    expect(nav).not.toBeNull()
    expect(nav!.querySelectorAll('svg, img')).toHaveLength(0)
    expect(nav!.querySelectorAll('a')).toHaveLength(NAV_ROUTES.length)
    for (const route of NAV_ROUTES) {
      expect(nav!.textContent).toContain(route.label)
    }
  })

  it('has no search, no account menu and no notifications — none of them exist', () => {
    const { container } = at('/')
    // There are no user accounts in MVP (`PRD.md §2`), so there is nothing to log into
    // and nothing to notify about.
    expect(container.querySelector('input[type="search"]')).toBeNull()
    expect(container.textContent).not.toMatch(/masuk|akun|notifikasi/i)
  })

  it('marks its landmarks, so the page is navigable without sight', () => {
    const { container } = at('/')
    expect(container.querySelector('header')).not.toBeNull()
    expect(container.querySelector('nav[aria-label]')).not.toBeNull()
    expect(container.querySelector('main#main')).not.toBeNull()
    expect(container.querySelector('footer')).not.toBeNull()
  })

  it('does not move focus on first load, even under StrictMode (UX-006)', () => {
    // StrictMode runs effects twice on mount. A "skip the first run" flag was cleared by
    // the first run and the second focused <main>, so the first Tab bypassed the skip link.
    render(<StrictMode><MemoryRouter initialEntries={['/']}><App /></MemoryRouter></StrictMode>)
    expect(document.activeElement?.id).not.toBe('main')
  })

  it('puts a skip link first, and it is visible when focused', () => {
    const { container } = at('/')
    const first = container.querySelector('a')
    expect(first?.getAttribute('href')).toBe('#main')
    // A skip link that stays hidden while focused helps nobody.
    expect(first?.className).toContain('focus:not-sr-only')
  })

  it('carries the non-dismissable legal footer (PRD.md §10)', () => {
    const { container } = at('/')
    const footer = container.querySelector('footer')
    expect(footer?.textContent).toContain('Bukan nasihat keuangan')
    // Not a cookie notice: there is nothing to close.
    expect(footer?.querySelector('button')).toBeNull()
  })
})

describe('the staleness banner (PRD.md §6 rule 4)', () => {
  it('renders nothing when the data is current', () => {
    const { container } = render(<StaleBanner stale={false} dataAsOf="2026-09-11" />)
    expect(container.innerHTML).toBe('')
  })

  it('states the age when it is not, and cannot be dismissed', () => {
    const { container } = render(<StaleBanner stale dataAsOf="2026-09-04" />)
    expect(container.textContent).toContain('2026-09-04')
    expect(container.querySelector('button')).toBeNull()
    // A standing condition, not an event: `alert` would interrupt a screen reader on
    // every shell re-render.
    expect(container.querySelector('[role="status"]')).not.toBeNull()
  })

  it('says the numbers are still right for their own date', () => {
    // `§6` rule 4 has two halves: loud, AND "analysis still renders, dated". A banner
    // that implied the page was broken would be the wrong trade.
    const { container } = render(<StaleBanner stale dataAsOf="2026-09-04" />)
    expect(container.textContent).toMatch(/benar untuk\s+tanggal tersebut/)
  })
})

describe('nothing on screen is invented (PRD.md rule 1)', () => {
  it('the watchlist route loads real data rather than a placeholder', () => {
    // `UI-003` replaced the placeholder. There is no network in jsdom, so the page sits
    // in its loading state — which is itself the assertion: it is fetching, not faking.
    at('/')
    expect(screen.getByRole('status').textContent).toContain('Memuat')
    expect(screen.queryByText(/Belum dibangun/)).toBeNull()
  })

  it('the shell hardcodes no dataset version and no bar date', () => {
    // Both come from a real response's `meta`; there is no data layer until `UI-003`, so
    // the shell renders neither rather than showing a plausible literal that would keep
    // saying the same thing after the next ingest.
    const app = readFileSync('packages/web/src/App.tsx', 'utf8')
    expect(app).not.toMatch(/datasetVersion:\s*'/)
    expect(app).not.toMatch(/dataAsOf:\s*'/)
    const { container } = at('/')
    expect(container.textContent).not.toMatch(/\d{4}-\d{2}-\d{2}/)
  })

  it('the performance route loads real data rather than a placeholder (PERF-003)', () => {
    at('/performance')
    expect(screen.getByRole('status').textContent).toContain('Memuat')
    expect(screen.queryByText(/Belum dibangun/)).toBeNull()
  })

  it('the methodology route loads real data rather than a placeholder (UX-001)', () => {
    at('/methodology')
    expect(screen.getByRole('status').textContent).toContain('Memuat')
    expect(screen.queryByText(/Belum dibangun/)).toBeNull()
  })

  it('no route is a placeholder any more — UX-003 replaced the last one', () => {
    // The placeholder existed so an unbuilt page rendered no plausible figure. With every
    // route real it is deleted, and nothing may bring it back.
    expect(readFileSync('packages/web/src/App.tsx', 'utf8')).not.toContain('Placeholder')
    at('/data')
    expect(screen.getByRole('status').textContent).toContain('Memuat')
    expect(screen.queryByText(/Belum dibangun/)).toBeNull()
  })
})

describe('routes are declared as data, not as duplicated JSX', () => {
  it('exposes the stock route as a constant so it cannot drift', () => {
    expect(STOCK_ROUTE).toBe('/stocks/:ticker')
  })

  it('every nav route has a label and a title', () => {
    for (const route of NAV_ROUTES) {
      expect(route.label.length, route.path).toBeGreaterThan(0)
      expect(route.title.length, route.path).toBeGreaterThan(0)
    }
  })
})
