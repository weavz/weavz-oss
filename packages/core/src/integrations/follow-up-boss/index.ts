import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://api.followupboss.com/v1'

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function compactObject(input: JsonObject): JsonObject {
  return Object.fromEntries(Object.entries(input).filter(([, value]) => {
    if (!hasValue(value)) return false
    if (Array.isArray(value) && value.length === 0) return false
    return true
  }))
}

function appendQuery(path: string, queryParams?: JsonObject): string {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(queryParams ?? {})) {
    if (!hasValue(value)) continue
    query.set(key, String(value))
  }
  const qs = query.toString()
  return qs ? `${path}${path.includes('?') ? '&' : '?'}${qs}` : path
}

async function fubRequest(auth: unknown, path: string, init: RequestInit = {}, queryParams?: JsonObject): Promise<unknown> {
  if (!path.startsWith('/')) throw new Error('Follow Up Boss API path must start with /.')
  const apiKey = secretTextValue(auth, 'Follow Up Boss API key')
  const credentials = btoa(`${apiKey}:`)
  const response = await fetch(`${BASE_URL}${appendQuery(path, queryParams)}`, {
    ...init,
    headers: {
      Authorization: `Basic ${credentials}`,
      Accept: 'application/json',
      'Content-Type': 'application/json',
      ...(init.headers ?? {}),
    },
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`Follow Up Boss API error (${response.status}): ${text || response.statusText}`)
  if (!text) return { success: true }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

function boundedLimit(value: unknown, fallback = 25): number {
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) return fallback
  return Math.max(1, Math.min(100, Math.trunc(parsed)))
}

function idPath(resource: string, id: unknown): string {
  const value = String(id ?? '').trim()
  if (!value) throw new Error(`${resource} ID is required.`)
  return `/${resource}/${encodeURIComponent(value)}`
}

function listAction(name: string, displayName: string, description: string, resource: string, extraProps: JsonObject = {}) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
      offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
      ...extraProps,
    },
    async run(context) {
      const props = context.propsValue as JsonObject
      const query = compactObject({
        limit: boundedLimit(props.limit),
        offset: Math.max(0, Math.trunc(Number(props.offset ?? 0))),
        sort: props.sort,
        personId: props.personId,
        pipelineId: props.pipelineId,
        stageId: props.stageId,
        status: props.status,
      })
      return fubRequest(context.auth, `/${resource}`, {}, query)
    },
  })
}

function getAction(name: string, displayName: string, description: string, resource: string, idProp = `${resource.slice(0, -1)}Id`) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      [idProp]: Property.ShortText({ displayName: 'ID', required: true }),
    },
    async run(context) {
      const props = context.propsValue as JsonObject
      return fubRequest(context.auth, idPath(resource, props[idProp]))
    },
  })
}

function jsonBodyAction(name: string, displayName: string, description: string, resource: string, method: string, idProp?: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      ...(idProp ? { [idProp]: Property.ShortText({ displayName: 'ID', required: true }) } : {}),
      body: Property.Json({ displayName: 'Body', description: 'Follow Up Boss API payload.', required: method !== 'DELETE' }),
    },
    async run(context) {
      const props = context.propsValue as JsonObject
      const path = idProp ? idPath(resource, props[idProp]) : `/${resource}`
      return fubRequest(context.auth, path, {
        method,
        ...(method !== 'DELETE' ? { body: JSON.stringify(props.body ?? {}) } : {}),
      })
    },
  })
}

const listPeopleAction = listAction(
  'list_people',
  'List People',
  'List Follow Up Boss people with narrow pagination and optional sorting.',
  'people',
  {
    sort: Property.StaticDropdown({
      displayName: 'Sort By',
      required: false,
      defaultValue: 'created',
      options: { options: [
        { label: 'Created', value: 'created' },
        { label: 'Updated', value: 'updated' },
        { label: 'Last Activity', value: 'lastActivity' },
      ] },
    }),
  },
)

const getPersonAction = getAction('get_person', 'Get Person', 'Get one Follow Up Boss person by ID.', 'people', 'personId')

