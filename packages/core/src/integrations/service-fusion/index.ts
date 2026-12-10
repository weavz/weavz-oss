import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { oauthAccessToken } from '../auth-helpers'

type JsonObject = Record<string, unknown>

type HttpMethod = 'GET' | 'POST'

type ServiceFusionResource = {
  singular: string
  plural: string
  path: string
  displayName: string
  canCreate?: boolean
  timestampKeys: string[]
}

const BASE_URL = 'https://api.servicefusion.com/v1'

const resources = {
  calendarTasks: { singular: 'calendar_task', plural: 'calendar_tasks', path: '/calendar-tasks', displayName: 'Calendar Task', timestampKeys: ['updated_at', 'created_at', 'start_date', 'start_time'] },
  customers: { singular: 'customer', plural: 'customers', path: '/customers', displayName: 'Customer', canCreate: true, timestampKeys: ['updated_at', 'created_at', 'updatedOn', 'createdOn'] },
  jobs: { singular: 'job', plural: 'jobs', path: '/jobs', displayName: 'Job', canCreate: true, timestampKeys: ['updated_at', 'created_at', 'updatedOn', 'createdOn', 'scheduled_start'] },
  jobCategories: { singular: 'job_category', plural: 'job_categories', path: '/job-categories', displayName: 'Job Category', timestampKeys: ['updated_at', 'created_at'] },
  jobStatuses: { singular: 'job_status', plural: 'job_statuses', path: '/job-statuses', displayName: 'Job Status', timestampKeys: ['updated_at', 'created_at'] },
  estimates: { singular: 'estimate', plural: 'estimates', path: '/estimates', displayName: 'Estimate', canCreate: true, timestampKeys: ['updated_at', 'created_at', 'updatedOn', 'createdOn'] },
  invoices: { singular: 'invoice', plural: 'invoices', path: '/invoices', displayName: 'Invoice', timestampKeys: ['updated_at', 'created_at'] },
  paymentTypes: { singular: 'payment_type', plural: 'payment_types', path: '/payment-types', displayName: 'Payment Type', timestampKeys: ['updated_at', 'created_at'] },
  sources: { singular: 'source', plural: 'sources', path: '/sources', displayName: 'Source', timestampKeys: ['updated_at', 'created_at'] },
  techs: { singular: 'tech', plural: 'techs', path: '/techs', displayName: 'Tech', timestampKeys: ['updated_at', 'created_at'] },
} satisfies Record<string, ServiceFusionResource>

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function parseJsonObject(value: unknown, fieldName: string): JsonObject {
  if (!hasValue(value)) return {}
  const parsed = typeof value === 'string' ? JSON.parse(value) : value
  if (!parsed || Array.isArray(parsed) || typeof parsed !== 'object') {
    throw new Error(`${fieldName} must be a JSON object.`)
  }
  return parsed as JsonObject
}

function appendQuery(path: string, query: JsonObject = {}) {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (!hasValue(value)) continue
    if (Array.isArray(value)) {
      for (const item of value) {
        if (hasValue(item)) search.append(key, String(item))
      }
      continue
    }
    search.set(key, String(value))
  }
  const qs = search.toString()
  return qs ? `${path}?${qs}` : path
}

async function serviceFusionRequest(auth: unknown, path: string, method: HttpMethod = 'GET', body?: JsonObject, query?: JsonObject) {
  const token = oauthAccessToken(auth, 'Service Fusion OAuth access token')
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
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`Service Fusion API error (${response.status}): ${text || response.statusText}`)
  return data
}

