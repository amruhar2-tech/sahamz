import { signedPercent } from '../format.js'

/**
 * `<Delta>` — any change value. `DESIGN_SYSTEM.md §5`, `PRD.md §6` rule 2.
 *
 *     ▲ +2,41%      colour --up,   glyph ▲, explicit +
 *     ▼ −1,08%      colour --down, glyph ▼, explicit −
 *       0,00%       colour --text-secondary, no glyph
 *
 * **THE ONLY COMPONENT ALLOWED TO USE `--up` / `--down`**, and
 * `packages/web/src/tokens.test.ts` fails the build if another file uses them. That is
 * not tidiness: those two colours mean "the price moved this way", and the moment a
 * second component borrows them for something else — a negative edge, a failing check —
 * the reader learns to read red as bearish and is then misled by the one place it is not.
 *
 * **Colour is never the only carrier** (`PRD.md §6` rule 2). Three signals travel
 * together: the glyph, the explicit sign, and the colour. Printed in greyscale, read by a
 * screen reader, or seen by someone with deuteranopia, the direction survives — which is
 * the reason the sign is explicit rather than implied by the colour.
 */

export interface DeltaProps {
  /** A fraction, not a percentage: `0.0241` renders as `+2,41%`. */
  readonly value: number
  /** Decimal places. Two by default, per the spec's worked example. */
  readonly digits?: number
  /** Accessible prefix, e.g. "Perubahan harga". Announced before the number. */
  readonly label?: string
}

const GLYPH = { up: '▲', down: '▼' } as const

export function Delta({ value, digits = 2, label }: DeltaProps): React.JSX.Element {
  const direction = value > 0 ? 'up' : value < 0 ? 'down' : 'flat'
  const tone =
    direction === 'up' ? 'text-up' : direction === 'down' ? 'text-down' : 'text-text-secondary'

  return (
    <span className={`font-num tabular-nums ${tone}`}>
      {direction === 'flat' ? null : (
        // Decorative: the sign in the number already says the direction, so announcing
        // the glyph too would read as "up arrow plus two point four one percent".
        <span aria-hidden="true">{GLYPH[direction]} </span>
      )}
      {label === undefined ? null : <span className="sr-only">{label}: </span>}
      {signedPercent(value, digits)}
    </span>
  )
}
