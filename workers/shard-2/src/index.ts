/**
 * Shard Worker Template
 *
 * Lightweight Hono server that executes integration actions for a subset of
 * @activepieces/piece-* packages. Receives requests from the Execution Worker
 * via CF service bindings (same-colo, <1ms latency).
 *
 * Each shard worker:
 * - Uses lazy dynamic imports to avoid startup CPU limits
 * - Receives scoped auth (access_token only for OAuth2)
 * - Has NO database bindings, NO encryption key, NO raw credentials
 * - Calls back to Execution Worker for token refresh
 */

import { Hono } from 'hono'
import { normalizeInlineFileInputs } from '../../../packages/core/src/integrations/file-inputs'

// Patch global fetch to add User-Agent header for outgoing API requests.
// CF Workers fetch() doesn't include User-Agent by default, but many APIs
// (e.g., GitHub) require it. This ensures all HTTP calls from integration
// pieces include the header.
const _origFetch = globalThis.fetch
globalThis.fetch = function patchedFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const headers = new Headers(init?.headers || (input instanceof Request ? input.headers : undefined))
  if (!headers.has('User-Agent')) {
    headers.set('User-Agent', 'Weavz-Shard/1.0')
  }
  if (input instanceof Request) {
    return _origFetch(new Request(input, { headers }), init)
  }
  return _origFetch(input, { ...init, headers })
}

const INTEGRATION_LOADERS: Record<string, () => Promise<any>> = {
  'stripe': () => import('@activepieces/piece-stripe').then(m => m.stripe),
  'teamwork': () => import('@activepieces/piece-teamwork').then(m => m.teamwork),
  'vtex': () => import('@activepieces/piece-vtex').then(m => m.vtex),
  'zoho-campaigns': () => import('@activepieces/piece-zoho-campaigns').then(m => m.zohoCampaigns),
  'twilio': () => import('@activepieces/piece-twilio').then(m => m.twilio),
  'clickfunnels': () => import('@activepieces/piece-clickfunnels').then(m => m.clickfunnels),
  'wrike': () => import('@activepieces/piece-wrike').then(m => m.wrike),
  'harvest': () => import('@activepieces/piece-harvest').then(m => m.harvest),
  'oncehub': () => import('@activepieces/piece-oncehub').then(m => m.oncehub),
  'formstack': () => import('@activepieces/piece-formstack').then(m => m.formstack),
  'grist': () => import('@activepieces/piece-grist').then(m => m.grist),
  'deepgram': () => import('@activepieces/piece-deepgram').then(m => m.deepgramPiece),
  'beehiiv': () => import('@activepieces/piece-beehiiv').then(m => m.beehiiv),
  'zuora': () => import('@activepieces/piece-zuora').then(m => m.zuora),
  'manychat': () => import('@activepieces/piece-manychat').then(m => m.manychat),
  'freshsales': () => import('@activepieces/piece-freshsales').then(m => m.freshsales),
  'microsoft-outlook-calendar': () => import('@activepieces/piece-microsoft-outlook-calendar').then(m => m.microsoftOutlookCalendar),
  'zoho-desk': () => import('@activepieces/piece-zoho-desk').then(m => m.piecesZohoDesk),
  'tavily': () => import('@activepieces/piece-tavily').then(m => m.tavily),
  'perplexity-ai': () => import('@activepieces/piece-perplexity-ai').then(m => m.perplexityAi),
  'mattermost': () => import('@activepieces/piece-mattermost').then(m => m.mattermost),
  'brave-search': () => import('@activepieces/piece-brave-search').then(m => m.braveSearch),
}

// In-memory cache of loaded integrations (loaded once per isolate lifetime)
const integrationCache = new Map<string, any>()

interface ShardRequest {
  integrationName: string
  actionName: string
  input: Record<string, unknown>
  auth: Record<string, unknown> | null
  orgId: string
  workspaceId?: string
  callbackUrl: string
  callbackToken: string
}

interface ShardResponse {
  success: boolean
  output?: unknown
  error?: string
  duration: number
}

