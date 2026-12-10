import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { normalizePublicHttpsServiceUrl } from '../url-safety'

type NangoAuth = {
  apiKey?: string
  baseUrl?: string
}

const defaultBaseUrl = 'https://api.nango.dev'

const auth = PieceAuth.CustomAuth({
  required: true,
  description: 'Use a Nango environment API key. The default API base URL is https://api.nango.dev.',
  props: {
    apiKey: PieceAuth.SecretText({ displayName: 'Environment API Key', required: true }),
    baseUrl: Property.ShortText({ displayName: 'API Base URL', required: false, defaultValue: 'https://api.nango.dev' }),
  },
  validate: async ({ auth }) => {
    try {
      await nangoRequest(auth, 'GET', '/connections', { limit: 1 })
      return { valid: true }
    } catch (error) {
      return { valid: false, error: error instanceof Error ? error.message : 'Failed to validate Nango credentials.' }
    }
  },
})

function getAuth(value: unknown): Required<NangoAuth> {
  const props = value && typeof value === 'object' && 'props' in value ? (value as { props?: NangoAuth }).props : value as NangoAuth | undefined
  if (!props?.apiKey) throw new Error('Nango API key is required.')
  return {
    apiKey: props.apiKey,
    baseUrl: normalizePublicHttpsServiceUrl(props.baseUrl, 'Nango API Base URL', defaultBaseUrl),
  }
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function queryString(query?: Record<string, unknown>): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query ?? {})) {
    if (!hasValue(value)) continue
    if (Array.isArray(value)) value.forEach((item) => params.append(key, String(item)))
    else params.set(key, String(value))
  }
  const text = params.toString()
  return text ? `?${text}` : ''
}