const createPersonAction = createAction({
  name: 'create_person',
  displayName: 'Create Person',
  description: 'Create a Follow Up Boss person directly. For new inbound leads, prefer Create Event so automations run.',
  requireAuth: true,
  props: {
    firstName: Property.ShortText({ displayName: 'First Name', required: true }),
    lastName: Property.ShortText({ displayName: 'Last Name', required: false }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
    phone: Property.ShortText({ displayName: 'Phone', required: false }),
    source: Property.ShortText({ displayName: 'Source', description: 'Lead source.', required: false }),
    assignedUserId: Property.Number({ displayName: 'Assigned User ID', required: false }),
    tags: Property.Array({ displayName: 'Tags', required: false }),
  },
  async run(context) {
    const { firstName, lastName, email, phone, source, assignedUserId, tags } = context.propsValue as {
      firstName: string
      lastName?: string
      email?: string
      phone?: string
      source?: string
      assignedUserId?: number
      tags?: string[]
    }
    return fubRequest(context.auth, '/people', {
      method: 'POST',
      body: JSON.stringify(compactObject({
        firstName,
        lastName,
        source,
        assignedUserId,
        tags,
        emails: email ? [{ value: email }] : undefined,
        phones: phone ? [{ value: phone }] : undefined,
      })),
    })
  },
})

const updatePersonAction = jsonBodyAction('update_person', 'Update Person', 'Update a Follow Up Boss person by ID.', 'people', 'PUT', 'personId')
const deletePersonAction = jsonBodyAction('delete_person', 'Delete Person', 'Delete a Follow Up Boss person by ID.', 'people', 'DELETE', 'personId')

const createEventAction = createAction({
  name: 'create_event',
  displayName: 'Create Event',
  description: 'Create a Follow Up Boss event notification. Use this for inbound leads so FUB lead routing and automations can run.',
  requireAuth: true,
  props: {
    source: Property.ShortText({ displayName: 'Source', required: true }),
    type: Property.ShortText({ displayName: 'Event Type', description: 'Example: Registration, Inquiry, Property Inquiry.', required: true }),
    person: Property.Json({ displayName: 'Person', description: 'Person payload accepted by POST /events.', required: true }),
    property: Property.Json({ displayName: 'Property', description: 'Optional property payload.', required: false }),
    message: Property.LongText({ displayName: 'Message', required: false }),
    assignedUserId: Property.Number({ displayName: 'Assigned User ID', required: false }),
    customFields: Property.Json({ displayName: 'Custom Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return fubRequest(context.auth, '/events', {
      method: 'POST',
      body: JSON.stringify(compactObject(props)),
    })
  },
})

const listEventsAction = listAction(
  'list_events',
  'List Events',
  'List Follow Up Boss events with optional person filter.',
  'events',
  { personId: Property.Number({ displayName: 'Person ID', required: false }) },
)
const getEventAction = getAction('get_event', 'Get Event', 'Get one Follow Up Boss event by ID.', 'events', 'eventId')

const listDealsAction = listAction(
  'list_deals',
  'List Deals',
  'List Follow Up Boss deals with narrow pagination and optional pipeline/stage filters.',
  'deals',
  {
    pipelineId: Property.Number({ displayName: 'Pipeline ID', required: false }),
    stageId: Property.Number({ displayName: 'Stage ID', required: false }),
    status: Property.ShortText({ displayName: 'Status', required: false }),
  },
)
const getDealAction = getAction('get_deal', 'Get Deal', 'Get one Follow Up Boss deal by ID.', 'deals', 'dealId')
const createDealAction = jsonBodyAction('create_deal', 'Create Deal', 'Create a Follow Up Boss deal.', 'deals', 'POST')
const updateDealAction = jsonBodyAction('update_deal', 'Update Deal', 'Update a Follow Up Boss deal by ID.', 'deals', 'PUT', 'dealId')
const deleteDealAction = jsonBodyAction('delete_deal', 'Delete Deal', 'Delete a Follow Up Boss deal by ID.', 'deals', 'DELETE', 'dealId')

const createNoteAction = jsonBodyAction('create_note', 'Create Note', 'Create a Follow Up Boss note.', 'notes', 'POST')
const updateNoteAction = jsonBodyAction('update_note', 'Update Note', 'Update a Follow Up Boss note by ID.', 'notes', 'PUT', 'noteId')
const deleteNoteAction = jsonBodyAction('delete_note', 'Delete Note', 'Delete a Follow Up Boss note by ID.', 'notes', 'DELETE', 'noteId')

const listTasksAction = listAction('list_tasks', 'List Tasks', 'List Follow Up Boss tasks.', 'tasks', {
  personId: Property.Number({ displayName: 'Person ID', required: false }),
  status: Property.ShortText({ displayName: 'Status', required: false }),
})
const createTaskAction = jsonBodyAction('create_task', 'Create Task', 'Create a Follow Up Boss task.', 'tasks', 'POST')
const updateTaskAction = jsonBodyAction('update_task', 'Update Task', 'Update a Follow Up Boss task by ID.', 'tasks', 'PUT', 'taskId')
const deleteTaskAction = jsonBodyAction('delete_task', 'Delete Task', 'Delete a Follow Up Boss task by ID.', 'tasks', 'DELETE', 'taskId')

const listAppointmentsAction = listAction('list_appointments', 'List Appointments', 'List Follow Up Boss appointments.', 'appointments', {
  personId: Property.Number({ displayName: 'Person ID', required: false }),
})
const createAppointmentAction = jsonBodyAction('create_appointment', 'Create Appointment', 'Create a Follow Up Boss appointment.', 'appointments', 'POST')
const updateAppointmentAction = jsonBodyAction('update_appointment', 'Update Appointment', 'Update a Follow Up Boss appointment by ID.', 'appointments', 'PUT', 'appointmentId')
const deleteAppointmentAction = jsonBodyAction('delete_appointment', 'Delete Appointment', 'Delete a Follow Up Boss appointment by ID.', 'appointments', 'DELETE', 'appointmentId')

const listWebhooksAction = listAction('list_webhooks', 'List Webhooks', 'List Follow Up Boss webhooks.', 'webhooks')
const createWebhookAction = createAction({
  name: 'create_webhook',
  displayName: 'Create Webhook',
  description: 'Create a Follow Up Boss webhook subscription.',
  requireAuth: true,
  props: {
    url: Property.ShortText({ displayName: 'Webhook URL', required: true }),
    event: Property.ShortText({ displayName: 'Event', description: 'Example: peopleCreated, dealsUpdated, tasksDeleted.', required: true }),
    name: Property.ShortText({ displayName: 'Name', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return fubRequest(context.auth, '/webhooks', {
      method: 'POST',
      body: JSON.stringify(compactObject(props)),
    })
  },
})
const deleteWebhookAction = jsonBodyAction('delete_webhook', 'Delete Webhook', 'Delete a Follow Up Boss webhook subscription by ID.', 'webhooks', 'DELETE', 'webhookId')

const webhookEventTrigger = createTrigger({
  name: 'webhook_event',
  displayName: 'Webhook Event',
  description: 'Subscribe to one Follow Up Boss webhook event and receive webhook payloads. Signature verification is not performed by this trigger.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {
    event: Property.ShortText({ displayName: 'Event', description: 'Example: peopleCreated, dealsUpdated, appointmentsDeleted.', required: true }),
    name: Property.ShortText({ displayName: 'Webhook Name', required: false }),
  },
  sampleData: { event: 'peopleCreated', person: { id: 123 } },
  async onEnable(context) {
    const { event, name } = context.propsValue as { event: string; name?: string }
    const result = await fubRequest(context.auth, '/webhooks', {
      method: 'POST',
      body: JSON.stringify(compactObject({ url: context.webhookUrl, event, name })),
    }) as JsonObject
    const webhookId = result.id ?? (result.webhook as JsonObject | undefined)?.id
    if (webhookId) await context.store.put('webhookId', webhookId)
  },
  async onDisable(context) {
    const webhookId = await context.store.get('webhookId') as string | number | null
    if (webhookId) await fubRequest(context.auth, `/webhooks/${encodeURIComponent(String(webhookId))}`, { method: 'DELETE' })
    await context.store.delete('webhookId')
  },
  async run(context) {
    return [context.payload.body]
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a bounded custom call to the Follow Up Boss REST API.',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      options: { options: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map((value) => ({ label: value, value })) },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'API path starting with /.', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as { method: string; path: string; body?: JsonObject }
    return fubRequest(context.auth, path, {
      method,
      ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
    })
  },
})

export const followUpBoss = createPiece({
  displayName: 'Follow Up Boss',
  description: 'Real estate CRM for leads, people, deals, tasks, appointments, notes, events, and webhooks.',
  logoUrl: 'https://weavz.io/integrations/follow-up-boss.svg',
  authors: [],
  categories: [PieceCategory.SALES_AND_CRM],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Follow Up Boss API key. The API uses HTTP Basic auth with the key as the username.',
    required: true,
  }),
  actions: [
    listPeopleAction,
    getPersonAction,
    createPersonAction,
    updatePersonAction,
    deletePersonAction,
    createEventAction,
    listEventsAction,
    getEventAction,
    listDealsAction,
    getDealAction,
    createDealAction,
    updateDealAction,
    deleteDealAction,
    createNoteAction,
    updateNoteAction,
    deleteNoteAction,
    listTasksAction,
    createTaskAction,
    updateTaskAction,
    deleteTaskAction,
    listAppointmentsAction,
    createAppointmentAction,
    updateAppointmentAction,
    deleteAppointmentAction,
    listWebhooksAction,
    createWebhookAction,
    deleteWebhookAction,
    customApiCallAction,
  ],
  triggers: [webhookEventTrigger],
})