interface ShardTriggerRequest {
  integrationName: string
  triggerName: string
  hookType: 'run' | 'onEnable' | 'onDisable' | 'onHandshake' | 'onRenew' | 'test'
  auth: Record<string, unknown> | null
  propsValue: Record<string, unknown>
  payload: { body: unknown; headers: Record<string, string>; queryParams: Record<string, string>; rawBody?: unknown }
  webhookUrl: string
  publicUrl: string
  orgId: string
  flowId: string
  storeEntries: Record<string, unknown>
  callbackUrl: string
  callbackToken: string
}

interface ShardTriggerResponse {
  success: boolean
  items?: unknown[]
  handshakeResult?: unknown
  storeMutations: { puts: { key: string; value: unknown }[]; deletes: string[] }
  createListeners?: { events: string[]; identifierValue: string }
  schedule?: { cronExpression: string; timezone?: string }
  error?: string
  duration: number
}

interface ShardEventProcessRequest {
  integrationName: string
  payload: { headers: Record<string, string>; body: unknown; rawBody?: unknown; method: string; queryParams: Record<string, string> }
  webhookSecret: string
  appWebhookUrl: string
  publicUrl: string
}

interface ShardEventProcessResponse {
  success: boolean
  hasEvents: boolean
  verified?: boolean
  event?: string
  identifierValue?: string
  reply?: { status: number; headers: Record<string, string>; body: unknown }
  error?: string
}

interface Env {
  SHARD_AUTH_SECRET: string
}

/**
 * Timing-safe string comparison using Web Crypto API HMAC.
 * Prevents timing attacks on bearer token validation.
 */
async function timingSafeEquals(a: string, b: string): Promise<boolean> {
  const enc = new TextEncoder()
  const keyData = enc.encode(a)
  const key = await crypto.subtle.importKey(
    'raw',
    keyData,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify'],
  )
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(b))
  return crypto.subtle.verify('HMAC', key, sig, keyData)
}

/**
 * Load an integration lazily. First request for each integration pays the
 * import cost; subsequent requests use the cached module.
 */
async function loadIntegration(name: string): Promise<any | null> {
  const cached = integrationCache.get(name)
  if (cached) return cached
  const loader = INTEGRATION_LOADERS[name]
  if (!loader) return null
  const piece = await loader()
  integrationCache.set(name, piece)
  return piece
}

/**
 * Get an action from a piece by name.
 * Handles both Piece class instances (where actions() is a method returning a record)
 * and plain objects (where actions is a property — array or record).
 */
function getPieceAction(piece: any, actionName: string): any | null {
  // Piece class has getAction() method
  if (typeof piece.getAction === 'function') {
    return piece.getAction(actionName) || null
  }
  // Fallback: access actions as method or property
  const actionsVal = typeof piece.actions === 'function' ? piece.actions() : piece.actions
  if (!actionsVal) return null
  if (Array.isArray(actionsVal)) {
    return actionsVal.find((a: any) => a.name === actionName) || null
  }
  return actionsVal[actionName] || null
}

/**
 * Get a trigger from a piece by name.
 */
function getPieceTrigger(piece: any, triggerName: string): any | null {
  if (typeof piece.getTrigger === 'function') {
    return piece.getTrigger(triggerName) || null
  }
  const triggersVal = typeof piece.triggers === 'function' ? piece.triggers() : piece.triggers
  if (!triggersVal) return null
  if (Array.isArray(triggersVal)) {
    return triggersVal.find((t: any) => t.name === triggerName) || null
  }
  return triggersVal[triggerName] || null
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunkSize = 0x8000
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize))
  }
  return btoa(binary)
}

function fileDataToBase64(data: unknown): string {
  if (typeof data === 'string') return bytesToBase64(new TextEncoder().encode(data))
  if (data instanceof ArrayBuffer) return bytesToBase64(new Uint8Array(data))
  if (ArrayBuffer.isView(data)) return bytesToBase64(new Uint8Array(data.buffer, data.byteOffset, data.byteLength))
  return bytesToBase64(new TextEncoder().encode(String(data ?? '')))
}

