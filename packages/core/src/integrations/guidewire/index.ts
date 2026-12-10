import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'
import { normalizePublicHttpsServiceUrl } from '../url-safety'

type JsonObject = Record<string, unknown>
type GuidewireAuth = { accessToken: string; baseUrl: string }

function isObject(value: unknown): value is JsonObject {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function parseObject(value: unknown, label: string): JsonObject {
  if (isObject(value)) return value
  if (typeof value === 'string' && value.trim()) {
    const parsed = JSON.parse(value) as unknown
    if (isObject(parsed)) return parsed
  }
  throw new Error(`${label} must be a JSON object.`)
}

function normalizeBaseUrl(value: string) {
  return normalizePublicHttpsServiceUrl(value, 'Guidewire Cloud API Base URL')
}

function safePath(path: string) {
  if (!path?.trim().startsWith('/')) throw new Error('Guidewire API path must start with /.')
  if (path.includes('://')) throw new Error('Guidewire API path must be relative to the configured base URL.')
  return path
}

function addQuery(url: URL, query: JsonObject = {}) {
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value))
  }
}

async function guidewireRequest(auth: unknown, path: string, options: { method?: string; query?: JsonObject; body?: JsonObject } = {}) {
  const props = customAuthProps<GuidewireAuth>(auth, 'Guidewire authentication')
  if (!props.accessToken?.trim()) throw new Error('Guidewire bearer access token is required.')
  if (!props.baseUrl?.trim()) throw new Error('Guidewire Cloud API Base URL is required.')
  const url = new URL(`${normalizeBaseUrl(props.baseUrl)}${safePath(path)}`)
  addQuery(url, options.query)
  const method = options.method ?? 'GET'
  const response = await fetch(url.toString(), {
    method,
    headers: {
      Authorization: `Bearer ${props.accessToken.trim()}`,
      Accept: 'application/json',
      ...(method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(options.body && method !== 'GET' ? { body: JSON.stringify(options.body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : null
  if (!response.ok) throw new Error(`Guidewire Cloud API error (${response.status}): ${text || response.statusText}`)
  return data
}

function pathAction(name: string, displayName: string, description: string, method = 'GET', hasBody = false) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      path: Property.ShortText({ displayName: 'API Path', description: 'Path relative to the configured Guidewire app API base URL, for example /accounts or /claims/{claimId}.', required: true }),
      query: Property.Json({ displayName: 'Query Parameters', required: false }),
      ...(hasBody ? { body: Property.Json({ displayName: 'Body', required: true }) } : {}),
    },
    async run(context) {
      const props = context.propsValue as { path: string; query?: unknown; body?: unknown }
      return guidewireRequest(context.auth, props.path, {
        method,
        query: props.query ? parseObject(props.query, 'Query Parameters') : undefined,
        body: hasBody ? parseObject(props.body, 'Body') : undefined,
      })
    },
  })
}

const listRecordsAction = pathAction('list_records', 'List Records', 'List records from a specific Guidewire Cloud API endpoint with narrow query parameters.')
const getRecordAction = pathAction('get_record', 'Get Record', 'Get one Guidewire Cloud API resource by a full relative path.')
const createRecordAction = pathAction('create_record', 'Create Record', 'Create a resource through a specific Guidewire Cloud API endpoint.', 'POST', true)
const updateRecordAction = pathAction('update_record', 'Update Record', 'Patch a resource through a specific Guidewire Cloud API endpoint.', 'PATCH', true)
const deleteRecordAction = pathAction('delete_record', 'Delete Record', 'Delete a resource through a specific Guidewire Cloud API endpoint when your tenant API supports deletion.', 'DELETE')

const getOpenApiDefinitionAction = createAction({
  name: 'get_openapi_definition',
  displayName: 'Get OpenAPI Definition',
  description: 'Fetch the OpenAPI definition for the configured Guidewire API base URL.',
  requireAuth: true,
  props: {},
  async run(context) {
    return guidewireRequest(context.auth, '/openapi.json')
  },
})

const recordsChangedTrigger = createTrigger({
  name: 'records_changed',
  displayName: 'Records Changed',
  description: 'Poll a tenant-specific Guidewire list endpoint with an updated-since query parameter after an initial baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    path: Property.ShortText({ displayName: 'List API Path', required: true }),
    updatedSinceParameter: Property.ShortText({ displayName: 'Updated Since Query Parameter', required: false, defaultValue: 'updatedSince' }),
    recordsKey: Property.ShortText({ displayName: 'Records Array Key', required: false, defaultValue: 'data' }),
  },
  sampleData: { id: 'record_123', updatedTime: '2026-06-22T12:00:00Z' },
  async onEnable(context) {
    await context.store.put(`guidewire:${context.propsValue.path}:lastPoll`, new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete(`guidewire:${context.propsValue.path}:lastPoll`)
  },
  async run(context) {
    const props = context.propsValue as { path: string; updatedSinceParameter?: string; recordsKey?: string }
    const key = `guidewire:${props.path}:lastPoll`
    const lastPoll = String((await context.store.get(key)) || new Date().toISOString())
    const now = new Date().toISOString()
    const result = await guidewireRequest(context.auth, props.path, { query: { [props.updatedSinceParameter || 'updatedSince']: lastPoll } })
    await context.store.put(key, now)
    if (Array.isArray(result)) return result
    if (isObject(result) && Array.isArray(result[props.recordsKey || 'data'])) return result[props.recordsKey || 'data'] as unknown[]
    return []
  },
})

export const guidewire = createPiece({
  displayName: 'Guidewire Cloud',
  description: 'Operate tenant-specific Guidewire InsuranceSuite Cloud APIs for policy, billing, claim, account, and activity workflows.',
  logoUrl: 'https://weavz.io/integrations/guidewire.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.CustomAuth({
    displayName: 'Guidewire Bearer Token',
    description: 'Use a Guidewire Cloud bearer token and an application API base URL such as a PolicyCenter or ClaimCenter /rest/.../v1 URL.',
    required: true,
    props: {
      accessToken: PieceAuth.SecretText({ displayName: 'Bearer Access Token', required: true }),
      baseUrl: Property.ShortText({ displayName: 'Cloud API Base URL', required: true }),
    },
  }),
  actions: [getOpenApiDefinitionAction, listRecordsAction, getRecordAction, createRecordAction, updateRecordAction, deleteRecordAction],
  triggers: [recordsChangedTrigger],
})
