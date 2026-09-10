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
export const points = (value: number, digits = 1): string => {
  const magnitude = new Intl.NumberFormat(ID, {
    minimumFractionDigits: digits, maximumFractionDigits: digits,
  }).format(Math.abs(value) * 100)
  return `${value < 0 ? '−' : '+'}${magnitude} poin`
}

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

/** The target a probability is about: `0.05 → "+5%"`, `-0.10 → "−10%"`. */
export const target = (value: number): string => {
  const magnitude = new Intl.NumberFormat(ID, { maximumFractionDigits: 0 })
    .format(Math.abs(value) * 100)
  return `${value < 0 ? '−' : '+'}${magnitude}%`
}
