import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps, oauthAccessToken } from '../auth-helpers'

type JsonObject = Record<string, unknown>
type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'

type FergusAuthProps = {
  accessToken?: string
  companyId?: string
  companyGuid?: string
  employeeGuid?: string
}

type FergusResource = {
  singular: string
  plural: string
  displayName: string
  path: string
  idParam: string
  updateMethod?: Extract<HttpMethod, 'POST' | 'PUT' | 'PATCH'>
  canCreate?: boolean
  canUpdate?: boolean
  canDelete?: boolean
  timestampKeys: string[]
}

const BASE_URL = 'https://api.fergus.com'

const resources = {
  jobs: { singular: 'job', plural: 'jobs', displayName: 'Job', path: '/jobs', idParam: 'jobId', canCreate: true, canUpdate: true, updateMethod: 'PUT', timestampKeys: ['updatedAt', 'createdAt', 'modifiedAt', 'dateUpdated'] },
  quotes: { singular: 'quote', plural: 'quotes', displayName: 'Quote', path: '/jobs/quotes', idParam: 'quoteId', timestampKeys: ['updatedAt', 'createdAt', 'modifiedAt', 'dateUpdated'] },
  customerInvoices: { singular: 'customer_invoice', plural: 'customer_invoices', displayName: 'Customer Invoice', path: '/customerInvoices', idParam: 'invoiceId', timestampKeys: ['updatedAt', 'createdAt', 'modifiedAt', 'invoiceDate'] },
  customers: { singular: 'customer', plural: 'customers', displayName: 'Customer', path: '/customers', idParam: 'customerId', canCreate: true, canUpdate: true, canDelete: true, updateMethod: 'PUT', timestampKeys: ['updatedAt', 'createdAt', 'modifiedAt', 'dateUpdated'] },
  sites: { singular: 'site', plural: 'sites', displayName: 'Site', path: '/sites', idParam: 'siteId', canCreate: true, canUpdate: true, updateMethod: 'PATCH', timestampKeys: ['updatedAt', 'createdAt', 'modifiedAt', 'dateUpdated'] },
  contacts: { singular: 'contact', plural: 'contacts', displayName: 'Contact', path: '/contacts', idParam: 'contactId', canCreate: true, canUpdate: true, updateMethod: 'PUT', timestampKeys: ['updatedAt', 'createdAt', 'modifiedAt', 'dateUpdated'] },
  enquiries: { singular: 'enquiry', plural: 'enquiries', displayName: 'Enquiry', path: '/enquiries', idParam: 'enquiryId', canCreate: true, timestampKeys: ['updatedAt', 'createdAt', 'modifiedAt', 'dateUpdated'] },
  timeEntries: { singular: 'time_entry', plural: 'time_entries', displayName: 'Time Entry', path: '/timeEntries', idParam: 'timeEntryId', timestampKeys: ['updatedAt', 'createdAt', 'modifiedAt', 'startTime'] },
  calendarEvents: { singular: 'calendar_event', plural: 'calendar_events', displayName: 'Calendar Event', path: '/calendarEvents', idParam: 'calendarEventId', canCreate: true, canUpdate: true, canDelete: true, updateMethod: 'POST', timestampKeys: ['updatedAt', 'createdAt', 'modifiedAt', 'start'] },
  notes: { singular: 'note', plural: 'notes', displayName: 'Note', path: '/notes', idParam: 'noteId', canCreate: true, canUpdate: true, updateMethod: 'PATCH', timestampKeys: ['updatedAt', 'createdAt', 'modifiedAt'] },
  tasks: { singular: 'task', plural: 'tasks', displayName: 'Task', path: '/tasks', idParam: 'taskId', canCreate: true, canUpdate: true, canDelete: true, updateMethod: 'PATCH', timestampKeys: ['updatedAt', 'createdAt', 'modifiedAt', 'dueDate'] },
} satisfies Record<string, FergusResource>

