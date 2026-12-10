import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { oauthAccessToken } from '../auth-helpers'

const BASE_URL = 'https://app.clio.com/api/v4'

type JsonObject = Record<string, unknown>

async function readResponse(response: Response) {
  const text = await response.text()
  if (!text) return null
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

async function clioRequest(auth: unknown, path: string, options: { method?: string; query?: Record<string, string | number | boolean | undefined>; body?: JsonObject } = {}) {
  const url = new URL(`${BASE_URL}${path.startsWith('/') ? path : `/${path}`}`)
  for (const [key, value] of Object.entries(options.query || {})) {
    if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value))
  }

  const response = await fetch(url.toString(), {
    method: options.method || 'GET',
    headers: {
      'Authorization': `Bearer ${oauthAccessToken(auth, 'Clio OAuth access token')}`,
      ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  })
  const data = await readResponse(response)
  if (!response.ok) {
    throw new Error(`Clio API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  }
  return data
}

function compactObject(input: JsonObject) {
  return Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined && value !== null && value !== ''))
}

function bytesToBase64(bytes: Uint8Array) {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

function jsonBodyAction(name: string, displayName: string, description: string, path: string, method = 'POST') {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      body: Property.Json({
        displayName: 'Body',
        description: 'Clio API payload. Use the official data wrapper when required by the endpoint.',
        required: true,
      }),
    },
    async run(context) {
      const { body } = context.propsValue as unknown as { body: JsonObject }
      if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('Body must be a JSON object.')
      return clioRequest(context.auth, path, { method, body })
    },
  })
}

function deleteAction(name: string, displayName: string, description: string, pathPrefix: string, idPropName: string, idDisplayName: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      [idPropName]: Property.ShortText({ displayName: idDisplayName, required: true }),
    },
    async run(context) {
      const props = context.propsValue as unknown as Record<string, string>
      return clioRequest(context.auth, `${pathPrefix}/${props[idPropName]}.json`, { method: 'DELETE' })
    },
  })
}

const listMattersAction = createAction({
  name: 'list_matters',
  displayName: 'List Matters',
  description: 'List Clio matters with optional status filter.',
  requireAuth: true,
  props: {
    status: Property.StaticDropdown({
      displayName: 'Status',
      required: false,
      options: {
        options: [
          { label: 'Open', value: 'open' },
          { label: 'Closed', value: 'closed' },
          { label: 'Pending', value: 'pending' },
        ],
      },
    }),
    fields: Property.ShortText({
      displayName: 'Fields',
      description: 'Comma-separated Clio fields. Keep this narrow for least privilege.',
      required: false,
      defaultValue: 'id,display_number,description,status,client,open_date,close_date',
    }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 20 }),
  },
  async run(context) {
    const { status, fields, limit } = context.propsValue as unknown as { status?: string; fields?: string; limit?: number }
    return clioRequest(context.auth, '/matters.json', {
      query: compactObject({ limit: limit ?? 20, fields: fields || 'id,display_number,description,status,client,open_date,close_date', status }) as Record<string, string | number | boolean | undefined>,
    })
  },
})

const getMatterAction = createAction({
  name: 'get_matter',
  displayName: 'Get Matter',
  description: 'Get details of a specific Clio matter.',
  requireAuth: true,
  props: {
    matterId: Property.ShortText({ displayName: 'Matter ID', required: true }),
    fields: Property.ShortText({
      displayName: 'Fields',
      description: 'Comma-separated Clio fields. Avoid broad exports unless needed.',
      required: false,
      defaultValue: 'id,display_number,description,status,client,open_date,close_date,practice_area,responsible_attorney',
    }),
  },
  async run(context) {
    const { matterId, fields } = context.propsValue as unknown as { matterId: string; fields?: string }
    return clioRequest(context.auth, `/matters/${matterId}.json`, {
      query: { fields: fields || 'id,display_number,description,status,client,open_date,close_date,practice_area,responsible_attorney' },
    })
  },
})

const listContactsAction = createAction({
  name: 'list_contacts',
  displayName: 'List Contacts',
  description: 'List Clio contacts.',
  requireAuth: true,
  props: {
    type: Property.StaticDropdown({
      displayName: 'Contact Type',
      required: false,
      options: {
        options: [
          { label: 'Person', value: 'Person' },
          { label: 'Company', value: 'Company' },
        ],
      },
    }),
    fields: Property.ShortText({
      displayName: 'Fields',
      required: false,
      defaultValue: 'id,name,first_name,last_name,type,primary_email_address,primary_phone_number',
    }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 20 }),
  },
  async run(context) {
    const { type, fields, limit } = context.propsValue as unknown as { type?: string; fields?: string; limit?: number }
    return clioRequest(context.auth, '/contacts.json', {
      query: compactObject({ limit: limit ?? 20, fields: fields || 'id,name,first_name,last_name,type,primary_email_address,primary_phone_number', type }) as Record<string, string | number | boolean | undefined>,
    })
  },
})

const listTasksAction = createAction({
  name: 'list_tasks',
  displayName: 'List Tasks',
  description: 'List Clio tasks, optionally filtered by matter.',
  requireAuth: true,
  props: {
    matterId: Property.ShortText({ displayName: 'Matter ID', required: false }),
    status: Property.ShortText({ displayName: 'Status', required: false }),
    fields: Property.ShortText({ displayName: 'Fields', required: false, defaultValue: 'id,name,status,due_at,matter,assignee' }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 20 }),
  },
  async run(context) {
    const { matterId, status, fields, limit } = context.propsValue as unknown as {
      matterId?: string; status?: string; fields?: string; limit?: number
    }
    return clioRequest(context.auth, '/tasks.json', {
      query: compactObject({ limit: limit ?? 20, fields: fields || 'id,name,status,due_at,matter,assignee', matter_id: matterId, status }) as Record<string, string | number | boolean | undefined>,
    })
  },
})

const listActivitiesAction = createAction({
  name: 'list_activities',
  displayName: 'List Activities',
  description: 'List Clio activities such as time and expense entries.',
  requireAuth: true,
  props: {
    matterId: Property.ShortText({ displayName: 'Matter ID', description: 'Filter by matter ID.', required: false }),
    fields: Property.ShortText({ displayName: 'Fields', required: false, defaultValue: 'id,type,date,quantity,price,total,note,matter,user' }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 20 }),
  },
  async run(context) {
    const { matterId, fields, limit } = context.propsValue as unknown as { matterId?: string; fields?: string; limit?: number }
    return clioRequest(context.auth, '/activities.json', {
      query: compactObject({ limit: limit ?? 20, fields: fields || 'id,type,date,quantity,price,total,note,matter,user', matter_id: matterId }) as Record<string, string | number | boolean | undefined>,
    })
  },
})

const listDocumentsAction = createAction({
  name: 'list_documents',
  displayName: 'List Documents Metadata',
  description: 'List Clio document metadata. This action does not download document bodies.',
  requireAuth: true,
  props: {
    matterId: Property.ShortText({ displayName: 'Matter ID', required: false }),
    fields: Property.ShortText({ displayName: 'Fields', required: false, defaultValue: 'id,name,type,size,created_at,updated_at,parent,matter' }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 20 }),
  },
  async run(context) {
    const { matterId, fields, limit } = context.propsValue as unknown as { matterId?: string; fields?: string; limit?: number }
    return clioRequest(context.auth, '/documents.json', {
      query: compactObject({ limit: limit ?? 20, fields: fields || 'id,name,type,size,created_at,updated_at,parent,matter', matter_id: matterId }) as Record<string, string | number | boolean | undefined>,
    })
  },
})

const updateMatterAction = createAction({
  name: 'update_matter',
  displayName: 'Update Matter',
  description: 'Update a Clio matter by ID.',
  requireAuth: true,
  props: {
    matterId: Property.ShortText({ displayName: 'Matter ID', required: true }),
    body: Property.Json({ displayName: 'Body', description: 'Clio matter payload.', required: true }),
  },
  async run(context) {
    const { matterId, body } = context.propsValue as unknown as { matterId: string; body: JsonObject }
    return clioRequest(context.auth, `/matters/${matterId}.json`, { method: 'PATCH', body })
  },
})

const deleteMatterAction = deleteAction('delete_matter', 'Delete Matter', 'Delete a Clio matter by ID. Clio returns 204 No Content when the record is deleted.', '/matters', 'matterId', 'Matter ID')

const updateContactAction = createAction({
  name: 'update_contact',
  displayName: 'Update Contact',
  description: 'Update a Clio contact by ID.',
  requireAuth: true,
  props: {
    contactId: Property.ShortText({ displayName: 'Contact ID', required: true }),
    body: Property.Json({ displayName: 'Body', description: 'Clio contact payload.', required: true }),
  },
  async run(context) {
    const { contactId, body } = context.propsValue as unknown as { contactId: string; body: JsonObject }
    return clioRequest(context.auth, `/contacts/${contactId}.json`, { method: 'PATCH', body })
  },
})

const deleteContactAction = deleteAction('delete_contact', 'Delete Contact', 'Delete a Clio contact by ID. Clio returns 204 No Content when the record is deleted.', '/contacts', 'contactId', 'Contact ID')

const updateTaskAction = createAction({
  name: 'update_task',
  displayName: 'Update Task',
  description: 'Update a Clio task by ID.',
  requireAuth: true,
  props: {
    taskId: Property.ShortText({ displayName: 'Task ID', required: true }),
    body: Property.Json({ displayName: 'Body', description: 'Clio task payload.', required: true }),
  },
  async run(context) {
    const { taskId, body } = context.propsValue as unknown as { taskId: string; body: JsonObject }
    return clioRequest(context.auth, `/tasks/${taskId}.json`, { method: 'PATCH', body })
  },
})

const deleteTaskAction = deleteAction('delete_task', 'Delete Task', 'Delete a Clio task by ID. Clio returns 204 No Content when the record is deleted.', '/tasks', 'taskId', 'Task ID')

const deleteActivityAction = deleteAction('delete_activity', 'Delete Activity', 'Delete a Clio activity/time entry by ID. Clio returns 204 No Content when the record is deleted.', '/activities', 'activityId', 'Activity ID')

const deleteDocumentAction = deleteAction('delete_document', 'Delete Document', 'Delete a Clio document metadata/file record by ID. Clio returns 204 No Content when the record is deleted.', '/documents', 'documentId', 'Document ID')

const listNotesAction = createAction({
  name: 'list_notes',
  displayName: 'List Notes',
  description: 'List Clio notes. The type parameter must be matter or contact.',
  requireAuth: true,
  props: {
    type: Property.StaticDropdown({
      displayName: 'Note Type',
      required: true,
      options: { options: [{ label: 'Matter', value: 'matter' }, { label: 'Contact', value: 'contact' }] },
    }),
    matterId: Property.ShortText({ displayName: 'Matter ID', required: false }),
    contactId: Property.ShortText({ displayName: 'Contact ID', required: false }),
    fields: Property.ShortText({ displayName: 'Fields', required: false, defaultValue: 'id,subject,detail,created_at,updated_at,matter,contact' }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 20 }),
  },
  async run(context) {
    const { type, matterId, contactId, fields, limit } = context.propsValue as unknown as {
      type: string; matterId?: string; contactId?: string; fields?: string; limit?: number
    }
    return clioRequest(context.auth, '/notes.json', {
      query: compactObject({ type, matter_id: matterId, contact_id: contactId, fields: fields || 'id,subject,detail,created_at,updated_at,matter,contact', limit: limit ?? 20 }) as Record<string, string | number | boolean | undefined>,
    })
  },
})

const updateNoteAction = createAction({
  name: 'update_note',
  displayName: 'Update Note',
  description: 'Update a Clio note by ID.',
  requireAuth: true,
  props: {
    noteId: Property.ShortText({ displayName: 'Note ID', required: true }),
    body: Property.Json({ displayName: 'Body', description: 'Clio note payload.', required: true }),
  },
  async run(context) {
    const { noteId, body } = context.propsValue as unknown as { noteId: string; body: JsonObject }
    return clioRequest(context.auth, `/notes/${noteId}.json`, { method: 'PATCH', body })
  },
})

const deleteNoteAction = deleteAction('delete_note', 'Delete Note', 'Delete a Clio note by ID. Clio returns 204 No Content when the record is deleted.', '/notes', 'noteId', 'Note ID')

const downloadDocumentAction = createAction({
  name: 'download_document',
  displayName: 'Download Document',
  description: 'Download a Clio document by ID and return base64 content with content type metadata.',
  requireAuth: true,
  props: {
    documentId: Property.ShortText({ displayName: 'Document ID', required: true }),
  },
  async run(context) {
    const { documentId } = context.propsValue as unknown as { documentId: string }
    const response = await fetch(`${BASE_URL}/documents/${documentId}/download.json`, {
      headers: { Authorization: `Bearer ${oauthAccessToken(context.auth, 'Clio OAuth access token')}` },
    })
    if (!response.ok) {
      const data = await readResponse(response)
      throw new Error(`Clio document download error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
    }
    const bytes = new Uint8Array(await response.arrayBuffer())
    return {
      base64Content: bytesToBase64(bytes),
      contentType: response.headers.get('content-type') || 'application/octet-stream',
      contentDisposition: response.headers.get('content-disposition') || undefined,
      sizeBytes: bytes.length,
    }
  },
})

