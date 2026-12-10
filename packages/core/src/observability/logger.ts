export type LogLevel = 'debug' | 'info' | 'warn' | 'error'

export interface Logger {
  debug(message: string, fields?: Record<string, unknown>): void
  info(message: string, fields?: Record<string, unknown>): void
  warn(message: string, fields?: Record<string, unknown>): void
  error(message: string, fields?: Record<string, unknown>): void
  child(fields: Record<string, unknown>): Logger
}

const LEVELS: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 }
const SENSITIVE_KEY_RE = /(authorization|cookie|token|secret|password|api[-_]?key|service[-_]?key|client[-_]?secret|access[-_]?token|refresh[-_]?token|signing[-_]?secret|bearer)/i

function normalizeLevel(level: string | undefined): LogLevel {
  if (level === 'debug' || level === 'info' || level === 'warn' || level === 'error') return level
  return 'info'
}

function redactString(value: string): string {
  if (/^(Bearer\s+)?(wvz_|mcp_|mcpo_|mcpr_|mcpa_|mcpar_|mcpac_|mcpc_|cst_|eut_|eut_link_v1_|apr_link_|bvt_|blv_|bct_|blt_|clt_|lca_|lcr_|sk-|ghp_|xox[baprs]-)/i.test(value)) return '[REDACTED]'
  if (value.length > 256) return `${value.slice(0, 256)}...`
  return value
}

export function redact(value: unknown, depth = 0): unknown {
  if (value == null) return value
  if (value instanceof Error) return serializeError(value)
  if (typeof value === 'string') return redactString(value)
  if (typeof value !== 'object') return value
  if (depth >= 4) return '[MaxDepth]'
  if (Array.isArray(value)) return value.slice(0, 50).map(item => redact(item, depth + 1))

  const result: Record<string, unknown> = {}
  for (const [key, fieldValue] of Object.entries(value as Record<string, unknown>)) {
    result[key] = SENSITIVE_KEY_RE.test(key) ? '[REDACTED]' : redact(fieldValue, depth + 1)
  }
  return result
}

export function serializeError(error: unknown, depth = 0): Record<string, unknown> {
  if (error instanceof Error) {
    return {
      name: error.name,
      message: redactString(error.message),
      stack: error.stack?.split('\n').slice(0, 8).join('\n'),
      ...('code' in error && typeof error.code === 'string' ? { code: redactString(error.code) } : {}),
      ...(depth < 2 && error.cause && error.cause !== error ? { cause: serializeError(error.cause, depth + 1) } : {}),
    }
  }
  return { message: String(redact(error)) }
}

export function createLogger(baseFields: Record<string, unknown> = {}, minimumLevel?: string): Logger {
  const configuredLevel = normalizeLevel(minimumLevel)

  const write = (level: LogLevel, message: string, fields: Record<string, unknown> = {}) => {
    if (LEVELS[level] < LEVELS[configuredLevel]) return
    const event = {
      timestamp: new Date().toISOString(),
      level,
      message,
      ...(redact(baseFields) as Record<string, unknown>),
      ...(redact(fields) as Record<string, unknown>),
    }
    const line = JSON.stringify(event)
    if (level === 'error') console.error(line)
    else if (level === 'warn') console.warn(line)
    else console.log(line)
  }

  return {
    debug: (message, fields) => write('debug', message, fields),
    info: (message, fields) => write('info', message, fields),
    warn: (message, fields) => write('warn', message, fields),
    error: (message, fields) => write('error', message, fields),
    child: (fields) => createLogger({ ...baseFields, ...fields }, configuredLevel),
  }
}
