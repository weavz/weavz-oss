import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type JsonObject = Record<string, unknown>
type HttpMethod = 'GET' | 'POST' | 'PUT'

type ConstructionOnlineAuth = {
  email?: string
  password?: string
  apiKey?: string
}

type ConstructionOnlineResource = {
  singular: string
  plural: string
  displayName: string
  listPath: string
  getPath?: string
  createPath?: string
  updatePath?: string
  deletePath?: string
  idParam?: string
  bodyParam?: string
  timestampKeys: string[]
}

const BASE_URL = 'https://api.constructiononline.com'

const resources = {
  projects: {
    singular: 'project',
    plural: 'projects',
    displayName: 'Project',
    listPath: '/api/v2/Projects',
    getPath: '/api/v2/Projects',
    createPath: '/api/v2/Projects',
    updatePath: '/api/v2/Projects',
    deletePath: '/api/Projects',
    idParam: 'id',
    bodyParam: 'projectInfo',
    timestampKeys: ['LMOD', 'DATE_CREATED'],
  },
  contacts: {
    singular: 'contact',
    plural: 'contacts',
    displayName: 'Contact',
    listPath: '/api/Contacts',
    getPath: '/api/Contacts',
    createPath: '/api/Contacts',
    updatePath: '/api/Contacts',
    deletePath: '/api/Contacts',
    idParam: 'id',
    bodyParam: 'contactInfo',
    timestampKeys: ['LMOD', 'DATE_CREATED', 'MODIFIED_DATE'],
  },
  estimates: {
    singular: 'estimate',
    plural: 'estimates',
    displayName: 'Estimate',
    listPath: '/api/v2/estimates',
    getPath: '/api/v2/estimates',
    createPath: '/api/v2/estimates',
    updatePath: '/api/v2/estimates',
    deletePath: '/api/v2/estimates',
    idParam: 'id',
    bodyParam: 'estimateInfo',
    timestampKeys: ['LMOD', 'DATE_CREATED', 'MODIFIED_DATE'],
  },
  changeOrders: {
    singular: 'change_order',
    plural: 'change_orders',
    displayName: 'Change Order',
    listPath: '/api/ChangeOrders',
    getPath: '/api/ChangeOrders',
    createPath: '/api/ChangeOrders',
    updatePath: '/api/ChangeOrders/{id}',
    deletePath: '/api/ChangeOrders/{id}',
    idParam: 'id',
    bodyParam: 'coInfo',
    timestampKeys: ['LMOD', 'DATE_CREATED', 'MODIFIED_DATE'],
  },
  timeEntries: {
    singular: 'time_entry',
    plural: 'time_entries',
    displayName: 'Time Entry',
    listPath: '/api/TimeData',
    createPath: '/api/TimeData',
    updatePath: '/api/TimeData',
    bodyParam: 'TimeInfo',
    timestampKeys: ['LMOD', 'DATE_CREATED', 'DATE'],
  },
  dailyLogs: {
    singular: 'daily_log',
    plural: 'daily_logs',
    displayName: 'Daily Log',
    listPath: '/api/DailyLogs',
    timestampKeys: ['LMOD', 'DATE_CREATED', 'LOG_DATE'],
  },
} satisfies Record<string, ConstructionOnlineResource>

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function getAuth(auth: unknown) {
  const props = customAuthProps<ConstructionOnlineAuth>(auth, 'ConstructionOnline authentication')
  if (!props.email?.trim()) throw new Error('ConstructionOnline account email is required.')
  if (!props.password?.trim()) throw new Error('ConstructionOnline password is required.')
  if (!props.apiKey?.trim()) throw new Error('ConstructionOnline API key is required.')
  return { email: props.email.trim(), password: props.password, apiKey: props.apiKey.trim() }
}

function parseJsonObject(value: unknown, fieldName: string): JsonObject {
  if (!hasValue(value)) return {}
  const parsed = typeof value === 'string' ? JSON.parse(value) : value
  if (!parsed || Array.isArray(parsed) || typeof parsed !== 'object') {
    throw new Error(`${fieldName} must be a JSON object.`)
  }
  return parsed as JsonObject
}

function basicToken(email: string, password: string) {
  return globalThis.btoa(`${email}:${password}`)
}

function appendQuery(path: string, query: JsonObject = {}) {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (!hasValue(value)) continue
    search.set(key, typeof value === 'object' ? JSON.stringify(value) : String(value))
  }
  const qs = search.toString()
  return qs ? `${path}?${qs}` : path
}

function pathWithId(path: string, id: string) {
  return path.replace('{id}', encodeURIComponent(id))
}

