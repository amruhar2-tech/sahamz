/**
 * Indonesian number formatting (`PRD.md §7`): `1.284` thousands, `64,2%` decimal.
 *
 * Centralised because a percentage rendered with a `.` decimal separator reads as a
 * different number to the audience this product is for, and because `toLocaleString`
 * called at four call sites with four option objects drifts.
 */

const ID = 'id-ID'

/** `0.7831 → "78,3%"`. Always one decimal: a probability is not precise to three. */
export const percent = (value: number, digits = 1): string =>
  `${new Intl.NumberFormat(ID, { minimumFractionDigits: digits, maximumFractionDigits: digits })
    .format(value * 100)}%`

/** `6419 → "6.419"`. */
export const count = (value: number): string => new Intl.NumberFormat(ID).format(value)

/** Percentage points, signed. `-0.0956 → "−9,6 poin"` — a true minus sign, not a hyphen. */
export const points = (value: number, digits = 1): string => `${signedPoints(value, digits)} poin`

/**
 * Percentage points, signed, WITHOUT the unit — for a table column whose header carries
 * it, where "poin" on every row is noise. `-0.0030 → "−0,30"`.
 */
export const signedPoints = (value: number, digits = 2): string => {
  const magnitude = new Intl.NumberFormat(ID, {
    minimumFractionDigits: digits, maximumFractionDigits: digits,
  }).format(Math.abs(value) * 100)
  return `${value < 0 ? '−' : '+'}${magnitude}`
}

/**
 * A plain decimal at fixed precision, for scores that are not percentages — a Brier score
 * or an ECE. `0.19866 → "0,1987"`. Printed as a percentage these would read as
 * probabilities, which they are not.
 */
export const decimal = (value: number, digits: number): string =>
  new Intl.NumberFormat(ID, { minimumFractionDigits: digits, maximumFractionDigits: digits })
    .format(value)

/**
 * A signed percentage for `<Delta>`. `+2,41%` / `−1,08%` / `0,00%`.
 *
 * The sign is EXPLICIT and the minus is U+2212, not a hyphen: at 12px in a dense table a
 * hyphen-minus is easy to miss and easy to mistake for a dash between columns.
 */
export const signedPercent = (value: number, digits = 2): string => {
  const magnitude = new Intl.NumberFormat(ID, {
    minimumFractionDigits: digits, maximumFractionDigits: digits,
  }).format(Math.abs(value) * 100)
  if (value === 0) return `${magnitude}%`
  return `${value < 0 ? '−' : '+'}${magnitude}%`
}

/**
 * A price. `230.36 → "230,36"`, `22.688 → "22,69"`.
 *
 * NEVER interpolate a raw number into Indonesian prose. In `id-ID` the decimal separator
 * is a comma and the THOUSANDS separator is a full stop, so a bare `22.688` reads as
 * twenty-two thousand six hundred and eighty-eight. Caught in `<PriceChart>`'s
 * `<figcaption>`, where the split-adjusted 2021 close was printed unformatted.
 */
export const price = (value: number): string =>
  new Intl.NumberFormat(ID, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value)

/** The target a probability is about: `0.05 → "+5%"`, `-0.10 → "−10%"`. */
export const target = (value: number): string => {
  const magnitude = new Intl.NumberFormat(ID, { maximumFractionDigits: 0 })
    .format(Math.abs(value) * 100)
  return `${value < 0 ? '−' : '+'}${magnitude}%`
}
