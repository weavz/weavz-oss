import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type ZapierAuth = {
  accessToken?: string
  apiBaseUrl?: string
  mcpServerUrl?: string
  bearerToken?: string
}

type ZapierContext = {
  propsValue: Record<string, unknown>
  payload?: {
    headers?: Record<string, string>
    body?: unknown
    queryParams?: Record<string, string>
    rawBody?: string
  }
  webhookUrl?: string
  store?: {
    get(key: string): Promise<unknown>
    put(key: string, value: unknown): Promise<void>
    delete(key: string): Promise<void>
  }
}

const authMarkdown = `
## Zapier setup

For Zapier Workflow API actions, provide a Zapier OAuth access token with the scopes needed for the operation:
- \`zap\` for app/action discovery and choices.
- \`connection:read\` for listing authentications.
- \`zap:write\` for input/output fields and step tests.
- \`action:run\` for action runs. Zapier currently limits Action Runs beta access.

For Zapier MCP actions, create a Zapier MCP server at https://mcp.zapier.com and paste the server URL here.

For personal Zapier MCP servers, the server URL is secret-bearing. For embedded Zapier MCP, provide the embed secret as the optional Bearer token.
`

const API_BASE_URL = 'https://api.zapier.com/v2'

export const zapierAuth = PieceAuth.CustomAuth({
  required: true,
  description: authMarkdown,
  props: {
    accessToken: PieceAuth.SecretText({
      displayName: 'Workflow API Access Token',
      description: 'Zapier OAuth access token for the Powered by Zapier / Workflow API.',
      required: false,
    }),
    apiBaseUrl: Property.ShortText({
      displayName: 'Workflow API Base URL',
      description: 'Optional override. Defaults to https://api.zapier.com/v2.',
      required: false,
    }),
    mcpServerUrl: PieceAuth.SecretText({
      displayName: 'MCP Server URL',
      description: 'Zapier MCP server URL from the Connect tab. Treat it like a password.',
      required: false,
    }),
    bearerToken: PieceAuth.SecretText({
      displayName: 'Bearer Token',
      description: 'Optional embedded Zapier MCP secret sent as Authorization: Bearer <secret>.',
      required: false,
    }),
  },
  validate: async ({ auth }) => {
    try {
      const connection = getAuth(auth)
      if (connection.accessToken) {
        await zapierApiRequest(connection, 'GET', '/apps', { limit: 1 })
        return { valid: true }
      }
      if (connection.mcpServerUrl) {
        await mcpRequest(connection, { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} })
        return { valid: true }
      }
      return { valid: false, error: 'Provide a Zapier Workflow API access token or Zapier MCP server URL.' }
    } catch (error) {
      return {
        valid: false,
        error: `Failed to validate Zapier credentials: ${error instanceof Error ? error.message : 'Unknown error'}`,
      }
    }
  },
})

function getAuth(auth: unknown): ZapierAuth {
  const value = auth && typeof auth === 'object' && 'props' in auth
    ? (auth as { props?: ZapierAuth }).props
    : auth as ZapierAuth | undefined
  return value ?? {}
}

function requireAccessToken(auth: unknown): ZapierAuth {
  const value = getAuth(auth)
  if (!value.accessToken) throw new Error('Zapier Workflow API actions require a Zapier OAuth access token.')
  return value
}

function requireMcpAuth(auth: unknown): ZapierAuth {
  const value = getAuth(auth)
  if (!value.mcpServerUrl) throw new Error('Zapier MCP actions require a Zapier MCP server URL.')
  return value
}