async function writeFileViaCallback(
  callbackUrl: string,
  callbackToken: string,
  params: { fileName: string; data: unknown; contentType?: string },
  propagationHeaders?: Record<string, string>,
): Promise<string> {
  const response = await fetch(callbackUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${callbackToken}`,
      ...propagationHeaders,
    },
    body: JSON.stringify({
      type: 'file_write',
      fileName: params.fileName,
      dataBase64: fileDataToBase64(params.data),
      contentType: params.contentType,
    }),
  })

  const body = await response.json() as { url?: string; error?: string }
  if (!response.ok || !body.url) {
    throw new Error(body.error || `File write callback failed with HTTP ${response.status}`)
  }
  return body.url
}

function callbackPropagationHeaders(c: { req: { header: (name: string) => string | undefined } }): Record<string, string> {
  const headers: Record<string, string> = {}
  const requestId = c.req.header('X-Request-ID')
  const traceparent = c.req.header('traceparent')
  if (requestId) headers['X-Request-ID'] = requestId
  if (traceparent) headers.traceparent = traceparent
  return headers
}

const app = new Hono<{ Bindings: Env }>()

// Health check
app.get('/', (c) => c.json({ status: 'ok', type: 'shard-worker' }))

// Execute integration action
app.post('/execute', async (c) => {
  // Validate inter-worker auth (timing-safe)
  const authHeader = c.req.header('Authorization')
  if (!authHeader?.startsWith('Bearer ')) {
    return c.json({ success: false, error: 'Unauthorized', duration: 0 } satisfies ShardResponse, 401)
  }
  const token = authHeader.slice(7)
  if (token.length !== c.env.SHARD_AUTH_SECRET.length || !(await timingSafeEquals(token, c.env.SHARD_AUTH_SECRET))) {
    return c.json({ success: false, error: 'Unauthorized', duration: 0 } satisfies ShardResponse, 401)
  }

  const request = await c.req.json<ShardRequest>()
  const { integrationName, actionName, input, auth, callbackUrl, callbackToken } = request
  const normalizedInput = normalizeInlineFileInputs(input)
  const propagationHeaders = callbackPropagationHeaders(c)

  const start = Date.now()
  // Lazy-load integration (cached after first load)
  const piece = await loadIntegration(integrationName)
  if (!piece) {
    return c.json({
      success: false,
      error: `Integration '${integrationName}' not available in this shard`,
      duration: Date.now() - start,
    } satisfies ShardResponse, 404)
  }

  // Find action
  const action = getPieceAction(piece, actionName)
  if (!action) {
    return c.json({
      success: false,
      error: `Action '${actionName}' not found in ${integrationName}`,
      duration: Date.now() - start,
    } satisfies ShardResponse, 404)
  }

  try {
    // Build action context (minimal — shards have no DB)
    const context = {
      auth,
      propsValue: normalizedInput,
      store: {
        put: async () => {},
        get: async () => null,
        delete: async () => {},
      },
      connections: {
        get: async () => auth,
      },
      server: {
        publicUrl: callbackUrl.replace(/\/api\/internal\/.*$/, ''),
        apiUrl: callbackUrl.replace(/\/api\/internal\/.*$/, ''),
      },
      files: {
        write: (params: { fileName: string; data: unknown; contentType?: string }) =>
          writeFileViaCallback(callbackUrl, callbackToken, params, propagationHeaders),
      },
      run: {
        id: crypto.randomUUID(),
        stop: () => {},
        pause: () => {},
      },
    }

    const output = await action.run(context)
    const duration = Date.now() - start

    return c.json({ success: true, output, duration } satisfies ShardResponse)
  } catch (error: unknown) {
    const duration = Date.now() - start

    // Check for 401 (expired token) — attempt refresh via callback
    const message = error instanceof Error ? error.message : String(error)
    if (message.includes('401') || message.includes('Unauthorized') || message.includes('token expired')) {
      try {
        const refreshResponse = await fetch(callbackUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${callbackToken}`,
            ...propagationHeaders,
          },
          body: JSON.stringify({ type: 'refresh_token' }),
        })

        if (refreshResponse.ok) {
          const { access_token } = await refreshResponse.json() as { access_token: string }
          // Retry with refreshed token
          const refreshedAuth = { ...auth, access_token }
          const retryContext = {
            auth: refreshedAuth,
            propsValue: normalizedInput,
            store: { put: async () => {}, get: async () => null, delete: async () => {} },
            connections: { get: async () => refreshedAuth },
            server: {
              publicUrl: callbackUrl.replace(/\/api\/internal\/.*$/, ''),
              apiUrl: callbackUrl.replace(/\/api\/internal\/.*$/, ''),
            },
            files: {
              write: (params: { fileName: string; data: unknown; contentType?: string }) =>
                writeFileViaCallback(callbackUrl, callbackToken, params, propagationHeaders),
            },
            run: { id: crypto.randomUUID(), stop: () => {}, pause: () => {} },
          }

          const retryOutput = await action.run(retryContext)
          return c.json({ success: true, output: retryOutput, duration: Date.now() - start } satisfies ShardResponse)
        }
      } catch {
        // Refresh failed — return original error
      }
    }

    return c.json({
      success: false,
      error: `Action ${integrationName}/${actionName} failed: ${message}`,
      duration,
    } satisfies ShardResponse, 500)
  }
})

