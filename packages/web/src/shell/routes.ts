/**
 * The routes, in one place (`UI-002`). `PRD.md §5.1` and `§5.3`.
 *
 * Declared as data rather than as JSX so the navigation and the router read the SAME
 * list. Two hand-written copies is how a route ends up reachable by URL and missing from
 * the nav, or listed in the nav and 404 — and `PRD.md §5.3` names these four as the
 * product's surface, so "which routes exist" is a product fact, not a layout detail.
 */

export interface Route {
  readonly path: string
  /** Nav text. `DESIGN_SYSTEM.md §1`: nav is text, never an icon. */
  readonly label: string
  /** `<title>` and the page's `<h1>`. */
  readonly title: string
}

/** In nav order. The dashboard is first because `PRD.md §5.1` says the table IS the page. */
export const NAV_ROUTES: readonly Route[] = Object.freeze([
  { path: '/', label: 'Daftar saham', title: 'Daftar saham' },
  { path: '/performance', label: 'Performa', title: 'Performa model' },
  { path: '/methodology', label: 'Metodologi', title: 'Metodologi' },
  { path: '/data', label: 'Data', title: 'Status data' },
])

/** Reachable by URL but not in the nav — you arrive from the watchlist. */
export const STOCK_ROUTE = '/stocks/:ticker'