async function nangoRequest(authValue: unknown, method: string, path: string, query?: Record<string, unknown>, body?: Record<string, unknown>, extraHeaders?: Record<string, string>) {
  const auth = getAuth(authValue)
  const response = await fetch(`${auth.baseUrl}${path}${queryString(query)}`, {
    method,
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${auth.apiKey}`,
      ...(method === 'GET' ? {} : { 'Content-Type': 'application/json' }),
      ...extraHeaders,
    },
    ...(method === 'GET' ? {} : { body: JSON.stringify(body ?? {}) }),
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`Nango API error (${response.status}): ${text}`)
  if (!text) return { success: true }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

const listConnections = createAction({
  name: 'list_connections',
  displayName: 'List Connections',
  description: 'List Nango connections without credentials, optionally filtered by tags.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    page: Property.Number({ displayName: 'Page', required: false }),
    tags: Property.Object({ displayName: 'Tag Filters', description: 'Connection tag filters as key/value pairs.', required: false }),
  },
  async run(context) {
    const { tags, ...query } = context.propsValue as { tags?: Record<string, unknown> } & Record<string, unknown>
    const tagQuery = Object.fromEntries(Object.entries(tags ?? {}).map(([key, value]) => [`tags[${key}]`, value]))
    return nangoRequest(context.auth, 'GET', '/connections', { ...query, ...tagQuery })
  },
})

const getConnection = createAction({
  name: 'get_connection',
  displayName: 'Get Connection',
  description: 'Get a Nango connection and let Nango refresh credentials if needed.',
  requireAuth: true,
  props: {
    connectionId: Property.ShortText({ displayName: 'Connection ID', required: true }),
    providerConfigKey: Property.ShortText({ displayName: 'Provider Config Key', required: true }),
    forceRefresh: Property.Checkbox({ displayName: 'Force Refresh', required: false }),
  },
  async run(context) {
    const { connectionId, providerConfigKey, forceRefresh } = context.propsValue as { connectionId: string; providerConfigKey: string; forceRefresh?: boolean }
    return nangoRequest(context.auth, 'GET', `/connections/${encodeURIComponent(connectionId)}`, { provider_config_key: providerConfigKey, forceRefresh })
  },
})

const deleteConnection = createAction({
  name: 'delete_connection',
  displayName: 'Delete Connection',
  description: 'Delete a Nango connection.',
  requireAuth: true,
  props: {
    connectionId: Property.ShortText({ displayName: 'Connection ID', required: true }),
    providerConfigKey: Property.ShortText({ displayName: 'Provider Config Key', required: true }),
  },
  async run(context) {
    const { connectionId, providerConfigKey } = context.propsValue as { connectionId: string; providerConfigKey: string }
    return nangoRequest(context.auth, 'DELETE', `/connections/${encodeURIComponent(connectionId)}`, { provider_config_key: providerConfigKey })
  },
})

const setConnectionMetadata = createAction({
  name: 'set_connection_metadata',
  displayName: 'Set Connection Metadata',
  description: 'Replace metadata on a Nango connection or set of connections.',
  requireAuth: true,
  props: {
    providerConfigKey: Property.ShortText({ displayName: 'Provider Config Key', required: true }),
    connectionId: Property.ShortText({ displayName: 'Connection ID', description: 'Single connection ID. Use Connection IDs for multiple updates.', required: false }),
    connectionIds: Property.Array({ displayName: 'Connection IDs', description: 'Optional list of connection IDs for bulk metadata update.', required: false }),
    metadata: Property.Json({ displayName: 'Metadata', required: true }),
  },
  async run(context) {
    const { providerConfigKey, connectionId, connectionIds, metadata } = context.propsValue as {
      providerConfigKey: string
      connectionId?: string
      connectionIds?: string[]
      metadata: Record<string, unknown>
    }
    return nangoRequest(context.auth, 'POST', '/connections/metadata', undefined, {
      provider_config_key: providerConfigKey,
      connection_id: connectionIds?.length ? connectionIds : connectionId,
      metadata,
    })
  },
})

function syncAction(name: string, displayName: string, endpoint: string, description: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      providerConfigKey: Property.ShortText({ displayName: 'Provider Config Key', required: true }),
      connectionId: Property.ShortText({ displayName: 'Connection ID', required: false }),
      syncs: Property.Array({ displayName: 'Sync Names', description: 'Use ["*"] when the endpoint supports all syncs.', required: true }),
      reset: Property.Checkbox({ displayName: 'Reset Checkpoint', required: false }),
      emptyCache: Property.Checkbox({ displayName: 'Empty Cache', required: false }),
    },
    async run(context) {
      const { providerConfigKey, connectionId, syncs, reset, emptyCache } = context.propsValue as {
        providerConfigKey: string
        connectionId?: string
        syncs: string[]
        reset?: boolean
        emptyCache?: boolean
      }
      return nangoRequest(context.auth, 'POST', `/sync/${endpoint}`, undefined, {
        provider_config_key: providerConfigKey,
        connection_id: connectionId,
        syncs,
        opts: reset || emptyCache ? { reset, emptyCache } : undefined,
      })
    },
  })
}

const getRecords = createAction({
  name: 'get_records',
  displayName: 'Get Sync Records',
  description: 'Fetch cached records for a Nango sync with cursor pagination.',
  requireAuth: true,
  props: {
    providerConfigKey: Property.ShortText({ displayName: 'Provider Config Key', required: true }),
    connectionId: Property.ShortText({ displayName: 'Connection ID', required: true }),
    model: Property.ShortText({ displayName: 'Model', description: 'Nango model name emitted by the sync.', required: true }),
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
    filter: Property.StaticDropdown({
      displayName: 'Filter',
      required: false,
      options: { options: ['added', 'updated', 'deleted'].map((value) => ({ label: value, value })) },
    }),
  },
  async run(context) {
    const { providerConfigKey, connectionId, ...query } = context.propsValue as { providerConfigKey: string; connectionId: string } & Record<string, unknown>
    return nangoRequest(context.auth, 'GET', '/records', { provider_config_key: providerConfigKey, connection_id: connectionId, ...query })
  },
})

const triggerAction = createAction({
  name: 'trigger_action',
  displayName: 'Trigger Action',
  description: 'Trigger a deployed Nango action for a connection.',
  requireAuth: true,
  props: {
    providerConfigKey: Property.ShortText({ displayName: 'Provider Config Key', required: true }),
    connectionId: Property.ShortText({ displayName: 'Connection ID', required: true }),
    actionName: Property.ShortText({ displayName: 'Action Name', required: true }),
    input: Property.Json({ displayName: 'Input', required: false }),
    async: Property.Checkbox({ displayName: 'Run Asynchronously', required: false }),
    maxRetries: Property.Number({ displayName: 'Max Retries', required: false }),
  },
  async run(context) {
    const { providerConfigKey, connectionId, actionName, input, async, maxRetries } = context.propsValue as {
      providerConfigKey: string
      connectionId: string
      actionName: string
      input?: Record<string, unknown>
      async?: boolean
      maxRetries?: number
    }
    return nangoRequest(context.auth, 'POST', '/action/trigger', undefined, { action_name: actionName, input: input ?? {} }, {
      'Provider-Config-Key': providerConfigKey,
      'Connection-Id': connectionId,
      ...(async ? { 'X-Async': 'true' } : {}),
      ...(maxRetries !== undefined ? { 'X-Max-Retries': String(maxRetries) } : {}),
    })
  },
})

export const nango = createPiece({
  displayName: 'Nango',
  description: 'Operate Nango connections, syncs, records, and deployed actions.',
  logoUrl: 'https://weavz.io/integrations/nango.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS, PieceCategory.PRODUCTIVITY],
  auth,
  actions: [
    listConnections,
    getConnection,
    deleteConnection,
    setConnectionMetadata,
    syncAction('trigger_syncs', 'Trigger Syncs', 'trigger', 'Run one-off Nango syncs.'),
    syncAction('start_syncs', 'Start Syncs', 'start', 'Start scheduled Nango syncs.'),
    syncAction('pause_syncs', 'Pause Syncs', 'pause', 'Pause scheduled Nango syncs.'),
    getRecords,
    triggerAction,
  ],
  triggers: [],
})