function extractRecords(result: unknown): JsonObject[] {
  if (Array.isArray(result)) return result as JsonObject[]
  if (!result || typeof result !== 'object') return []
  const value = result as JsonObject
  for (const key of ['items', 'data', 'results', 'records', 'customers', 'jobs', 'estimates']) {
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
  page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
  'per-page': Property.Number({ displayName: 'Per Page', required: false, defaultValue: 50 }),
  fields: Property.ShortText({ displayName: 'Fields', description: 'Comma-separated response fields.', required: false }),
  expand: Property.ShortText({ displayName: 'Expand', description: 'Comma-separated expansion fields.', required: false }),
  sort: Property.ShortText({ displayName: 'Sort', required: false }),
  filter: Property.Json({ displayName: 'Filter Parameters', description: 'Object of Service Fusion filter query names and values, for example {"filters[status]":"Completed"}.', required: false }),
}

const customerEquipmentListAction = createAction({
  name: 'list_customer_equipment',
  displayName: 'List Customer Equipment',
  description: 'List Service Fusion equipment for a customer.',
  requireAuth: true,
  props: {
    customer_id: Property.ShortText({ displayName: 'Customer ID', required: true }),
    ...listProps,
  },
  async run(context) {
    const props = context.propsValue as JsonObject & { customer_id: string }
    const { customer_id, ...query } = props
    return serviceFusionRequest(context.auth, `/customers/${encodeURIComponent(customer_id)}/equipment`, 'GET', undefined, queryFromProps(query))
  },
})

const customerEquipmentGetAction = createAction({
  name: 'get_customer_equipment',
  displayName: 'Get Customer Equipment',
  description: 'Get one Service Fusion equipment record for a customer.',
  requireAuth: true,
  props: {
    customer_id: Property.ShortText({ displayName: 'Customer ID', required: true }),
    equipment_id: Property.ShortText({ displayName: 'Equipment ID', required: true }),
    fields: Property.ShortText({ displayName: 'Fields', required: false }),
    expand: Property.ShortText({ displayName: 'Expand', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { customer_id: string; equipment_id: string; fields?: string; expand?: string }
    return serviceFusionRequest(
      context.auth,
      `/customers/${encodeURIComponent(props.customer_id)}/equipment/${encodeURIComponent(props.equipment_id)}`,
      'GET',
      undefined,
      { fields: props.fields, expand: props.expand },
    )
  },
})

function queryFromProps(props: JsonObject) {
  const { filter, ...base } = props
  return { ...base, ...parseJsonObject(filter, 'Filter Parameters') }
}

function listResourceAction(resource: ServiceFusionResource) {
  return createAction({
    name: `list_${resource.plural}`,
    displayName: `List ${resource.displayName}${resource.plural === resource.singular ? '' : 's'}`,
    description: `List Service Fusion ${resource.displayName.toLowerCase()} records using documented pagination and filters.`,
    requireAuth: true,
    props: listProps,
    async run(context) {
      return serviceFusionRequest(context.auth, resource.path, 'GET', undefined, queryFromProps(context.propsValue as JsonObject))
    },
  })
}

function getResourceAction(resource: ServiceFusionResource) {
  return createAction({
    name: `get_${resource.singular}`,
    displayName: `Get ${resource.displayName}`,
    description: `Get a Service Fusion ${resource.displayName.toLowerCase()} by ID.`,
    requireAuth: true,
    props: {
      id: Property.ShortText({ displayName: `${resource.displayName} ID`, required: true }),
      fields: Property.ShortText({ displayName: 'Fields', required: false }),
      expand: Property.ShortText({ displayName: 'Expand', required: false }),
    },
    async run(context) {
      const props = context.propsValue as { id: string; fields?: string; expand?: string }
      return serviceFusionRequest(context.auth, `${resource.path}/${encodeURIComponent(props.id)}`, 'GET', undefined, {
        fields: props.fields,
        expand: props.expand,
      })
    },
  })
}

function createResourceAction(resource: ServiceFusionResource) {
  return createAction({
    name: `create_${resource.singular}`,
    displayName: `Create ${resource.displayName}`,
    description: `Create a Service Fusion ${resource.displayName.toLowerCase()} using the documented request body.`,
    requireAuth: true,
    props: {
      body: Property.Json({ displayName: 'Body', required: true }),
    },
    async run(context) {
      return serviceFusionRequest(context.auth, resource.path, 'POST', parseJsonObject(context.propsValue.body, 'Body'))
    },
  })
}

function pollingTrigger(resource: ServiceFusionResource) {
  return createTrigger({
    name: `${resource.singular}_created_or_updated`,
    displayName: `${resource.displayName} Created or Updated`,
    description: `Poll Service Fusion ${resource.displayName.toLowerCase()} records after an initial baseline.`,
    type: TriggerStrategy.POLLING,
    requireAuth: true,
    props: listProps,
    sampleData: { id: '123', updated_at: '2026-06-21T12:00:00Z' },
    async onEnable(context) {
      await context.store.put(`${resource.plural}:lastPoll`, new Date().toISOString())
    },
    async onDisable(context) {
      await context.store.delete(`${resource.plural}:lastPoll`)
    },
    async run(context) {
      const lastPoll = (await context.store.get(`${resource.plural}:lastPoll`) as string) || new Date().toISOString()
      const result = await serviceFusionRequest(context.auth, resource.path, 'GET', undefined, queryFromProps({ ...context.propsValue, 'per-page': 50 }))
      await context.store.put(`${resource.plural}:lastPoll`, new Date().toISOString())
      const since = new Date(lastPoll).getTime()
      return extractRecords(result).filter((record) => recordTime(record, resource.timestampKeys) > since)
    },
  })
}

function actionsForResource(resource: ServiceFusionResource) {
  return [
    listResourceAction(resource),
    getResourceAction(resource),
    ...(resource.canCreate ? [createResourceAction(resource)] : []),
  ]
}

export const serviceFusion = createPiece({
  displayName: 'Service Fusion',
  description: 'Field service customers, jobs, estimates, technicians, and equipment operations.',
  logoUrl: 'https://weavz.io/integrations/service-fusion.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY, PieceCategory.COMMERCE],
  auth: PieceAuth.OAuth2({
    displayName: 'Service Fusion OAuth2',
    required: true,
    authUrl: 'https://api.servicefusion.com/oauth/authorize',
    tokenUrl: 'https://api.servicefusion.com/oauth/access_token',
    scope: [],
  }),
  actions: [
    ...actionsForResource(resources.calendarTasks),
    ...actionsForResource(resources.customers),
    ...actionsForResource(resources.jobs),
    ...actionsForResource(resources.jobCategories),
    ...actionsForResource(resources.jobStatuses),
    ...actionsForResource(resources.estimates),
    ...actionsForResource(resources.invoices),
    ...actionsForResource(resources.paymentTypes),
    ...actionsForResource(resources.sources),
    ...actionsForResource(resources.techs),
    customerEquipmentListAction,
    customerEquipmentGetAction,
  ],
  triggers: [
    pollingTrigger(resources.calendarTasks),
    pollingTrigger(resources.customers),
    pollingTrigger(resources.jobs),
    pollingTrigger(resources.estimates),
    pollingTrigger(resources.invoices),
  ],
})