const listPaymentLinksAction = createAction({
  name: 'list_payment_links',
  displayName: 'List Payment Links',
  description: 'List Clio Payments payment links visible to the connected user.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 20 }),
  },
  async run(context) {
    const { limit } = context.propsValue as unknown as { limit?: number }
    return clioRequest(context.auth, '/clio_payments/links.json', { query: { limit: limit ?? 20 } })
  },
})

const createPaymentLinkAction = jsonBodyAction('create_payment_link', 'Create Payment Link', 'Create a Clio Payments payment link using the official payment link payload.', '/clio_payments/links.json')

const listPaymentsAction = createAction({
  name: 'list_payments',
  displayName: 'List Payments',
  description: 'List Clio Payments payment records visible to the connected user.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 20 }),
  },
  async run(context) {
    const { limit } = context.propsValue as unknown as { limit?: number }
    return clioRequest(context.auth, '/clio_payments/payments.json', { query: { limit: limit ?? 20 } })
  },
})

const listWebhooksAction = createAction({
  name: 'list_webhooks',
  displayName: 'List Webhooks',
  description: 'List Clio webhook subscriptions available to the connected app.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 20 }),
  },
  async run(context) {
    const { limit } = context.propsValue as unknown as { limit?: number }
    return clioRequest(context.auth, '/webhooks.json', { query: { limit: limit ?? 20 } })
  },
})