// Resolve property options (DROPDOWN / MULTI_SELECT_DROPDOWN)
app.post('/properties/options', async (c) => {
  const start = Date.now()

  // Validate inter-worker auth (timing-safe)
  const authHeader = c.req.header('Authorization')
  if (!authHeader?.startsWith('Bearer ')) {
    return c.json({ success: false, error: 'Unauthorized' }, 401)
  }
  const token = authHeader.slice(7)
  if (token.length !== c.env.SHARD_AUTH_SECRET.length || !(await timingSafeEquals(token, c.env.SHARD_AUTH_SECRET))) {
    return c.json({ success: false, error: 'Unauthorized' }, 401)
  }

  const { integrationName, actionName, triggerName, propertyName, auth, input, searchValue } = await c.req.json<{
    integrationName: string
    actionName?: string
    triggerName?: string
    propertyName: string
    auth: Record<string, unknown> | null
    input: Record<string, unknown>
    searchValue?: string
  }>()

  console.log(`[Shard] property options ${integrationName}/${actionName || triggerName} prop=${propertyName}`)

  const piece = await loadIntegration(integrationName)
  if (!piece) {
    return c.json({ success: false, error: `Integration '${integrationName}' not available in this shard` }, 404)
  }

  // Find the action or trigger to get its props
  let rawProps: Record<string, unknown> | null = null
  if (actionName) {
    const action = getPieceAction(piece, actionName)
    if (!action) return c.json({ success: false, error: `Action '${actionName}' not found` }, 404)
    rawProps = (action as any).props || {}
  } else if (triggerName) {
    const trigger = getPieceTrigger(piece, triggerName)
    if (!trigger) return c.json({ success: false, error: `Trigger '${triggerName}' not found` }, 404)
    rawProps = (trigger as any).props || {}
  } else {
    return c.json({ success: false, error: 'actionName or triggerName required' }, 400)
  }

  const prop = (rawProps as Record<string, any>)[propertyName]
  if (!prop) return c.json({ success: false, error: `Property '${propertyName}' not found` }, 404)

  const propType = prop.type as string | undefined
  if (propType !== 'DROPDOWN' && propType !== 'MULTI_SELECT_DROPDOWN') {
    return c.json({
      success: false,
      error: `Property '${propertyName}' is type ${propType}, not DROPDOWN`,
      code: 'NOT_DROPDOWN',
    }, 400)
  }

  const optionsFn = prop.options
  if (typeof optionsFn !== 'function') {
    return c.json({ success: false, error: `Property '${propertyName}' has no options function`, code: 'NO_OPTIONS_FN' }, 400)
  }

  try {
    const result = await optionsFn({ auth, ...(input || {}) }, { searchValue: searchValue || '' })
    console.log(`[Shard] property options DONE ${Date.now() - start}ms`)
    return c.json({ success: true, result })
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error)
    console.log(`[Shard] property options ERROR ${Date.now() - start}ms: ${message}`)
    return c.json({ success: false, error: message }, 500)
  }
})

