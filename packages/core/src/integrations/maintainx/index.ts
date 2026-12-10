import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

type JsonObject = Record<string, unknown>
type HttpMethod = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'

type MaintainXResource = {
  singular: string
  plural: string
  displayName: string
  path: string
  canCreate?: boolean
  canUpdate?: boolean
  canDelete?: boolean
  timestampKeys: string[]
}

const BASE_URL = 'https://api.getmaintainx.com/v1'

const resources = {
  workorders: { singular: 'work_order', plural: 'work_orders', displayName: 'Work Order', path: '/workorders', canCreate: true, canUpdate: true, canDelete: true, timestampKeys: ['updatedAt', 'updated_at', 'createdAt', 'created_at'] },
  workrequests: { singular: 'work_request', plural: 'work_requests', displayName: 'Work Request', path: '/workrequests', canCreate: true, canUpdate: true, canDelete: true, timestampKeys: ['updatedAt', 'updated_at', 'createdAt', 'created_at'] },
  assets: { singular: 'asset', plural: 'assets', displayName: 'Asset', path: '/assets', canCreate: true, canUpdate: true, canDelete: true, timestampKeys: ['updatedAt', 'updated_at', 'createdAt', 'created_at'] },
  locations: { singular: 'location', plural: 'locations', displayName: 'Location', path: '/locations', canCreate: true, canUpdate: true, canDelete: true, timestampKeys: ['updatedAt', 'updated_at', 'createdAt', 'created_at'] },
  purchaseorders: { singular: 'purchase_order', plural: 'purchase_orders', displayName: 'Purchase Order', path: '/purchaseorders', canCreate: true, canUpdate: true, canDelete: true, timestampKeys: ['updatedAt', 'updated_at', 'createdAt', 'created_at'] },
  users: { singular: 'user', plural: 'users', displayName: 'User', path: '/users', canCreate: true, canUpdate: true, canDelete: true, timestampKeys: ['updatedAt', 'updated_at', 'createdAt', 'created_at'] },
} satisfies Record<string, MaintainXResource>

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

async function maintainXRequest(auth: unknown, path: string, method: HttpMethod = 'GET', body?: JsonObject, query?: JsonObject) {
  const token = secretTextValue(auth, 'MaintainX API key')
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
  if (!response.ok) throw new Error(`MaintainX API error (${response.status}): ${text || response.statusText}`)
  return data
}

function extractRecords(result: unknown): JsonObject[] {
  if (Array.isArray(result)) return result as JsonObject[]
  if (!result || typeof result !== 'object') return []
  const value = result as JsonObject
  for (const key of ['data', 'results', 'items', 'workOrders', 'workRequests', 'assets', 'locations', 'purchaseOrders', 'users']) {
    if (Array.isArray(value[key])) return value[key] as JsonObject[]
  }
  return []
}

function recordTime(record: JsonObject, keys: string[]) {
  for (const key of keys) {
    const value = record[key]
    if (typeof value === 'string' || typeof value === 'number') {
      const time = new Date(value).getTime()
      if (!Number.isNaN(time)) return time
    }
  }
  return 0
}

const listProps = {
  cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
  limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
  sort: Property.ShortText({ displayName: 'Sort', description: 'Documented MaintainX sort value where supported.', required: false }),
  expand: Property.ShortText({ displayName: 'Expand', description: 'Comma-separated expand values where supported.', required: false }),
  filters: Property.Json({ displayName: 'Additional Filters', description: 'Object of additional documented query parameters.', required: false }),
  organizationId: Property.Number({ displayName: 'Organization ID', description: 'Required by MaintainX for multi-organization tokens.', required: false }),
}

function listResourceAction(resource: MaintainXResource) {
  return createAction({
    name: `list_${resource.plural}`,
    displayName: `List ${resource.displayName}s`,
    description: `List MaintainX ${resource.displayName.toLowerCase()} records with documented paging and filters.`,
    requireAuth: true,
    props: listProps,
    async run(context) {
      const props = context.propsValue as JsonObject
      const filters = parseJsonObject(props.filters, 'Additional Filters')
      return maintainXRequest(context.auth, resource.path, 'GET', undefined, {
        cursor: props.cursor,
        limit: props.limit ?? 100,
        sort: props.sort,
        expand: props.expand,
        'x-organization-id': props.organizationId,
        ...filters,
      })
    },
  })
}

