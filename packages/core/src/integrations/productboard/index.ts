import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://api.productboard.com/v2'
const MAX_LIMIT = 100

// Official Productboard REST API v2 docs checked 2026-06-21:
// https://developer.productboard.com/reference/introduction and https://developer.productboard.com/llms.txt

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function parseJsonObject(value: unknown, label: string): JsonObject | undefined {
  if (!hasValue(value)) return undefined
  if (typeof value === 'object' && !Array.isArray(value)) return value as JsonObject
  throw new Error(`${label} must be a JSON object.`)
}

function parseJsonArray(value: unknown, label: string): unknown[] | undefined {
  if (!hasValue(value)) return undefined
  if (Array.isArray(value)) return value
  throw new Error(`${label} must be a JSON array.`)
}

function compact(values: JsonObject): JsonObject {
  const output: JsonObject = {}
  for (const [key, value] of Object.entries(values)) {
    if (!hasValue(value)) continue
    if (Array.isArray(value) && value.length === 0) continue
    output[key] = value
  }
  return output
}

function isJsonObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function nestedId(value: unknown): string | undefined {
  if (!isJsonObject(value)) return undefined
  const direct = value.id
  if (typeof direct === 'string' && direct) return direct
  const data = value.data
  if (isJsonObject(data) && typeof data.id === 'string' && data.id) return data.id
  return undefined
}

function limitValue(value: unknown, defaultValue = 50): number {
  const number = Number(value ?? defaultValue)
  if (!Number.isFinite(number)) return defaultValue
  return Math.max(1, Math.min(MAX_LIMIT, Math.trunc(number)))
}

function appendQuery(path: string, query?: JsonObject): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query ?? {})) {
    if (!hasValue(value)) continue
    if (Array.isArray(value)) {
      for (const item of value) if (hasValue(item)) params.append(key, String(item))
      continue
    }
    params.set(key, String(value))
  }
  const search = params.toString()
  return search ? `${path}?${search}` : path
}

