import { describe, expect, it, beforeAll, afterAll } from 'vitest'
import { chromium, type Browser } from 'playwright'
import { createServer, type ViteDevServer } from 'vite'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { readFileSync } from 'node:fs'
import { PERFORMANCE } from '../test-fixtures/performance.js'
import { METHODOLOGY } from '../test-fixtures/methodology.js'
import { DATA_STATUS } from '../test-fixtures/datastatus.js'

/**
 * UI-004 acceptance: **sections 1-3 above the fold at 1440x900 — measured in a test, not
 * judged.**
 *
 * WHY THIS NEEDS A REAL BROWSER. Every other test in this package runs in jsdom, which
 * has no layout engine: `getBoundingClientRect()` returns zeros for everything, so an
 * "above the fold" assertion there would pass no matter how tall the page was. The
 * criterion says measured rather than judged, and arithmetic over assumed element heights
 * is judged — it is a second model of the layout, and the second model is the one that is
 * wrong when a font falls back or a line wraps.
 *
 * So this drives headless Chromium at exactly 1440x900 and reads the real geometry. It is
 * the only test in the repository that does, and `UX-006`'s axe-core pass will use the
 * same browser.
 *
 * THE API IS STUBBED AT THE NETWORK, NOT MOCKED IN THE MODULE. The page fetches `§3` and
 * `§4`; the route handler below answers with production's real 2026-09-04 values. The
 * point is the LAYOUT, and layout depends on how long the rendered strings are — a stub
 * with short placeholder numbers would measure a page nobody sees.
 */

const VIEWPORT = { width: 1440, height: 900 }
const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '../..')

/**
 * The token values as the browser will resolve them, READ FROM `tokens.css`.
 *
 * The assertions below use these to prove the stylesheet reached the page. They used to
 * spell the values out — a literal rgb triple and a literal pixel size — which made this
 * file a SECOND COPY of the palette, and `ADR-024` is exactly the change that copy could
 * not survive: six
 * tests failed on a deliberate, reviewed palette change, and not one of them was telling
 * us anything about the page. That is the same drift `scripts/check-contrast.mjs` exists
 * to prevent, so it is prevented the same way — by recomputing from the one file that
 * holds the values.
 *
 * It still fails loudly on an unstyled page, which is the whole job: with no stylesheet
 * the body is `rgba(0, 0, 0, 0)` and the heading is the browser's default, and neither
 * matches a token no matter what the token says.
 */
