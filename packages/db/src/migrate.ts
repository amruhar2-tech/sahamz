import { readdirSync, readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import pg from 'pg'

const MIGRATIONS = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations')

export interface MigrationResult {
  applied: string[]
  skipped: string[]
}

/**
 * Applies numbered SQL migrations in order, exactly once each (FOUND-003).
 *
 * Each migration runs inside a transaction, so a failure leaves no partial schema.
 * Applied migrations are recorded with a checksum: editing a migration that has already
 * run is refused rather than silently ignored, because that would mean the database and
 * the repository disagree about the schema with no way to tell.
 */
export async function migrate(client: pg.ClientBase): Promise<MigrationResult> {
  await client.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      name       TEXT PRIMARY KEY,
      checksum   TEXT NOT NULL,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `)

  const { rows } = await client.query<{ name: string; checksum: string }>(
    'SELECT name, checksum FROM schema_migrations',
  )
  const already = new Map(rows.map((r) => [r.name, r.checksum]))

  const files = readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql')).sort()
  const result: MigrationResult = { applied: [], skipped: [] }

  for (const name of files) {
    const sql = readFileSync(join(MIGRATIONS, name), 'utf8')
    const checksum = createHash('sha256').update(sql).digest('hex').slice(0, 16)
    const prior = already.get(name)

    if (prior !== undefined) {
      if (prior !== checksum) {
        throw new Error(
          `Migration ${name} was modified after being applied ` +
          `(recorded ${prior}, file ${checksum}). Migrations are immutable once applied — ` +
          `write a new one instead. See docs/DEPLOYMENT.md §10.`,
        )
      }
      result.skipped.push(name)
      continue
    }

    await client.query('BEGIN')
    try {
      await client.query(sql)
      await client.query('INSERT INTO schema_migrations (name, checksum) VALUES ($1, $2)', [name, checksum])
      await client.query('COMMIT')
      result.applied.push(name)
    } catch (error) {
      await client.query('ROLLBACK')
      throw new Error(`Migration ${name} failed: ${(error as Error).message}`, { cause: error })
    }
  }
  return result
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const url = process.env['DATABASE_URL']
  if (!url) { console.error('DATABASE_URL is not set'); process.exit(1) }
  const client = new pg.Client({ connectionString: url })
  await client.connect()
  try {
    const { applied, skipped } = await migrate(client)
    for (const n of skipped) console.log(`  = ${n}`)
    for (const n of applied) console.log(`  + ${n}`)
    console.log(applied.length ? `\n✔ applied ${applied.length} migration(s)` : '\n✔ schema up to date')
  } finally {
    await client.end()
  }
}
