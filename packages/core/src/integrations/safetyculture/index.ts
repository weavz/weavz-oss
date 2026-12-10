import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

type JsonObject = Record<string, unknown>
type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'

const BASE_URL = 'https://api.safetyculture.io'

function hasValue(value: unknown) {
  return value !== undefined && value !== null && value !== ''
}

function parseJsonObject(value: unknown, fieldName: string): JsonObject {
  if (!hasValue(value)) return {}
  const parsed = typeof value === 'string' ? JSON.parse(value) : value
  if (!parsed || Array.isArray(parsed) || typeof parsed !== 'object') throw new Error(`${fieldName} must be a JSON object.`)
  return parsed as JsonObject
}

function appendQuery(path: string, query: JsonObject = {}) {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (!hasValue(value)) continue
    if (Array.isArray(value)) {
      for (const item of value) if (hasValue(item)) search.append(key, String(item))
      continue
    }
    search.set(key, String(value))
  }
  const qs = search.toString()
  return qs ? `${path}?${qs}` : path
}

async function safetyCultureRequest(auth: unknown, path: string, method: HttpMethod = 'GET', body?: JsonObject, query?: JsonObject) {
  const token = secretTextValue(auth, 'SafetyCulture API token')
  const response = await fetch(`${BASE_URL}${appendQuery(path, query)}`, {
    method,
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${token}`,
      ...(method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : { success: true }
  if (!response.ok) throw new Error(`SafetyCulture API error (${response.status}): ${text || response.statusText}`)
  return data
}

function extractRecords(result: unknown): JsonObject[] {
  if (Array.isArray(result)) return result as JsonObject[]
  if (!result || typeof result !== 'object') return []
  const value = result as JsonObject
  for (const key of ['audits', 'actions', 'assets', 'templates', 'users', 'webhooks', 'data', 'items', 'results']) {
    if (Array.isArray(value[key])) return value[key] as JsonObject[]
  }
  return []
}

function recordTime(record: JsonObject) {
  for (const key of ['modified_at', 'modifiedAt', 'updated_at', 'updatedAt', 'created_at', 'createdAt']) {
    const value = record[key]
    if (typeof value === 'string' || typeof value === 'number') {
      const time = new Date(value).getTime()
      if (!Number.isNaN(time)) return time
    }
  }
  return 0
}

const searchInspectionsAction = createAction({
  name: 'search_inspections',
  displayName: 'Search Inspections',
  description: 'Search SafetyCulture inspections using documented audit search fields and modified_after filters.',
  requireAuth: true,
  props: {
    field: Property.ShortText({ displayName: 'Fields', description: 'Comma-separated fields; audit_id is required by the API.', required: false, defaultValue: 'audit_id,modified_at' }),
    modified_after: Property.ShortText({ displayName: 'Modified After', description: 'RFC3339 timestamp.', required: false }),
    archived: Property.Checkbox({ displayName: 'Archived', required: false }),
    completed: Property.Checkbox({ displayName: 'Completed', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { field?: string; modified_after?: string; archived?: boolean; completed?: boolean; limit?: number }
    return safetyCultureRequest(context.auth, '/audits/search', 'GET', undefined, {
      field: (props.field || 'audit_id,modified_at').split(',').map(value => value.trim()).filter(Boolean),
      modified_after: props.modified_after,
      archived: props.archived,
      completed: props.completed,
      limit: props.limit,
    })
  },
})

const getInspectionAction = createAction({
  name: 'get_inspection',
  displayName: 'Get Inspection',
  description: 'Get a SafetyCulture inspection by audit ID.',
  requireAuth: true,
  props: { auditId: Property.ShortText({ displayName: 'Audit ID', required: true }) },
  async run(context) {
    const { auditId } = context.propsValue as { auditId: string }
    return safetyCultureRequest(context.auth, `/audits/${encodeURIComponent(auditId)}`)
  },
})

const startInspectionAction = createAction({
  name: 'start_inspection',
  displayName: 'Start Inspection',
  description: 'Start a SafetyCulture inspection from a template with optional prefilled responses.',
  requireAuth: true,
  props: { body: Property.Json({ displayName: 'Body', description: 'Documented /audits start-inspection request body.', required: true }) },
  async run(context) {
    return safetyCultureRequest(context.auth, '/audits', 'POST', parseJsonObject(context.propsValue.body, 'Body'))
  },
})

const shareInspectionAction = createAction({
  name: 'share_inspection',
  displayName: 'Share Inspection',
  description: 'Share a SafetyCulture inspection with users or groups using the documented access payload.',
  requireAuth: true,
  props: {
    auditId: Property.ShortText({ displayName: 'Audit ID', required: true }),
    body: Property.Json({ displayName: 'Body', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { auditId: string; body: unknown }
    return safetyCultureRequest(context.auth, `/audits/${encodeURIComponent(props.auditId)}/share`, 'POST', parseJsonObject(props.body, 'Body'))
  },
})

function jsonBodyAction(name: string, displayName: string, method: HttpMethod, path: string) {
  return createAction({
    name,
    displayName,
    description: `${displayName} in SafetyCulture using the documented JSON request body.`,
    requireAuth: true,
    props: { body: Property.Json({ displayName: 'Body', required: true }) },
    async run(context) {
      return safetyCultureRequest(context.auth, path, method, parseJsonObject(context.propsValue.body, 'Body'))
    },
  })
}

function idJsonAction(name: string, displayName: string, method: HttpMethod, path: string) {
  return createAction({
    name,
    displayName,
    description: `${displayName} in SafetyCulture by exact ID.`,
    requireAuth: true,
    props: {
      id: Property.ShortText({ displayName: 'ID', required: true }),
      body: Property.Json({ displayName: 'Body', required: false }),
    },
    async run(context) {
      const props = context.propsValue as { id: string; body?: unknown }
      return safetyCultureRequest(context.auth, path.replace('{id}', encodeURIComponent(props.id)), method, hasValue(props.body) ? parseJsonObject(props.body, 'Body') : undefined)
    },
  })
}

const modifiedInspectionTrigger = createTrigger({
  name: 'inspection_modified',
  displayName: 'Inspection Modified',
  description: 'Poll SafetyCulture inspections modified since the previous run after an initial baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: { audit_id: 'audit_123', modified_at: '2026-06-22T00:00:00Z' },
  async onEnable(context) {
    await context.store.put('inspections:lastPoll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('inspections:lastPoll')
  },
  async run(context) {
    const lastPoll = (await context.store.get('inspections:lastPoll') as string) || new Date().toISOString()
    const result = await safetyCultureRequest(context.auth, '/audits/search', 'GET', undefined, {
      field: ['audit_id', 'modified_at'],
      modified_after: lastPoll,
    })
    await context.store.put('inspections:lastPoll', new Date().toISOString())
    const since = new Date(lastPoll).getTime()
    return extractRecords(result).filter(record => recordTime(record) > since)
  },
})

export const safetyculture = createPiece({
  displayName: 'SafetyCulture',
  description: 'Safety, inspection, action, asset, maintenance, and webhook operations for SafetyCulture.',
  logoUrl: 'https://weavz.io/integrations/safetyculture.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.SecretText({
    displayName: 'SafetyCulture API Token',
    description: 'Use a user or service user API token from SafetyCulture account settings.',
    required: true,
  }),
  actions: [
    searchInspectionsAction,
    getInspectionAction,
    startInspectionAction,
    shareInspectionAction,
    jsonBodyAction('list_actions', 'List Actions', 'POST', '/tasks/v1/actions/list'),
    jsonBodyAction('create_action', 'Create Action', 'POST', '/tasks/v1/actions'),
    idJsonAction('get_action', 'Get Action', 'GET', '/tasks/v1/actions/{id}'),
    idJsonAction('update_action_status', 'Update Action Status', 'PUT', '/tasks/v1/actions/{id}/status'),
    idJsonAction('update_action_priority', 'Update Action Priority', 'PUT', '/tasks/v1/actions/{id}/priority'),
    idJsonAction('delete_actions', 'Delete Actions', 'DELETE', '/tasks/v1/actions/{id}'),
    jsonBodyAction('list_assets', 'List Assets', 'POST', '/assets/v1/assets/list'),
    jsonBodyAction('create_asset', 'Create Asset', 'POST', '/assets/v1/assets'),
    idJsonAction('get_asset', 'Get Asset', 'GET', '/assets/v1/assets/{id}'),
    idJsonAction('update_asset', 'Update Asset', 'PATCH', '/assets/v1/assets/{id}'),
    idJsonAction('delete_asset', 'Delete Asset', 'DELETE', '/assets/v1/assets/{id}'),
    jsonBodyAction('create_webhook', 'Create Webhook', 'POST', '/webhooks/v1/webhooks'),
    jsonBodyAction('list_webhooks', 'List Webhooks', 'GET', '/webhooks/v1/webhooks'),
    idJsonAction('get_webhook', 'Get Webhook', 'GET', '/webhooks/v1/webhooks/{id}'),
    idJsonAction('delete_webhook', 'Delete Webhook', 'DELETE', '/webhooks/v1/webhooks/{id}'),
  ],
  triggers: [modifiedInspectionTrigger],
})
