import type { AuthContext } from '@weavz/core/auth'

export type ActivitySource =
  | 'dashboard'
  | 'playground'
  | 'sdk'
  | 'api'
  | 'service_key'
  | 'mcp'
  | 'trigger'
  | 'connect'
  | 'system'

export function requestActivitySource(
  authContext: AuthContext | undefined,
  headers: {
    source?: string | null
    weavzSource?: string | null
  } = {},
): ActivitySource {
  // Only fresh dashboard authority may request the configured preview exemption.
  // Customer/service/MCP credentials cannot opt out of billing with a header.
  if (headers.source === 'playground' && authContext?.authMethod === 'session' && authContext.userId && authContext.role) return 'playground'
  if (headers.weavzSource === 'sdk') return 'sdk'

  switch (authContext?.authMethod) {
    case 'session':
      return 'dashboard'
    case 'api_key':
      return 'api'
    case 'service_key':
      return 'service_key'
    case 'mcp_bearer':
      return 'mcp'
    default:
      return 'api'
  }
}

export function approvalSourceForRequest(source: ActivitySource): 'rest' | 'sdk' | 'playground' {
  if (source === 'sdk') return 'sdk'
  if (source === 'playground') return 'playground'
  return 'rest'
}