const createWebhookAction = createAction({
  name: 'create_webhook',
  displayName: 'Create Webhook',
  description: 'Create a Clio webhook subscription. Use the trigger URL as the callback URL.',
  requireAuth: true,
  props: {
    url: Property.ShortText({ displayName: 'Callback URL', required: true }),
    model: Property.ShortText({ displayName: 'Model', description: 'For example Matter, Contact, Task, or Activity.', required: true }),
    events: Property.Array({ displayName: 'Events', description: 'Clio event names to subscribe to.', required: true }),
    extraFields: Property.Json({ displayName: 'Extra Fields', description: 'Additional Clio webhook fields.', required: false }),
  },
  async run(context) {
    const { url, model, events, extraFields } = context.propsValue as unknown as {
      url: string; model: string; events: unknown[]; extraFields?: JsonObject
    }
    return clioRequest(context.auth, '/webhooks.json', {
      method: 'POST',
      body: { data: compactObject({ ...(extraFields || {}), url, model, events }) },
    })
  },
})

const deleteWebhookAction = createAction({
  name: 'delete_webhook',
  displayName: 'Delete Webhook',
  description: 'Delete a Clio webhook subscription by ID.',
  requireAuth: true,
  props: {
    webhookId: Property.ShortText({ displayName: 'Webhook ID', required: true }),
  },
  async run(context) {
    const { webhookId } = context.propsValue as unknown as { webhookId: string }
    return clioRequest(context.auth, `/webhooks/${webhookId}.json`, { method: 'DELETE' })
  },
})

