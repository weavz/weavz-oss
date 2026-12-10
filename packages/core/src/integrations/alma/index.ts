import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type AlmaAuth = {
  accessToken: string
  mcpUrl?: string
}

type AlmaContext = {
  auth?: unknown
  propsValue: Record<string, unknown>
  store?: {
    get(key: string): Promise<unknown>
    put(key: string, value: unknown): Promise<void>
    delete(key: string): Promise<void>
  }
}

const MCP_URL = 'https://mcp.alma.food'

const authMarkdown = `
## Alma setup

Alma publishes an official remote MCP server at \`https://mcp.alma.food\`.

Connect Alma from an MCP-compatible client or OAuth flow, verify your Alma email with the magic link, and provide the resulting bearer token here. The public OAuth metadata exposes the \`alma:read\` scope and a read-only nutrition-data posture.

Alma does not publish a public MCP tool manifest or REST/OpenAPI reference. Use **List MCP Tools** after connecting to discover the token-visible tools, then call those tools with **Call MCP Tool** or use the generic polling trigger.
`

export const almaAuth = PieceAuth.CustomAuth({
  required: true,
  description: authMarkdown,
  props: {
    accessToken: PieceAuth.SecretText({
      displayName: 'Access Token',
      description: 'OAuth bearer token from Alma MCP authorization.',
      required: true,
    }),
    mcpUrl: Property.ShortText({
      displayName: 'MCP URL',
      description: 'Defaults to https://mcp.alma.food.',
      required: false,
    }),
  },
  validate: async ({ auth }) => {
    try {
      await mcpRequest(getAuth(auth), { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} })
      return { valid: true }
    } catch (error) {
      return {
        valid: false,
        error: `Failed to validate Alma MCP credentials: ${error instanceof Error ? error.message : 'Unknown error'}`,
      }
    }
  },
})

function getAuth(auth: unknown): AlmaAuth {
  if (typeof auth === 'string') return { accessToken: auth }
  const value = auth && typeof auth === 'object' && 'props' in auth
    ? (auth as { props?: AlmaAuth }).props
    : auth as AlmaAuth | undefined
  if (!value?.accessToken) throw new Error('Alma access token is required.')
  return value
}

function mcpUrl(auth: AlmaAuth): string {
  return (auth.mcpUrl || MCP_URL).replace(/\/+$/, '')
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
  if (!data) throw new Error('Alma MCP response did not include a data event.')
  const parsed = JSON.parse(data)
  if (!objectValue(parsed)) throw new Error('Alma MCP response was not a JSON object.')
  return parsed as Record<string, unknown>
}

function parseJsonObject(text: string): Record<string, unknown> {
  if (!text.trim()) return {}
  const parsed = JSON.parse(text)
  return objectValue(parsed) ?? {}
}

function unwrapMcpResult(message: Record<string, unknown>) {
  const error = objectValue(message.error)
  if (error) throw new Error(`Alma MCP error: ${String(error.message ?? JSON.stringify(error))}`)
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

async function mcpRequest(auth: AlmaAuth, payload: Record<string, unknown>) {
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
  if (!response.ok) throw new Error(`Alma MCP error (${response.status}): ${text}`)
  const contentType = response.headers.get('content-type') ?? ''
  const message = contentType.includes('text/event-stream') ? sseJson(text) : parseJsonObject(text)
  return unwrapMcpResult(message)
}

async function callTool(auth: AlmaAuth, name: string, args: Record<string, unknown>) {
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
  description: 'Return source-gated public Alma MCP setup information and capability categories',
  requireAuth: false,
  props: {},
  async run() {
    return {
      mcpUrl: MCP_URL,
      scope: 'alma:read',
      auth: {
        type: 'oauth2',
        flow: 'authorization_code_with_pkce',
        login: 'Alma sends a magic link to verify the user email during MCP authorization.',
      },
      posture: 'read_only',
      capabilities: [
        {
          name: 'Meal Data',
          description: 'Daily calories, macros, meal breakdowns, and trends over date ranges.',
        },
        {
          name: 'Alma Score',
          description: 'Diet quality score with category breakdowns such as vegetables, fruit, whole grains, and omega-3s.',
        },
        {
          name: 'Goals',
          description: 'Active nutrition and fitness goals, macro targets, weight goals, and micronutrient tracking.',
        },
        {
          name: 'Weight History',
          description: 'Weight trend over time, direction, and recent entries.',
        },
        {
          name: 'Profile',
          description: 'Dietary preferences, activity level, and key health information.',
        },
      ],
      sourceNote: 'Alma does not publish public MCP tool schemas. Use list_mcp_tools after OAuth to discover token-visible tool names.',
    }
  },
})

