import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type MorningstarCreditAnalyticsAuth = {
  accessToken: string
  mcpUrl: string
}

type MorningstarCreditAnalyticsContext = {
  auth?: unknown
  propsValue: Record<string, unknown>
  store?: {
    get(key: string): Promise<unknown>
    put(key: string, value: unknown): Promise<void>
    delete(key: string): Promise<void>
  }
}

const GENERAL_MORNINGSTAR_MCP_URL = 'https://mcp.morningstar.com/mcp'
const SOURCE_NOTE = 'Morningstar has not published public MCA MCP tool schemas or a dedicated MCA MCP URL. Use the licensed Morningstar Credit Analytics MCP URL provided during customer onboarding, then list token-visible tools.'

const authMarkdown = `
## Morningstar Credit Analytics setup

Morningstar Credit Analytics announced an MCP integration for licensed CRE/CMBS users in June 2026. Public sources confirm licensed users can connect compatible AI clients to the MCA MCP server, but they do not publish a dedicated MCA MCP URL or tool manifest.

Provide the licensed MCA MCP server URL and bearer access token issued through Morningstar's authorization flow. Weavz calls the MCP server directly and exposes generic discovery/call/polling actions instead of inventing proprietary credit analytics tool schemas.

For general Morningstar research, Morningstar documents a separate MCP URL: \`${GENERAL_MORNINGSTAR_MCP_URL}\`. Use that only if your Morningstar license maps to the general Morningstar MCP server rather than a dedicated MCA server.
`

export const morningstarCreditAnalyticsAuth = PieceAuth.CustomAuth({
  required: true,
  description: authMarkdown,
  props: {
    accessToken: PieceAuth.SecretText({
      displayName: 'Access Token',
      description: 'OAuth bearer token for the licensed Morningstar Credit Analytics MCP server.',
      required: true,
    }),
    mcpUrl: Property.ShortText({
      displayName: 'MCP URL',
      description: 'Required licensed MCP endpoint, for example the Morningstar Credit Analytics MCP URL provided during onboarding.',
      required: true,
    }),
  },
  validate: async ({ auth }) => {
    try {
      await mcpRequest(getAuth(auth), { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} })
      return { valid: true }
    } catch (error) {
      return {
        valid: false,
        error: `Failed to validate Morningstar Credit Analytics MCP credentials: ${error instanceof Error ? error.message : 'Unknown error'}`,
      }
    }
  },
})

function getAuth(auth: unknown): MorningstarCreditAnalyticsAuth {
  if (typeof auth === 'string') {
    throw new Error('Morningstar Credit Analytics requires an auth object with accessToken and mcpUrl.')
  }
  const value = auth && typeof auth === 'object' && 'props' in auth
    ? (auth as { props?: Partial<MorningstarCreditAnalyticsAuth> }).props
    : auth as Partial<MorningstarCreditAnalyticsAuth> | undefined
  if (!value?.accessToken) throw new Error('Morningstar Credit Analytics access token is required.')
  if (!value?.mcpUrl) throw new Error('Morningstar Credit Analytics MCP URL is required.')
  return {
    accessToken: value.accessToken,
    mcpUrl: value.mcpUrl,
  }
}

function mcpUrl(auth: MorningstarCreditAnalyticsAuth): string {
  return auth.mcpUrl.replace(/\/+$/, '')
}

function metadataBaseUrl(value: string): string {
  const url = new URL(value)
  if (url.pathname.endsWith('/mcp')) url.pathname = url.pathname.slice(0, -4) || '/'
  url.search = ''
  url.hash = ''
  return url.toString().replace(/\/+$/, '')
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function objectValue(value: unknown): Record<string, unknown> | undefined {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
  return undefined
}

function cleanObject(values: Record<string, unknown>): Record<string, unknown> {
  const cleaned: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(values)) {
    if (!hasValue(value)) continue
    if (Array.isArray(value) && value.length === 0) continue
    cleaned[key] = value
  }
  return cleaned
}

function sseJson(text: string): Record<string, unknown> {
  const dataLines = text
    .split(/\r?\n/)
    .filter((line) => line.startsWith('data:'))
    .map((line) => line.slice('data:'.length).trim())
  const data = dataLines.join('\n').trim()
  if (!data) throw new Error('Morningstar Credit Analytics MCP response did not include a data event.')
  const parsed = JSON.parse(data)
  if (!objectValue(parsed)) throw new Error('Morningstar Credit Analytics MCP response was not a JSON object.')
  return parsed as Record<string, unknown>
}

