import { describe, expect, it, beforeAll, afterAll } from 'vitest'
import { chromium, type Browser } from 'playwright'
import { createServer, type ViteDevServer } from 'vite'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'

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

const META = {
  datasetVersion: 'rederive-2026-09-08', modelVersion: 'model-v1',
  featureVersion: 'features-v1', computedAt: '2026-09-11T00:00:00.000Z',
  dataAsOf: '2026-09-04', stale: true,
}

let server: ViteDevServer
let browser: Browser
let url: string

beforeAll(async () => {
  server = await createServer({
    root,
    configFile: resolve(root, 'vite.config.ts'),
    server: { port: 0, strictPort: false },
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
    expect(applied.background).toBe('rgb(11, 13, 15)')
    // `--text-md: 15px`, not the browser default 32px for an h1.
    expect(applied.headingSize).toBe('15px')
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