function getResourceAction(resource: MaintainXResource) {
  return createAction({
    name: `get_${resource.singular}`,
    displayName: `Get ${resource.displayName}`,
    description: `Get a MaintainX ${resource.displayName.toLowerCase()} by ID.`,
    requireAuth: true,
    props: {
      id: Property.ShortText({ displayName: `${resource.displayName} ID`, required: true }),
      expand: Property.ShortText({ displayName: 'Expand', required: false }),
      organizationId: Property.Number({ displayName: 'Organization ID', required: false }),
    },
    async run(context) {
      const props = context.propsValue as { id: string; expand?: string; organizationId?: number }
      return maintainXRequest(context.auth, `${resource.path}/${encodeURIComponent(props.id)}`, 'GET', undefined, { expand: props.expand, 'x-organization-id': props.organizationId })
    },
  })
}

function createResourceAction(resource: MaintainXResource) {
  return createAction({
    name: `create_${resource.singular}`,
    displayName: `Create ${resource.displayName}`,
    description: `Create a MaintainX ${resource.displayName.toLowerCase()} using the documented JSON request body.`,
    requireAuth: true,
    props: {
      body: Property.Json({ displayName: 'Body', required: true }),
      organizationId: Property.Number({ displayName: 'Organization ID', required: false }),
    },
    async run(context) {
      const props = context.propsValue as { body: unknown; organizationId?: number }
      return maintainXRequest(context.auth, resource.path, 'POST', parseJsonObject(props.body, 'Body'), { 'x-organization-id': props.organizationId })
    },
  })
}

function updateResourceAction(resource: MaintainXResource) {
  return createAction({
    name: `update_${resource.singular}`,
    displayName: `Update ${resource.displayName}`,
    description: `Patch a MaintainX ${resource.displayName.toLowerCase()} by exact ID.`,
    requireAuth: true,
    props: {
      id: Property.ShortText({ displayName: `${resource.displayName} ID`, required: true }),
      body: Property.Json({ displayName: 'Body', required: true }),
      organizationId: Property.Number({ displayName: 'Organization ID', required: false }),
    },
    async run(context) {
      const props = context.propsValue as { id: string; body: unknown; organizationId?: number }
      return maintainXRequest(context.auth, `${resource.path}/${encodeURIComponent(props.id)}`, 'PATCH', parseJsonObject(props.body, 'Body'), { 'x-organization-id': props.organizationId })
    },
  })
}

function deleteResourceAction(resource: MaintainXResource) {
  return createAction({
    name: `delete_${resource.singular}`,
    displayName: `Delete ${resource.displayName}`,
    description: `Delete a MaintainX ${resource.displayName.toLowerCase()} by exact ID.`,
    requireAuth: true,
    props: {
      id: Property.ShortText({ displayName: `${resource.displayName} ID`, required: true }),
      organizationId: Property.Number({ displayName: 'Organization ID', required: false }),
    },
    async run(context) {
      const props = context.propsValue as { id: string; organizationId?: number }
      return maintainXRequest(context.auth, `${resource.path}/${encodeURIComponent(props.id)}`, 'DELETE', undefined, { 'x-organization-id': props.organizationId })
    },
  })
}

function actionsForResource(resource: MaintainXResource) {
  return [
    listResourceAction(resource),
    getResourceAction(resource),
    ...(resource.canCreate ? [createResourceAction(resource)] : []),
    ...(resource.canUpdate ? [updateResourceAction(resource)] : []),
    ...(resource.canDelete ? [deleteResourceAction(resource)] : []),
  ]
}

function statusAction(name: string, displayName: string, path: string) {
  return createAction({
    name,
    displayName,
    description: `Update ${displayName.toLowerCase()} status in MaintainX.`,
    requireAuth: true,
    props: {
      id: Property.ShortText({ displayName: 'Record ID', required: true }),
      body: Property.Json({ displayName: 'Body', required: true }),
      organizationId: Property.Number({ displayName: 'Organization ID', required: false }),
    },
    async run(context) {
      const props = context.propsValue as { id: string; body: unknown; organizationId?: number }
      return maintainXRequest(context.auth, path.replace('{id}', encodeURIComponent(props.id)), 'PATCH', parseJsonObject(props.body, 'Body'), { 'x-organization-id': props.organizationId })
    },
  })
}

