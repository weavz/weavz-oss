import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type JsonObject = Record<string, unknown>
type HttpMethod = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'

type LimbleAuth = {
  username?: string
  password?: string
  props?: {
    username?: string
    password?: string
  }
}

type LimbleResource = {
  singular: string
  plural: string
  displayName: string
  path: string
  idPath?: string
  canCreate?: boolean
  canUpdate?: boolean
  canDelete?: boolean
  timestampKeys: string[]
}

const REGION_HOSTS: Record<string, string> = {
  default: 'https://api.limblecmms.com/v2',
  ca: 'https://ca-api.limblecmms.com/v2',
  au: 'https://au-api.limblecmms.com/v2',
  eu: 'https://eu-api.limblecmms.com/v2',
  '21cfr': 'https://21cfr-api.limblecmms.com/v2',
}

const resources = {
  tasks: { singular: 'task', plural: 'tasks', displayName: 'Task', path: '/tasks', idPath: '/tasks/{id}', canCreate: true, canUpdate: true, canDelete: true, timestampKeys: ['lastEdited', 'createdDate', 'completedDate', 'scheduledDate'] },
  assets: { singular: 'asset', plural: 'assets', displayName: 'Asset', path: '/assets', idPath: '/assets/{id}', canCreate: true, canUpdate: true, canDelete: true, timestampKeys: ['lastEdited', 'createdDate'] },
  locations: { singular: 'location', plural: 'locations', displayName: 'Location', path: '/locations', idPath: '/locations/{id}', canCreate: true, canUpdate: true, canDelete: true, timestampKeys: ['lastEdited', 'createdDate'] },
  parts: { singular: 'part', plural: 'parts', displayName: 'Part', path: '/parts', idPath: '/parts/{id}', canCreate: true, canUpdate: true, canDelete: true, timestampKeys: ['lastEdited', 'createdDate'] },
  vendors: { singular: 'vendor', plural: 'vendors', displayName: 'Vendor', path: '/vendors', idPath: '/vendors/{id}', canCreate: true, canUpdate: true, canDelete: true, timestampKeys: ['lastEdited', 'createdDate'] },
  users: { singular: 'user', plural: 'users', displayName: 'User', path: '/users', idPath: '/users/{id}', canCreate: true, canUpdate: true, canDelete: true, timestampKeys: ['lastEdited', 'createdDate'] },
  teams: { singular: 'team', plural: 'teams', displayName: 'Team', path: '/teams', idPath: '/teams/{id}', canCreate: true, canUpdate: true, canDelete: true, timestampKeys: ['lastEdited', 'createdDate'] },
  purchaseOrders: { singular: 'purchase_order', plural: 'purchase_orders', displayName: 'Purchase Order', path: '/po', idPath: '/po/{id}', canCreate: true, canUpdate: true, timestampKeys: ['lastEdited', 'createdDate'] },
} satisfies Record<string, LimbleResource>

function authHeader(auth: unknown) {
  const value = (auth ?? {}) as LimbleAuth
  const username = value.props?.username ?? value.username
  const password = value.props?.password ?? value.password
  if (!username || !password) throw new Error('Limble API account ID and API secret are required.')
  return `Basic ${btoa(`${username}:${password}`)}`
}

function baseUrl() {
  return REGION_HOSTS.default
}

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

