/**
 * A page that has not been built yet, and says so.
 *
 * `PRD.md`'s first rule bans demo data that looks real, and a placeholder is where that
 * gets broken casually — a fake table, a plausible chart, a number chosen because it
 * looks about right. So this renders no data at all: the page's real name, and which task
 * fills it. A reader can tell instantly that nothing here is a measurement.
 *
 * Deleted as each page lands; `shell.test.tsx` fails if one survives past `UI-007`.
 */

export interface PlaceholderProps {
  readonly title: string
  /** The task that builds this page, e.g. `UI-003`. */
  readonly task: string
  readonly describes: string
}

export function Placeholder({ title, task, describes }: PlaceholderProps): React.JSX.Element {
  return (
    <>
      <h1 className="mb-2 text-md text-text-primary">{title}</h1>
      <p className="text-sm text-text-secondary">{describes}</p>
      <p className="mt-4 font-num text-xs text-text-muted">Belum dibangun — {task}.</p>
    </>
  )
}
