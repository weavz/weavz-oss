import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { legacySecretTextValue, oauthAccessToken } from '../auth-helpers'

const BASE_URL = 'https://app.practicepanther.com/api/v2'

type JsonObject = Record<string, unknown>

function getAccessToken(auth: unknown) {
  try {
    return oauthAccessToken(auth, 'PracticePanther OAuth access token')
  } catch (error) {
    const legacy = legacySecretTextValue(auth)
    if (legacy) return legacy
    throw error
  }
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

async function ppRequest(auth: unknown, path: string, options: { method?: string; query?: Record<string, string | number | boolean | undefined>; body?: JsonObject } = {}) {
  const url = new URL(`${BASE_URL}${path.startsWith('/') ? path : `/${path}`}`)
  for (const [key, value] of Object.entries(options.query || {})) {
    if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value))
  }

  const response = await fetch(url.toString(), {
    method: options.method || 'GET',
    headers: {
      'Authorization': `Bearer ${getAccessToken(auth)}`,
      ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  })
  const data = await readResponse(response)
  if (!response.ok) {
    throw new Error(`PracticePanther API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  }
  return data
}

function cleanBody(input: JsonObject) {
  return Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined && value !== null && value !== ''))
}

function bodyAction(name: string, displayName: string, description: string, path: string, method = 'POST') {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      body: Property.Json({ displayName: 'Body', description: 'PracticePanther API payload.', required: true }),
    },
    async run(context) {
      const { body } = context.propsValue as unknown as { body: JsonObject }
      if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('Body must be a JSON object.')
      return ppRequest(context.auth, path, { method, body })
    },
  })
}

function listResourceAction(name: string, displayName: string, description: string, path: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      matterId: Property.ShortText({ displayName: 'Matter ID', required: false }),
      contactId: Property.ShortText({ displayName: 'Contact ID', required: false }),
      createdSince: Property.ShortText({ displayName: 'Created Since', required: false }),
      updatedSince: Property.ShortText({ displayName: 'Updated Since', required: false }),
      limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
      query: Property.Json({ displayName: 'Additional Query Parameters', required: false }),
    },
    async run(context) {
      const props = context.propsValue as unknown as { matterId?: string; contactId?: string; createdSince?: string; updatedSince?: string; limit?: number; query?: JsonObject }
      return ppRequest(context.auth, path, {
        query: cleanBody({
          ...(props.query || {}),
          matter_id: props.matterId,
          contact_id: props.contactId,
          created_since: props.createdSince,
          updated_since: props.updatedSince,
          page_size: props.limit ?? 50,
        }) as Record<string, string | number | boolean | undefined>,
      })
    },
  })
}

function updateResourceAction(resource: string, path: string) {
  return createAction({
    name: `update_${resource}`,
    displayName: `Update ${resource.split('_').map(part => part[0].toUpperCase() + part.slice(1)).join(' ')}`,
    description: `Update a PracticePanther ${resource.replace(/_/g, ' ')} by ID.`,
    requireAuth: true,
    props: {
      id: Property.ShortText({ displayName: 'ID', required: true }),
      body: Property.Json({ displayName: 'Body', description: 'PracticePanther fields to update.', required: true }),
    },
    async run(context) {
      const { id, body } = context.propsValue as unknown as { id: string; body: JsonObject }
      return ppRequest(context.auth, `${path}/${id}`, { method: 'PUT', body })
    },
  })
}

function deleteResourceAction(resource: string, path: string) {
  return createAction({
    name: `delete_${resource}`,
    displayName: `Delete ${resource.split('_').map(part => part[0].toUpperCase() + part.slice(1)).join(' ')}`,
    description: `Delete a PracticePanther ${resource.replace(/_/g, ' ')} by ID. This removes the selected record in PracticePanther.`,
    requireAuth: true,
    props: {
      id: Property.ShortText({ displayName: 'ID', required: true }),
    },
    async run(context) {
      const { id } = context.propsValue as unknown as { id: string }
      return ppRequest(context.auth, `${path}/${id}`, { method: 'DELETE' })
    },
  })
}

const listMattersAction = createAction({
  name: 'list_matters',
  displayName: 'List Matters',
  description: 'List PracticePanther matters with optional status and date filters.',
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
        ],
      },
    }),
    createdSince: Property.ShortText({ displayName: 'Created Since', description: 'ISO timestamp filter when supported by the API.', required: false }),
    updatedSince: Property.ShortText({ displayName: 'Updated Since', description: 'ISO timestamp filter when supported by the API.', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const { status, createdSince, updatedSince, limit } = context.propsValue as unknown as {
      status?: string; createdSince?: string; updatedSince?: string; limit?: number
    }
    return ppRequest(context.auth, '/matters', {
      query: cleanBody({ page_size: limit ?? 50, status, created_since: createdSince, updated_since: updatedSince }) as Record<string, string | number | boolean | undefined>,
    })
  },
})

const getMatterAction = createAction({
  name: 'get_matter',
  displayName: 'Get Matter',
  description: 'Get details of a specific PracticePanther matter by ID.',
  requireAuth: true,
  props: {
    matterId: Property.ShortText({ displayName: 'Matter ID', required: true }),
  },
  async run(context) {
    const { matterId } = context.propsValue as unknown as { matterId: string }
    return ppRequest(context.auth, `/matters/${matterId}`)
  },
})

const createMatterAction = bodyAction('create_matter', 'Create Matter', 'Create a PracticePanther matter using the official matters payload.', '/matters')

const deleteMatterAction = deleteResourceAction('matter', '/matters')

const updateMatterAction = createAction({
  name: 'update_matter',
  displayName: 'Update Matter',
  description: 'Update a PracticePanther matter by ID.',
  requireAuth: true,
  props: {
    matterId: Property.ShortText({ displayName: 'Matter ID', required: true }),
    body: Property.Json({ displayName: 'Body', description: 'PracticePanther matter fields to update.', required: true }),
  },
  async run(context) {
    const { matterId, body } = context.propsValue as unknown as { matterId: string; body: JsonObject }
    return ppRequest(context.auth, `/matters/${matterId}`, { method: 'PUT', body })
  },
})

const listContactsAction = createAction({
  name: 'list_contacts',
  displayName: 'List Contacts',
  description: 'List PracticePanther contacts.',
  requireAuth: true,
  props: {
    createdSince: Property.ShortText({ displayName: 'Created Since', required: false }),
    updatedSince: Property.ShortText({ displayName: 'Updated Since', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const { createdSince, updatedSince, limit } = context.propsValue as unknown as { createdSince?: string; updatedSince?: string; limit?: number }
    return ppRequest(context.auth, '/contacts', {
      query: cleanBody({ page_size: limit ?? 50, created_since: createdSince, updated_since: updatedSince }) as Record<string, string | number | boolean | undefined>,
    })
  },
})

const createContactAction = createAction({
  name: 'create_contact',
  displayName: 'Create Contact',
  description: 'Create a PracticePanther contact.',
  requireAuth: true,
  props: {
    firstName: Property.ShortText({ displayName: 'First Name', required: true }),
    lastName: Property.ShortText({ displayName: 'Last Name', required: true }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
    phone: Property.ShortText({ displayName: 'Phone', required: false }),
    companyName: Property.ShortText({ displayName: 'Company Name', required: false }),
    extraFields: Property.Json({ displayName: 'Extra Fields', description: 'Additional PracticePanther contact fields.', required: false }),
  },
  async run(context) {
    const { firstName, lastName, email, phone, companyName, extraFields } = context.propsValue as unknown as {
      firstName: string; lastName: string; email?: string; phone?: string; companyName?: string; extraFields?: JsonObject
    }
    return ppRequest(context.auth, '/contacts', {
      method: 'POST',
      body: cleanBody({ ...(extraFields || {}), first_name: firstName, last_name: lastName, email, phone, company_name: companyName }),
    })
  },
})

const updateContactAction = createAction({
  name: 'update_contact',
  displayName: 'Update Contact',
  description: 'Update a PracticePanther contact by ID.',
  requireAuth: true,
  props: {
    contactId: Property.ShortText({ displayName: 'Contact ID', required: true }),
    body: Property.Json({ displayName: 'Body', description: 'PracticePanther contact fields to update.', required: true }),
  },
  async run(context) {
    const { contactId, body } = context.propsValue as unknown as { contactId: string; body: JsonObject }
    return ppRequest(context.auth, `/contacts/${contactId}`, { method: 'PUT', body })
  },
})

const deleteContactAction = deleteResourceAction('contact', '/contacts')

const listTasksAction = createAction({
  name: 'list_tasks',
  displayName: 'List Tasks',
  description: 'List PracticePanther tasks.',
  requireAuth: true,
  props: {
    matterId: Property.ShortText({ displayName: 'Matter ID', description: 'Filter tasks by matter.', required: false }),
    status: Property.StaticDropdown({
      displayName: 'Status',
      required: false,
      options: {
        options: [
          { label: 'Pending', value: 'Pending' },
          { label: 'Completed', value: 'Completed' },
        ],
      },
    }),
    createdSince: Property.ShortText({ displayName: 'Created Since', required: false }),
    updatedSince: Property.ShortText({ displayName: 'Updated Since', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const { matterId, status, createdSince, updatedSince, limit } = context.propsValue as unknown as {
      matterId?: string; status?: string; createdSince?: string; updatedSince?: string; limit?: number
    }
    return ppRequest(context.auth, '/tasks', {
      query: cleanBody({ page_size: limit ?? 50, matter_id: matterId, status, created_since: createdSince, updated_since: updatedSince }) as Record<string, string | number | boolean | undefined>,
    })
  },
})

const createTaskAction = bodyAction('create_task', 'Create Task', 'Create a PracticePanther task using the official tasks payload.', '/tasks')

const updateTaskAction = createAction({
  name: 'update_task',
  displayName: 'Update Task',
  description: 'Update a PracticePanther task by ID.',
  requireAuth: true,
  props: {
    taskId: Property.ShortText({ displayName: 'Task ID', required: true }),
    body: Property.Json({ displayName: 'Body', description: 'PracticePanther task fields to update.', required: true }),
  },
  async run(context) {
    const { taskId, body } = context.propsValue as unknown as { taskId: string; body: JsonObject }
    return ppRequest(context.auth, `/tasks/${taskId}`, { method: 'PUT', body })
  },
})

const deleteTaskAction = deleteResourceAction('task', '/tasks')

const listNotesAction = listResourceAction('list_notes', 'List Notes', 'List PracticePanther notes.', '/notes')
const createNoteAction = bodyAction('create_note', 'Create Note', 'Create a PracticePanther note.', '/notes')
const updateNoteAction = updateResourceAction('note', '/notes')
const deleteNoteAction = deleteResourceAction('note', '/notes')

const listTimeEntriesAction = listResourceAction('list_time_entries', 'List Time Entries', 'List PracticePanther time entries.', '/time_entries')
const createTimeEntryAction = bodyAction('create_time_entry', 'Create Time Entry', 'Create a PracticePanther time entry.', '/time_entries')
const updateTimeEntryAction = updateResourceAction('time_entry', '/time_entries')
const deleteTimeEntryAction = deleteResourceAction('time_entry', '/time_entries')

const listEventsAction = listResourceAction('list_events', 'List Events', 'List PracticePanther calendar events.', '/events')
const createEventAction = bodyAction('create_event', 'Create Event', 'Create a PracticePanther calendar event.', '/events')
const updateEventAction = updateResourceAction('event', '/events')
const deleteEventAction = deleteResourceAction('event', '/events')

const listExpensesAction = listResourceAction('list_expenses', 'List Expenses', 'List PracticePanther expense records.', '/expenses')
const createExpenseAction = bodyAction('create_expense', 'Create Expense', 'Create a PracticePanther expense record.', '/expenses')
const updateExpenseAction = updateResourceAction('expense', '/expenses')
const deleteExpenseAction = deleteResourceAction('expense', '/expenses')

const listInvoicesAction = listResourceAction('list_invoices', 'List Invoices', 'List PracticePanther invoices.', '/invoices')
const deleteInvoiceAction = deleteResourceAction('invoice', '/invoices')
const listPaymentsAction = listResourceAction('list_payments', 'List Payments', 'List PracticePanther payment records.', '/payments')
const deletePaymentAction = deleteResourceAction('payment', '/payments')

function recordsFromResponse(response: unknown, key: string) {
  if (Array.isArray(response)) return response
  if (response && typeof response === 'object') {
    const record = response as JsonObject
    if (Array.isArray(record.data)) return record.data
    if (Array.isArray(record[key])) return record[key]
    if (Array.isArray(record.results)) return record.results
  }
  return []
}

function timestampValue(record: JsonObject, mode: 'created' | 'updated') {
  const candidates = mode === 'created'
    ? [record.created_at, record.createdAt, record.date_created]
    : [record.updated_at, record.updatedAt, record.last_modified, record.date_modified]
  for (const candidate of candidates) {
    if (typeof candidate === 'string' || typeof candidate === 'number') return new Date(candidate)
  }
  return null
}

function pollingTrigger(name: string, displayName: string, path: string, responseKey: string, mode: 'created' | 'updated') {
  const queryKey = mode === 'created' ? 'created_since' : 'updated_since'
  return createTrigger({
    name,
    displayName,
    description: `Triggers when a PracticePanther ${responseKey.slice(0, -1) || 'record'} is ${mode}.`,
    type: TriggerStrategy.POLLING,
    requireAuth: true,
    props: {},
    sampleData: { id: '123', name: 'Sample record', [`${mode}_at`]: '2026-06-21T12:00:00Z' },
    async onEnable(context) {
      await context.store.put(`${name}:lastPoll`, new Date().toISOString())
    },
    async onDisable(context) {
      await context.store.delete(`${name}:lastPoll`)
    },
    async run(context) {
      const lastPoll = (await context.store.get(`${name}:lastPoll`)) as string | null
      const since = lastPoll ?? new Date(0).toISOString()
      const result = await ppRequest(context.auth, path, { query: { [queryKey]: since, page_size: 100 } })
      await context.store.put(`${name}:lastPoll`, new Date().toISOString())
      const records = recordsFromResponse(result, responseKey) as JsonObject[]
      return records.filter(record => {
        const timestamp = timestampValue(record, mode)
        return !timestamp || timestamp > new Date(since)
      })
    },
  })
}

const ppOAuth = PieceAuth.OAuth2({
  displayName: 'PracticePanther OAuth2',
  description: 'Connect PracticePanther with the official OAuth2 authorization-code flow.',
  required: true,
  authUrl: 'https://app.practicepanther.com/oauth/authorize',
  tokenUrl: 'https://app.practicepanther.com/oauth/token',
  scope: [],
})

const ppLegacyBearer = PieceAuth.SecretText({
  displayName: 'Legacy Bearer Token',
  description: 'Existing PracticePanther bearer token connection. OAuth2 is preferred for new connections.',
  required: true,
})

export const practicePanther = createPiece({
  displayName: 'PracticePanther',
  description: 'Legal practice management for matters, contacts, tasks, billing, and firm CRM workflows.',
  logoUrl: 'https://weavz.io/integrations/practice-panther.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: [ppOAuth, ppLegacyBearer],
  actions: [
    listMattersAction,
    getMatterAction,
    createMatterAction,
    updateMatterAction,
    deleteMatterAction,
    listContactsAction,
    createContactAction,
    updateContactAction,
    deleteContactAction,
    listTasksAction,
    createTaskAction,
    updateTaskAction,
    deleteTaskAction,
    listNotesAction,
    createNoteAction,
    updateNoteAction,
    deleteNoteAction,
    listTimeEntriesAction,
    createTimeEntryAction,
    updateTimeEntryAction,
    deleteTimeEntryAction,
    listEventsAction,
    createEventAction,
    updateEventAction,
    deleteEventAction,
    listExpensesAction,
    createExpenseAction,
    updateExpenseAction,
    deleteExpenseAction,
    listInvoicesAction,
    deleteInvoiceAction,
    listPaymentsAction,
    deletePaymentAction,
  ],
  triggers: [
    pollingTrigger('new_matter', 'New Matter', '/matters', 'matters', 'created'),
    pollingTrigger('updated_matter', 'Updated Matter', '/matters', 'matters', 'updated'),
    pollingTrigger('new_contact', 'New Contact', '/contacts', 'contacts', 'created'),
    pollingTrigger('updated_contact', 'Updated Contact', '/contacts', 'contacts', 'updated'),
    pollingTrigger('new_task', 'New Task', '/tasks', 'tasks', 'created'),
    pollingTrigger('updated_task', 'Updated Task', '/tasks', 'tasks', 'updated'),
  ],
})