// Resolve dynamic properties (DYNAMIC type)
app.post('/properties/resolve', async (c) => {
  // Validate inter-worker auth (timing-safe)
  const authHeader = c.req.header('Authorization')
  if (!authHeader?.startsWith('Bearer ')) {
    return c.json({ success: false, error: 'Unauthorized' }, 401)
  }
  const token = authHeader.slice(7)
  if (token.length !== c.env.SHARD_AUTH_SECRET.length || !(await timingSafeEquals(token, c.env.SHARD_AUTH_SECRET))) {
    return c.json({ success: false, error: 'Unauthorized' }, 401)
  }

  const { integrationName, actionName, triggerName, propertyName, auth, input } = await c.req.json<{
    integrationName: string
    actionName?: string
    triggerName?: string
    propertyName: string
    auth: Record<string, unknown> | null
    input: Record<string, unknown>
  }>()

  const piece = await loadIntegration(integrationName)
  if (!piece) {
    return c.json({ success: false, error: `Integration '${integrationName}' not available in this shard` }, 404)
  }

  let rawProps: Record<string, unknown> | null = null
  if (actionName) {
    const action = getPieceAction(piece, actionName)
    if (!action) return c.json({ success: false, error: `Action '${actionName}' not found` }, 404)
    rawProps = (action as any).props || {}
  } else if (triggerName) {
    const trigger = getPieceTrigger(piece, triggerName)
    if (!trigger) return c.json({ success: false, error: `Trigger '${triggerName}' not found` }, 404)
    rawProps = (trigger as any).props || {}
  } else {
    return c.json({ success: false, error: 'actionName or triggerName required' }, 400)
  }

  const prop = (rawProps as Record<string, any>)[propertyName]
  if (!prop) return c.json({ success: false, error: `Property '${propertyName}' not found` }, 404)

  if ((prop.type as string | undefined) !== 'DYNAMIC') {
    return c.json({
      success: false,
      error: `Property '${propertyName}' is type ${prop.type}, not DYNAMIC`,
      code: 'NOT_DYNAMIC',
    }, 400)
  }

  const propsFn = prop.props
  if (typeof propsFn !== 'function') {
    return c.json({ success: false, error: `Property '${propertyName}' has no props function`, code: 'NO_PROPS_FN' }, 400)
  }

  try {
    const result = await propsFn({ auth, ...(input || {}) })
    return c.json({ success: true, result })
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error)
    return c.json({ success: false, error: message }, 500)
  }
})

/** Convert a puts map to the array format expected by applyStoreMutations. */
function putsToArray(puts: Record<string, unknown>): { key: string; value: unknown }[] {
  return Object.entries(puts).map(([key, value]) => ({ key, value }))
}