function clioWebhookEvent(body: unknown) {
  if (!body || typeof body !== 'object') return ''
  const record = body as JsonObject
  return String(record.event ?? record.event_type ?? record.type ?? record.action ?? '').trim()
}

const webhookEventReceivedTrigger = createTrigger({
  name: 'webhook_event_received',
  displayName: 'Webhook Event Received',
  description: 'Receive Clio webhook payloads. Create the subscription in Clio using this trigger URL.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {
    eventFilter: Property.ShortText({ displayName: 'Event Filter', required: false }),
    setupNote: Property.MarkDown({
      value: 'Use the Create Webhook action or Clio Developer settings to subscribe this trigger URL. Clio sends signed HTTP requests; this trigger receives the body but does not verify signatures.',
    }),
  },
  sampleData: { event: 'matter.updated', model: 'Matter', id: '123' },
  async onEnable(context) {
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    const { eventFilter } = context.propsValue as unknown as { eventFilter?: string }
    const expected = eventFilter?.trim()
    const actual = clioWebhookEvent(context.payload.body)
    if (!expected || actual === expected) return [context.payload.body]
    return []
  },
})

export const clio = createPiece({
  displayName: 'Clio',
  description: 'Legal practice management for matters, contacts, tasks, time entries, document metadata, and webhooks.',
  logoUrl: 'https://weavz.io/integrations/clio.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.OAuth2({
    displayName: 'Authentication',
    description: 'Connect your Clio account with OAuth2.',
    required: true,
    authUrl: 'https://app.clio.com/oauth/authorize',
    tokenUrl: 'https://app.clio.com/oauth/token',
    scope: [],
  }),
  actions: [
    listMattersAction,
    getMatterAction,
    jsonBodyAction('create_matter', 'Create Matter', 'Create a Clio matter using the official matters payload.', '/matters.json'),
    updateMatterAction,
    deleteMatterAction,
    listContactsAction,
    jsonBodyAction('create_contact', 'Create Contact', 'Create a Clio contact using the official contacts payload.', '/contacts.json'),
    updateContactAction,
    deleteContactAction,
    listTasksAction,
    jsonBodyAction('create_task', 'Create Task', 'Create a Clio task using the official tasks payload.', '/tasks.json'),
    updateTaskAction,
    deleteTaskAction,
    listActivitiesAction,
    jsonBodyAction('create_activity', 'Create Activity', 'Create a Clio activity/time entry using the official activities payload.', '/activities.json'),
    deleteActivityAction,
    listNotesAction,
    jsonBodyAction('create_note', 'Create Note', 'Create a Clio note using the official notes payload.', '/notes.json'),
    updateNoteAction,
    deleteNoteAction,
    listDocumentsAction,
    downloadDocumentAction,
    deleteDocumentAction,
    listPaymentLinksAction,
    createPaymentLinkAction,
    listPaymentsAction,
    listWebhooksAction,
    createWebhookAction,
    deleteWebhookAction,
  ],
  triggers: [webhookEventReceivedTrigger],
})