function apiBaseUrl(auth: ZapierAuth): string {
  return (auth.apiBaseUrl || API_BASE_URL).replace(/\/+$/, '')
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function objectValue(value: unknown): Record<string, unknown> | undefined {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
  return undefined
}

function appendQuery(path: string, queryParams?: Record<string, unknown>): string {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(queryParams ?? {})) {
    if (!hasValue(value)) continue
    if (Array.isArray(value)) {
      const values = value.map((item) => String(item)).filter(Boolean)
      if (values.length) query.set(key, values.join(','))
    } else {
      query.set(key, String(value))
    }
  }
  const qs = query.toString()
  if (!qs) return path
  return `${path}${path.includes('?') ? '&' : '?'}${qs}`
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

async function zapierApiRequest(
  auth: ZapierAuth,
  method: string,
  path: string,
  queryParams?: Record<string, unknown>,
  body?: Record<string, unknown>,
) {
  if (!auth.accessToken) throw new Error('Zapier Workflow API actions require a Zapier OAuth access token.')
  if (!path.startsWith('/')) throw new Error('Zapier API path must start with /')
  const response = await fetch(`${apiBaseUrl(auth)}${appendQuery(path, queryParams)}`, {
    method,
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${auth.accessToken}`,
      ...(method === 'GET' ? {} : { 'Content-Type': 'application/json' }),
    },
    ...(method === 'GET' ? {} : { body: JSON.stringify(body ?? {}) }),
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`Zapier API error (${response.status}): ${text}`)
  if (!text) return { success: true }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

function commonActionData(props: Record<string, unknown>) {
  return {
    data: cleanObject({
      authentication: props.authenticationId,
      inputs: objectValue(props.inputs) ?? {},
      limit: props.limit,
      offset: props.offset,
    }),
  }
}

function encodeSegment(value: string): string {
  return encodeURIComponent(value)
}

function httpMethodOptions() {
  return {
    options: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map((method) => ({ label: method, value: method })),
  }
}

function actionTypeOptions() {
  return {
    options: [
      'READ',
      'READ_BULK',
      'SEARCH',
      'SEARCH_AND_WRITE',
      'SEARCH_OR_WRITE',
      'WRITE',
    ].map((value) => ({ label: value, value })),
  }
}

function sseJson(text: string): Record<string, unknown> {
  const dataLines = text
    .split(/\r?\n/)
    .filter((line) => line.startsWith('data:'))
    .map((line) => line.slice('data:'.length).trim())
  const data = dataLines.join('\n').trim()
  if (!data) throw new Error('Zapier MCP response did not include a data event.')
  const parsed = JSON.parse(data)
  if (!objectValue(parsed)) throw new Error('Zapier MCP response was not a JSON object.')
  return parsed as Record<string, unknown>
}

function unwrapMcpResult(message: Record<string, unknown>) {
  const error = objectValue(message.error)
  if (error) throw new Error(`Zapier MCP error: ${String(error.message ?? JSON.stringify(error))}`)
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

async function mcpRequest(auth: ZapierAuth, payload: Record<string, unknown>) {
  if (!auth.mcpServerUrl) throw new Error('Zapier MCP actions require a Zapier MCP server URL.')
  const response = await fetch(auth.mcpServerUrl, {
    method: 'POST',
    headers: {
      Accept: 'application/json, text/event-stream',
      'Content-Type': 'application/json',
      ...(auth.bearerToken ? { Authorization: `Bearer ${auth.bearerToken}` } : {}),
    },
    body: JSON.stringify(payload),
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`Zapier MCP error (${response.status}): ${text}`)
  const contentType = response.headers.get('content-type') ?? ''
  const message = contentType.includes('text/event-stream') ? sseJson(text) : objectValue(JSON.parse(text)) ?? {}
  return unwrapMcpResult(message)
}

async function listTools(auth: ZapierAuth) {
  return mcpRequest(auth, { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} })
}

async function callTool(auth: ZapierAuth, name: string, args: Record<string, unknown>) {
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

function toolsArray(result: unknown): Record<string, unknown>[] {
  const object = objectValue(result)
  const tools = Array.isArray(object?.tools) ? object.tools : Array.isArray(result) ? result : []
  return tools.filter((tool): tool is Record<string, unknown> => Boolean(objectValue(tool)))
}

function textIncludes(value: unknown, query: string): boolean {
  return typeof value === 'string' && value.toLowerCase().includes(query)
}

const listAppsAction = createAction({
  name: 'list_apps',
  displayName: 'List Apps',
  description: 'List Zapier apps from the Workflow API catalog',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Query', required: false }),
    category: Property.ShortText({ displayName: 'Category', required: false }),
    ids: Property.ShortText({ displayName: 'App IDs', description: 'Comma-separated canonical app IDs.', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 10 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return zapierApiRequest(requireAccessToken(context.auth), 'GET', '/apps', cleanObject({
      query: props.query,
      category: props.category,
      ids: props.ids,
      limit: props.limit,
      offset: props.offset,
    }))
  },
})

const listActionsAction = createAction({
  name: 'list_actions',
  displayName: 'List Actions',
  description: 'List available Zapier actions for an app',
  requireAuth: true,
  props: {
    appId: Property.ShortText({ displayName: 'App ID', required: true }),
    actionType: Property.StaticDropdown({ displayName: 'Action Type', required: false, options: actionTypeOptions() }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { appId: string; actionType?: string }
    return zapierApiRequest(requireAccessToken(context.auth), 'GET', '/actions', cleanObject({
      app: props.appId,
      action_type: props.actionType,
    }))
  },
})

const listAuthenticationsAction = createAction({
  name: 'list_authentications',
  displayName: 'List Authentications',
  description: 'List user-owned Zapier authentications for a canonical app ID',
  requireAuth: true,
  props: {
    appId: Property.ShortText({ displayName: 'App ID', required: true }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 10 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { appId: string; limit?: number; offset?: number }
    return zapierApiRequest(requireAccessToken(context.auth), 'GET', '/authentications', cleanObject({
      app: props.appId,
      limit: props.limit,
      offset: props.offset,
    }))
  },
})

const getInputFieldsAction = createAction({
  name: 'get_input_fields',
  displayName: 'Get Input Fields',
  description: 'Resolve input fields for a Zapier action using an authentication and current inputs',
  requireAuth: true,
  props: {
    actionId: Property.ShortText({ displayName: 'Action ID', required: true }),
    authenticationId: Property.ShortText({ displayName: 'Authentication ID', required: true }),
    inputs: Property.Json({ displayName: 'Inputs', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return zapierApiRequest(
      requireAccessToken(context.auth),
      'POST',
      `/actions/${encodeSegment(String(props.actionId))}/inputs`,
      undefined,
      commonActionData(props),
    )
  },
})

const getOutputFieldsAction = createAction({
  name: 'get_output_fields',
  displayName: 'Get Output Fields',
  description: 'Resolve output fields for a Zapier action using an authentication and current inputs',
  requireAuth: true,
  props: {
    actionId: Property.ShortText({ displayName: 'Action ID', required: true }),
    authenticationId: Property.ShortText({ displayName: 'Authentication ID', required: true }),
    inputs: Property.Json({ displayName: 'Inputs', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return zapierApiRequest(
      requireAccessToken(context.auth),
      'POST',
      `/actions/${encodeSegment(String(props.actionId))}/outputs`,
      undefined,
      commonActionData(props),
    )
  },
})

const getChoicesAction = createAction({
  name: 'get_choices',
  displayName: 'Get Choices',
  description: 'Resolve selectable choices for a Zapier action input field',
  requireAuth: true,
  props: {
    actionId: Property.ShortText({ displayName: 'Action ID', required: true }),
    inputId: Property.ShortText({ displayName: 'Input Field ID', required: true }),
    authenticationId: Property.ShortText({ displayName: 'Authentication ID', required: true }),
    inputs: Property.Json({ displayName: 'Inputs', required: false }),
    page: Property.ShortText({ displayName: 'Page', required: false, defaultValue: '1' }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return zapierApiRequest(
      requireAccessToken(context.auth),
      'POST',
      `/actions/${encodeSegment(String(props.actionId))}/inputs/${encodeSegment(String(props.inputId))}/choices`,
      cleanObject({ page: props.page }),
      commonActionData(props),
    )
  },
})

const testActionAction = createAction({
  name: 'test_action',
  displayName: 'Test Action',
  description: 'Test a Zapier action with current inputs before running or building a Zap',
  requireAuth: true,
  props: {
    actionId: Property.ShortText({ displayName: 'Action ID', required: true }),
    authenticationId: Property.ShortText({ displayName: 'Authentication ID', required: true }),
    inputs: Property.Json({ displayName: 'Inputs', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 10 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return zapierApiRequest(
      requireAccessToken(context.auth),
      'POST',
      `/actions/${encodeSegment(String(props.actionId))}/test`,
      undefined,
      commonActionData(props),
    )
  },
})

const createActionRunAction = createAction({
  name: 'create_action_run',
  displayName: 'Create Action Run',
  description: 'Start an asynchronous Zapier Workflow API action run. Zapier currently gates this API behind beta access.',
  requireAuth: true,
  props: {
    actionId: Property.ShortText({ displayName: 'Action ID', description: 'Use a fresh action ID returned by List Actions for each run.', required: true }),
    authenticationId: Property.ShortText({ displayName: 'Authentication ID', required: true }),
    inputs: Property.Json({ displayName: 'Inputs', required: false }),
    callbackUrl: Property.ShortText({ displayName: 'Callback URL', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return zapierApiRequest(
      requireAccessToken(context.auth),
      'POST',
      '/action-runs',
      undefined,
      {
        data: cleanObject({
          action: props.actionId,
          authentication: props.authenticationId,
          inputs: objectValue(props.inputs) ?? {},
          callback_url: props.callbackUrl,
        }),
      },
    )
  },
})

const retrieveActionRunAction = createAction({
  name: 'retrieve_action_run',
  displayName: 'Retrieve Action Run',
  description: 'Retrieve status and results for a Zapier Workflow API action run',
  requireAuth: true,
  props: {
    actionRunId: Property.ShortText({ displayName: 'Action Run ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { actionRunId: string }
    return zapierApiRequest(requireAccessToken(context.auth), 'GET', `/action-runs/${encodeSegment(props.actionRunId)}`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Call a Zapier Workflow API endpoint with the configured OAuth access token',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({ displayName: 'Method', required: true, defaultValue: 'GET', options: httpMethodOptions() }),
    path: Property.ShortText({ displayName: 'Path', description: 'Path under the Workflow API base URL, for example /apps.', required: true }),
    queryParams: Property.Json({ displayName: 'Query Parameters', required: false }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      method: string
      path: string
      queryParams?: Record<string, unknown>
      body?: Record<string, unknown>
    }
    return zapierApiRequest(
      requireAccessToken(context.auth),
      props.method,
      props.path,
      objectValue(props.queryParams),
      objectValue(props.body),
    )
  },
})

const initializeMcpSessionAction = createAction({
  name: 'initialize_mcp_session',
  displayName: 'Initialize MCP Session',
  description: 'Send an MCP initialize request to a Zapier MCP server',
  requireAuth: true,
  props: {
    protocolVersion: Property.ShortText({ displayName: 'Protocol Version', required: false, defaultValue: '2024-11-05' }),
    clientName: Property.ShortText({ displayName: 'Client Name', required: false, defaultValue: 'Weavz' }),
    clientVersion: Property.ShortText({ displayName: 'Client Version', required: false, defaultValue: '1.0.0' }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { protocolVersion?: string; clientName?: string; clientVersion?: string }
    return mcpRequest(requireMcpAuth(context.auth), {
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
  description: 'List tools configured on a Zapier MCP server',
  requireAuth: true,
  props: {},
  async run(context) {
    return listTools(requireMcpAuth(context.auth))
  },
})

const searchMcpToolsAction = createAction({
  name: 'search_mcp_tools',
  displayName: 'Search MCP Tools',
  description: 'Search configured Zapier MCP tools by name, title, or description',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Query', required: true }),
  },
  async run(context) {
    const { query } = context.propsValue as unknown as { query: string }
    const normalized = query.toLowerCase()
    const tools = toolsArray(await listTools(requireMcpAuth(context.auth)))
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
  description: 'Call a configured Zapier MCP tool with JSON arguments',
  requireAuth: true,
  props: {
    toolName: Property.ShortText({ displayName: 'Tool Name', required: true }),
    arguments: Property.Json({ displayName: 'Arguments', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { toolName: string; arguments?: Record<string, unknown> }
    return callTool(requireMcpAuth(context.auth), props.toolName, objectValue(props.arguments) ?? {})
  },
})

const executeConfiguredActionAction = createAction({
  name: 'execute_configured_action',
  displayName: 'Execute Configured Action',
  description: 'Alias for calling a configured Zapier MCP action tool',
  requireAuth: true,
  props: {
    actionToolName: Property.ShortText({ displayName: 'Action Tool Name', required: true }),
    input: Property.Json({ displayName: 'Input', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { actionToolName: string; input?: Record<string, unknown> }
    return callTool(requireMcpAuth(context.auth), props.actionToolName, objectValue(props.input) ?? {})
  },
})

const customMcpRequestAction = createAction({
  name: 'custom_mcp_request',
  displayName: 'Custom MCP Request',
  description: 'Send a custom JSON-RPC request to a Zapier MCP server',
  requireAuth: true,
  props: {
    method: Property.ShortText({ displayName: 'Method', required: true }),
    params: Property.Json({ displayName: 'Params', required: false }),
    id: Property.ShortText({ displayName: 'Request ID', required: false, defaultValue: '1' }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { method: string; params?: Record<string, unknown>; id?: string }
    return mcpRequest(requireMcpAuth(context.auth), {
      jsonrpc: '2.0',
      id: props.id || '1',
      method: props.method,
      params: objectValue(props.params) ?? {},
    })
  },
})

function headerValue(headers: Record<string, string> | undefined, name: string): string {
  if (!headers) return ''
  const match = Object.entries(headers).find(([key]) => key.toLowerCase() === name.toLowerCase())
  return match?.[1] ?? ''
}

function webhookBody(payload: ZapierContext['payload']): Record<string, unknown> {
  return objectValue(payload?.body) ?? {}
}

function verifyWebhookSecret(context: ZapierContext, secret?: string) {
  if (!secret) return
  const body = webhookBody(context.payload)
  const headers = context.payload?.headers
  const query = context.payload?.queryParams
  const candidate = headerValue(headers, 'x-weavz-zapier-secret')
    || headerValue(headers, 'x-zapier-secret')
    || query?.secret
    || query?.token
    || String(body.secret ?? body.token ?? '')
  if (candidate !== secret) throw new Error('Invalid Zapier webhook secret.')
}

function webhookDedupeKey(prefix: string, payload: ZapierContext['payload']) {
  const body = webhookBody(payload)
  const id = body.id ?? body.zap_id ?? body.zapId ?? body.request_id ?? body.requestId ?? body.event_id ?? body.eventId
  const timestamp = body.timestamp ?? body.created_at ?? body.createdAt ?? body.time
  const signature = headerValue(payload?.headers, 'x-zapier-signature')
  return `${prefix}:${id ?? signature ?? 'event'}:${timestamp ?? ''}`
}

function webhookEvent(context: ZapierContext, prefix: string, secret?: string) {
  verifyWebhookSecret(context, secret)
  return [{ ...webhookBody(context.payload), _dedupe_key: webhookDedupeKey(prefix, context.payload) }]
}

const zapierWebhookReceivedTrigger = createTrigger({
  name: 'zapier_webhook_received',
  displayName: 'Zapier Webhook Received',
  description: 'Receive events from a Zapier Catch Hook or Webhooks by Zapier step',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {
    secret: Property.ShortText({
      displayName: 'Shared Secret',
      description: 'Optional secret expected in x-weavz-zapier-secret, x-zapier-secret, query secret/token, or body secret/token.',
      required: false,
    }),
  },
  sampleData: { id: 'zap-event-1', zap_id: '12345', timestamp: '2026-06-08T10:00:00Z' },
  async onEnable(context) {
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    const props = (context as unknown as ZapierContext).propsValue as { secret?: string }
    return webhookEvent(context as unknown as ZapierContext, 'zapier-webhook', props.secret)
  },
})

const mcpCallbackReceivedTrigger = createTrigger({
  name: 'mcp_callback_received',
  displayName: 'MCP Callback Received',
  description: 'Receive callback payloads from Zapier action-run or MCP-adjacent workflows wired through a Zap',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {
    secret: Property.ShortText({
      displayName: 'Shared Secret',
      description: 'Optional shared secret expected in header, query, or body.',
      required: false,
    }),
  },
  sampleData: { request_id: 'run-1', status: 'success', timestamp: '2026-06-08T10:00:00Z' },
  async onEnable(context) {
    await context.store.put('callbackUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('callbackUrl')
  },
  async run(context) {
    const props = (context as unknown as ZapierContext).propsValue as { secret?: string }
    return webhookEvent(context as unknown as ZapierContext, 'zapier-callback', props.secret)
  },
})

export const zapier = createPiece({
  displayName: 'Zapier',
  description: 'Discover Zapier apps and actions, resolve Workflow API schemas, run configured actions, call MCP tools, and receive webhook callbacks',
  logoUrl: 'https://cdn.activepieces.com/pieces/zapier.png',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY, PieceCategory.DEVELOPER_TOOLS],
  auth: zapierAuth,
  actions: [
    listAppsAction,
    listActionsAction,
    listAuthenticationsAction,
    getInputFieldsAction,
    getOutputFieldsAction,
    getChoicesAction,
    testActionAction,
    createActionRunAction,
    retrieveActionRunAction,
    customApiCallAction,
    initializeMcpSessionAction,
    listMcpToolsAction,
    searchMcpToolsAction,
    callMcpToolAction,
    executeConfiguredActionAction,
    customMcpRequestAction,
  ],
  triggers: [
    zapierWebhookReceivedTrigger,
    mcpCallbackReceivedTrigger,
  ],
})
