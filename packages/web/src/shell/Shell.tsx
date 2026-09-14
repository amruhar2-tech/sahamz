import { useEffect, useRef } from 'react'
import { NavLink, Outlet, useLocation } from 'react-router-dom'
import { TOUCH_NAV } from '../components/touch.js'
import { NAV_ROUTES } from './routes.js'
import { StaleBanner } from './StaleBanner.js'

/**
 * The app shell (`UI-002`). `PRD.md §5`, `DESIGN_SYSTEM.md §1`, `§4`, `§8`.
 *
 * **NO HERO, NO MARKETING COPY, NO ONBOARDING** — all three are banned by
 * `DESIGN_SYSTEM.md §1` "by review rather than grep", so `shell.test.tsx` greps for them
 * instead: a ban that only a reviewer can enforce is a ban that survives exactly as long
 * as reviewers are paying attention.
 *
 * **NAV IS TEXT, NOT ICONS** (`§1`, again by review). Four words. An icon rail would need
 * a tooltip to be usable and a label to be accessible, which is a text nav with extra
 * steps and one more thing to get wrong.
 *
 * The header is the whole chrome: a wordmark that is not a logo, four links, and the
 * dataset version. There is no search, no user menu, no notification bell — there are no
 * accounts (`PRD.md §2`) and nothing to notify about.
 */

export interface ShellProps {
  /** From any response's `meta` (`API.md §1`). Absent until the first load resolves. */
  readonly meta?: { readonly stale: boolean; readonly dataAsOf: string; readonly datasetVersion: string } | undefined
}

export function Shell({ meta }: ShellProps): React.JSX.Element {
  return (
    <div className="min-h-full bg-bg text-text-primary">
      {/*
        `DESIGN_SYSTEM.md §8`: keyboard reachable in a sensible order. The skip link is
        the first focusable thing on the page and is visible when focused — a skip link
        that stays hidden while focused helps nobody.
      */}
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-10 focus:border focus:border-focus focus:bg-surface focus:px-3 focus:py-2"
      >
        Lewati ke konten
      </a>

      {meta === undefined ? null : <StaleBanner stale={meta.stale} dataAsOf={meta.dataAsOf} />}

      <header className="border-b border-border bg-surface">
        {/*
          `flex-wrap`: at 390px the four links plus the dataset version do not fit on one
          line, and without wrapping the version pushed the BODY 38px sideways on every page
          that has `meta` (`DESIGN_SYSTEM.md §9`). Found by `PERF-003`'s phone measurement.
        */}
        <div className="mx-auto flex max-w-full flex-wrap items-baseline gap-x-6 gap-y-1 px-4 py-3">
          <span className="font-num text-md tracking-tight text-text-primary">sahamz</span>
          {/*
            A LIST, so it is announced as "four items" and, with CSS off, the four words do
            not run together into one (`G4` #10).
          */}
          <nav aria-label="Utama">
            <ul className="flex gap-4">
            {NAV_ROUTES.map((route) => (
              <li key={route.path}>
              <NavLink
                to={route.path}
                end={route.path === '/'}
                className={({ isActive }) =>
                  // 44px tall and wide on a phone (`UX-005`), as before from 768px up.
                  // `block`: inside an `<li>` the link is no longer a flex item, and an inline
                  // box does not count its vertical padding — it measured 40px, not 44.
                  `${TOUCH_NAV} block border-b-2 px-2 py-3 text-sm md:px-0 md:pb-1 md:pt-0 ${
                    isActive
                      ? 'border-accent text-text-primary'
                      : 'border-transparent text-text-secondary'
                  }`
                }
              >
                {route.label}
              </NavLink>
              </li>
            ))}
            </ul>
          </nav>
          {meta === undefined ? null : (
            <span className="ml-auto font-num text-xs text-text-muted">
              {meta.datasetVersion}
            </span>
          )}
        </div>
      </header>

      <RouteFocus />

      <main id="main" tabIndex={-1} className="mx-auto max-w-full px-4 py-6">
        <Outlet />
      </main>

      {/*
        `PRD.md §10`: a persistent, NON-DISMISSABLE footer. It is not a cookie notice to
        be closed — it is the standing legal position of the product, and Tiingo's free
        tier is personal-use only, which is a licence term rather than a disclaimer.
      */}
      <footer className="border-t border-border px-4 py-4 text-xs text-text-muted">
        Bukan nasihat keuangan. Sahamz menjelaskan apa yang pernah terjadi; ia tidak tahu
        apa yang akan terjadi. Data harga dari Tiingo — dasbor pribadi, bukan layanan.
      </footer>
    </div>
  )
}

/**
 * Moves focus to `<main>` on every navigation.
 *
 * Without it a router changes the DOM and leaves focus on the link that was clicked, so a
 * screen-reader user hears nothing and a keyboard user's next Tab continues from the
 * navigation rather than from the new page. This is the single most common accessibility
 * defect in an SPA and `UX-006` measures it with axe-core.
 *
 * The first load is skipped: focusing `<main>` on load steals focus from the skip link
 * before it can be used, which breaks the thing it exists for.
 *
 * IT COMPARES PATHS, NOT RENDERS (`UX-006`). The first version skipped "the first effect
 * run" with a boolean, and React's StrictMode runs every effect twice on mount: the first
 * run cleared the flag and the second focused `<main>`. So in development the first Tab
 * skipped the skip link and the whole nav, and landed inside the page. Found by tabbing
 * through the real app. Focus now moves only when the path actually differs from the one
 * last seen, which is the same on the first run, the second run, and in production.
 */
function RouteFocus(): null {
  const { pathname } = useLocation()
  const seen = useRef(pathname)

  useEffect(() => {
    if (seen.current === pathname) return
    seen.current = pathname
    document.getElementById('main')?.focus()
  }, [pathname])

  return null
}