const TOKENS: Record<string, string> = Object.fromEntries(
  [...readFileSync(resolve(root, 'src/styles/tokens.css'), 'utf8')
    .matchAll(/(--[a-z-]+):\s*(#[0-9A-Fa-f]{6}|[0-9]+px)\s*;/g)]
    .map((m) => [m[1] as string, m[2] as string]),
)

/** A token's hex → the `rgb(r, g, b)` form `getComputedStyle` returns. */
function rgb(token: string): string {
  const hex = TOKENS[token]
  if (hex === undefined || !hex.startsWith('#')) throw new Error(`${token} is not a colour in tokens.css`)
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
  return `rgb(${r}, ${g}, ${b})`
}

/** `--text-md` → `'17px'`. Same reason: the scale lives in one file. */
function size(token: string): string {
  const value = TOKENS[token]
  if (value === undefined || !value.endsWith('px')) throw new Error(`${token} is not a size in tokens.css`)
  return value
}

/** Production, NVDA, 2026-09-04. Real strings, because their length is what is measured. */
const HEADER = {
  ticker: 'NVDA', name: 'NVIDIA Corporation', exchange: 'US', currency: 'USD', status: 'OK',
  quote: {
    price: 230.36, change: 1.91, changePercent: 0.008360691617421865,
    asOf: '2026-09-04', marketState: 'CLOSED', source: 'eod_close',
  },
  sparkline: [], lastBar: '2026-09-04', firstBar: '1999-01-22', barCount: 6948,
}

const ANALYSIS = {
  ticker: 'NVDA', asOf: '2026-09-04',
  signal: {
    basis: 'base_rate',
    probabilities: {
      touch: {
        value: 0.7831100031162356, ci: { low: 0.7230105973493736, high: 0.8331781659115337 },
        sampleSize: 6418, effectiveSampleSize: 213,
      },
      endAbove: {
        value: 0.4802119040199439, ci: { low: 0.41406265913112233, high: 0.5470622869700691 },
        sampleSize: 6418, effectiveSampleSize: 213,
      },
    },
    nEffUnit: 'disjoint_window', evidence: 'STRONG',
  },
  distribution: {
    horizonDays: 30,
    buckets: [
      { key: 'up_5_plus', probability: 0.4802119040199439, count: 3082 },
      { key: 'flat_5', probability: 0.25101277656590837, count: 1611 },
      { key: 'down_5_plus', probability: 0.26877531941414773, count: 1725 },
    ],
  },
  conditional: {
    basis: 'conditional',
    probability: {
      value: 0.6874281609195404, ci: { low: 0.50222740686068, high: 0.827403547974952 },
      sampleSize: 250, effectiveSampleSize: 28,
    },
    nEffUnit: 'episode',
    edge: { value: -0.09568184219669518, vsBaseRate: 0.7831100031162356 },
    measuredSkill: {
      brierSkillScore: -0.04234404373539613, scope: 'overall', n: 11227,
      runId: 2, modelVersion: 'model-v1', verdict: 'no_skill',
    },
    similarityMin: 0.8652352505946544,
  },
  honesty: {
    calibration: {
      basis: 'conditional', bucket: '0.6-0.7',
      predicted: 0.6527731376770426, observed: 0.7074370006146281, n: 3254,
    },
    sampleQuality: {
      sampleSize: 6418, effectiveSampleSize: 213,
      unit: 'disjoint_window', evidence: 'STRONG',
    },
  },
}

/** A short but real 5Y chart payload, with overlays, as `API-005` serves it. */
const BARS = {
  ticker: 'NVDA', basis: 'split_adj', timeframe: '5Y',
  count: 3, sourceBars: 1260, barsPerPoint: 1, overlayBasis: 'split_adj',
  bars: [
    { date: '2026-09-01', open: 220, high: 232, low: 219, close: 228, volume: 4e8 },
    { date: '2026-09-02', open: 228, high: 235, low: 226, close: 230, volume: 3.8e8 },
    { date: '2026-09-04', open: 230, high: 236, low: 228, close: 230.36, volume: 5.36e8 },
  ],
  overlays: { sma20: [225, 226, 227], sma50: [210, 211, 212], sma200: [196, 196.5, 196.7] },
}

/** Three watchlist rows as `/api/stocks` serves them, GOOGL with its FAILED reconciliation. */
const row = (ticker: string, name: string, price: number, value: number, low: number, high: number, n: number, nEff: number) => ({
  ticker, name, exchange: 'US', currency: 'USD', status: 'OK',
  ...(ticker === 'GOOGL' ? { reconciliation: { status: 'FAILED', runAt: '2026-09-08T18:38:35Z' } } : {}),
  quote: { price, change: 1, changePercent: 0.0084, asOf: '2026-09-04', marketState: 'CLOSED', source: 'eod_close' },
  signal: {
    evidence: 'STRONG',
    probability: {
      value, target: 0.05, horizonDays: 30, metric: 'touch', sampleSize: n, effectiveSampleSize: nEff,
      nEffUnit: 'disjoint_window', ci: { low, high }, basis: 'base_rate',
    },
  },
  sparkline: [],
})
const STOCKS = [
  row('AMD', 'Advanced Micro Devices', 477.57, 0.7707, 0.724, 0.812, 10423, 347),
  row('GOOGL', 'Alphabet Inc. Class A', 338.46, 0.6572, 0.582, 0.725, 5018, 167),
  row('NVDA', 'NVIDIA Corporation', 230.36, 0.7831, 0.723, 0.8332, 6418, 213),
]

const META = {
  datasetVersion: 'rederive-2026-09-08', modelVersion: 'model-v1',
  featureVersion: 'features-v1', computedAt: '2026-09-11T00:00:00.000Z',
  dataAsOf: '2026-09-04', stale: true,
}

let server: ViteDevServer
let browser: Browser
let url: string
let performanceUrl: string

beforeAll(async () => {
  server = await createServer({
    root,
    configFile: resolve(root, 'vite.config.ts'),
    /*
     * BIND TO `127.0.0.1` EXPLICITLY, and take the port the OS actually gave us.
     *
     * Vite's dev server otherwise binds to `localhost`, and what that resolves to is not
     * the same everywhere: on this developer's machine it is `127.0.0.1`, and on a GitHub
     * runner it is `::1` FIRST — so the server listened on IPv6 loopback while every
     * `page.goto` below asked for `127.0.0.1` and got `ERR_CONNECTION_REFUSED`. The whole
     * suite failed in CI and passed locally, which reads as flakiness and is not: it is
     * two different addresses.
     *
     * `port: 0` lets the OS pick, so a developer with `npm run dev` already running does
     * not collide with it. The URL is built from `httpServer.address()` a few lines down,
     * never from a remembered 5173.
     */
    server: { host: '127.0.0.1', port: 0, strictPort: false },
    plugins: [{
      name: 'stub-api',
      configureServer(dev) {
        dev.middlewares.use((req, res, next) => {
          const path = req.url ?? ''
          const send = (data: unknown): void => {
            res.setHeader('content-type', 'application/json')
            res.end(JSON.stringify({ data, meta: META }))
          }
          // Order matters: the specific paths first. Answering `/bars` with the header
          // payload gave the chart a wrong-shaped object and blanked the whole page —
          // which is how this stub was wrong the first time.
          if (path.startsWith('/api/performance')) return send(PERFORMANCE)
          if (path.startsWith('/api/methodology')) return send(METHODOLOGY)
          if (path.startsWith('/api/data-status')) return send(DATA_STATUS)
          if (path === '/api/stocks' || path.startsWith('/api/stocks?')) return send(STOCKS)
          if (path.endsWith('/analysis')) return send(ANALYSIS)
          if (path.includes('/bars')) return send(BARS)
          if (path.startsWith('/api/stocks/')) return send(HEADER)
          next()
        })
      },
    }],
  })
  await server.listen()
  const address = server.httpServer?.address()
  if (address === null || address === undefined || typeof address === 'string') {
    throw new Error('vite did not bind a port')
  }
  url = `http://127.0.0.1:${address.port}/stocks/NVDA`
  performanceUrl = `http://127.0.0.1:${address.port}/performance`
  browser = await chromium.launch()
}, 120_000)

afterAll(async () => {
  await browser?.close()
  await server?.close()
})

describe('the fold at 1440x900 (PRD.md §5.2)', () => {
  /**
   * THE STYLESHEET IS ACTUALLY APPLIED, and this runs first because without it every
   * assertion below is worthless.
   *
   * Tailwind resolves a relative `content` glob and its config path against
   * `process.cwd()`. Vitest runs from the repository root, so both searches missed and
   * Tailwind emitted an EMPTY stylesheet — the fold tests passed against an unstyled page,
   * which is a layout assertion passing because there is no layout. The only signal was a
   * warning on stderr that a green run buries.
   *
   * `postcss.config.js` now names the config file and `tailwind.config.js` resolves its
   * globs against itself. This asserts the outcome rather than the configuration: the
   * body carries the `--bg` token, which is only true if the stylesheet reached the page.
   */
  it('is measuring a STYLED page — otherwise nothing below means anything', async () => {
    const page = await browser.newPage({ viewport: VIEWPORT })
    await page.goto(url, { waitUntil: 'networkidle' })
    const applied = await page.evaluate(() => {
      const body = getComputedStyle(document.body)
      const heading = document.getElementById('identity-h')
      return {
        background: body.backgroundColor,
        headingSize: heading === null ? '' : getComputedStyle(heading).fontSize,
      }
    })
    // The `--bg` token, as the browser resolves it. Written in rgb because the design
    // guard bans a raw hex anywhere outside `tokens.css` — correctly, including here.
    expect(applied.background).toBe(rgb('--bg'))
    // `--text-md`, not the browser default 32px for an h1.
    expect(applied.headingSize).toBe(size('--text-md'))
    await page.close()
  }, 60_000)

  it('puts sections 1, 2 and 3 entirely above it', async () => {
    const page = await browser.newPage({ viewport: VIEWPORT })
    await page.goto(url, { waitUntil: 'networkidle' })
    await page.waitForSelector('#distribution')

    const bottoms = await page.evaluate(() =>
      ['identity', 'answer', 'distribution'].map((id) => {
        const el = document.getElementById(id)
        if (el === null) return { id, bottom: Number.NaN }
        return { id, bottom: el.getBoundingClientRect().bottom }
      }))

    for (const { id, bottom } of bottoms) {
      expect(Number.isNaN(bottom), `${id} is missing`).toBe(false)
      // The real number, from the real layout engine, at the stated viewport.
      expect(bottom, `${id} ends at ${bottom}px`).toBeLessThanOrEqual(VIEWPORT.height)
    }
    await page.close()
  }, 60_000)

  it('and the measurement is not vacuous — the page is taller than the fold', async () => {
    // If the whole page fitted, the assertion above would pass on a page with no content.
    // What makes it meaningful is that there IS more below: `PRD.md §5.2` descends from
    // answer to evidence to audit, and the audit sections do not fit — nor should they.
    //
    // Asserted as scroll height rather than as "section 4 is below the fold", which was
    // the first version of this test and was simply wrong: the honesty row measures at
    // 614px on the real page, comfortably above 900. Nothing requires it to be hidden;
    // what §5.2 fixes is the ORDER, and what this file measures is that sections 1-3 fit.
    const page = await browser.newPage({ viewport: VIEWPORT })
    await page.goto(url, { waitUntil: 'networkidle' })
    const height = await page.evaluate(() => document.documentElement.scrollHeight)
    expect(height).toBeGreaterThan(VIEWPORT.height)
    await page.close()
  }, 60_000)

  it('keeps the sections in the order PRD.md §5.2 fixes', async () => {
    // The order is the product's argument, not a layout preference. Measured as
    // geometry, so a reordering in the JSX cannot pass by renaming a heading.
    const page = await browser.newPage({ viewport: VIEWPORT })
    await page.goto(url, { waitUntil: 'networkidle' })
    const tops = await page.evaluate(() =>
      ['identity', 'answer', 'distribution', 'honesty', 'why', 'chart', 'episodes', 'levels', 'technical']
        .map((id) => document.getElementById(id)?.getBoundingClientRect().top ?? Number.NaN))
    for (let i = 1; i < tops.length; i++) {
      expect(Number.isNaN(tops[i]!), `section ${i} is missing`).toBe(false)
      expect(tops[i]!, `section ${i} is out of order`).toBeGreaterThan(tops[i - 1]!)
    }
    await page.close()
  }, 60_000)

  /**
   * THE CHART ACTUALLY PAINTS, and only a real browser can say so.
   *
   * Lightweight Charts draws to a `<canvas>`, which jsdom does not implement — so
   * `chart.test.tsx` mocks the library and asserts the `<figcaption>` and the styling
   * contract instead. A chart that throws on mount, or renders at zero height, would pass
   * every one of those tests. This is where that shows.
   */
  it('renders a real canvas at a real size (UI-006)', async () => {
    const page = await browser.newPage({ viewport: VIEWPORT })
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.goto(url, { waitUntil: 'networkidle' })
    await page.waitForSelector('#chart canvas')

    const box = await page.evaluate(() => {
      const canvas = document.querySelector('#chart canvas')
      const rect = canvas?.getBoundingClientRect()
      return { width: Math.round(rect?.width ?? 0), height: Math.round(rect?.height ?? 0) }
    })
    expect(errors, errors.join(' | ')).toEqual([])
    expect(box.width).toBeGreaterThan(200)
    expect(box.height).toBeGreaterThan(100)
    await page.close()
  }, 60_000)

  it('never scrolls the body sideways (DESIGN_SYSTEM.md §9)', async () => {
    const page = await browser.newPage({ viewport: VIEWPORT })
    await page.goto(url, { waitUntil: 'networkidle' })
    const overflow = await page.evaluate(() =>
      document.documentElement.scrollWidth - document.documentElement.clientWidth)
    expect(overflow).toBeLessThanOrEqual(0)
    await page.close()
  }, 60_000)

  it('holds at 768px too, where the layout is recomposed rather than shrunk', async () => {
    const page = await browser.newPage({ viewport: { width: 768, height: 1024 } })
    await page.goto(url, { waitUntil: 'networkidle' })
    const overflow = await page.evaluate(() =>
      document.documentElement.scrollWidth - document.documentElement.clientWidth)
    expect(overflow).toBeLessThanOrEqual(0)
    await page.close()
  }, 60_000)
})

/**
 * PERF-003 acceptance: **`/performance` opens with the finding, ABOVE THE FOLD** —
 * `PRD.md §8` lists it as an MVP criterion. Burying the finding under a calibration curve is
 * the failure this task exists to prevent, and "above the fold" is geometry, so it is
 * measured here in Chromium against production's real run-2 payload rather than asserted
 * in jsdom, where every element measures zero.
 */
describe('/performance opens with the finding, above the fold (PERF-003)', () => {
  const PHONE = { width: 390, height: 844 }

  const open = async (viewport: { width: number; height: number }) => {
    const page = await browser.newPage({ viewport })
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.goto(performanceUrl, { waitUntil: 'networkidle' })
    await page.waitForSelector('#finding')
    return { page, errors }
  }

  it('is measuring a STYLED page, with no errors', async () => {
    const { page, errors } = await open(VIEWPORT)
    const applied = await page.evaluate(() => ({
      background: getComputedStyle(document.body).backgroundColor,
      headingSize: getComputedStyle(document.querySelector('h1')!).fontSize,
      weights: [...document.querySelectorAll('th, h1, h2, dt')]
        .map((el) => Number(getComputedStyle(el).fontWeight)),
    }))
    expect(errors, errors.join(' | ')).toEqual([])
    expect(applied.background).toBe(rgb('--bg'))
    expect(applied.headingSize).toBe(size('--text-md'))
    // `DESIGN_SYSTEM.md §3`: no 700. A `<th>` inherits the browser's bold unless reset.
    expect(applied.weights.length).toBeGreaterThan(0)
    expect(Math.max(...applied.weights)).toBeLessThanOrEqual(600)
    await page.close()
  }, 60_000)

  it('puts the whole finding — verdict, skill, edge, counts and ADR links — above 900px', async () => {
    const { page } = await open(VIEWPORT)
    const measured = await page.evaluate(() => {
      const finding = document.getElementById('finding')!
      const bottom = (el: Element | null): number => el?.getBoundingClientRect().bottom ?? Number.NaN
      return {
        top: finding.getBoundingClientRect().top,
        bottom: bottom(finding),
        skill: bottom(finding.querySelector('[data-q="skill"]')),
        edge: bottom(finding.querySelector('[data-q="edge"]')),
        links: [...finding.querySelectorAll('a[href^="#adr-0"]')].map(bottom),
        later: [...document.querySelectorAll('article > section')].slice(1)
          .map((s) => s.getBoundingClientRect().top),
        text: finding.textContent ?? '',
      }
    })
    expect(measured.bottom, `finding ends at ${measured.bottom}px`).toBeLessThanOrEqual(VIEWPORT.height)
    expect(measured.skill).toBeLessThanOrEqual(VIEWPORT.height)
    expect(measured.edge).toBeLessThanOrEqual(VIEWPORT.height)
    // Three from the finding (016/017/018) and the lower-bound link (022).
    expect(measured.links.length).toBeGreaterThanOrEqual(4)
    for (const link of measured.links) expect(link).toBeLessThanOrEqual(VIEWPORT.height)
    for (const top of measured.later) expect(top).toBeGreaterThan(measured.top)
    expect(measured.text).toContain('−5,09%')
    expect(measured.text).toContain('0 dari 12')
    expect(measured.text).toContain('0 dari 15')
    await page.close()
  }, 60_000)

  it('and the measurement is not vacuous — the breakdowns run far past the fold', async () => {
    const { page } = await open(VIEWPORT)
    const measured = await page.evaluate(() => ({
      height: document.documentElement.scrollHeight,
      decisions: document.getElementById('decisions')!.getBoundingClientRect().top,
    }))
    expect(measured.height).toBeGreaterThan(VIEWPORT.height)
    expect(measured.decisions).toBeGreaterThan(VIEWPORT.height)
    await page.close()
  }, 60_000)

  it('the ADR links land on their decision in a real browser', async () => {
    const { page } = await open(VIEWPORT)
    await page.click('#finding a[href="#adr-016"]')
    const landed = await page.evaluate(() => ({
      scrolled: window.scrollY,
      top: document.getElementById('adr-016')!.getBoundingClientRect().top,
    }))
    expect(landed.scrolled).toBeGreaterThan(0)
    expect(landed.top).toBeGreaterThanOrEqual(0)
    expect(landed.top).toBeLessThan(VIEWPORT.height)
    await page.close()
  }, 60_000)

  it('still opens with the verdict and the skill on a phone', async () => {
    // `DESIGN_SYSTEM.md §9`: mobile is recomposed, not shrunk — and a phone reader must meet
    // the finding first too, not a table they have to scroll past.
    const { page } = await open(PHONE)
    const measured = await page.evaluate(() => ({
      verdict: document.getElementById('finding-h')!.getBoundingClientRect().bottom,
      skill: document.querySelector('#finding [data-q="skill"]')!.getBoundingClientRect().bottom,
      edge: document.querySelector('#finding [data-q="edge"]')!.getBoundingClientRect().bottom,
    }))
    expect(measured.verdict).toBeLessThanOrEqual(PHONE.height)
    expect(measured.skill).toBeLessThanOrEqual(PHONE.height)
    expect(measured.edge, `edge ends at ${measured.edge}px`).toBeLessThanOrEqual(PHONE.height)
    await page.close()
  }, 60_000)

  it.each([[1440, 900], [768, 1024], [390, 844]])(
    'never scrolls the body sideways at %ipx (DESIGN_SYSTEM.md §9)', async (width, height) => {
      const { page } = await open({ width, height })
      const overflow = await page.evaluate(() =>
        document.documentElement.scrollWidth - document.documentElement.clientWidth)
      expect(overflow).toBeLessThanOrEqual(0)
      await page.close()
    }, 60_000)
})

/**
 * UX-001: `/methodology` is a long document, so what a real browser has to confirm is that
 * it is styled, that its contents links land, and that its formula blocks and tables do not
 * push a phone sideways.
 */
describe('/methodology reads as a document (UX-001)', () => {
  const open = async (viewport: { width: number; height: number }) => {
    const page = await browser.newPage({ viewport })
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.goto(performanceUrl.replace('/performance', '/methodology'), { waitUntil: 'networkidle' })
    await page.waitForSelector('#batasan')
    return { page, errors }
  }

  it('is styled, error-free, and uses no weight above 600', async () => {
    const { page, errors } = await open(VIEWPORT)
    const applied = await page.evaluate(() => ({
      background: getComputedStyle(document.body).backgroundColor,
      weights: [...document.querySelectorAll('th, h1, h2, h3, dt, strong')]
        .map((el) => Number(getComputedStyle(el).fontWeight)),
      sections: document.querySelectorAll('article > section').length,
    }))
    expect(errors, errors.join(' | ')).toEqual([])
    expect(applied.background).toBe(rgb('--bg'))
    expect(applied.sections).toBe(13)
    expect(Math.max(...applied.weights)).toBeLessThanOrEqual(600)
    await page.close()
  }, 60_000)

  it('the contents link to the limitations lands on them', async () => {
    const { page } = await open(VIEWPORT)
    await page.click('nav[aria-label="Daftar isi"] a[href="#batasan"]')
    const top = await page.evaluate(() => document.getElementById('batasan')!.getBoundingClientRect().top)
    expect(top).toBeGreaterThanOrEqual(0)
    expect(top).toBeLessThan(VIEWPORT.height)
    await page.close()
  }, 60_000)

  it.each([[1440, 900], [390, 844]])('never scrolls the body sideways at %ipx', async (width, height) => {
    const { page } = await open({ width, height })
    const overflow = await page.evaluate(() =>
      document.documentElement.scrollWidth - document.documentElement.clientWidth)
    expect(overflow).toBeLessThanOrEqual(0)
    await page.close()
  }, 60_000)
})

/**
 * UX-005: `DESIGN_SYSTEM.md §9` — "Mobile (<768px): recomposed, not shrunk. The chart drops
 * to 240px; tables become stacked label/value rows. Nothing is removed" — and `§8`'s 44×44
 * touch targets. Measured on all five pages at 390×844, because the first measurement found
 * two things no test had seen: the stock page scrolled 67px sideways, and the watchlist
 * pushed the base rate, its interval and n_eff off the right edge of a phone.
 *
 * Links inside a sentence are exempt from the 44px rule, as WCAG 2.5.8 exempts them, and so
 * is the chart library's own attribution link, which is not ours to resize.
 */
describe('the phone layout is recomposed, not shrunk (UX-005)', () => {
  const PHONE = { width: 390, height: 844 }
  const PAGES: readonly [string, string][] = [
    ['/', 'tbody tr'], ['/stocks/NVDA', '#chart canvas'], ['/performance', '#finding'],
    ['/methodology', '#batasan'], ['/data', '#penanda'],
  ]
  const open = async (path: string, ready: string, viewport = PHONE) => {
    const page = await browser.newPage({ viewport })
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.goto(performanceUrl.replace('/performance', path), { waitUntil: 'networkidle' })
    await page.waitForSelector(ready)
    return { page, errors }
  }

  it.each(PAGES)('%s: no sideways scroll, and no control under 44px', async (path, ready) => {
    const { page, errors } = await open(path, ready)
    const measured = await page.evaluate(() => {
      const inProse = (el: Element): boolean => {
        const block = el.closest('p, li, dd')
        return block !== null && (block.textContent ?? '').trim().length > (el.textContent ?? '').trim().length + 10
      }
      const small = [...document.querySelectorAll('a, button, summary')]
        .filter((el) => !el.classList.contains('sr-only') && el.closest('#chart') === null && !inProse(el))
        .map((el) => {
          const box = el.getBoundingClientRect()
          // A `touch-target` keeps its look and grows its hit area through `::after`.
          const after = el.classList.contains('touch-target') ? getComputedStyle(el, '::after') : null
          const w = Math.max(box.width, after === null ? 0 : parseFloat(after.width) || 0)
          const h = Math.max(box.height, after === null ? 0 : parseFloat(after.height) || 0)
          return { text: (el.textContent ?? '').trim().slice(0, 30), w: Math.round(w), h: Math.round(h) }
        })
        .filter((x) => x.w > 0 && (x.w < 44 || x.h < 44))
      return { overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth, small }
    })
    expect(errors, errors.join(' | ')).toEqual([])
    expect(measured.overflow).toBeLessThanOrEqual(0)
    expect(measured.small, JSON.stringify(measured.small)).toEqual([])
    await page.close()
  }, 60_000)

  it('the watchlist answer is on screen, labelled, and sorting survives', async () => {
    const { page } = await open('/', 'tbody tr')
    const m = await page.evaluate(() => {
      const nvda = [...document.querySelectorAll('tbody tr')].find((r) => r.textContent?.includes('NVDA'))!
      const cell = nvda.querySelector('td[data-label^="Pernah"]')!
      const buttons = [...document.querySelectorAll('thead button')]
      return {
        right: cell.getBoundingClientRect().right,
        text: cell.textContent ?? '',
        label: getComputedStyle(cell, '::before').content,
        sortButtons: buttons.length,
        visibleSort: buttons.filter((b) => b.getBoundingClientRect().width > 1).length,
      }
    })
    expect(m.right).toBeLessThanOrEqual(PHONE.width)
    expect(m.text).toContain('78,3%')
    expect(m.label).toContain('Pernah menyentuh +5%')
    expect(m.sortButtons).toBeGreaterThan(0)
    expect(m.visibleSort).toBe(m.sortButtons)
    await page.close()
  }, 60_000)

  it('the chart drops to 240px on a phone and stays larger on a desktop', async () => {
    const height = async (viewport: { width: number; height: number }) => {
      const { page } = await open('/stocks/NVDA', '#chart canvas', viewport)
      const h = await page.evaluate(() => document.querySelector('[data-testid="chart"]')!.getBoundingClientRect().height)
      await page.close()
      return h
    }
    expect(await height(PHONE)).toBeLessThanOrEqual(240)
    expect(await height(VIEWPORT)).toBeGreaterThan(240)
  }, 60_000)

  it('a desktop table is still a table', async () => {
    const { page } = await open('/', 'tbody tr', VIEWPORT)
    const display = await page.evaluate(() => getComputedStyle(document.querySelector('thead')!).display)
    expect(display).toBe('table-header-group')
    await page.close()
  }, 60_000)
})

/**
 * UX-006: **axe-core reports zero violations in CI**, and the keyboard works —
 * `DESIGN_SYSTEM.md §8`, `PRD.md §8`. Every page at a desktop and a phone width, against
 * WCAG 2.2 A and AA. The first audit found two things: the methodology's contents links
 * were 18px targets packed line on line (WCAG 2.5.8), and the first Tab skipped the skip
 * link because a StrictMode double effect focused `<main>` on load.
 */
describe('accessibility: axe-core, keyboard, focus and motion (UX-006)', () => {
  const axePath = createRequire(import.meta.url).resolve('axe-core/axe.min.js')
  const PAGES: readonly [string, string][] = [
    ['/', 'tbody tr'], ['/stocks/NVDA', '#chart canvas'], ['/performance', '#finding'],
    ['/methodology', '#batasan'], ['/data', '#penanda'],
  ]
  const CASES = PAGES.flatMap(([path, ready]) =>
    [[1440, 900], [390, 844]].map(([width, height]) => [path, ready, width!, height!] as const))

  const open = async (path: string, ready: string, viewport: { width: number; height: number }, reducedMotion?: 'reduce') => {
    const page = await browser.newPage({ viewport, ...(reducedMotion === undefined ? {} : { reducedMotion }) })
    await page.goto(performanceUrl.replace('/performance', path), { waitUntil: 'networkidle' })
    await page.waitForSelector(ready)
    return page
  }

  it.each(CASES)('%s (ready on %s) at %ipx: zero WCAG 2.2 A/AA violations', async (path, ready, width, height) => {
    const page = await open(path, ready, { width, height })
    await page.addScriptTag({ path: axePath })
    const violations = await page.evaluate(async () => {
      type AxeResult = { violations: { id: string; nodes: { target: string[] }[] }[] }
      const axe = (window as unknown as { axe: { run: (context: Document, options: unknown) => Promise<AxeResult> } }).axe
      const result = await axe.run(document, {
        runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
      })
      return result.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)
    })
    expect(violations).toEqual([])
    await page.close()
  }, 60_000)

  it('the first Tab reaches the skip link, and the skip link reaches the content', async () => {
    const page = await open('/', 'tbody tr', VIEWPORT)
    await page.keyboard.press('Tab')
    const first = await page.evaluate(() => ({
      href: document.activeElement?.getAttribute('href'),
      width: document.activeElement?.getBoundingClientRect().width ?? 0,
    }))
    expect(first.href).toBe('#main')
    expect(first.width).toBeGreaterThan(1)   // visible while focused
    await page.keyboard.press('Enter')
    expect(await page.evaluate(() => document.activeElement?.id)).toBe('main')
    await page.close()
  }, 60_000)

  it('every element the keyboard reaches shows the --focus ring', async () => {
    const page = await open('/', 'tbody tr', VIEWPORT)
    const rings: { el: string; style: string; width: number; color: string }[] = []
    for (let i = 0; i < 14; i++) {
      await page.keyboard.press('Tab')
      rings.push(await page.evaluate(() => {
        const el = document.activeElement!
        const cs = getComputedStyle(el)
        return { el: `${el.tagName}:${(el.textContent ?? '').trim().slice(0, 15)}`, style: cs.outlineStyle, width: parseFloat(cs.outlineWidth), color: cs.outlineColor }
      }))
    }
    for (const ring of rings) {
      expect(ring.style, ring.el).not.toBe('none')
      expect(ring.width, ring.el).toBeGreaterThanOrEqual(2)
      // The `--focus` token as the browser resolves it, read from `tokens.css` — see
      // the note on `TOKENS` at the top of this file.
      expect(ring.color, ring.el).toBe(rgb('--focus'))
    }
    await page.close()
  }, 60_000)

  it('honours reduced motion: nothing on the page animates or transitions', async () => {
    const page = await open('/', 'tbody tr', VIEWPORT, 'reduce')
    const moving = await page.evaluate(() => [...document.querySelectorAll('*')].filter((el) => {
      const cs = getComputedStyle(el)
      return parseFloat(cs.animationDuration) > 0.00001 || parseFloat(cs.transitionDuration) > 0.00001
    }).length)
    expect(moving).toBe(0)
    await page.close()
  }, 60_000)
})

/**
 * `G4`: `DESIGN_SYSTEM.md §10`, answered by measurement wherever a question can be measured.
 * The rest is written up in `TASKS.md` under the gate.
 */
describe('G4, measured where it can be (DESIGN_SYSTEM.md §10)', () => {
  const PAGES: readonly [string, string][] = [
    ['/', 'tbody tr'], ['/stocks/NVDA', '#chart canvas'], ['/performance', '#finding'],
    ['/methodology', '#batasan'], ['/data', '#penanda'],
  ]
  const open = async (path: string, ready: string) => {
    const page = await browser.newPage({ viewport: VIEWPORT })
    await page.goto(performanceUrl.replace('/performance', path), { waitUntil: 'networkidle' })
    await page.waitForSelector(ready)
    return page
  }

  /**
   * #4 — "Is every number monospaced and tabular?" A digit that follows a letter, a hyphen,
   * an underscore or a decimal mark is part of a name (`ADR-016`, `ATR14`, `model-v1`) and
   * not a number. Uppercase LABELS are exempt, a stated decision of this review: "RENTANG
   * 95%", "PERNAH +5% / 30H" and section headings are label typography (`§3`: "Labels:
   * --text-xs, --text-muted, uppercase"), not measured values.
   */
  it.each(PAGES)('#4: every number on %s is in the number font', async (path, ready) => {
    const page = await open(path, ready)
    const offenders = await page.evaluate(() => {
      const NUMBER = /(?<![A-Za-z_\-.,\d])\d/
      const out: string[] = []
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
      for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
        const el = node.parentElement
        if (el === null || el.closest('.sr-only, svg, #chart, figcaption') !== null) continue
        const text = (node.textContent ?? '').trim()
        if (!NUMBER.test(text) || el.getBoundingClientRect().width === 0) continue
        const cs = getComputedStyle(el)
        if (/Mono|monospace/.test(cs.fontFamily) || cs.textTransform === 'uppercase') continue
        out.push(text.slice(0, 60))
      }
      return out
    })
    expect(offenders).toEqual([])
    await page.close()
  }, 60_000)

  it.each(PAGES)('#3: %s shows at most four semantic hues', async (path, ready) => {
    const page = await open(path, ready)
    // The five semantic tokens, READ FROM `tokens.css` and passed into the page.
    //
    // They were spelled out here as literal rgb triples, and `ADR-024` showed what that
    // costs: after the palette changed, not one of the five strings matched anything on
    // the page, so `seen` was empty and this assertion passed on EVERY page while testing
    // nothing at all. It did not fail — which is worse than failing. Same fix as `TOKENS`
    // at the top of this file: recompute from the one file that holds the values.
    const SEMANTIC = Object.fromEntries(
      (['up', 'down', 'warning', 'accent', 'focus'] as const).map((name) => [rgb(`--${name}`), name]),
    )
    const hues = await page.evaluate((TOKENS: Record<string, string>) => {
      const seen = new Set<string>()
      for (const el of document.querySelectorAll('body *')) {
        const box = el.getBoundingClientRect()
        if (box.width === 0 || box.top >= window.innerHeight) continue
        const cs = getComputedStyle(el)
        for (const colour of [cs.color, parseFloat(cs.borderBottomWidth) > 0 ? cs.borderBottomColor : '']) {
          const token = TOKENS[colour]
          if (token !== undefined) seen.add(token)
        }
      }
      return [...seen]
    }, SEMANTIC)
    // Not vacuous: every page in this product paints at least one of the five.
    expect(hues.length, path).toBeGreaterThan(0)
    expect(hues.length, hues.join(', ')).toBeLessThanOrEqual(4)
    await page.close()
  }, 60_000)

  it('#7: the conditional figure names its own target and horizon', async () => {
    const page = await open('/stocks/NVDA', '#honesty')
    const text = (await page.evaluate(() => document.getElementById('honesty')!.textContent ?? '')).toLowerCase()
    expect(text).toContain('pernah menyentuh +5% dalam 30 hari bursa')
    await page.close()
  }, 60_000)

  it('#10: with CSS off, the nav is a list and the page reads in order', async () => {
    const page = await open('/stocks/NVDA', '#answer')
    await page.evaluate(() => { for (const el of document.querySelectorAll('style, link[rel="stylesheet"]')) el.remove() })
    const read = await page.evaluate(() => ({
      navItems: document.querySelectorAll('nav li').length,
      order: ['identity', 'answer', 'distribution', 'honesty'].map((id) => document.getElementById(id)!.getBoundingClientRect().top),
    }))
    expect(read.navItems).toBe(4)
    for (let i = 1; i < read.order.length; i++) expect(read.order[i]!).toBeGreaterThan(read.order[i - 1]!)
    await page.close()
  }, 60_000)
})

/**
 * UX-003: `/data` is two wide tables. What a real browser has to confirm is that they scroll
 * inside their own containers, never the page (`DESIGN_SYSTEM.md §9`), and that the summary
 * — where the six unfinished runs and six blocking flags are stated — is the first thing seen.
 */
describe('/data shows what is stored, and holds together (UX-003)', () => {
  const open = async (viewport: { width: number; height: number }) => {
    const page = await browser.newPage({ viewport })
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.goto(performanceUrl.replace('/performance', '/data'), { waitUntil: 'networkidle' })
    await page.waitForSelector('#penanda')
    return { page, errors }
  }

  it('is styled, error-free, and states the summary above the fold', async () => {
    const { page, errors } = await open(VIEWPORT)
    const measured = await page.evaluate(() => ({
      background: getComputedStyle(document.body).backgroundColor,
      summary: document.getElementById('ringkasan')!.getBoundingClientRect().bottom,
      weights: [...document.querySelectorAll('th, h1, h2')].map((el) => Number(getComputedStyle(el).fontWeight)),
    }))
    expect(errors, errors.join(' | ')).toEqual([])
    expect(measured.background).toBe(rgb('--bg'))
    expect(measured.summary).toBeLessThanOrEqual(VIEWPORT.height)
    expect(Math.max(...measured.weights)).toBeLessThanOrEqual(600)
    await page.close()
  }, 60_000)

  it.each([[1440, 900], [390, 844]])('never scrolls the body sideways at %ipx', async (width, height) => {
    const { page } = await open({ width, height })
    const overflow = await page.evaluate(() =>
      document.documentElement.scrollWidth - document.documentElement.clientWidth)
    expect(overflow).toBeLessThanOrEqual(0)
    await page.close()
  }, 60_000)
})
