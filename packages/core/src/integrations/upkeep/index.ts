import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

type JsonObject = Record<string, unknown>
type HttpMethod = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'

type UpKeepResource = {
  singular: string
  plural: string
  displayName: string
  path: string
  canCreate?: boolean
  canUpdate?: boolean
  canDelete?: boolean
  timestampKeys: string[]
}

const BASE_URL = 'https://api.onupkeep.com/api/v2'
const API_VERSION = '2022-09-14'

const resources = {
  workOrders: { singular: 'work_order', plural: 'work_orders', displayName: 'Work Order', path: '/work-orders', canCreate: true, canUpdate: true, canDelete: true, timestampKeys: ['updatedAt', 'createdAt', 'dateCompleted', 'dueDate'] },
  assets: { singular: 'asset', plural: 'assets', displayName: 'Asset', path: '/assets', canCreate: true, canUpdate: true, canDelete: true, timestampKeys: ['updatedAt', 'createdAt'] },
  locations: { singular: 'location', plural: 'locations', displayName: 'Location', path: '/locations', canCreate: true, canUpdate: true, canDelete: true, timestampKeys: ['updatedAt', 'createdAt'] },
  parts: { singular: 'part', plural: 'parts', displayName: 'Part', path: '/parts', canCreate: true, canUpdate: true, canDelete: true, timestampKeys: ['updatedAt', 'createdAt'] },
  purchaseOrders: { singular: 'purchase_order', plural: 'purchase_orders', displayName: 'Purchase Order', path: '/purchase-orders', canCreate: true, canUpdate: true, canDelete: true, timestampKeys: ['updatedAt', 'createdAt'] },
  users: { singular: 'user', plural: 'users', displayName: 'User', path: '/users', canCreate: true, canUpdate: true, timestampKeys: ['updatedAt', 'createdAt'] },
} satisfies Record<string, UpKeepResource>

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