const getOauthMetadataAction = createAction({
  name: 'get_oauth_metadata',
  displayName: 'Get OAuth Metadata',
  description: 'Fetch Alma MCP protected-resource and authorization-server metadata',
  requireAuth: false,
  props: {
    metadataBaseUrl: Property.ShortText({ displayName: 'Metadata Base URL', required: false, defaultValue: MCP_URL }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { metadataBaseUrl?: string }
    const baseUrl = (props.metadataBaseUrl || MCP_URL).replace(/\/+$/, '')
    const [protectedResource, authorizationServer] = await Promise.all([
      fetch(`${baseUrl}/.well-known/oauth-protected-resource`, { headers: { Accept: 'application/json' } }),
      fetch(`${baseUrl}/.well-known/oauth-authorization-server`, { headers: { Accept: 'application/json' } }),
    ])
    const [protectedText, authorizationText] = await Promise.all([protectedResource.text(), authorizationServer.text()])
    if (!protectedResource.ok) throw new Error(`Alma protected-resource metadata error (${protectedResource.status}): ${protectedText}`)
    if (!authorizationServer.ok) throw new Error(`Alma authorization-server metadata error (${authorizationServer.status}): ${authorizationText}`)
    return {
      protectedResource: parseJsonObject(protectedText),
      authorizationServer: parseJsonObject(authorizationText),
    }
  },
})

const initializeMcpSessionAction = createAction({
  name: 'initialize_mcp_session',
  displayName: 'Initialize MCP Session',
  description: 'Send an MCP initialize request to Alma',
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
  description: 'List Alma MCP tools visible to the connected token',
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
  description: 'Search token-visible Alma MCP tools by name, title, or description',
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
  description: 'Call a token-visible Alma MCP tool with JSON arguments',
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
  description: 'Send a custom JSON-RPC request to Alma MCP',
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
    'meals',
    'meal_data',
    'scores',
    'goals',
    'weights',
    'entries',
    'nutrients',
    'days',
  ]) {
    const candidate = object[key]
    if (Array.isArray(candidate)) return candidate.filter((item): item is Record<string, unknown> => Boolean(objectValue(item)))
  }
  return [object]
}

function recordId(record: Record<string, unknown>, fallback: string): string {
  return String(
    record.id
    ?? record.meal_id
    ?? record.entry_id
    ?? record.goal_id
    ?? record.weight_id
    ?? record.date
    ?? record.day
    ?? record.name
    ?? record.title
    ?? fallback,
  )
}

function recordVersion(record: Record<string, unknown>): string {
  const timestamp = record.updated_at
    ?? record.updatedAt
    ?? record.modified_at
    ?? record.created_at
    ?? record.createdAt
    ?? record.date
    ?? record.day
  const marker = record.score
    ?? record.status
    ?? record.calories
    ?? record.protein
    ?? record.carbs
    ?? record.fat
    ?? record.weight
    ?? record.value
    ?? record.name
    ?? record.title
  return [timestamp, marker].filter(hasValue).map(String).join(':') || JSON.stringify(record)
}

const mcpToolResultChangedTrigger = createTrigger({
  name: 'mcp_tool_result_changed',
  displayName: 'MCP Tool Result Changed',
  description: 'Poll a token-visible Alma MCP read tool and emit changed records after the initial baseline',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    toolName: Property.ShortText({ displayName: 'Tool Name', description: 'Discover this with List MCP Tools after connecting Alma.', required: true }),
    arguments: Property.Json({ displayName: 'Arguments', required: false }),
    stateKey: Property.ShortText({ displayName: 'State Key', description: 'Optional distinct state key when polling the same tool with different arguments.', required: false }),
  },
  sampleData: { meal_id: 'meal_123', date: '2026-06-08', calories: 640, _change_type: 'updated' },
  async onEnable(context) {
    await context.store.put('mcpToolResultState', {})
  },
  async onDisable(context) {
    await context.store.delete('mcpToolResultState')
  },
  async run(context) {
    const ctx = context as unknown as AlmaContext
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
          _dedupe_key: `alma:${storeKey}:${id}:${version || 'unknown'}`,
        })
      }
    }
    await ctx.store.put(storeKey, nextState)
    if (!Object.keys(previous).length) return []
    return changed
  },
})

export const alma = createPiece({
  displayName: 'Alma',
  description: 'Access Alma nutrition data through the official read-only Alma MCP server',
  logoUrl: 'https://www.alma.food/favicon.ico',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY, PieceCategory.ARTIFICIAL_INTELLIGENCE],
  auth: almaAuth,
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