function parseJsonObject(text: string): Record<string, unknown> {
  if (!text.trim()) return {}
  const parsed = JSON.parse(text)
  return objectValue(parsed) ?? {}
}

function unwrapMcpResult(message: Record<string, unknown>) {
  const error = objectValue(message.error)
  if (error) throw new Error(`Morningstar Credit Analytics MCP error: ${String(error.message ?? JSON.stringify(error))}`)
  const result = objectValue(message.result)
  const content = Array.isArray(result?.content) ? result.content : undefined
  if (content?.length === 1) {
    const item = objectValue(content[0])
    if (item?.type === 'text' && typeof item.text === 'string') {
      try {
        return JSON.parse(item.text)
      } catch {
        return { text: item.text }
      }
    }
  }
  return result ?? message
}

async function mcpRequest(auth: MorningstarCreditAnalyticsAuth, payload: Record<string, unknown>) {
  const response = await fetch(mcpUrl(auth), {
    method: 'POST',
    headers: {
      Accept: 'application/json, text/event-stream',
      Authorization: `Bearer ${auth.accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`Morningstar Credit Analytics MCP error (${response.status}): ${text}`)
  const contentType = response.headers.get('content-type') ?? ''
  const message = contentType.includes('text/event-stream') ? sseJson(text) : parseJsonObject(text)
  return unwrapMcpResult(message)
}

async function callTool(auth: MorningstarCreditAnalyticsAuth, name: string, args: Record<string, unknown>) {
  return mcpRequest(auth, {
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/call',
    params: {
      name,
      arguments: args,
    },
  })
}

const getMcpSetupInfoAction = createAction({
  name: 'get_mcp_setup_info',
  displayName: 'Get MCP Setup Info',
  description: 'Return source-gated public setup information for Morningstar Credit Analytics MCP',
  requireAuth: false,
  props: {},
  async run() {
    return {
      mcpUrlRequired: true,
      generalMorningstarMcpUrl: GENERAL_MORNINGSTAR_MCP_URL,
      posture: 'licensed_read_only',
      sourceNote: SOURCE_NOTE,
      publicCapabilities: [
        'CRE surveillance and analytics',
        'CMBS loan performance',
        'CMBS pool composition',
        'Monthly surveillance data',
        'Conduit, SASB, CRE CLO, and agency deal intelligence',
        'Delinquency status, watchlist activity, and special servicing flags',
        'Deal-level and tranche-level analytics',
      ],
      rejectedAssumptions: [
        'No public MCA MCP tool manifest was found.',
        'No public dedicated MCA MCP endpoint URL was found.',
        'No named proprietary credit analytics tools are added until Morningstar publishes schemas or customer-provided metadata exposes them.',
      ],
    }
  },
})

const getOauthMetadataAction = createAction({
  name: 'get_oauth_metadata',
  displayName: 'Get OAuth Metadata',
  description: 'Fetch MCP protected-resource and authorization-server metadata from a Morningstar MCP host',
  requireAuth: false,
  props: {
    mcpUrl: Property.ShortText({ displayName: 'MCP URL', description: 'MCP endpoint or metadata host to inspect.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { mcpUrl: string }
    const baseUrl = metadataBaseUrl(props.mcpUrl)
    const [protectedResource, authorizationServer] = await Promise.all([
      fetch(`${baseUrl}/.well-known/oauth-protected-resource`, { headers: { Accept: 'application/json' } }),
      fetch(`${baseUrl}/.well-known/oauth-authorization-server`, { headers: { Accept: 'application/json' } }),
    ])
    const [protectedText, authorizationText] = await Promise.all([protectedResource.text(), authorizationServer.text()])
    if (!protectedResource.ok) throw new Error(`Morningstar protected-resource metadata error (${protectedResource.status}): ${protectedText}`)
    if (!authorizationServer.ok) throw new Error(`Morningstar authorization-server metadata error (${authorizationServer.status}): ${authorizationText}`)
    return {
      protectedResource: parseJsonObject(protectedText),
      authorizationServer: parseJsonObject(authorizationText),
    }
  },
})

const initializeMcpSessionAction = createAction({
  name: 'initialize_mcp_session',
  displayName: 'Initialize MCP Session',
  description: 'Send an MCP initialize request to Morningstar Credit Analytics',
  requireAuth: true,
  props: {
    protocolVersion: Property.ShortText({ displayName: 'Protocol Version', required: false, defaultValue: '2024-11-05' }),
    clientName: Property.ShortText({ displayName: 'Client Name', required: false, defaultValue: 'Weavz' }),
    clientVersion: Property.ShortText({ displayName: 'Client Version', required: false, defaultValue: '1.0.0' }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { protocolVersion?: string; clientName?: string; clientVersion?: string }
    return mcpRequest(getAuth(context.auth), {
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: props.protocolVersion || '2024-11-05',
        capabilities: {},
        clientInfo: {
          name: props.clientName || 'Weavz',
          version: props.clientVersion || '1.0.0',
        },
      },
    })
  },
})

const listMcpToolsAction = createAction({
  name: 'list_mcp_tools',
  displayName: 'List MCP Tools',
  description: 'List token-visible Morningstar Credit Analytics MCP tools',
  requireAuth: true,
  props: {},
  async run(context) {
    return mcpRequest(getAuth(context.auth), { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} })
  },
})

function toolsArray(result: unknown): Record<string, unknown>[] {
  const object = objectValue(result)
  const tools = Array.isArray(object?.tools) ? object.tools : Array.isArray(result) ? result : []
  return tools.filter((tool): tool is Record<string, unknown> => Boolean(objectValue(tool)))
}

function textIncludes(value: unknown, query: string): boolean {
  return typeof value === 'string' && value.toLowerCase().includes(query)
}

const searchMcpToolsAction = createAction({
  name: 'search_mcp_tools',
  displayName: 'Search MCP Tools',
  description: 'Search token-visible Morningstar Credit Analytics MCP tools by name, title, or description',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Query', required: true }),
  },
  async run(context) {
    const { query } = context.propsValue as unknown as { query: string }
    const normalized = query.toLowerCase()
    const tools = toolsArray(await mcpRequest(getAuth(context.auth), { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }))
    return {
      tools: tools.filter((tool) => (
        textIncludes(tool.name, normalized)
        || textIncludes(tool.title, normalized)
        || textIncludes(tool.description, normalized)
      )),
    }
  },
})

const callMcpToolAction = createAction({
  name: 'call_mcp_tool',
  displayName: 'Call MCP Tool',
  description: 'Call a token-visible Morningstar Credit Analytics MCP tool with JSON arguments',
  requireAuth: true,
  props: {
    toolName: Property.ShortText({ displayName: 'Tool Name', required: true }),
    arguments: Property.Json({ displayName: 'Arguments', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { toolName: string; arguments?: Record<string, unknown> }
    return callTool(getAuth(context.auth), props.toolName, objectValue(props.arguments) ?? {})
  },
})

const customMcpRequestAction = createAction({
  name: 'custom_mcp_request',
  displayName: 'Custom MCP Request',
  description: 'Send a custom JSON-RPC request to the Morningstar Credit Analytics MCP server',
  requireAuth: true,
  props: {
    method: Property.ShortText({ displayName: 'Method', required: true }),
    params: Property.Json({ displayName: 'Params', required: false }),
    id: Property.ShortText({ displayName: 'Request ID', required: false, defaultValue: '1' }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { method: string; params?: Record<string, unknown>; id?: string }
    return mcpRequest(getAuth(context.auth), {
      jsonrpc: '2.0',
      id: props.id || '1',
      method: props.method,
      params: objectValue(props.params) ?? {},
    })
  },
})

function nestedRecords(value: unknown): Record<string, unknown>[] {
  if (Array.isArray(value)) return value.filter((item): item is Record<string, unknown> => Boolean(objectValue(item)))
  const object = objectValue(value)
  if (!object) return []
  for (const nestedKey of ['response', 'result', 'data']) {
    const nested = object[nestedKey]
    if (nested && nested !== value) {
      const records = nestedRecords(nested)
      if (records.length) return records
    }
  }
  for (const key of [
    'items',
    'results',
    'records',
    'deals',
    'loans',
    'tranches',
    'issuers',
    'securities',
    'documents',
    'ratings',
    'watchlist',
    'surveillance',
    'analytics',
  ]) {
    const candidate = object[key]
    if (Array.isArray(candidate)) return candidate.filter((item): item is Record<string, unknown> => Boolean(objectValue(item)))
  }
  return [object]
}

function recordId(record: Record<string, unknown>, fallback: string): string {
  return String(
    record.id
    ?? record.deal_id
    ?? record.dealId
    ?? record.loan_id
    ?? record.loanId
    ?? record.tranche_id
    ?? record.trancheId
    ?? record.issuer_id
    ?? record.issuerId
    ?? record.security_id
    ?? record.securityId
    ?? record.document_id
    ?? record.documentId
    ?? record.cusip
    ?? record.isin
    ?? record.name
    ?? record.title
    ?? fallback,
  )
}

function recordVersion(record: Record<string, unknown>): string {
  const timestamp = record.updated_at
    ?? record.updatedAt
    ?? record.modified_at
    ?? record.modifiedAt
    ?? record.as_of_date
    ?? record.asOfDate
    ?? record.date
  const marker = record.status
    ?? record.rating
    ?? record.watchlist
    ?? record.delinquencyStatus
    ?? record.specialServicing
    ?? record.balance
    ?? record.value
    ?? record.name
    ?? record.title
  return [timestamp, marker].filter(hasValue).map(String).join(':') || JSON.stringify(record)
}

const mcpToolResultChangedTrigger = createTrigger({
  name: 'mcp_tool_result_changed',
  displayName: 'MCP Tool Result Changed',
  description: 'Poll a token-visible Morningstar Credit Analytics MCP read tool and emit changed records after the initial baseline',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    toolName: Property.ShortText({ displayName: 'Tool Name', description: 'Discover this with List MCP Tools after connecting your MCA server.', required: true }),
    arguments: Property.Json({ displayName: 'Arguments', required: false }),
    stateKey: Property.ShortText({ displayName: 'State Key', description: 'Optional distinct state key when polling the same tool with different arguments.', required: false }),
  },
  sampleData: {
    dealId: 'deal_123',
    status: 'watchlist',
    asOfDate: '2026-06-08',
    _change_type: 'updated',
  },
  async onEnable(context) {
    await context.store.put('mcpToolResultState', {})
  },
  async onDisable(context) {
    await context.store.delete('mcpToolResultState')
  },
  async run(context) {
    const ctx = context as unknown as MorningstarCreditAnalyticsContext
    if (!ctx.store) throw new Error('Polling store is unavailable.')
    const props = ctx.propsValue as { toolName: string; arguments?: Record<string, unknown>; stateKey?: string }
    const storeKey = props.stateKey || `mcpToolResultState:${props.toolName}`
    const data = await callTool(getAuth(ctx.auth), props.toolName, objectValue(props.arguments) ?? {})
    const records = nestedRecords(data)
    const previous = objectValue(await ctx.store.get(storeKey)) ?? {}
    const nextState: Record<string, string> = { ...(previous as Record<string, string>) }
    const changed: Record<string, unknown>[] = []
    for (const [index, record] of records.entries()) {
      const id = recordId(record, String(index))
      const version = recordVersion(record)
      const prior = previous[id]
      nextState[id] = version
      if (!hasValue(prior) || prior !== version) {
        changed.push({
          ...record,
          _change_type: hasValue(prior) ? 'updated' : 'created',
          _dedupe_key: `morningstar-credit-analytics:${storeKey}:${id}:${version || 'unknown'}`,
        })
      }
    }
    await ctx.store.put(storeKey, nextState)
    if (!Object.keys(previous).length) return []
    return changed
  },
})

export const morningstarCreditAnalytics = createPiece({
  displayName: 'Morningstar Credit Analytics',
  description: 'Access licensed Morningstar Credit Analytics credit intelligence through a customer-provided MCP server',
  logoUrl: 'https://www.morningstar.com/favicon.ico',
  authors: [],
  categories: [PieceCategory.ACCOUNTING, PieceCategory.ARTIFICIAL_INTELLIGENCE],
  auth: morningstarCreditAnalyticsAuth,
  actions: [
    getMcpSetupInfoAction,
    getOauthMetadataAction,
    initializeMcpSessionAction,
    listMcpToolsAction,
    searchMcpToolsAction,
    callMcpToolAction,
    customMcpRequestAction,
  ],
  triggers: [
    mcpToolResultChangedTrigger,
  ],
})