async function constructionOnlineRequest(auth: unknown, path: string, method: HttpMethod = 'GET', body?: JsonObject, query?: JsonObject) {
  const { email, password, apiKey } = getAuth(auth)
  const response = await fetch(`${BASE_URL}${appendQuery(path, query)}`, {
    method,
    headers: {
      Accept: 'application/json',
      Authorization: `Basic ${basicToken(email, password)}`,
      APIKey: apiKey,
      ...(method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(method !== 'GET' && body ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`ConstructionOnline API error (${response.status}): ${text || response.statusText}`)
  return data
}

function extractRecords(result: unknown): JsonObject[] {
  if (Array.isArray(result)) return result as JsonObject[]
  if (!result || typeof result !== 'object') return []
  const value = result as JsonObject
  for (const key of ['data', 'items', 'results', 'records', 'PROJECTS', 'CONTACTS', 'ESTIMATES', 'CHANGE_ORDERS', 'TIME_DATA', 'DAILY_LOGS']) {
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
  id: Property.ShortText({ displayName: 'ID', required: false }),
  projectId: Property.ShortText({ displayName: 'Project ID', required: false }),
  fromDate: Property.ShortText({ displayName: 'From Date', description: 'Date filter where supported by the endpoint.', required: false }),
  toDate: Property.ShortText({ displayName: 'To Date', description: 'Date filter where supported by the endpoint.', required: false }),
  page: Property.Number({ displayName: 'Page', required: false }),
  pageSize: Property.Number({ displayName: 'Page Size', required: false }),
  extraQuery: Property.Json({ displayName: 'Extra Query Parameters', description: 'Optional JSON object of documented ConstructionOnline query parameters.', required: false }),
}

function queryFromProps(props: JsonObject) {
  const { extraQuery, ...base } = props
  return { ...base, ...parseJsonObject(extraQuery, 'Extra Query Parameters') }
}

function listResourceAction(resource: ConstructionOnlineResource) {
  return createAction({
    name: `list_${resource.plural}`,
    displayName: `List ${resource.displayName}s`,
    description: `List ConstructionOnline ${resource.displayName.toLowerCase()} records using documented query parameters.`,
    requireAuth: true,
    props: listProps,
    async run(context) {
      return constructionOnlineRequest(context.auth, resource.listPath, 'GET', undefined, queryFromProps(context.propsValue as JsonObject))
    },
  })
}

function getResourceAction(resource: ConstructionOnlineResource) {
  return createAction({
    name: `get_${resource.singular}`,
    displayName: `Get ${resource.displayName}`,
    description: `Get a ConstructionOnline ${resource.displayName.toLowerCase()} by ID.`,
    requireAuth: true,
    props: { id: Property.ShortText({ displayName: `${resource.displayName} ID`, required: true }) },
    async run(context) {
      const { id } = context.propsValue as { id: string }
      return constructionOnlineRequest(context.auth, resource.getPath ?? resource.listPath, 'GET', undefined, { id })
    },
  })
}

function createResourceAction(resource: ConstructionOnlineResource) {
  return createAction({
    name: `create_${resource.singular}`,
    displayName: `Create ${resource.displayName}`,
    description: `Create a ConstructionOnline ${resource.displayName.toLowerCase()} with the documented JSON request body.`,
    requireAuth: true,
    props: { body: Property.Json({ displayName: 'Body', required: true }) },
    async run(context) {
      const body = parseJsonObject(context.propsValue.body, 'Body')
      const query = resource.bodyParam ? { [resource.bodyParam]: body } : undefined
      return constructionOnlineRequest(context.auth, resource.createPath ?? resource.listPath, 'POST', resource.bodyParam ? undefined : body, query)
    },
  })
}

function updateResourceAction(resource: ConstructionOnlineResource) {
  return createAction({
    name: `update_${resource.singular}`,
    displayName: `Update ${resource.displayName}`,
    description: `Update a ConstructionOnline ${resource.displayName.toLowerCase()} by exact ID with the documented JSON request body.`,
    requireAuth: true,
    props: {
      id: Property.ShortText({ displayName: `${resource.displayName} ID`, required: true }),
      body: Property.Json({ displayName: 'Body', required: true }),
    },
    async run(context) {
      const props = context.propsValue as { id: string; body: unknown }
      const body = parseJsonObject(props.body, 'Body')
      const query = { id: props.id, ...(resource.bodyParam ? { [resource.bodyParam]: body } : {}) }
      return constructionOnlineRequest(
        context.auth,
        pathWithId(resource.updatePath ?? resource.listPath, props.id),
        'PUT',
        resource.bodyParam ? undefined : body,
        query,
      )
    },
  })
}

function deleteResourceAction(resource: ConstructionOnlineResource) {
  return createAction({
    name: `delete_${resource.singular}`,
    displayName: `Delete ${resource.displayName}`,
    description: `Delete a ConstructionOnline ${resource.displayName.toLowerCase()} by exact ID. The provider models deletes as action=DELETE on documented endpoints.`,
    requireAuth: true,
    props: {
      id: Property.ShortText({ displayName: `${resource.displayName} ID`, required: true }),
      body: Property.Json({ displayName: 'Delete Body', description: 'Optional documented delete payload such as projectInfo/contactInfo/coInfo.', required: false }),
    },
    async run(context) {
      const props = context.propsValue as { id: string; body?: unknown }
      const body = parseJsonObject(props.body, 'Delete Body')
      const query = {
        id: props.id,
        action: 'DELETE',
        ...(resource.bodyParam && Object.keys(body).length ? { [resource.bodyParam]: body } : {}),
      }
      return constructionOnlineRequest(context.auth, pathWithId(resource.deletePath ?? resource.listPath, props.id), 'GET', undefined, query)
    },
  })
}

function pollingTrigger(resource: ConstructionOnlineResource) {
  return createTrigger({
    name: `${resource.singular}_created_or_updated`,
    displayName: `${resource.displayName} Created or Updated`,
    description: `Poll ConstructionOnline ${resource.displayName.toLowerCase()} records after an initial baseline.`,
    type: TriggerStrategy.POLLING,
    requireAuth: true,
    props: listProps,
    sampleData: { ID: 1265198, LMOD: '2026-06-22T00:00:00Z' },
    async onEnable(context) {
      await context.store.put(`${resource.plural}:lastPoll`, new Date().toISOString())
    },
    async onDisable(context) {
      await context.store.delete(`${resource.plural}:lastPoll`)
    },
    async run(context) {
      const lastPoll = (await context.store.get(`${resource.plural}:lastPoll`) as string) || new Date().toISOString()
      const result = await constructionOnlineRequest(context.auth, resource.listPath, 'GET', undefined, queryFromProps(context.propsValue as JsonObject))
      await context.store.put(`${resource.plural}:lastPoll`, new Date().toISOString())
      const since = new Date(lastPoll).getTime()
      return extractRecords(result).filter((record) => recordTime(record, resource.timestampKeys) > since)
    },
  })
}

const requestAction = createAction({
  name: 'constructiononline_api_request',
  displayName: 'ConstructionOnline API Request',
  description: 'Call a documented ConstructionOnline API endpoint with the configured account credentials and API key.',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'GET',
      options: { options: ['GET', 'POST', 'PUT'].map((value) => ({ label: value, value })) },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'Path under https://api.constructiononline.com, for example /api/v2/Projects.', required: true }),
    query: Property.Json({ displayName: 'Query Parameters', required: false }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { method: HttpMethod; path: string; query?: unknown; body?: unknown }
    if (!props.path.startsWith('/api/')) throw new Error('ConstructionOnline API path must start with /api/.')
    return constructionOnlineRequest(
      context.auth,
      props.path,
      props.method,
      parseJsonObject(props.body, 'Body'),
      parseJsonObject(props.query, 'Query Parameters'),
    )
  },
})

function actionsForResource(resource: ConstructionOnlineResource) {
  return [
    listResourceAction(resource),
    ...(resource.getPath ? [getResourceAction(resource)] : []),
    ...(resource.createPath ? [createResourceAction(resource)] : []),
    ...(resource.updatePath ? [updateResourceAction(resource)] : []),
    ...(resource.deletePath ? [deleteResourceAction(resource)] : []),
  ]
}

export const constructiononline = createPiece({
  displayName: 'ConstructionOnline',
  description: 'ConstructionOnline project, contact, estimate, change order, time tracking, and daily log operations.',
  logoUrl: 'https://weavz.io/integrations/constructiononline.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.CustomAuth({
    displayName: 'ConstructionOnline API Key',
    description: 'Use your ConstructionOnline account email/password plus the API key provided for your account.',
    required: true,
    props: {
      email: Property.ShortText({ displayName: 'Account Email', required: true }),
      password: PieceAuth.SecretText({ displayName: 'Password', required: true }),
      apiKey: PieceAuth.SecretText({ displayName: 'API Key', required: true }),
    },
  }),
  actions: [
    ...actionsForResource(resources.projects),
    ...actionsForResource(resources.contacts),
    ...actionsForResource(resources.estimates),
    ...actionsForResource(resources.changeOrders),
    ...actionsForResource(resources.timeEntries),
    ...actionsForResource(resources.dailyLogs),
    requestAction,
  ],
  triggers: [
    pollingTrigger(resources.projects),
    pollingTrigger(resources.contacts),
    pollingTrigger(resources.estimates),
    pollingTrigger(resources.changeOrders),
    pollingTrigger(resources.timeEntries),
  ],
})
