import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
type JsonObject = Record<string, unknown>

const BASE_URL = 'https://api.farmbrite.com/v1'

const RESOURCE_OPTIONS = [
  { label: 'Animals', value: 'animals' },
  { label: 'Contacts', value: 'contacts' },
  { label: 'Crops', value: 'crops' },
  { label: 'Equipment', value: 'equipment' },
  { label: 'Harvests', value: 'harvests' },
  { label: 'Inventory Types', value: 'inventory_types' },
  { label: 'Orders', value: 'orders' },
  { label: 'Tasks', value: 'tasks' },
  { label: 'Treatments', value: 'treatments' },
]

function clean(input: JsonObject = {}) {
  return Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined && value !== null && value !== ''))
}

function queryString(query?: JsonObject) {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(clean(query))) params.set(key, String(value))
  const serialized = params.toString()
  return serialized ? `?${serialized}` : ''
}

async function readResponse(response: Response) {
  const text = await response.text()
  if (!text) return { success: response.ok, status: response.status }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

async function farmbriteRequest(auth: unknown, path: string, method: HttpMethod = 'GET', body?: JsonObject, query?: JsonObject) {
  const token = secretTextValue(auth, 'Farmbrite personal access token')
  const response = await fetch(`${BASE_URL}${path}${queryString(query)}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
      ...(body !== undefined && method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body !== undefined && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await readResponse(response)
  if (!response.ok) throw new Error(`Farmbrite API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

function resourcePath(resource: string, id?: string) {
  return id ? `/${resource}/${encodeURIComponent(id)}` : `/${resource}`
}

function itemsFrom(data: unknown): unknown[] {
  if (Array.isArray(data)) return data
  if (data && typeof data === 'object') {
    const record = data as Record<string, unknown>
    for (const key of ['data', 'items', 'records', 'results']) {
      if (Array.isArray(record[key])) return record[key] as unknown[]
    }
  }
  return []
}

const listRecordsAction = createAction({
  name: 'list_records',
  displayName: 'List Records',
  description: 'List Farmbrite records such as livestock, crops, harvests, inventory, orders, tasks, equipment, treatments, or contacts.',
  requireAuth: true,
  props: {
    resource: Property.StaticDropdown({ displayName: 'Resource', required: true, options: { options: RESOURCE_OPTIONS } }),
    query: Property.Json({ displayName: 'Query Parameters', required: false }),
  },
  async run(context) {
    const { resource, query } = context.propsValue as unknown as { resource: string; query?: JsonObject }
    return farmbriteRequest(context.auth, resourcePath(resource), 'GET', undefined, query)
  },
})

const getRecordAction = createAction({
  name: 'get_record',
  displayName: 'Get Record',
  description: 'Get a Farmbrite record by ID.',
  requireAuth: true,
  props: {
    resource: Property.StaticDropdown({ displayName: 'Resource', required: true, options: { options: RESOURCE_OPTIONS } }),
    recordId: Property.ShortText({ displayName: 'Record ID', required: true }),
  },
  async run(context) {
    const { resource, recordId } = context.propsValue as unknown as { resource: string; recordId: string }
    return farmbriteRequest(context.auth, resourcePath(resource, recordId))
  },
})

const writeRecordAction = (name: string, displayName: string, method: 'POST' | 'PUT' | 'PATCH') => createAction({
  name,
  displayName,
  description: `${displayName} in Farmbrite.`,
  requireAuth: true,
  props: {
    resource: Property.StaticDropdown({ displayName: 'Resource', required: true, options: { options: RESOURCE_OPTIONS } }),
    recordId: Property.ShortText({ displayName: 'Record ID', description: 'Required for update actions.', required: method !== 'POST' }),
    body: Property.Json({ displayName: 'Request Body', required: true }),
  },
  async run(context) {
    const { resource, recordId, body } = context.propsValue as unknown as { resource: string; recordId?: string; body: JsonObject }
    return farmbriteRequest(context.auth, resourcePath(resource, recordId), method, body)
  },
})

const deleteRecordAction = createAction({
  name: 'delete_record',
  displayName: 'Delete Record',
  description: 'Delete a Farmbrite record by ID.',
  requireAuth: true,
  props: {
    resource: Property.StaticDropdown({ displayName: 'Resource', required: true, options: { options: RESOURCE_OPTIONS } }),
    recordId: Property.ShortText({ displayName: 'Record ID', required: true }),
  },
  async run(context) {
    const { resource, recordId } = context.propsValue as unknown as { resource: string; recordId: string }
    return farmbriteRequest(context.auth, resourcePath(resource, recordId), 'DELETE')
  },
})

const inventoryMovementAction = (name: string, displayName: string) => createAction({
  name,
  displayName,
  description: `${displayName} for a Farmbrite inventory type.`,
  requireAuth: true,
  props: {
    inventoryTypeId: Property.ShortText({ displayName: 'Inventory Type ID', required: true }),
    body: Property.Json({ displayName: 'Movement Body', required: true }),
  },
  async run(context) {
    const { inventoryTypeId, body } = context.propsValue as unknown as { inventoryTypeId: string; body: JsonObject }
    const movement = name === 'add_inventory' ? 'add' : 'remove'
    return farmbriteRequest(context.auth, `/inventory_types/${encodeURIComponent(inventoryTypeId)}/${movement}`, 'POST', body)
  },
})

const newOrUpdatedRecordTrigger = createTrigger({
  name: 'new_or_updated_record',
  displayName: 'New or Updated Record',
  description: 'Poll Farmbrite for new or recently updated records in a selected resource.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    resource: Property.StaticDropdown({ displayName: 'Resource', required: true, options: { options: RESOURCE_OPTIONS } }),
    query: Property.Json({ displayName: 'Query Parameters', required: false }),
  },
  sampleData: { id: 'record-id', updated_at: '2026-06-22T00:00:00Z' },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable() {},
  async run(context) {
    const props = context.propsValue as unknown as { resource: string; query?: JsonObject }
    const lastPoll = ((await context.store.get('lastPoll')) as string | undefined) ?? new Date(0).toISOString()
    const now = new Date().toISOString()
    const data = await farmbriteRequest(context.auth, resourcePath(props.resource), 'GET', undefined, props.query)
    await context.store.put('lastPoll', now)
    return itemsFrom(data).filter((item) => {
      if (!item || typeof item !== 'object') return false
      const record = item as Record<string, unknown>
      const stamp = String(record.updated_at ?? record.updatedAt ?? record.modified_at ?? record.created_at ?? '')
      return stamp ? new Date(stamp) > new Date(lastPoll) : false
    })
  },
})

export const farmbrite = createPiece({
  displayName: 'Farmbrite',
  description: 'Farm and ranch operations for livestock, crops, harvests, inventory, orders, tasks, equipment, treatments, and contacts.',
  auth: PieceAuth.SecretText({
    displayName: 'Personal Access Token',
    description: 'Farmbrite personal access token.',
    required: true,
  }),
  minimumSupportedRelease: '0.0.1',
  logoUrl: 'https://weavz.io/integrations/farmbrite.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  actions: [
    listRecordsAction,
    getRecordAction,
    writeRecordAction('create_record', 'Create Record', 'POST'),
    writeRecordAction('update_record', 'Update Record', 'PUT'),
    writeRecordAction('patch_record', 'Patch Record', 'PATCH'),
    deleteRecordAction,
    inventoryMovementAction('add_inventory', 'Add Inventory'),
    inventoryMovementAction('remove_inventory', 'Remove Inventory'),
  ],
  triggers: [newOrUpdatedRecordTrigger],
})