async function limbleRequest(auth: unknown, path: string, method: HttpMethod = 'GET', body?: JsonObject, query?: JsonObject) {
  const response = await fetch(`${baseUrl()}${appendQuery(path, query)}`, {
    method,
    headers: {
      Accept: 'application/json',
      Authorization: authHeader(auth),
      ...(method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : { success: true }
  if (!response.ok) throw new Error(`Limble CMMS API error (${response.status}): ${text || response.statusText}`)
  return data
}

function extractRecords(result: unknown): JsonObject[] {
  if (Array.isArray(result)) return result as JsonObject[]
  if (!result || typeof result !== 'object') return []
  const value = result as JsonObject
  for (const key of ['data', 'results', 'items', 'tasks', 'assets', 'locations', 'parts', 'vendors', 'users', 'teams']) {
    if (Array.isArray(value[key])) return value[key] as JsonObject[]
  }
  return []
}

function recordTime(record: JsonObject, keys: string[]) {
  for (const key of keys) {
    const value = record[key]
    if (typeof value === 'number') return value < 100000000000 ? value * 1000 : value
    if (typeof value === 'string') {
      const time = new Date(value).getTime()
      if (!Number.isNaN(time)) return time
    }
  }
  return 0
}

const listProps = {
  limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
  cursor: Property.Number({ displayName: 'Cursor', required: false }),
  page: Property.Number({ displayName: 'Page', required: false }),
  orderBy: Property.ShortText({ displayName: 'Order By', required: false }),
  filters: Property.Json({ displayName: 'Additional Filters', description: 'Object of additional documented query parameters.', required: false }),
}

function resourcePath(resource: LimbleResource, id: string) {
  return (resource.idPath ?? `${resource.path}/{id}`).replace('{id}', encodeURIComponent(id))
}

function listResourceAction(resource: LimbleResource) {
  return createAction({
    name: `list_${resource.plural}`,
    displayName: `List ${resource.displayName}s`,
    description: `List Limble CMMS ${resource.displayName.toLowerCase()} records with documented paging and filters.`,
    requireAuth: true,
    props: listProps,
    async run(context) {
      const props = context.propsValue as JsonObject
      return limbleRequest(context.auth, resource.path, 'GET', undefined, {
        limit: props.limit ?? 100,
        cursor: props.cursor,
        page: props.page,
        orderBy: props.orderBy,
        ...parseJsonObject(props.filters, 'Additional Filters'),
      })
    },
  })
}

function getResourceAction(resource: LimbleResource) {
  return createAction({
    name: `get_${resource.singular}`,
    displayName: `Get ${resource.displayName}`,
    description: `Get a Limble CMMS ${resource.displayName.toLowerCase()} by ID.`,
    requireAuth: true,
    props: { id: Property.ShortText({ displayName: `${resource.displayName} ID`, required: true }) },
    async run(context) {
      const { id } = context.propsValue as { id: string }
      return limbleRequest(context.auth, resourcePath(resource, id))
    },
  })
}

function createResourceAction(resource: LimbleResource) {
  return createAction({
    name: `create_${resource.singular}`,
    displayName: `Create ${resource.displayName}`,
    description: `Create a Limble CMMS ${resource.displayName.toLowerCase()} using the documented JSON request body.`,
    requireAuth: true,
    props: { body: Property.Json({ displayName: 'Body', required: true }) },
    async run(context) {
      return limbleRequest(context.auth, resource.path, 'POST', parseJsonObject(context.propsValue.body, 'Body'))
    },
  })
}

function updateResourceAction(resource: LimbleResource) {
  return createAction({
    name: `update_${resource.singular}`,
    displayName: `Update ${resource.displayName}`,
    description: `Patch a Limble CMMS ${resource.displayName.toLowerCase()} by exact ID.`,
    requireAuth: true,
    props: {
      id: Property.ShortText({ displayName: `${resource.displayName} ID`, required: true }),
      body: Property.Json({ displayName: 'Body', required: true }),
    },
    async run(context) {
      const props = context.propsValue as { id: string; body: unknown }
      return limbleRequest(context.auth, resourcePath(resource, props.id), 'PATCH', parseJsonObject(props.body, 'Body'))
    },
  })
}

function deleteResourceAction(resource: LimbleResource) {
  return createAction({
    name: `delete_${resource.singular}`,
    displayName: `Delete ${resource.displayName}`,
    description: `Delete a Limble CMMS ${resource.displayName.toLowerCase()} by exact ID.`,
    requireAuth: true,
    props: { id: Property.ShortText({ displayName: `${resource.displayName} ID`, required: true }) },
    async run(context) {
      const { id } = context.propsValue as { id: string }
      return limbleRequest(context.auth, resourcePath(resource, id), 'DELETE')
    },
  })
}

function actionsForResource(resource: LimbleResource) {
  return [
    listResourceAction(resource),
    getResourceAction(resource),
    ...(resource.canCreate ? [createResourceAction(resource)] : []),
    ...(resource.canUpdate ? [updateResourceAction(resource)] : []),
    ...(resource.canDelete ? [deleteResourceAction(resource)] : []),
  ]
}

function nestedTaskAction(name: string, displayName: string, method: HttpMethod, path: string) {
  return createAction({
    name,
    displayName,
    description: `${displayName} in Limble CMMS using the documented task subresource endpoint.`,
    requireAuth: true,
    props: {
      taskId: Property.ShortText({ displayName: 'Task ID', required: true }),
      relatedId: Property.ShortText({ displayName: 'Related ID', required: false }),
      body: Property.Json({ displayName: 'Body', required: false }),
    },
    async run(context) {
      const props = context.propsValue as { taskId: string; relatedId?: string; body?: unknown }
      const resolved = path.replace('{taskId}', encodeURIComponent(props.taskId)).replace('{relatedId}', encodeURIComponent(props.relatedId ?? ''))
      return limbleRequest(context.auth, resolved, method, hasValue(props.body) ? parseJsonObject(props.body, 'Body') : undefined)
    },
  })
}

function pollingTrigger(resource: LimbleResource) {
  return createTrigger({
    name: `${resource.singular}_created_or_updated`,
    displayName: `${resource.displayName} Created or Updated`,
    description: `Poll Limble CMMS ${resource.displayName.toLowerCase()} records after an initial baseline.`,
    type: TriggerStrategy.POLLING,
    requireAuth: true,
    props: { limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }) },
    sampleData: { id: 123, lastEdited: 1782096000 },
    async onEnable(context) {
      await context.store.put(`${resource.plural}:lastPoll`, new Date().toISOString())
    },
    async onDisable(context) {
      await context.store.delete(`${resource.plural}:lastPoll`)
    },
    async run(context) {
      const lastPoll = (await context.store.get(`${resource.plural}:lastPoll`) as string) || new Date().toISOString()
      const result = await limbleRequest(context.auth, resource.path, 'GET', undefined, { limit: context.propsValue.limit ?? 100, orderBy: '-lastEdited' })
      await context.store.put(`${resource.plural}:lastPoll`, new Date().toISOString())
      const since = new Date(lastPoll).getTime()
      return extractRecords(result).filter(record => recordTime(record, resource.timestampKeys) > since)
    },
  })
}

export const limbleCmms = createPiece({
  displayName: 'Limble CMMS',
  description: 'CMMS operations for tasks, assets, parts, vendors, users, teams, purchase orders, comments, instructions, and task parts.',
  logoUrl: 'https://weavz.io/integrations/limble-cmms.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.BasicAuth({
    username: { displayName: 'Limble API Account ID', description: 'Limble API account identifier.' },
    password: { displayName: 'Limble API Secret', description: 'Limble API secret.' },
    required: true,
  }),
  actions: [
    ...actionsForResource(resources.tasks),
    ...actionsForResource(resources.assets),
    ...actionsForResource(resources.locations),
    ...actionsForResource(resources.parts),
    ...actionsForResource(resources.vendors),
    ...actionsForResource(resources.users),
    ...actionsForResource(resources.teams),
    ...actionsForResource(resources.purchaseOrders),
    listResourceAction({ singular: 'status', plural: 'statuses', displayName: 'Status', path: '/statuses', canCreate: true, canUpdate: true, canDelete: true, timestampKeys: ['lastEdited', 'createdDate'] }),
    nestedTaskAction('list_task_instructions', 'List Task Instructions', 'GET', '/tasks/{taskId}/instructions'),
    nestedTaskAction('create_task_instruction', 'Create Task Instruction', 'POST', '/tasks/{taskId}/instructions'),
    nestedTaskAction('list_task_comments', 'List Task Comments', 'GET', '/tasks/{taskId}/comments'),
    nestedTaskAction('add_task_comment', 'Add Task Comment', 'POST', '/tasks/{taskId}/comments'),
    nestedTaskAction('attach_part_to_task', 'Attach Part To Task', 'PUT', '/tasks/{taskId}/parts'),
    nestedTaskAction('remove_part_from_task', 'Remove Part From Task', 'DELETE', '/tasks/{taskId}/{relatedId}'),
  ],
  triggers: [
    pollingTrigger(resources.tasks),
    pollingTrigger(resources.assets),
    pollingTrigger(resources.parts),
    pollingTrigger(resources.purchaseOrders),
  ],
})
