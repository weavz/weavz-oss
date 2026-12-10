import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { oauthAccessToken } from '../auth-helpers'

const DEFAULT_BASE_URL = 'https://api.smokeball.com'

type JsonObject = Record<string, unknown>

function isRecord(value: unknown): value is JsonObject {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function smokeballApiBase(auth: unknown) {
  const record = isRecord(auth) ? auth : {}
  const props = isRecord(record.props) ? record.props : {}
  const data = isRecord(record.data) ? record.data : {}
  const value = record.api_endpoint ?? record.apiEndpoint ?? props.api_endpoint ?? props.apiEndpoint ?? data.api_endpoint ?? data.apiEndpoint
  if (typeof value === 'string' && value.trim()) return value.trim().replace(/\/+$/, '')
  return DEFAULT_BASE_URL
}

async function readResponse(response: Response) {
  const text = await response.text()
  if (!text) return null
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

async function smokeballRequest(auth: unknown, path: string, options: { method?: string; query?: Record<string, string | number | boolean | undefined>; body?: JsonObject } = {}) {
  const url = new URL(`${smokeballApiBase(auth)}${path.startsWith('/') ? path : `/${path}`}`)
  for (const [key, value] of Object.entries(options.query || {})) {
    if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value))
  }

  const response = await fetch(url.toString(), {
    method: options.method || 'GET',
    headers: {
      'Authorization': `Bearer ${oauthAccessToken(auth, 'Smokeball OAuth access token')}`,
      ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  })
  const data = await readResponse(response)
  if (!response.ok) {
    throw new Error(`Smokeball API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  }
  return data
}

function compactObject(input: JsonObject) {
  return Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined && value !== null && value !== ''))
}

function jsonBodyAction(name: string, displayName: string, description: string, path: string, method = 'POST') {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      body: Property.Json({ displayName: 'Body', description: 'Smokeball API payload.', required: true }),
    },
    async run(context) {
      const { body } = context.propsValue as unknown as { body: JsonObject }
      if (!isRecord(body)) throw new Error('Body must be a JSON object.')
      return smokeballRequest(context.auth, path, { method, body })
    },
  })
}

function idAction(name: string, displayName: string, description: string, path: (props: Record<string, string>) => string, method = 'GET', props: Record<string, any> = {}) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props,
    async run(context) {
      const values = context.propsValue as unknown as Record<string, string>
      return smokeballRequest(context.auth, path(values), { method })
    },
  })
}

const listMattersAction = createAction({
  name: 'list_matters',
  displayName: 'List Matters',
  description: 'List Smokeball matters.',
  requireAuth: true,
  props: {
    status: Property.StaticDropdown({
      displayName: 'Status',
      required: false,
      options: {
        options: [
          { label: 'Open', value: 'Open' },
          { label: 'Closed', value: 'Closed' },
          { label: 'Pending', value: 'Pending' },
          { label: 'Deleted', value: 'Deleted' },
        ],
      },
    }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const { status, limit, offset } = context.propsValue as unknown as { status?: string; limit?: number; offset?: number }
    return smokeballRequest(context.auth, '/matters', {
      query: compactObject({ limit: limit ?? 50, offset: offset ?? 0, status }) as Record<string, string | number | boolean | undefined>,
    })
  },
})

const getMatterAction = createAction({
  name: 'get_matter',
  displayName: 'Get Matter',
  description: 'Get details of a specific Smokeball matter by ID.',
  requireAuth: true,
  props: {
    matterId: Property.ShortText({ displayName: 'Matter ID', required: true }),
  },
  async run(context) {
    const { matterId } = context.propsValue as unknown as { matterId: string }
    return smokeballRequest(context.auth, `/matters/${matterId}`)
  },
})

const updateMatterAction = createAction({
  name: 'update_matter',
  displayName: 'Update Matter',
  description: 'Update a Smokeball matter by ID.',
  requireAuth: true,
  props: {
    matterId: Property.ShortText({ displayName: 'Matter ID', required: true }),
    body: Property.Json({ displayName: 'Body', description: 'Smokeball matter fields to update.', required: true }),
  },
  async run(context) {
    const { matterId, body } = context.propsValue as unknown as { matterId: string; body: JsonObject }
    return smokeballRequest(context.auth, `/matters/${matterId}`, { method: 'PUT', body })
  },
})

const patchMatterAction = createAction({
  name: 'patch_matter',
  displayName: 'Patch Matter',
  description: 'Patch selected fields on a Smokeball matter by ID.',
  requireAuth: true,
  props: {
    matterId: Property.ShortText({ displayName: 'Matter ID', required: true }),
    body: Property.Json({ displayName: 'Patch Body', description: 'Smokeball matter patch payload.', required: true }),
  },
  async run(context) {
    const { matterId, body } = context.propsValue as unknown as { matterId: string; body: JsonObject }
    return smokeballRequest(context.auth, `/matters/${matterId}`, { method: 'PATCH', body })
  },
})

const deleteMatterAction = idAction(
  'delete_matter',
  'Delete Matter',
  'Delete a Smokeball matter by ID.',
  props => `/matters/${props.matterId}`,
  'DELETE',
  { matterId: Property.ShortText({ displayName: 'Matter ID', required: true }) },
)

const listContactsAction = createAction({
  name: 'list_contacts',
  displayName: 'List Contacts',
  description: 'List Smokeball contacts.',
  requireAuth: true,
  props: {
    search: Property.ShortText({ displayName: 'Search', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const { search, limit, offset } = context.propsValue as unknown as { search?: string; limit?: number; offset?: number }
    return smokeballRequest(context.auth, '/contacts', {
      query: compactObject({ limit: limit ?? 50, offset: offset ?? 0, search }) as Record<string, string | number | boolean | undefined>,
    })
  },
})

const updateContactAction = createAction({
  name: 'update_contact',
  displayName: 'Update Contact',
  description: 'Update a Smokeball contact by ID.',
  requireAuth: true,
  props: {
    contactId: Property.ShortText({ displayName: 'Contact ID', required: true }),
    body: Property.Json({ displayName: 'Body', description: 'Smokeball contact fields to update.', required: true }),
  },
  async run(context) {
    const { contactId, body } = context.propsValue as unknown as { contactId: string; body: JsonObject }
    return smokeballRequest(context.auth, `/contacts/${contactId}`, { method: 'PUT', body })
  },
})

const deleteContactAction = idAction(
  'delete_contact',
  'Delete Contact',
  'Delete a Smokeball contact by ID.',
  props => `/contacts/${props.contactId}`,
  'DELETE',
  { contactId: Property.ShortText({ displayName: 'Contact ID', required: true }) },
)

function listScopedAction(name: string, displayName: string, description: string, path: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      matterId: Property.ShortText({ displayName: 'Matter ID', required: false }),
      limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
      offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
      query: Property.Json({ displayName: 'Additional Query Parameters', required: false }),
    },
    async run(context) {
      const props = context.propsValue as unknown as { matterId?: string; limit?: number; offset?: number; query?: JsonObject }
      return smokeballRequest(context.auth, path, {
        query: compactObject({ ...(props.query || {}), matterId: props.matterId, limit: props.limit ?? 50, offset: props.offset ?? 0 }) as Record<string, string | number | boolean | undefined>,
      })
    },
  })
}

const updateTaskAction = createAction({
  name: 'update_task',
  displayName: 'Update Task',
  description: 'Update a Smokeball task by ID.',
  requireAuth: true,
  props: {
    taskId: Property.ShortText({ displayName: 'Task ID', required: true }),
    body: Property.Json({ displayName: 'Body', description: 'Smokeball task payload.', required: true }),
  },
  async run(context) {
    const { taskId, body } = context.propsValue as unknown as { taskId: string; body: JsonObject }
    return smokeballRequest(context.auth, `/tasks/${taskId}`, { method: 'PUT', body })
  },
})

const deleteTaskAction = idAction(
  'delete_task',
  'Delete Task',
  'Delete a Smokeball task by ID.',
  props => `/tasks/${props.taskId}`,
  'DELETE',
  { taskId: Property.ShortText({ displayName: 'Task ID', required: true }) },
)

const updateMemoAction = createAction({
  name: 'update_memo',
  displayName: 'Update Memo',
  description: 'Update a Smokeball memo/note by ID.',
  requireAuth: true,
  props: {
    memoId: Property.ShortText({ displayName: 'Memo ID', required: true }),
    body: Property.Json({ displayName: 'Body', description: 'Smokeball memo payload.', required: true }),
  },
  async run(context) {
    const { memoId, body } = context.propsValue as unknown as { memoId: string; body: JsonObject }
    return smokeballRequest(context.auth, `/memos/${memoId}`, { method: 'PUT', body })
  },
})

const deleteMemoAction = idAction(
  'delete_memo',
  'Delete Memo',
  'Delete a Smokeball memo/note by ID.',
  props => `/memos/${props.memoId}`,
  'DELETE',
  { memoId: Property.ShortText({ displayName: 'Memo ID', required: true }) },
)

const listEventsAction = listScopedAction('list_events', 'List Events', 'List Smokeball calendar events.', '/events')
const createEventAction = jsonBodyAction('create_event', 'Create Event', 'Create a Smokeball calendar event.', '/events')

const updateEventAction = createAction({
  name: 'update_event',
  displayName: 'Update Event',
  description: 'Update a Smokeball calendar event by ID.',
  requireAuth: true,
  props: {
    eventId: Property.ShortText({ displayName: 'Event ID', required: true }),
    body: Property.Json({ displayName: 'Body', description: 'Smokeball event payload.', required: true }),
  },
  async run(context) {
    const { eventId, body } = context.propsValue as unknown as { eventId: string; body: JsonObject }
    return smokeballRequest(context.auth, `/events/${eventId}`, { method: 'PUT', body })
  },
})

const deleteEventAction = idAction(
  'delete_event',
  'Delete Event',
  'Delete a Smokeball calendar event by ID.',
  props => `/events/${props.eventId}`,
  'DELETE',
  { eventId: Property.ShortText({ displayName: 'Event ID', required: true }) },
)

const getFileDownloadUrlAction = idAction(
  'get_file_download_url',
  'Get File Download URL',
  'Get a temporary Smokeball download URL for a matter file.',
  props => `/matters/${props.matterId}/documents/files/${props.fileId}/download`,
  'GET',
  {
    matterId: Property.ShortText({ displayName: 'Matter ID', required: true }),
    fileId: Property.ShortText({ displayName: 'File ID', required: true }),
  },
)

const getFileUploadUrlAction = idAction(
  'get_file_upload_url',
  'Get File Upload URL',
  'Get a Smokeball upload URL for a matter file workflow.',
  props => `/matters/${props.matterId}/documents/files/${props.fileId}/upload`,
  'GET',
  {
    matterId: Property.ShortText({ displayName: 'Matter ID', required: true }),
    fileId: Property.ShortText({ displayName: 'File ID', required: true }),
  },
)

const deleteFileAction = idAction(
  'delete_file',
  'Delete File',
  'Delete a Smokeball matter file by matter ID and file ID.',
  props => `/matters/${props.matterId}/documents/files/${props.fileId}`,
  'DELETE',
  {
    matterId: Property.ShortText({ displayName: 'Matter ID', required: true }),
    fileId: Property.ShortText({ displayName: 'File ID', required: true }),
  },
)

const listInvoicesAction = idAction(
  'list_invoices',
  'List Invoices',
  'List Smokeball invoices for a matter.',
  props => `/matters/${props.matterId}/invoices`,
  'GET',
  { matterId: Property.ShortText({ displayName: 'Matter ID', required: true }) },
)

const getInvoiceAction = idAction(
  'get_invoice',
  'Get Invoice',
  'Get a Smokeball invoice by matter ID and invoice ID.',
  props => `/matters/${props.matterId}/invoices/${props.invoiceId}`,
  'GET',
  {
    matterId: Property.ShortText({ displayName: 'Matter ID', required: true }),
    invoiceId: Property.ShortText({ displayName: 'Invoice ID', required: true }),
  },
)

const getInvoiceDownloadUrlAction = idAction(
  'get_invoice_download_url',
  'Get Invoice Download URL',
  'Get a temporary Smokeball download URL for an invoice.',
  props => `/matters/${props.matterId}/invoices/${props.invoiceId}/download`,
  'GET',
  {
    matterId: Property.ShortText({ displayName: 'Matter ID', required: true }),
    invoiceId: Property.ShortText({ displayName: 'Invoice ID', required: true }),
  },
)

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Call a Smokeball API endpoint with the connected OAuth token.',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'GET',
      options: {
        options: [
          { label: 'GET', value: 'GET' },
          { label: 'POST', value: 'POST' },
          { label: 'PUT', value: 'PUT' },
          { label: 'PATCH', value: 'PATCH' },
          { label: 'DELETE', value: 'DELETE' },
        ],
      },
    }),
    path: Property.ShortText({ displayName: 'Path', required: true }),
    query: Property.Json({ displayName: 'Query Parameters', required: false }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { method: string; path: string; query?: JsonObject; body?: JsonObject }
    return smokeballRequest(context.auth, props.path, {
      method: props.method,
      query: props.query as Record<string, string | number | boolean | undefined> | undefined,
      body: props.body,
    })
  },
})

function smokeballWebhookEvent(body: unknown) {
  if (!isRecord(body)) return ''
  return String(body.event ?? body.eventType ?? body.type ?? '').trim()
}

const webhookEventReceivedTrigger = createTrigger({
  name: 'webhook_event_received',
  displayName: 'Webhook Event Received',
  description: 'Receive Smokeball webhook payloads configured in the Smokeball Developer Console.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {
    eventFilter: Property.ShortText({ displayName: 'Event Filter', required: false }),
    setupNote: Property.MarkDown({
      value: 'Create a Smokeball webhook subscription in the Developer Console and use this trigger URL as the callback. This trigger receives the body and leaves signature handling to upstream webhook configuration.',
    }),
  },
  sampleData: { event: 'matter.updated', matterId: 'matter_123' },
  async onEnable(context) {
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    const { eventFilter } = context.propsValue as unknown as { eventFilter?: string }
    const expected = eventFilter?.trim()
    const actual = smokeballWebhookEvent(context.payload.body)
    if (!expected || actual === expected) return [context.payload.body]
    return []
  },
})

export const smokeball = createPiece({
  displayName: 'Smokeball',
  description: 'Legal practice management for matters, contacts, tasks, document metadata, notes, and webhook events.',
  logoUrl: 'https://weavz.io/integrations/smokeball.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.OAuth2({
    displayName: 'Authentication',
    description: 'Connect your Smokeball account with OAuth2.',
    required: true,
    authUrl: 'https://auth.smokeball.com/oauth2/authorize',
    tokenUrl: 'https://auth.smokeball.com/oauth2/token',
    scope: [],
  }),
  actions: [
    listMattersAction,
    getMatterAction,
    jsonBodyAction('create_matter', 'Create Matter', 'Create a Smokeball matter using the official matters payload.', '/matters'),
    updateMatterAction,
    patchMatterAction,
    deleteMatterAction,
    listContactsAction,
    jsonBodyAction('create_contact', 'Create Contact', 'Create a Smokeball contact using the official contacts payload.', '/contacts'),
    updateContactAction,
    deleteContactAction,
    listScopedAction('list_tasks', 'List Tasks', 'List Smokeball tasks.', '/tasks'),
    jsonBodyAction('create_task', 'Create Task', 'Create a Smokeball task using the official tasks payload.', '/tasks'),
    updateTaskAction,
    deleteTaskAction,
    listScopedAction('list_documents', 'List Documents Metadata', 'List Smokeball document/file metadata only; this action does not download document bodies.', '/documents'),
    getFileDownloadUrlAction,
    getFileUploadUrlAction,
    deleteFileAction,
    listScopedAction('list_memos', 'List Memos', 'List Smokeball memo/note records.', '/memos'),
    jsonBodyAction('create_memo', 'Create Memo', 'Create a Smokeball memo/note using the official memo payload.', '/memos'),
    updateMemoAction,
    deleteMemoAction,
    listEventsAction,
    createEventAction,
    updateEventAction,
    deleteEventAction,
    listInvoicesAction,
    getInvoiceAction,
    getInvoiceDownloadUrlAction,
    customApiCallAction,
  ],
  triggers: [webhookEventReceivedTrigger],
})
