import { describe, expect, it } from 'vitest'
import { ConfigError, loadConfig, redact } from './index.js'

const base = { DATABASE_URL: 'postgresql://u:p@localhost:5433/sahamz' }

describe('loadConfig (FOUND-004)', () => {
  it('applies documented defaults', () => {
    const c = loadConfig(base as NodeJS.ProcessEnv)
    expect(c.NODE_ENV).toBe('development')
    expect(c.MARKET_DATA_PROVIDER).toBe('mock')   // CI runs offline by default
    expect(c.API_PORT).toBe(8080)
  })

  it('fails fast with a named path when a required var is missing', () => {
    expect(() => loadConfig({} as NodeJS.ProcessEnv)).toThrow(ConfigError)
    expect(() => loadConfig({} as NodeJS.ProcessEnv)).toThrow(/DATABASE_URL/)
  })

  it('reports every problem at once, not just the first', () => {
    try {
      loadConfig({ API_PORT: 'not-a-number', NODE_ENV: 'staging' } as unknown as NodeJS.ProcessEnv)
      expect.unreachable('should have thrown')
    } catch (e) {
      const msg = (e as Error).message
      expect(msg).toMatch(/DATABASE_URL/)
      expect(msg).toMatch(/NODE_ENV/)
      expect(msg).toMatch(/API_PORT/)
    }
  })

  it('requires a Tiingo token when the Tiingo provider is selected', () => {
    expect(() => loadConfig({ ...base, MARKET_DATA_PROVIDER: 'tiingo' } as NodeJS.ProcessEnv))
      .toThrow(/TIINGO_API_TOKEN is required/)
  })

  it('does not require a token for the mock provider', () => {
    expect(() => loadConfig({ ...base, MARKET_DATA_PROVIDER: 'mock' } as NodeJS.ProcessEnv)).not.toThrow()
  })

  it('coerces the port from its string environment value', () => {
    expect(loadConfig({ ...base, API_PORT: '9090' } as NodeJS.ProcessEnv).API_PORT).toBe(9090)
  })
})

describe('redact', () => {
  it('never lets a token or a database password reach a log', () => {
    const c = loadConfig({
      ...base,
      MARKET_DATA_PROVIDER: 'tiingo',
      TIINGO_API_TOKEN: 'a'.repeat(40),
    } as NodeJS.ProcessEnv)
    const serialized = JSON.stringify(redact(c))
    expect(serialized).not.toContain('a'.repeat(40))
    expect(serialized).not.toContain(':p@')
    expect(serialized).toContain('[redacted]')
  })
})