async function upKeepRequest(auth: unknown, path: string, method: HttpMethod = 'GET', body?: JsonObject, query?: JsonObject) {
  const sessionToken = secretTextValue(auth, 'UpKeep session token')
  const response = await fetch(`${BASE_URL}${appendQuery(path, query)}`, {
    method,
    headers: {
      Accept: 'application/json',
      'Session-Token': sessionToken,
      'upkeep-version': API_VERSION,
      ...(method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : { success: true }
  if (!response.ok) throw new Error(`UpKeep API error (${response.status}): ${text || response.statusText}`)
  return data
}

function extractRecords(result: unknown): JsonObject[] {
  if (Array.isArray(result)) return result as JsonObject[]
  if (!result || typeof result !== 'object') return []
  const value = result as JsonObject
  for (const key of ['results', 'result', 'data', 'items', 'workOrders', 'assets', 'locations', 'parts', 'purchaseOrders', 'users']) {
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
  offset: Property.Number({ displayName: 'Offset', required: false }),
  limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
  orderBy: Property.ShortText({ displayName: 'Order By', description: 'For example: updatedAt DESC.', required: false }),
  includes: Property.ShortText({ displayName: 'Includes', description: 'Comma-separated expansion values.', required: false }),
  filters: Property.Json({ displayName: 'Additional Filters', description: 'Object of additional documented query parameters.', required: false }),
}

function listResourceAction(resource: UpKeepResource) {
  return createAction({
    name: `list_${resource.plural}`,
    displayName: `List ${resource.displayName}s`,
    description: `List UpKeep ${resource.displayName.toLowerCase()} records with documented paging and filters.`,
    requireAuth: true,
    props: listProps,
    async run(context) {
      const props = context.propsValue as JsonObject
      const filters = parseJsonObject(props.filters, 'Additional Filters')
      return upKeepRequest(context.auth, resource.path, 'GET', undefined, {
        offset: props.offset,
        limit: props.limit ?? 100,
        orderBy: props.orderBy,
        includes: props.includes,
        ...filters,
      })
    },
  })
}

function getResourceAction(resource: UpKeepResource) {
  return createAction({
    name: `get_${resource.singular}`,
    displayName: `Get ${resource.displayName}`,
    description: `Get an UpKeep ${resource.displayName.toLowerCase()} by ID.`,
    requireAuth: true,
    props: {
      id: Property.ShortText({ displayName: `${resource.displayName} ID`, required: true }),
      includes: Property.ShortText({ displayName: 'Includes', required: false }),
    },
    async run(context) {
      const props = context.propsValue as { id: string; includes?: string }
      return upKeepRequest(context.auth, `${resource.path}/${encodeURIComponent(props.id)}`, 'GET', undefined, { includes: props.includes })
    },
  })
}

function createResourceAction(resource: UpKeepResource) {
  return createAction({
    name: `create_${resource.singular}`,
    displayName: `Create ${resource.displayName}`,
    description: `Create an UpKeep ${resource.displayName.toLowerCase()} using the documented JSON request body.`,
    requireAuth: true,
    props: { body: Property.Json({ displayName: 'Body', required: true }) },
    async run(context) {
      return upKeepRequest(context.auth, resource.path, 'POST', parseJsonObject(context.propsValue.body, 'Body'))
    },
  })
}

function updateResourceAction(resource: UpKeepResource) {
  return createAction({
    name: `update_${resource.singular}`,
    displayName: `Update ${resource.displayName}`,
    description: `Patch an UpKeep ${resource.displayName.toLowerCase()} by exact ID.`,
    requireAuth: true,
    props: {
      id: Property.ShortText({ displayName: `${resource.displayName} ID`, required: true }),
      body: Property.Json({ displayName: 'Body', required: true }),
    },
    async run(context) {
      const props = context.propsValue as { id: string; body: unknown }
      return upKeepRequest(context.auth, `${resource.path}/${encodeURIComponent(props.id)}`, 'PATCH', parseJsonObject(props.body, 'Body'))
    },
  })
}

function deleteResourceAction(resource: UpKeepResource) {
  return createAction({
    name: `delete_${resource.singular}`,
    displayName: `Delete ${resource.displayName}`,
    description: `Delete an UpKeep ${resource.displayName.toLowerCase()} by exact ID.`,
    requireAuth: true,
    props: { id: Property.ShortText({ displayName: `${resource.displayName} ID`, required: true }) },
    async run(context) {
      const { id } = context.propsValue as { id: string }
      return upKeepRequest(context.auth, `${resource.path}/${encodeURIComponent(id)}`, 'DELETE')
    },
  })
}

function actionsForResource(resource: UpKeepResource) {
  return [
    listResourceAction(resource),
    getResourceAction(resource),
    ...(resource.canCreate ? [createResourceAction(resource)] : []),
    ...(resource.canUpdate ? [updateResourceAction(resource)] : []),
    ...(resource.canDelete ? [deleteResourceAction(resource)] : []),
  ]
}

function relationAction(name: string, displayName: string, method: HttpMethod, path: string) {
  return createAction({
    name,
    displayName,
    description: `${displayName} in UpKeep by exact IDs.`,
    requireAuth: true,
    props: {
      assetId: Property.ShortText({ displayName: 'Asset ID', required: true }),
      relatedId: Property.ShortText({ displayName: 'Related ID', required: true }),
    },
    async run(context) {
      const props = context.propsValue as { assetId: string; relatedId: string }
      return upKeepRequest(context.auth, path.replace('{assetId}', encodeURIComponent(props.assetId)).replace('{relatedId}', encodeURIComponent(props.relatedId)), method)
    },
  })
}

const recordDowntimeAction = createAction({
  name: 'record_asset_downtime',
  displayName: 'Record Asset Downtime',
  description: 'Record an UpKeep asset downtime event using the documented /assets/downtime endpoint.',
  requireAuth: true,
  props: { body: Property.Json({ displayName: 'Body', required: true }) },
  async run(context) {
    return upKeepRequest(context.auth, '/assets/downtime', 'POST', parseJsonObject(context.propsValue.body, 'Body'))
  },
})

function pollingTrigger(resource: UpKeepResource) {
  return createTrigger({
    name: `${resource.singular}_created_or_updated`,
    displayName: `${resource.displayName} Created or Updated`,
    description: `Poll UpKeep ${resource.displayName.toLowerCase()} records after an initial baseline.`,
    type: TriggerStrategy.POLLING,
    requireAuth: true,
    props: { limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }) },
    sampleData: { id: 'upkeep_123', updatedAt: '2026-06-22T00:00:00.000Z' },
    async onEnable(context) {
      await context.store.put(`${resource.plural}:lastPoll`, new Date().toISOString())
    },
    async onDisable(context) {
      await context.store.delete(`${resource.plural}:lastPoll`)
    },
    async run(context) {
      const lastPoll = (await context.store.get(`${resource.plural}:lastPoll`) as string) || new Date().toISOString()
      const result = await upKeepRequest(context.auth, resource.path, 'GET', undefined, {
        limit: context.propsValue.limit ?? 100,
        orderBy: 'updatedAt DESC',
      })
      await context.store.put(`${resource.plural}:lastPoll`, new Date().toISOString())
      const since = new Date(lastPoll).getTime()
      return extractRecords(result).filter(record => recordTime(record, resource.timestampKeys) > since)
    },
  })
}

export const upkeep = createPiece({
  displayName: 'UpKeep',
  description: 'Asset operations and CMMS workflows for work orders, assets, parts, locations, purchase orders, users, and downtime.',
  logoUrl: 'https://weavz.io/integrations/upkeep.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.SecretText({
    displayName: 'UpKeep Session Token',
    description: 'Generate a session token from the UpKeep API auth endpoint and use an Enterprise-plan account.',
    required: true,
  }),
  actions: [
    ...actionsForResource(resources.workOrders),
    ...actionsForResource(resources.assets),
    ...actionsForResource(resources.locations),
    ...actionsForResource(resources.parts),
    ...actionsForResource(resources.purchaseOrders),
    ...actionsForResource(resources.users),
    recordDowntimeAction,
    relationAction('assign_user_to_asset', 'Assign User To Asset', 'POST', '/assets/{assetId}/users/{relatedId}'),
    relationAction('remove_user_from_asset', 'Remove User From Asset', 'DELETE', '/assets/{assetId}/users/{relatedId}'),
    relationAction('assign_team_to_asset', 'Assign Team To Asset', 'POST', '/assets/{assetId}/teams/{relatedId}'),
    relationAction('remove_team_from_asset', 'Remove Team From Asset', 'DELETE', '/assets/{assetId}/teams/{relatedId}'),
    relationAction('assign_part_to_asset', 'Assign Part To Asset', 'POST', '/assets/{assetId}/parts/{relatedId}'),
    relationAction('remove_part_from_asset', 'Remove Part From Asset', 'DELETE', '/assets/{assetId}/parts/{relatedId}'),
  ],
  triggers: [
    pollingTrigger(resources.workOrders),
    pollingTrigger(resources.assets),
    pollingTrigger(resources.parts),
    pollingTrigger(resources.purchaseOrders),
  ],
})
