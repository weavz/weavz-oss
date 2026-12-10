import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://api.servicem8.com/api_1.0'
const WEBHOOK_URL = 'https://api.servicem8.com/webhook_subscriptions'

type HttpMethod = 'GET' | 'POST' | 'DELETE'
type ServiceM8Auth = string | { access_token?: string }

type ServiceM8Resource = {
  singular: string
  plural: string
  endpoint: string
  displayName: string
  listName: string
  canCreate?: boolean
  canUpdate?: boolean
  canDelete?: boolean
}

const resources = {
  jobs: { singular: 'job', plural: 'jobs', endpoint: 'job', displayName: 'Job', listName: 'Jobs', canCreate: true, canUpdate: true, canDelete: true },
  companies: { singular: 'company', plural: 'companies', endpoint: 'company', displayName: 'Company', listName: 'Companies', canCreate: true, canUpdate: true, canDelete: true },
  contacts: { singular: 'company_contact', plural: 'company_contacts', endpoint: 'companycontact', displayName: 'Company Contact', listName: 'Company Contacts', canCreate: true, canUpdate: true, canDelete: true },
  staff: { singular: 'staff_member', plural: 'staff_members', endpoint: 'staff', displayName: 'Staff Member', listName: 'Staff Members', canCreate: true, canUpdate: true, canDelete: true },
  jobPayments: { singular: 'job_payment', plural: 'job_payments', endpoint: 'jobpayment', displayName: 'Job Payment', listName: 'Job Payments', canCreate: true, canUpdate: true, canDelete: true },
  notes: { singular: 'note', plural: 'notes', endpoint: 'note', displayName: 'Note', listName: 'Notes', canCreate: true, canUpdate: true, canDelete: true },
  tasks: { singular: 'task', plural: 'tasks', endpoint: 'task', displayName: 'Task', listName: 'Tasks', canCreate: true, canUpdate: true, canDelete: true },
  materials: { singular: 'material', plural: 'materials', endpoint: 'material', displayName: 'Material', listName: 'Materials', canCreate: true, canUpdate: true, canDelete: true },
  categories: { singular: 'category', plural: 'categories', endpoint: 'category', displayName: 'Job Category', listName: 'Job Categories', canCreate: true, canUpdate: true, canDelete: true },
  jobActivities: { singular: 'job_activity', plural: 'job_activities', endpoint: 'jobactivity', displayName: 'Job Activity', listName: 'Job Activities', canCreate: true, canUpdate: true, canDelete: true },
  jobQueues: { singular: 'job_queue', plural: 'job_queues', endpoint: 'jobqueue', displayName: 'Job Queue', listName: 'Job Queues', canCreate: true, canUpdate: true, canDelete: true },
} satisfies Record<string, ServiceM8Resource>

function parseJsonObject(value: unknown, fieldName: string): Record<string, unknown> {
  if (!value) return {}
  const parsed = typeof value === 'string' ? JSON.parse(value) : value
  if (!parsed || Array.isArray(parsed) || typeof parsed !== 'object') {
    throw new Error(`${fieldName} must be a JSON object`)
  }
  return parsed as Record<string, unknown>
}

function tokenFromAuth(auth: ServiceM8Auth) {
  if (typeof auth === 'string') return { apiKey: auth }
  return { accessToken: auth.access_token }
}

function authHeaders(auth: ServiceM8Auth): Record<string, string> {
  const token = tokenFromAuth(auth)
  if (token.accessToken) return { Authorization: `Bearer ${token.accessToken}` }
  if (token.apiKey) return { 'X-API-Key': token.apiKey }
  throw new Error('ServiceM8 authentication is missing an API key or OAuth access token')
}

function appendQuery(path: string, params: Record<string, unknown>) {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue
    search.set(key, String(value))
  }
  const query = search.toString()
  return query ? `${path}?${query}` : path
}