// Execute trigger hook (run, onEnable, onDisable, onHandshake, onRenew, test)
app.post('/trigger', async (c) => {
  // Validate inter-worker auth (timing-safe)
  const authHeader = c.req.header('Authorization')
  if (!authHeader?.startsWith('Bearer ')) {
    return c.json({ success: false, error: 'Unauthorized', storeMutations: { puts: [], deletes: [] }, duration: 0 } satisfies ShardTriggerResponse, 401)
  }
  const token = authHeader.slice(7)
  if (token.length !== c.env.SHARD_AUTH_SECRET.length || !(await timingSafeEquals(token, c.env.SHARD_AUTH_SECRET))) {
    return c.json({ success: false, error: 'Unauthorized', storeMutations: { puts: [], deletes: [] }, duration: 0 } satisfies ShardTriggerResponse, 401)
  }

  const request = await c.req.json<ShardTriggerRequest>()
  const {
    integrationName, triggerName, hookType, auth, propsValue, payload,
    webhookUrl, publicUrl, orgId, flowId, storeEntries,
    callbackUrl, callbackToken,
  } = request
  const normalizedPropsValue = normalizeInlineFileInputs(propsValue)
  const propagationHeaders = callbackPropagationHeaders(c)

  const start = Date.now()

  const piece = await loadIntegration(integrationName)
  if (!piece) {
    return c.json({
      success: false,
      error: `Integration '${integrationName}' not available in this shard`,
      storeMutations: { puts: [], deletes: [] },
      duration: Date.now() - start,
    } satisfies ShardTriggerResponse, 404)
  }

  const trigger = getPieceTrigger(piece, triggerName)
  if (!trigger) {
    return c.json({
      success: false,
      error: `Trigger '${triggerName}' not found in ${integrationName}`,
      storeMutations: { puts: [], deletes: [] },
      duration: Date.now() - start,
    } satisfies ShardTriggerResponse, 404)
  }

  // Build in-memory store overlay on top of pre-loaded snapshot
  const localPuts: Record<string, unknown> = {}
  const localDeletes = new Set<string>()
  const store = {
    async get<T>(key: string): Promise<T | null> {
      if (localDeletes.has(key)) return null
      if (key in localPuts) return localPuts[key] as T
      return (storeEntries[key] as T) ?? null
    },
    async put<T>(key: string, value: T): Promise<void> {
      localDeletes.delete(key)
      localPuts[key] = value
    },
    async delete(key: string): Promise<void> {
      localDeletes.add(key)
      delete localPuts[key]
    },
  }

  // Capture createListeners and setSchedule calls
  let capturedListeners: { events: string[]; identifierValue: string } | undefined
  let capturedSchedule: { cronExpression: string; timezone?: string } | undefined

  const context = {
    auth,
    propsValue: normalizedPropsValue,
    store,
    webhookUrl: webhookUrl || '',
    payload,
    project: { id: orgId, externalId: orgId },
    flow: { id: flowId },
    serverUrl: publicUrl,
    server: {
      publicUrl,
      apiUrl: publicUrl,
      token: '',
    },
    files: {
      write: (params: { fileName: string; data: unknown; contentType?: string }) =>
        writeFileViaCallback(callbackUrl, callbackToken, params, propagationHeaders),
    },
    app: {
      createListeners(params: { events: string[]; identifierValue: string }): void {
        capturedListeners = params
      },
    },
    setSchedule(params: { cronExpression: string; timezone?: string }): void {
      capturedSchedule = params
    },
  }

  // Map hookType to trigger method
  const hookMap: Record<string, string> = {
    run: 'run',
    onEnable: 'onEnable',
    onDisable: 'onDisable',
    onHandshake: 'onHandshake',
    onRenew: 'onRenew',
    test: 'test',
  }

  const methodName = hookMap[hookType]
  // For test, fall back to run if test method doesn't exist
  let hookFn = trigger[methodName]
  if (!hookFn && hookType === 'test') {
    hookFn = trigger.run
  }

  if (typeof hookFn !== 'function') {
    return c.json({
      success: false,
      error: `Trigger '${triggerName}' does not support hook '${hookType}'`,
      storeMutations: { puts: [], deletes: [] },
      duration: Date.now() - start,
    } satisfies ShardTriggerResponse, 400)
  }

  try {
    const result = await hookFn(context)
    const duration = Date.now() - start

    const response: ShardTriggerResponse = {
      success: true,
      storeMutations: { puts: putsToArray(localPuts), deletes: Array.from(localDeletes) },
      duration,
    }

    // run/test return items array
    if (hookType === 'run' || hookType === 'test') {
      response.items = Array.isArray(result) ? result : []
    }

    // onHandshake returns handshake result
    if (hookType === 'onHandshake') {
      response.handshakeResult = result
    }

    if (capturedListeners) {
      response.createListeners = capturedListeners
    }
    if (capturedSchedule) {
      response.schedule = capturedSchedule
    }

    return c.json(response)
  } catch (error: unknown) {
    const duration = Date.now() - start
    const message = error instanceof Error ? error.message : String(error)

    // Token refresh on 401 (same pattern as /execute)
    if (message.includes('401') || message.includes('Unauthorized') || message.includes('token expired')) {
      try {
        const refreshResponse = await fetch(callbackUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${callbackToken}`,
            ...propagationHeaders,
          },
          body: JSON.stringify({ type: 'refresh_token' }),
        })

        if (refreshResponse.ok) {
          const { access_token } = await refreshResponse.json() as { access_token: string }
          const refreshedAuth = { ...auth, access_token }

          // Reset store overlay for retry
          const retryPuts: Record<string, unknown> = {}
          const retryDeletes = new Set<string>()
          const retryStore = {
            async get<T>(key: string): Promise<T | null> {
              if (retryDeletes.has(key)) return null
              if (key in retryPuts) return retryPuts[key] as T
              return (storeEntries[key] as T) ?? null
            },
            async put<T>(key: string, value: T): Promise<void> {
              retryDeletes.delete(key)
              retryPuts[key] = value
            },
            async delete(key: string): Promise<void> {
              retryDeletes.add(key)
              delete retryPuts[key]
            },
          }

          let retryListeners: { events: string[]; identifierValue: string } | undefined
          let retrySchedule: { cronExpression: string; timezone?: string } | undefined

          const retryContext = {
            auth: refreshedAuth,
            propsValue: normalizedPropsValue,
            store: retryStore,
            webhookUrl: webhookUrl || '',
            payload,
            project: { id: orgId, externalId: orgId },
            flow: { id: flowId },
            serverUrl: publicUrl,
            server: { publicUrl, apiUrl: publicUrl, token: '' },
            files: {
              write: (params: { fileName: string; data: unknown; contentType?: string }) =>
                writeFileViaCallback(callbackUrl, callbackToken, params, propagationHeaders),
            },
            app: {
              createListeners(params: { events: string[]; identifierValue: string }): void {
                retryListeners = params
              },
            },
            setSchedule(params: { cronExpression: string; timezone?: string }): void {
              retrySchedule = params
            },
          }

          const retryResult = await hookFn(retryContext)

          const retryResponse: ShardTriggerResponse = {
            success: true,
            storeMutations: { puts: putsToArray(retryPuts), deletes: Array.from(retryDeletes) },
            duration: Date.now() - start,
          }

          if (hookType === 'run' || hookType === 'test') {
            retryResponse.items = Array.isArray(retryResult) ? retryResult : []
          }
          if (hookType === 'onHandshake') {
            retryResponse.handshakeResult = retryResult
          }
          if (retryListeners) retryResponse.createListeners = retryListeners
          if (retrySchedule) retryResponse.schedule = retrySchedule

          return c.json(retryResponse)
        }
      } catch {
        // Refresh failed — return original error
      }
    }

    return c.json({
      success: false,
      error: `Trigger ${integrationName}/${triggerName} ${hookType} failed: ${message}`,
      storeMutations: { puts: putsToArray(localPuts), deletes: Array.from(localDeletes) },
      duration,
    } satisfies ShardTriggerResponse, 500)
  }
})

// Process app-level webhook events (verify + parseAndReply)
app.post('/event/process', async (c) => {
  // Validate inter-worker auth (timing-safe)
  const authHeader = c.req.header('Authorization')
  if (!authHeader?.startsWith('Bearer ')) {
    return c.json({ success: false, hasEvents: false, error: 'Unauthorized' } satisfies ShardEventProcessResponse, 401)
  }
  const token = authHeader.slice(7)
  if (token.length !== c.env.SHARD_AUTH_SECRET.length || !(await timingSafeEquals(token, c.env.SHARD_AUTH_SECRET))) {
    return c.json({ success: false, hasEvents: false, error: 'Unauthorized' } satisfies ShardEventProcessResponse, 401)
  }

  const request = await c.req.json<ShardEventProcessRequest>()
  const { integrationName, payload, webhookSecret, appWebhookUrl, publicUrl } = request

  const piece = await loadIntegration(integrationName)
  if (!piece) {
    return c.json({
      success: false,
      hasEvents: false,
      error: `Integration '${integrationName}' not available in this shard`,
    } satisfies ShardEventProcessResponse, 404)
  }

  // Check if the piece has app-level event support
  const events = (piece as any).events
  if (!events) {
    return c.json({
      success: true,
      hasEvents: false,
    } satisfies ShardEventProcessResponse)
  }

  try {
    // Verify webhook signature
    const verified = await Promise.resolve(events.verify({ webhookSecret, payload, appWebhookUrl }))

    // Parse the event and get reply
    const parseResult = events.parseAndReply({ payload, server: { publicUrl } })

    const response: ShardEventProcessResponse = {
      success: true,
      hasEvents: true,
      verified: !!verified,
    }

    if (parseResult) {
      if (parseResult.event) response.event = parseResult.event
      if (parseResult.identifierValue) response.identifierValue = parseResult.identifierValue
      if (parseResult.reply) response.reply = parseResult.reply
    }

    return c.json(response)
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error)
    return c.json({
      success: false,
      hasEvents: true,
      error: `Event processing failed for ${integrationName}: ${message}`,
    } satisfies ShardEventProcessResponse, 500)
  }
})

export default app