function commentAction(name: string, displayName: string, path: string) {
  return createAction({
    name,
    displayName,
    description: `Create a MaintainX ${displayName.toLowerCase()} using the documented comment body.`,
    requireAuth: true,
    props: {
      id: Property.ShortText({ displayName: 'Record ID', required: true }),
      body: Property.Json({ displayName: 'Body', required: true }),
      organizationId: Property.Number({ displayName: 'Organization ID', required: false }),
    },
    async run(context) {
      const props = context.propsValue as { id: string; body: unknown; organizationId?: number }
      return maintainXRequest(context.auth, path.replace('{id}', encodeURIComponent(props.id)), 'POST', parseJsonObject(props.body, 'Body'), { 'x-organization-id': props.organizationId })
    },
  })
}

function pollingTrigger(resource: MaintainXResource) {
  return createTrigger({
    name: `${resource.singular}_created_or_updated`,
    displayName: `${resource.displayName} Created or Updated`,
    description: `Poll MaintainX ${resource.displayName.toLowerCase()} records after an initial baseline.`,
    type: TriggerStrategy.POLLING,
    requireAuth: true,
    props: {
      limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
      sort: Property.ShortText({ displayName: 'Sort', required: false }),
      organizationId: Property.Number({ displayName: 'Organization ID', required: false }),
    },
    sampleData: { id: 123, updatedAt: '2026-06-22T00:00:00Z' },
    async onEnable(context) {
      await context.store.put(`${resource.plural}:lastPoll`, new Date().toISOString())
    },
    async onDisable(context) {
      await context.store.delete(`${resource.plural}:lastPoll`)
    },
    async run(context) {
      const lastPoll = (await context.store.get(`${resource.plural}:lastPoll`) as string) || new Date().toISOString()
      const result = await maintainXRequest(context.auth, resource.path, 'GET', undefined, {
        limit: context.propsValue.limit ?? 100,
        sort: context.propsValue.sort,
        'x-organization-id': context.propsValue.organizationId,
      })
      await context.store.put(`${resource.plural}:lastPoll`, new Date().toISOString())
      const since = new Date(lastPoll).getTime()
      return extractRecords(result).filter(record => recordTime(record, resource.timestampKeys) > since)
    },
  })
}

export const maintainx = createPiece({
  displayName: 'MaintainX',
  description: 'Facilities and maintenance operations for work orders, work requests, assets, locations, purchase orders, users, statuses, and comments.',
  logoUrl: 'https://weavz.io/integrations/maintainx.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.SecretText({
    displayName: 'MaintainX API Key',
    description: 'Generate a REST API key in MaintainX Settings > Integrations > API Keys.',
    required: true,
  }),
  actions: [
    ...actionsForResource(resources.workorders),
    ...actionsForResource(resources.workrequests),
    ...actionsForResource(resources.assets),
    ...actionsForResource(resources.locations),
    ...actionsForResource(resources.purchaseorders),
    ...actionsForResource(resources.users),
    listResourceAction({ singular: 'category', plural: 'categories', displayName: 'Category', path: '/categories', timestampKeys: ['updatedAt', 'createdAt'] }),
    listResourceAction({ singular: 'asset_status', plural: 'asset_statuses', displayName: 'Asset Status', path: '/assetstatuses', timestampKeys: ['updatedAt', 'createdAt'] }),
    statusAction('update_work_order_status', 'Work Order Status', '/workorders/{id}/status'),
    statusAction('update_asset_status', 'Asset Status', '/assets/{id}/status'),
    statusAction('update_purchase_order_status', 'Purchase Order Status', '/purchaseorders/{id}/status'),
    statusAction('update_purchase_order_fulfillment', 'Purchase Order Fulfillment', '/purchaseorders/{id}/fulfillment'),
    commentAction('create_work_order_comment', 'Work Order Comment', '/workorders/{id}/comments'),
    commentAction('create_purchase_order_comment', 'Purchase Order Comment', '/purchaseorders/{id}/comments'),
    commentAction('send_user_message', 'User Message', '/users/{id}/messages'),
  ],
  triggers: [
    pollingTrigger(resources.workorders),
    pollingTrigger(resources.workrequests),
    pollingTrigger(resources.assets),
    pollingTrigger(resources.purchaseorders),
  ],
})
