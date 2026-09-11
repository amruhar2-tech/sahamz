import { Children, Fragment, cloneElement, isValidElement, type ReactElement, type ReactNode } from 'react'

/**
 * Numbers inside running text, in the number font (`G4`). `DESIGN_SYSTEM.md §3`: "Every
 * number renders in `--font-num` … No exceptions."
 *
 * A measured figure inside a sentence is still a figure. The `G4` review found the long
 * explanatory text — the methodology above all — printing percentages, counts and dates in
 * the UI face, because a sentence is written as one string and wrapping each number by hand
 * is the kind of rule that is kept for a week. So this walks a sentence's text and wraps each
 * number in the number font itself.
 *
 * AN IDENTIFIER IS NOT A NUMBER. A digit that follows a letter, a hyphen, an underscore or a
 * decimal mark is part of a name — `ADR-016`, `ATR14`, `fPos52w`, `model-v1` — and is left
 * alone. A run must also end on a digit, so "5-bar" wraps the 5 and not the hyphen.
 *
 * It descends only into plain elements and fragments. A component — `<Link>`, a `Num` —
 * owns its own children and is not rewritten from outside.
 */
const NUMBER = /((?<![A-Za-z_\-.,\d])[−+±]?\d(?:[\d.,:–-]*\d)?%?)/

export function monoDigits(node: ReactNode): ReactNode {
  if (typeof node === 'string') {
    const parts = node.split(NUMBER)
    if (parts.length === 1) return node
    return parts.map((part, i) => i % 2 === 1
      ? <span key={i} className="font-num tabular-nums">{part}</span>
      : part)
  }
  if (Array.isArray(node)) return Children.map(node, (child) => monoDigits(child as ReactNode))
  if (isValidElement(node) && (typeof node.type === 'string' || node.type === Fragment)) {
    const element = node as ReactElement<{ children?: ReactNode }>
    if (element.props.children === undefined) return node
    return cloneElement(element, undefined, monoDigits(element.props.children))
  }
  return node
}

/** `<p><Prose>Di bawah 99,5% saham …</Prose></p>` — every number in the sentence goes mono. */
export function Prose({ children }: { children: ReactNode }): React.JSX.Element {
  return <>{monoDigits(children)}</>
}