function isRecord(value: unknown): value is JsonObject {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function parseJsonObject(value: unknown, fieldName: string): JsonObject {
  if (!hasValue(value)) return {}
  const parsed = typeof value === 'string' ? JSON.parse(value) : value
  if (!isRecord(parsed)) throw new Error(`${fieldName} must be a JSON object.`)
  return parsed
}

function fergusAuth(authInput: unknown) {
  const oauthProps = isRecord(authInput) && isRecord(authInput.props) ? authInput.props as FergusAuthProps : undefined
  const customProps = !isRecord(authInput) || !('access_token' in authInput)
    ? customAuthProps<FergusAuthProps>(authInput, 'Fergus authentication')
    : undefined
  const props = oauthProps ?? customProps ?? {}
  const accessToken = props.accessToken || oauthAccessToken(authInput, 'Fergus OAuth access token')
  if (!props.companyId && !props.companyGuid) {
    throw new Error('Fergus requires either Company ID or Company GUID.')
  }
  return {
    accessToken,
    companyId: props.companyId,
    companyGuid: props.companyGuid,
    employeeGuid: props.employeeGuid,
  }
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

async function parseResponse(response: Response) {
  const text = await response.text()
  if (!text) return { success: true }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

async function fergusRequest(authInput: unknown, path: string, method: HttpMethod = 'GET', body?: JsonObject, query?: JsonObject) {
  const auth = fergusAuth(authInput)
  const response = await fetch(`${BASE_URL}${appendQuery(path, query)}`, {
    method,
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${auth.accessToken}`,
      ...(auth.companyId ? { 'company-id': auth.companyId } : {}),
      ...(auth.companyGuid ? { 'company-guid': auth.companyGuid } : {}),
      ...(auth.employeeGuid ? { 'employee-guid': auth.employeeGuid } : {}),
      ...(method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await parseResponse(response)
  if (!response.ok) throw new Error(`Fergus API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

function extractRecords(result: unknown): JsonObject[] {
  if (Array.isArray(result)) return result.filter(isRecord)
  if (!isRecord(result)) return []
  for (const key of ['data', 'items', 'results', 'records', 'jobs', 'quotes', 'customers', 'sites', 'contacts', 'tasks', 'calendarEvents']) {
    const nested = result[key]
    if (Array.isArray(nested)) return nested.filter(isRecord)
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

function listResourceAction(resource: FergusResource) {
  return createAction({
    name: `list_${resource.plural}`,
    displayName: `List ${resource.displayName}${resource.plural === resource.singular ? '' : 's'}`,
    description: `List Fergus ${resource.displayName.toLowerCase()} records with pagination and documented text filters where supported.`,
    requireAuth: true,
    props: {
      page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
      perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 50 }),
      filterSearchText: Property.ShortText({ displayName: 'Search Text', required: false }),
      filterSectionName: Property.ShortText({ displayName: 'Section Name', required: false }),
      filters: Property.Json({ displayName: 'Additional Filters', description: 'Object of additional documented Fergus query parameters.', required: false }),
    },
    async run(context) {
      const props = context.propsValue as JsonObject
      return fergusRequest(context.auth, resource.path, 'GET', undefined, {
        page: props.page ?? 1,
        perPage: props.perPage ?? 50,
        filterSearchText: props.filterSearchText,
        filterSectionName: props.filterSectionName,
        ...parseJsonObject(props.filters, 'Additional Filters'),
      })
    },
  })
}

function getResourceAction(resource: FergusResource) {
  return createAction({
    name: `get_${resource.singular}`,
    displayName: `Get ${resource.displayName}`,
    description: `Get a Fergus ${resource.displayName.toLowerCase()} by ID.`,
    requireAuth: true,
    props: {
      id: Property.ShortText({ displayName: `${resource.displayName} ID`, required: true }),
    },
    async run(context) {
      const { id } = context.propsValue as { id: string }
      return fergusRequest(context.auth, `${resource.path}/${encodeURIComponent(id)}`)
    },
  })
}

function createResourceAction(resource: FergusResource) {
  return createAction({
    name: `create_${resource.singular}`,
    displayName: `Create ${resource.displayName}`,
    description: `Create a Fergus ${resource.displayName.toLowerCase()} using the documented request body.`,
    requireAuth: true,
    props: {
      body: Property.Json({ displayName: 'Body', required: true }),
    },
    async run(context) {
      return fergusRequest(context.auth, resource.path, 'POST', parseJsonObject(context.propsValue.body, 'Body'))
    },
  })
}

function updateResourceAction(resource: FergusResource) {
  return createAction({
    name: `update_${resource.singular}`,
    displayName: `Update ${resource.displayName}`,
    description: `Update a Fergus ${resource.displayName.toLowerCase()} by exact ID.`,
    requireAuth: true,
    props: {
      id: Property.ShortText({ displayName: `${resource.displayName} ID`, required: true }),
      body: Property.Json({ displayName: 'Body', required: true }),
    },
    async run(context) {
      const props = context.propsValue as { id: string; body: unknown }
      return fergusRequest(context.auth, `${resource.path}/${encodeURIComponent(props.id)}`, resource.updateMethod ?? 'PATCH', parseJsonObject(props.body, 'Body'))
    },
  })
}

function deleteResourceAction(resource: FergusResource) {
  return createAction({
    name: `delete_${resource.singular}`,
    displayName: `Delete ${resource.displayName}`,
    description: `Delete a Fergus ${resource.displayName.toLowerCase()} by exact ID where the official API supports deletion.`,
    requireAuth: true,
    props: {
      id: Property.ShortText({ displayName: `${resource.displayName} ID`, required: true }),
    },
    async run(context) {
      const { id } = context.propsValue as { id: string }
      return fergusRequest(context.auth, `${resource.path}/${encodeURIComponent(id)}`, 'DELETE')
    },
  })
}

function actionsForResource(resource: FergusResource) {
  return [
    listResourceAction(resource),
    getResourceAction(resource),
    ...(resource.canCreate ? [createResourceAction(resource)] : []),
    ...(resource.canUpdate ? [updateResourceAction(resource)] : []),
    ...(resource.canDelete ? [deleteResourceAction(resource)] : []),
  ]
}

function lifecycleAction(name: string, displayName: string, description: string, path: (props: JsonObject) => string, method: HttpMethod = 'POST') {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      id: Property.ShortText({ displayName: 'ID', required: true }),
      body: Property.Json({ displayName: 'Body', description: 'Optional documented Fergus request body.', required: false }),
    },
    async run(context) {
      const props = context.propsValue as JsonObject
      return fergusRequest(context.auth, path(props), method, parseJsonObject(props.body, 'Body'))
    },
  })
}

function pollingTrigger(resource: FergusResource) {
  return createTrigger({
    name: `${resource.singular}_created_or_updated`,
    displayName: `${resource.displayName} Created or Updated`,
    description: `Poll Fergus ${resource.displayName.toLowerCase()} records after an initial baseline.`,
    type: TriggerStrategy.POLLING,
    requireAuth: true,
    props: {
      perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 50 }),
      filters: Property.Json({ displayName: 'Additional Filters', required: false }),
    },
    sampleData: { id: '123', updatedAt: '2026-06-22T00:00:00Z' },
    async onEnable(context) {
      await context.store.put(`${resource.plural}:lastPoll`, new Date().toISOString())
    },
    async onDisable(context) {
      await context.store.delete(`${resource.plural}:lastPoll`)
    },
    async run(context) {
      const lastPoll = (await context.store.get(`${resource.plural}:lastPoll`) as string) || new Date().toISOString()
      const props = context.propsValue as { perPage?: number; filters?: unknown }
      const result = await fergusRequest(context.auth, resource.path, 'GET', undefined, {
        page: 1,
        perPage: props.perPage ?? 50,
        ...parseJsonObject(props.filters, 'Additional Filters'),
      })
      await context.store.put(`${resource.plural}:lastPoll`, new Date().toISOString())
      const since = new Date(lastPoll).getTime()
      return extractRecords(result).filter((record) => recordTime(record, resource.timestampKeys) > since)
    },
  })
}

const fergusOAuth = PieceAuth.OAuth2({
  displayName: 'Fergus OAuth2',
  required: true,
  props: {
    companyId: Property.ShortText({ displayName: 'Company ID', description: 'Numeric Fergus company-id header. Provide this or Company GUID.', required: false }),
    companyGuid: Property.ShortText({ displayName: 'Company GUID', description: 'Fergus company-guid header. Provide this or Company ID.', required: false }),
    employeeGuid: Property.ShortText({ displayName: 'Employee GUID', description: 'Optional Fergus employee-guid header.', required: false }),
  },
  authUrl: 'https://auth.fergus.com/oauth2/authorize',
  tokenUrl: 'https://auth.fergus.com/oauth2/token',
  scope: [],
})

const fergusPersonalAccessToken = PieceAuth.CustomAuth({
  displayName: 'Personal Access Token',
  description: 'Fergus bearer token plus company header context.',
  required: true,
  props: {
    accessToken: PieceAuth.SecretText({ displayName: 'Access Token', required: true }),
    companyId: Property.ShortText({ displayName: 'Company ID', description: 'Numeric Fergus company-id header. Provide this or Company GUID.', required: false }),
    companyGuid: Property.ShortText({ displayName: 'Company GUID', description: 'Fergus company-guid header. Provide this or Company ID.', required: false }),
    employeeGuid: Property.ShortText({ displayName: 'Employee GUID', description: 'Optional Fergus employee-guid header.', required: false }),
  },
})

export const fergus = createPiece({
  displayName: 'Fergus',
  description: 'Trades job management for jobs, quotes, invoices, customers, sites, contacts, enquiries, notes, tasks, and schedules.',
  logoUrl: 'https://weavz.io/integrations/fergus.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE, PieceCategory.PRODUCTIVITY],
  auth: [fergusOAuth, fergusPersonalAccessToken],
  actions: [
    ...actionsForResource(resources.jobs),
    lifecycleAction('finalise_job', 'Finalise Job', 'Finalise a Fergus job by exact job ID.', props => `/jobs/${encodeURIComponent(String(props.id))}/finalise`, 'PUT'),
    lifecycleAction('hold_job', 'Hold Job', 'Put a Fergus job on hold by exact job ID.', props => `/jobs/${encodeURIComponent(String(props.id))}/hold`),
    lifecycleAction('resume_job', 'Resume Job', 'Resume a Fergus job by exact job ID.', props => `/jobs/${encodeURIComponent(String(props.id))}/resume`),
    ...actionsForResource(resources.quotes),
    lifecycleAction('publish_quote', 'Publish Quote', 'Publish a Fergus quote by exact quote ID.', props => `/jobs/quotes/${encodeURIComponent(String(props.id))}/publish`),
    lifecycleAction('mark_quote_as_sent', 'Mark Quote as Sent', 'Mark a Fergus quote as sent by exact quote ID.', props => `/jobs/quotes/${encodeURIComponent(String(props.id))}/markAsSent`),
    lifecycleAction('accept_quote', 'Accept Quote', 'Accept a Fergus quote by exact quote ID.', props => `/jobs/quotes/${encodeURIComponent(String(props.id))}/accept`),
    lifecycleAction('decline_quote', 'Decline Quote', 'Decline a Fergus quote by exact quote ID.', props => `/jobs/quotes/${encodeURIComponent(String(props.id))}/decline`),
    lifecycleAction('void_quote', 'Void Quote', 'Void a Fergus quote by exact quote ID.', props => `/jobs/quotes/${encodeURIComponent(String(props.id))}/void`),
    ...actionsForResource(resources.customerInvoices),
    ...actionsForResource(resources.customers),
    ...actionsForResource(resources.sites),
    lifecycleAction('archive_site', 'Archive Site', 'Archive a Fergus site by exact site ID.', props => `/sites/${encodeURIComponent(String(props.id))}/archive`),
    lifecycleAction('restore_site', 'Restore Site', 'Restore a Fergus site by exact site ID.', props => `/sites/${encodeURIComponent(String(props.id))}/restore`),
    ...actionsForResource(resources.contacts),
    ...actionsForResource(resources.enquiries),
    ...actionsForResource(resources.timeEntries),
    ...actionsForResource(resources.calendarEvents),
    ...actionsForResource(resources.notes),
    ...actionsForResource(resources.tasks),
    lifecycleAction('complete_task', 'Complete Task', 'Complete a Fergus task by exact task ID.', props => `/tasks/${encodeURIComponent(String(props.id))}/complete`),
    lifecycleAction('reopen_task', 'Reopen Task', 'Reopen a Fergus task by exact task ID.', props => `/tasks/${encodeURIComponent(String(props.id))}/reopen`),
    lifecycleAction('delete_attachment', 'Delete Attachment', 'Delete a Fergus attachment by exact attachment ID.', props => `/attachments/${encodeURIComponent(String(props.id))}`, 'DELETE'),
  ],
  triggers: [
    pollingTrigger(resources.jobs),
    pollingTrigger(resources.quotes),
    pollingTrigger(resources.customers),
    pollingTrigger(resources.sites),
    pollingTrigger(resources.contacts),
    pollingTrigger(resources.tasks),
    pollingTrigger(resources.calendarEvents),
  ],
})
