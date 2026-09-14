/**
 * Touch targets (`UX-005`). `DESIGN_SYSTEM.md §8`: "44×44px minimum touch targets on mobile".
 *
 * Below 768px a standalone link or control grows to at least 44px each way; from 768px up
 * every value is reset, so the desktop layout is exactly what it was. Links inside a
 * sentence are exempt, as WCAG 2.5.8 exempts them — padding a word in a paragraph would
 * break the line it sits in.
 *
 * `-mx-4` with `px-4` keeps the text where it was while widening what a thumb can hit.
 */
export const TOUCH_INLINE = '-mx-4 inline-block px-4 py-3 leading-6 md:mx-0 md:px-0 md:py-0 md:leading-normal'

/**
 * For a link that already takes its own line, like a contents entry or a disclosure.
 *
 * `md:py-1`, not `md:py-0`: on a desktop a list of these sits line on line, and at 18px
 * each they failed WCAG 2.5.8's 24px target size. axe-core found it on the methodology's
 * contents (`UX-006`).
 */
export const TOUCH_BLOCK = 'block py-3 leading-6 md:py-1 md:leading-normal'

/**
 * A standalone control whose 44×44 must not depend on how wide its label renders.
 *
 * `TOUCH_INLINE` above adds 32px of horizontal padding, so any label at all clears 44px.
 * The navigation cannot use it — the links sit in a row and `-mx-4` would overlap them —
 * so it pads by `px-2` and relies on the word being at least 28px wide. "Data" is 27px on
 * a GitHub runner and 28px here, because `--font-ui` names a font neither machine has and
 * the two fall back differently. The rule held by luck and the luck ran out in CI.
 *
 * `.touch-min` is defined in `app.css`, inside the phone media query, as a real
 * `min-width` / `min-height`. Nothing about the desktop nav changes.
 */
export const TOUCH_NAV = 'touch-min'