async function serviceM8Request(auth: ServiceM8Auth, path: string, method: HttpMethod = 'GET', body?: Record<string, unknown>, extraHeaders?: Record<string, string>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      ...authHeaders(auth),
      ...(extraHeaders ?? {}),
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`ServiceM8 API error (${response.status}): ${text || response.statusText}`)
  return {
    data,
    recordUuid: response.headers.get('x-record-uuid') || undefined,
    nextCursor: response.headers.get('x-next-cursor') || undefined,
  }
}

async function serviceM8WebhookRequest(auth: ServiceM8Auth, method: HttpMethod, body?: Record<string, unknown>, id?: string) {
  const response = await fetch(id ? `${WEBHOOK_URL}/${id}` : WEBHOOK_URL, {
    method,
    headers: {
      ...authHeaders(auth),
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`ServiceM8 Webhooks API error (${response.status}): ${text || response.statusText}`)
  return data
}

function extractRecords(result: unknown): Record<string, unknown>[] {
  if (Array.isArray(result)) return result as Record<string, unknown>[]
  if (!result || typeof result !== 'object') return []
  const value = result as Record<string, unknown>
  for (const key of ['data', 'items', 'records', 'results']) {
    if (Array.isArray(value[key])) return value[key] as Record<string, unknown>[]
  }
  return []
}

function recordTimestamp(record: Record<string, unknown>) {
  for (const key of ['edit_date', 'timestamp', 'date', 'updated_at', 'created_at']) {
    const value = record[key]
    if (typeof value === 'string' || typeof value === 'number') {
      const time = new Date(value).getTime()
      if (!Number.isNaN(time)) return time
    }
  }
  return 0
}

function listResourceAction(resource: ServiceM8Resource) {
  return createAction({
    name: `list_${resource.plural}`,
    displayName: `List ${resource.listName}`,
    description: `List ServiceM8 ${resource.listName.toLowerCase()} with cursor pagination and optional OData-style filtering.`,
    requireAuth: true,
    props: {
      cursor: Property.ShortText({ displayName: 'Cursor', description: 'Use -1 for the first page. Response includes nextCursor when another page exists.', required: false, defaultValue: '-1' }),
      filter: Property.ShortText({ displayName: 'Filter', description: 'OData-style $filter expression supported by ServiceM8.', required: false }),
      orderby: Property.ShortText({ displayName: 'Order By', description: 'Optional $orderby expression.', required: false }),
    },
    async run(context) {
      const props = context.propsValue as { cursor?: string; filter?: string; orderby?: string }
      return serviceM8Request(context.auth as unknown as ServiceM8Auth, appendQuery(`/${resource.endpoint}.json`, {
        cursor: props.cursor || '-1',
        $filter: props.filter,
        $orderby: props.orderby,
      }))
    },
  })
}

function getResourceAction(resource: ServiceM8Resource) {
  return createAction({
    name: `get_${resource.singular}`,
    displayName: `Get ${resource.displayName}`,
    description: `Retrieve a ServiceM8 ${resource.displayName.toLowerCase()} by UUID.`,
    requireAuth: true,
    props: {
      uuid: Property.ShortText({ displayName: `${resource.displayName} UUID`, required: true }),
    },
    async run(context) {
      const { uuid } = context.propsValue as { uuid: string }
      return serviceM8Request(context.auth as unknown as ServiceM8Auth, `/${resource.endpoint}/${uuid}.json`)
    },
  })
}

function createResourceAction(resource: ServiceM8Resource) {
  return createAction({
    name: `create_${resource.singular}`,
    displayName: `Create ${resource.displayName}`,
    description: `Create a ServiceM8 ${resource.displayName.toLowerCase()} using the documented request body.`,
    requireAuth: true,
    props: {
      body: Property.Json({ displayName: 'Body', description: `ServiceM8 ${resource.displayName.toLowerCase()} request body. UUID is optional for records that support generated UUIDs.`, required: true }),
    },
    async run(context) {
      return serviceM8Request(context.auth as unknown as ServiceM8Auth, `/${resource.endpoint}.json`, 'POST', parseJsonObject(context.propsValue.body, 'Body'))
    },
  })
}

function updateResourceAction(resource: ServiceM8Resource) {
  return createAction({
    name: `update_${resource.singular}`,
    displayName: `Update ${resource.displayName}`,
    description: `Update a ServiceM8 ${resource.displayName.toLowerCase()} by UUID.`,
    requireAuth: true,
    props: {
      uuid: Property.ShortText({ displayName: `${resource.displayName} UUID`, required: true }),
      body: Property.Json({ displayName: 'Body', description: `Fields to update on the ${resource.displayName.toLowerCase()}.`, required: true }),
    },
    async run(context) {
      const { uuid, body } = context.propsValue as { uuid: string; body: unknown }
      return serviceM8Request(context.auth as unknown as ServiceM8Auth, `/${resource.endpoint}/${uuid}.json`, 'POST', parseJsonObject(body, 'Body'))
    },
  })
}

function deleteResourceAction(resource: ServiceM8Resource) {
  return createAction({
    name: `delete_${resource.singular}`,
    displayName: `Delete ${resource.displayName}`,
    description: `Soft-delete a ServiceM8 ${resource.displayName.toLowerCase()} by exact UUID. ServiceM8 sets active to 0.`,
    requireAuth: true,
    props: {
      uuid: Property.ShortText({ displayName: `${resource.displayName} UUID`, required: true }),
    },
    async run(context) {
      const { uuid } = context.propsValue as { uuid: string }
      return serviceM8Request(context.auth as unknown as ServiceM8Auth, `/${resource.endpoint}/${uuid}.json`, 'DELETE')
    },
  })
}

function actionsForResource(resource: ServiceM8Resource) {
  return [
    listResourceAction(resource),
    getResourceAction(resource),
    ...(resource.canCreate ? [createResourceAction(resource)] : []),
    ...(resource.canUpdate ? [updateResourceAction(resource)] : []),
    ...(resource.canDelete ? [deleteResourceAction(resource)] : []),
  ]
}

function pollingTrigger(resource: ServiceM8Resource) {
  return createTrigger({
    name: `${resource.singular}_changed`,
    displayName: `${resource.displayName} Changed`,
    description: `Poll ServiceM8 ${resource.listName.toLowerCase()} after an initial baseline.`,
    type: TriggerStrategy.POLLING,
    requireAuth: true,
    props: {
      filter: Property.ShortText({ displayName: 'Filter', description: 'Optional ServiceM8 $filter expression.', required: false }),
    },
    sampleData: { uuid: 'de305d54-75b4-431b-adb2-eb6b9e546013' },
    async onEnable(context) {
      await context.store.put(`${resource.plural}:lastPoll`, new Date().toISOString())
    },
    async onDisable(context) {
      await context.store.delete(`${resource.plural}:lastPoll`)
    },
    async run(context) {
      const lastPoll = (await context.store.get(`${resource.plural}:lastPoll`) as string) || new Date().toISOString()
      const result = await serviceM8Request(context.auth as unknown as ServiceM8Auth, appendQuery(`/${resource.endpoint}.json`, {
        cursor: '-1',
        $filter: context.propsValue.filter,
      }))
      await context.store.put(`${resource.plural}:lastPoll`, new Date().toISOString())
      const since = new Date(lastPoll).getTime()
      return extractRecords(result.data).filter((record) => recordTimestamp(record) > since)
    },
  })
}

const searchAction = createAction({
  name: 'search',
  displayName: 'Search',
  description: 'Search ServiceM8 jobs, companies, materials, attachments, form responses, assets, and knowledge articles.',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Query', required: true }),
    object: Property.StaticDropdown({
      displayName: 'Object Type',
      description: 'Leave unset for general search across supported object types.',
      required: false,
      options: { options: [
        { label: 'All Supported Types', value: 'all' },
        { label: 'Jobs', value: 'job' },
        { label: 'Companies', value: 'company' },
        { label: 'Materials', value: 'material' },
        { label: 'Attachments', value: 'attachment' },
        { label: 'Form Responses', value: 'formresponse' },
        { label: 'Assets', value: 'asset' },
      ] },
    }),
  },
  async run(context) {
    const { query, object } = context.propsValue as { query: string; object?: string }
    const path = object && object !== 'all'
      ? appendQuery('/search/object.json', { q: query, object })
      : appendQuery('/search.json', { q: query })
    return serviceM8Request(context.auth as unknown as ServiceM8Auth, path)
  },
})

const createWebhookSubscriptionAction = createAction({
  name: 'create_webhook_subscription',
  displayName: 'Create Webhook Subscription',
  description: 'Create or update a ServiceM8 webhook subscription for a callback URL. OAuth public apps must handle ServiceM8 challenge verification.',
  requireAuth: true,
  props: {
    type: Property.StaticDropdown({
      displayName: 'Subscription Type',
      required: true,
      defaultValue: 'object',
      options: { options: [{ label: 'Object Changes', value: 'object' }, { label: 'Business Event', value: 'event' }] },
    }),
    object: Property.StaticDropdown({
      displayName: 'Object',
      required: false,
      options: { options: [
        { label: 'Job', value: 'job' },
        { label: 'Job Activity', value: 'jobactivity' },
        { label: 'Job Payment', value: 'jobpayment' },
        { label: 'Note', value: 'note' },
        { label: 'Task', value: 'task' },
        { label: 'Material', value: 'material' },
        { label: 'Company', value: 'company' },
        { label: 'Attachment', value: 'attachment' },
        { label: 'Form Response', value: 'formresponse' },
      ] },
    }),
    event: Property.ShortText({ displayName: 'Event', description: 'ServiceM8 business event name for event subscriptions.', required: false }),
    callback_url: Property.ShortText({ displayName: 'Callback URL', required: true }),
    fields: Property.Json({ displayName: 'Fields', description: 'JSON array of fields for object subscriptions.', required: false }),
    unique_id: Property.ShortText({ displayName: 'Unique ID', description: 'Stable subscription identifier.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { type: string; object?: string; event?: string; callback_url: string; fields?: unknown; unique_id?: string }
    const body: Record<string, unknown> = {
      type: props.type,
      callback_url: props.callback_url,
    }
    if (props.object) body.object = props.object
    if (props.event) body.event = props.event
    if (props.unique_id) body.unique_id = props.unique_id
    if (props.fields) body.fields = typeof props.fields === 'string' ? JSON.parse(props.fields) : props.fields
    return serviceM8WebhookRequest(context.auth as unknown as ServiceM8Auth, 'POST', body)
  },
})

const listWebhookSubscriptionsAction = createAction({
  name: 'list_webhook_subscriptions',
  displayName: 'List Webhook Subscriptions',
  description: 'List active, inactive, or all ServiceM8 webhook subscriptions.',
  requireAuth: true,
  props: {
    status: Property.StaticDropdown({
      displayName: 'Status',
      required: false,
      defaultValue: 'active',
      options: { options: [{ label: 'Active', value: 'active' }, { label: 'Inactive', value: 'inactive' }, { label: 'All', value: 'all' }] },
    }),
  },
  async run(context) {
    const { status } = context.propsValue as { status?: string }
    const path = status ? `${WEBHOOK_URL}?status=${encodeURIComponent(status)}` : WEBHOOK_URL
    const response = await fetch(path, { headers: authHeaders(context.auth as unknown as ServiceM8Auth) })
    const text = await response.text()
    const data = text ? JSON.parse(text) : {}
    if (!response.ok) throw new Error(`ServiceM8 Webhooks API error (${response.status}): ${text || response.statusText}`)
    return data
  },
})

const deleteWebhookSubscriptionAction = createAction({
  name: 'delete_webhook_subscription',
  displayName: 'Delete Webhook Subscription',
  description: 'Delete a ServiceM8 webhook subscription by ID.',
  requireAuth: true,
  props: {
    id: Property.ShortText({ displayName: 'Subscription ID', required: true }),
  },
  async run(context) {
    const { id } = context.propsValue as { id: string }
    return serviceM8WebhookRequest(context.auth as unknown as ServiceM8Auth, 'DELETE', undefined, id)
  },
})

const sendEmailAction = createAction({
  name: 'send_email',
  displayName: 'Send Email',
  description: 'Send an email through ServiceM8 Messaging. This can externally notify customers or staff.',
  requireAuth: true,
  props: {
    body: Property.Json({
      displayName: 'Body',
      description: 'ServiceM8 email request body. Include recipients and at least one of htmlBody or textBody.',
      required: true,
    }),
    impersonateStaffUuid: Property.ShortText({
      displayName: 'Impersonate Staff UUID',
      description: 'Required by ServiceM8 when the body uses the platform-user-signature tag.',
      required: false,
    }),
  },
  async run(context) {
    const { body, impersonateStaffUuid } = context.propsValue as { body: unknown; impersonateStaffUuid?: string }
    return serviceM8Request(
      context.auth as unknown as ServiceM8Auth,
      '/platform_service_email',
      'POST',
      parseJsonObject(body, 'Body'),
      impersonateStaffUuid ? { 'x-impersonate-uuid': impersonateStaffUuid } : undefined,
    )
  },
})

const sendSmsAction = createAction({
  name: 'send_sms',
  displayName: 'Send SMS',
  description: 'Send an SMS through ServiceM8 Messaging. ServiceM8 states this endpoint incurs SMS charges and promotional SMS is not permitted.',
  requireAuth: true,
  props: {
    body: Property.Json({
      displayName: 'Body',
      description: 'ServiceM8 SMS request body, including recipient and message fields required by the API.',
      required: true,
    }),
  },
  async run(context) {
    return serviceM8Request(
      context.auth as unknown as ServiceM8Auth,
      '/platform_service_sms',
      'POST',
      parseJsonObject(context.propsValue.body, 'Body'),
    )
  },
})

const serviceM8OAuth = PieceAuth.OAuth2({
  displayName: 'ServiceM8 OAuth2',
  required: true,
  authUrl: 'https://go.servicem8.com/oauth/authorize',
  tokenUrl: 'https://go.servicem8.com/oauth/access_token',
  scope: [
    'vendor',
    'read_customers', 'manage_customers',
    'read_customer_contacts', 'manage_customer_contacts',
    'read_jobs', 'create_jobs', 'manage_jobs',
    'read_schedule', 'manage_schedule',
    'read_staff', 'manage_staff',
    'read_job_payments', 'manage_job_payments',
    'read_job_notes', 'publish_job_notes',
    'read_tasks', 'manage_tasks',
    'read_inventory', 'manage_inventory',
    'read_job_categories', 'manage_job_categories',
    'read_job_queues', 'manage_job_queues',
    'read_forms',
    'publish_messages',
  ],
})

const serviceM8ApiKey = PieceAuth.SecretText({
  displayName: 'ServiceM8 API Key',
  description: 'Private application API key from Settings > API Keys.',
  required: true,
})

export const servicem8 = createPiece({
  displayName: 'ServiceM8',
  description: 'Field service operations platform for jobs, customers, schedules, payments, staff, tasks, notes, and materials',
  logoUrl: 'https://weavz.io/integrations/servicem8.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE, PieceCategory.PRODUCTIVITY],
  auth: [serviceM8OAuth, serviceM8ApiKey],
  actions: [
    ...Object.values(resources).flatMap(actionsForResource),
    searchAction,
    createWebhookSubscriptionAction,
    listWebhookSubscriptionsAction,
    deleteWebhookSubscriptionAction,
    sendEmailAction,
    sendSmsAction,
  ],
  triggers: [
    pollingTrigger(resources.jobs),
    pollingTrigger(resources.companies),
    pollingTrigger(resources.jobPayments),
    pollingTrigger(resources.notes),
    pollingTrigger(resources.tasks),
  ],
})