async function readResponse(response: Response): Promise<unknown> {
  if (response.status === 204) return { success: true }
  const text = await response.text()
  if (!text) return { success: true, status: response.status }
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

async function productboardRequest(auth: unknown, path: string, method = 'GET', body?: unknown): Promise<unknown> {
  const token = secretTextValue(auth, 'Productboard API token')
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  })
  const data = await readResponse(response)
  if (!response.ok) {
    throw new Error(`Productboard API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  }
  return data
}

const entityType = Property.StaticDropdown({
  displayName: 'Entity Type',
  required: true,
  options: { options: [
    { label: 'Feature', value: 'feature' },
    { label: 'Subfeature', value: 'subfeature' },
    { label: 'Product', value: 'product' },
    { label: 'Component', value: 'component' },
    { label: 'Initiative', value: 'initiative' },
    { label: 'Objective', value: 'objective' },
    { label: 'Key Result', value: 'keyResult' },
    { label: 'Release', value: 'release' },
    { label: 'Release Group', value: 'releaseGroup' },
  ] },
})

const listEntitiesAction = createAction({
  name: 'list_entities',
  displayName: 'List Entities',
  description: 'List Productboard product-management entities with cursor pagination.',
  requireAuth: true,
  props: {
    type: entityType,
    pageCursor: Property.ShortText({ displayName: 'Page Cursor', required: false }),
    fields: Property.Array({ displayName: 'Fields', description: 'Optional field IDs or all.', required: false }),
    parentId: Property.ShortText({ displayName: 'Parent ID', required: false }),
    status: Property.ShortText({ displayName: 'Status', required: false }),
    updatedFrom: Property.ShortText({ displayName: 'Updated From', description: 'ISO 8601 date-time filter.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return productboardRequest(context.auth, appendQuery('/entities', {
      'type[]': props.type,
      pageCursor: props.pageCursor,
      fields: props.fields,
      'parent[id]': props.parentId,
      status: props.status,
      updatedFrom: props.updatedFrom,
    }))
  },
})

const searchEntitiesAction = createAction({
  name: 'search_entities',
  displayName: 'Search Entities',
  description: 'Search Productboard entities with the v2 search payload.',
  requireAuth: true,
  props: {
    type: entityType,
    searchPayload: Property.Json({ displayName: 'Search Payload', description: 'Body data for POST /v2/entities/search.', required: false }),
    pageCursor: Property.ShortText({ displayName: 'Page Cursor', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return productboardRequest(context.auth, appendQuery('/entities/search', { pageCursor: props.pageCursor }), 'POST', {
      data: {
        type: props.type,
        ...parseJsonObject(props.searchPayload, 'Search Payload'),
      },
    })
  },
})

const getEntityAction = createAction({
  name: 'get_entity',
  displayName: 'Get Entity',
  description: 'Get a Productboard entity by UUID.',
  requireAuth: true,
  props: {
    entityId: Property.ShortText({ displayName: 'Entity ID', required: true }),
    fields: Property.Array({ displayName: 'Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return productboardRequest(context.auth, appendQuery(`/entities/${encodeURIComponent(String(props.entityId))}`, { fields: props.fields }))
  },
})

const createEntityAction = createAction({
  name: 'create_entity',
  displayName: 'Create Entity',
  description: 'Create a Productboard feature, initiative, objective, release, or related entity.',
  requireAuth: true,
  props: {
    type: entityType,
    fields: Property.Json({ displayName: 'Fields', description: 'Productboard fields object. Use configurations to discover required fields.', required: true }),
    metadata: Property.Json({ displayName: 'Metadata', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return productboardRequest(context.auth, '/entities', 'POST', {
      data: compact({
        type: props.type,
        fields: parseJsonObject(props.fields, 'Fields') ?? {},
        metadata: parseJsonObject(props.metadata, 'Metadata'),
      }),
    })
  },
})

const updateEntityAction = createAction({
  name: 'update_entity',
  displayName: 'Update Entity',
  description: 'Update a Productboard entity with fields or patch operations.',
  requireAuth: true,
  props: {
    entityId: Property.ShortText({ displayName: 'Entity ID', required: true }),
    fields: Property.Json({ displayName: 'Fields', required: false }),
    patch: Property.Json({ displayName: 'Patch Operations', description: 'Array of Productboard patch operations.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const fields = parseJsonObject(props.fields, 'Fields')
    const patch = parseJsonArray(props.patch, 'Patch Operations')
    if (fields && patch) throw new Error('Provide either fields or patch operations, not both.')
    return productboardRequest(context.auth, `/entities/${encodeURIComponent(String(props.entityId))}`, 'PATCH', {
      data: compact({ fields, patch }),
    })
  },
})

const deleteEntityAction = createAction({
  name: 'delete_entity',
  displayName: 'Delete Entity',
  description: 'Permanently delete a Productboard entity by UUID. Child entities may be cascaded by Productboard.',
  requireAuth: true,
  props: {
    entityId: Property.ShortText({ displayName: 'Entity ID', required: true }),
  },
  async run(context) {
    const { entityId } = context.propsValue as { entityId: string }
    return productboardRequest(context.auth, `/entities/${encodeURIComponent(entityId)}`, 'DELETE')
  },
})

const listNotesAction = createAction({
  name: 'list_notes',
  displayName: 'List Notes',
  description: 'List Productboard notes with cursor, status, type, source, and date filters.',
  requireAuth: true,
  props: {
    pageCursor: Property.ShortText({ displayName: 'Page Cursor', required: false }),
    type: Property.Array({ displayName: 'Note Types', description: 'textNote, conversationNote, or opportunityNote.', required: false }),
    archived: Property.Checkbox({ displayName: 'Archived', required: false }),
    processed: Property.Checkbox({ displayName: 'Processed', required: false }),
    sourceSystem: Property.ShortText({ displayName: 'Source System', required: false }),
    sourceRecordId: Property.ShortText({ displayName: 'Source Record ID', required: false }),
    createdFrom: Property.ShortText({ displayName: 'Created From', required: false }),
    updatedFrom: Property.ShortText({ displayName: 'Updated From', required: false }),
    fields: Property.Array({ displayName: 'Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return productboardRequest(context.auth, appendQuery('/notes', {
      pageCursor: props.pageCursor,
      'type[]': props.type,
      archived: props.archived,
      processed: props.processed,
      'metadata[source][system]': props.sourceSystem,
      'metadata[source][recordId]': props.sourceRecordId,
      createdFrom: props.createdFrom,
      updatedFrom: props.updatedFrom,
      fields: props.fields,
    }))
  },
})

const createNoteAction = createAction({
  name: 'create_note',
  displayName: 'Create Note',
  description: 'Create a Productboard feedback note.',
  requireAuth: true,
  props: {
    type: Property.StaticDropdown({
      displayName: 'Note Type',
      required: true,
      defaultValue: 'textNote',
      options: { options: [
        { label: 'Text Note', value: 'textNote' },
        { label: 'Conversation Note', value: 'conversationNote' },
      ] },
    }),
    name: Property.ShortText({ displayName: 'Name', required: true }),
    content: Property.LongText({ displayName: 'Content', required: false }),
    metadata: Property.Json({ displayName: 'Metadata', description: 'Optional metadata such as source system and recordId.', required: false }),
    relationships: Property.Json({ displayName: 'Relationships', description: 'Optional customer/link relationships supported by Productboard.', required: false }),
    additionalFields: Property.Json({ displayName: 'Additional Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const fields = compact({
      ...parseJsonObject(props.additionalFields, 'Additional Fields'),
      name: props.name,
      content: props.content,
    })
    return productboardRequest(context.auth, '/notes', 'POST', {
      data: compact({
        type: props.type,
        fields,
        metadata: parseJsonObject(props.metadata, 'Metadata'),
        relationships: parseJsonObject(props.relationships, 'Relationships'),
      }),
    })
  },
})

const updateNoteAction = createAction({
  name: 'update_note',
  displayName: 'Update Note',
  description: 'Update a Productboard note with fields or patch operations.',
  requireAuth: true,
  props: {
    noteId: Property.ShortText({ displayName: 'Note ID', required: true }),
    fields: Property.Json({ displayName: 'Fields', required: false }),
    patch: Property.Json({ displayName: 'Patch Operations', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const fields = parseJsonObject(props.fields, 'Fields')
    const patch = parseJsonArray(props.patch, 'Patch Operations')
    if (fields && patch) throw new Error('Provide either fields or patch operations, not both.')
    return productboardRequest(context.auth, `/notes/${encodeURIComponent(String(props.noteId))}`, 'PATCH', {
      data: compact({ fields, patch }),
    })
  },
})

const listWebhooksAction = createAction({
  name: 'list_webhooks',
  displayName: 'List Webhooks',
  description: 'List Productboard webhook subscriptions.',
  requireAuth: true,
  props: {
    pageCursor: Property.ShortText({ displayName: 'Page Cursor', required: false }),
  },
  async run(context) {
    const { pageCursor } = context.propsValue as { pageCursor?: string }
    return productboardRequest(context.auth, appendQuery('/webhooks', { pageCursor }))
  },
})

const createWebhookAction = createAction({
  name: 'create_webhook',
  displayName: 'Create Webhook',
  description: 'Create a Productboard webhook subscription using the official v2 data payload.',
  requireAuth: true,
  props: {
    webhookData: Property.Json({ displayName: 'Webhook Data', description: 'The data object for POST /v2/webhooks. Include notification.url and event subscriptions per Productboard configuration.', required: true }),
  },
  async run(context) {
    const { webhookData } = context.propsValue as { webhookData: JsonObject }
    return productboardRequest(context.auth, '/webhooks', 'POST', { data: parseJsonObject(webhookData, 'Webhook Data') ?? {} })
  },
})

const deleteWebhookAction = createAction({
  name: 'delete_webhook',
  displayName: 'Delete Webhook',
  description: 'Delete a Productboard webhook subscription by UUID.',
  requireAuth: true,
  props: {
    webhookId: Property.ShortText({ displayName: 'Webhook ID', required: true }),
  },
  async run(context) {
    const { webhookId } = context.propsValue as { webhookId: string }
    return productboardRequest(context.auth, `/webhooks/${encodeURIComponent(webhookId)}`, 'DELETE')
  },
})

function productboardWebhookBody(context: unknown): JsonObject {
  const payload = (context as { payload?: unknown }).payload
  if (!isJsonObject(payload)) return {}
  return isJsonObject(payload.body) ? payload.body : payload
}

function productboardWebhookDedupeKey(body: JsonObject): string {
  const data = isJsonObject(body.data) ? body.data : {}
  const entity = isJsonObject(data.entity) ? data.entity : {}
  return `productboard:${body.eventType ?? data.eventType ?? data.type ?? 'event'}:${data.id ?? entity.id ?? JSON.stringify(body).slice(0, 160)}`
}

const webhookEventReceivedTrigger = createTrigger({
  name: 'webhook_event_received',
  displayName: 'Webhook Event Received',
  description: 'Subscribe a Productboard v2 webhook and receive Productboard webhook payloads.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {
    webhookData: Property.Json({
      displayName: 'Webhook Subscription Data',
      description: 'Productboard POST /v2/webhooks data object. The trigger sets fields.notification.url to this Weavz webhook URL before creating the subscription.',
      required: true,
    }),
  },
  sampleData: {
    eventType: 'entity.updated',
    data: {
      id: '550e8400-e29b-41d4-a716-446655440000',
      type: 'feature',
      entity: {
        id: '550e8400-e29b-41d4-a716-446655440001',
        type: 'feature',
      },
    },
  },
  async onEnable(context) {
    const props = context.propsValue as { webhookData?: unknown }
    const data = parseJsonObject(props.webhookData, 'Webhook Subscription Data') ?? {}
    const fields = isJsonObject(data.fields) ? data.fields : {}
    const notification = isJsonObject(fields.notification) ? fields.notification : {}
    const webhookUrl = (context as unknown as { webhookUrl?: string }).webhookUrl
    if (!webhookUrl) throw new Error('Webhook URL is required to create a Productboard webhook subscription.')

    const response = await productboardRequest(context.auth, '/webhooks', 'POST', {
      data: {
        ...data,
        fields: {
          ...fields,
          notification: {
            ...notification,
            url: webhookUrl,
          },
        },
      },
    })
    const webhookId = nestedId(response)
    if (webhookId) await context.store.put('webhookId', webhookId)
    await context.store.put('webhookUrl', webhookUrl)
  },
  async onDisable(context) {
    const webhookId = await context.store.get('webhookId')
    if (typeof webhookId === 'string' && webhookId) {
      await productboardRequest(context.auth, `/webhooks/${encodeURIComponent(webhookId)}`, 'DELETE')
    }
    await context.store.delete('webhookId')
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    const body = productboardWebhookBody(context)
    return [{ ...body, _dedupe_key: productboardWebhookDedupeKey(body) }]
  },
})

export const productboard = createPiece({
  displayName: 'Productboard',
  description: 'Manage Productboard feedback notes, product hierarchy entities, and webhook subscriptions',
  logoUrl: 'https://weavz.io/integrations/productboard.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.SecretText({
    displayName: 'API Token',
    description: 'Productboard REST API v2 token used as a Bearer token.',
    required: true,
  }),
  actions: [
    listEntitiesAction,
    searchEntitiesAction,
    getEntityAction,
    createEntityAction,
    updateEntityAction,
    deleteEntityAction,
    listNotesAction,
    createNoteAction,
    updateNoteAction,
    listWebhooksAction,
    createWebhookAction,
    deleteWebhookAction,
  ],
  triggers: [webhookEventReceivedTrigger],
})
