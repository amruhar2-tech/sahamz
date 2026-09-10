import { z } from 'zod'

/**
 * Environment configuration. See docs/ARCHITECTURE.md §6.
 *
 * Validated once, at boot. A missing or malformed variable fails immediately with a
 * named error rather than surfacing as a confusing failure at first use (FOUND-004).
 */
const Schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),

  DATABASE_URL: z.string().url().or(z.string().startsWith('postgresql://')),

  MARKET_DATA_PROVIDER: z.enum(['tiingo', 'mock']).default('mock'),
  RECONCILIATION_PROVIDER: z.enum(['yahoo', 'none']).default('none'),

  /** Required only when MARKET_DATA_PROVIDER=tiingo. Enforced by the refinement below. */
  TIINGO_API_TOKEN: z.string().min(20).optional(),

  API_PORT: z.coerce.number().int().positive().default(8080),
  /** Reported by `/api/health` so an operator can tell which build is answering. */
  APP_VERSION: z.string().default('0.0.0'),
  PUBLIC_BASE_URL: z.string().url().default('http://localhost:5173'),
}).refine(
  (c) => c.MARKET_DATA_PROVIDER !== 'tiingo' || Boolean(c.TIINGO_API_TOKEN),
  { message: 'TIINGO_API_TOKEN is required when MARKET_DATA_PROVIDER=tiingo', path: ['TIINGO_API_TOKEN'] },
)

export type Config = z.infer<typeof Schema>

export class ConfigError extends Error {
  constructor(issues: string) {
    super(`Invalid environment configuration:\n${issues}`)
    this.name = 'ConfigError'
  }
}

/** Parse and validate. Throws ConfigError listing every problem at once, not just the first. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const result = Schema.safeParse(env)
  if (!result.success) {
    const issues = result.error.issues
      .map((i) => `  ${i.path.join('.') || '(root)'}: ${i.message}`)
      .join('\n')
    throw new ConfigError(issues)
  }
  return result.data
}

/**
 * Redact secrets for logging. Never log a config object directly.
 */
export function redact(config: Config): Record<string, unknown> {
  const { TIINGO_API_TOKEN, DATABASE_URL, ...safe } = config
  return {
    ...safe,
    TIINGO_API_TOKEN: TIINGO_API_TOKEN ? '[redacted]' : undefined,
    DATABASE_URL: DATABASE_URL.replace(/\/\/[^@]*@/, '//[redacted]@'),
  }
}
