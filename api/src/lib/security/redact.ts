const WEAVZ_TOKEN_PREFIXES = [
  'wvz_',
  'mcp_',
  'mcpo_',
  'mcpr_',
  'mcpa_',
  'mcpar_',
  'mcpac_',
  'mcpc_',
  'cst_',
  'eut_',
  'eut_link_v1_',
  'apr_link_',
  'bvt_',
  'blv_',
  'bct_',
  'blt_',
  'clt_',
  'lca_',
  'lcr_',
  'hcw_',
  'hcc_',
]
const TOKEN_PREFIX_PATTERN = WEAVZ_TOKEN_PREFIXES
  .sort((a, b) => b.length - a.length)
  .map((prefix) => prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  .join('|')
const TOKEN_QUERY_RE = new RegExp(`([?&](?:token|access_token|refresh_token)=)(?:${TOKEN_PREFIX_PATTERN})[A-Za-z0-9._~+-]*`, 'gi')
const TOKEN_VALUE_RE = new RegExp(`\\b(?:${TOKEN_PREFIX_PATTERN})[A-Za-z0-9._~+-]*`, 'gi')

export function redactSensitiveTokens(value: string): string {
  return value
    .replace(TOKEN_QUERY_RE, '$1[redacted]')
    .replace(TOKEN_VALUE_RE, '[redacted]')
}

export function redactSensitiveValue<T>(value: T): T {
  if (typeof value === 'string') return redactSensitiveTokens(value) as T
  if (Array.isArray(value)) return value.map((item) => redactSensitiveValue(item)) as T
  if (!value || typeof value !== 'object') return value
  if (value instanceof Date) return value
  const output: Record<string, unknown> = {}
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    output[key] = redactSensitiveValue(item)
  }
  return output as T
}

export function redactError(error: unknown): unknown {
  if (error instanceof Error) {
    const redacted = new Error(redactSensitiveTokens(error.message))
    redacted.name = error.name
    redacted.stack = error.stack ? redactSensitiveTokens(error.stack) : undefined
    return redacted
  }
  if (typeof error === 'string') return redactSensitiveTokens(error)
  return error
}
