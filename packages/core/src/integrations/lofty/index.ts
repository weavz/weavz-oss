import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://api.lofty.com'

type LoftyAuth = {
  accessToken?: string
  apiKey?: string
}

type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'

function authProps(auth: unknown): LoftyAuth {
  if (auth && typeof auth === 'object' && 'props' in auth) return ((auth as { props?: LoftyAuth }).props ?? {}) as LoftyAuth
  return (auth ?? {}) as LoftyAuth
}

function authHeader(auth: unknown) {
  const props = authProps(auth)
  if (props.accessToken) return `Bearer ${props.accessToken}`
  if (props.apiKey) return `token ${props.apiKey}`
  throw new Error('Lofty requires either an OAuth access token or a user-managed API key.')
}

function compact(body: Record<string, unknown>) {
  return Object.fromEntries(Object.entries(body).filter(([, value]) => value !== undefined && value !== null && value !== ''))
}

function appendQuery(path: string, query?: Record<string, unknown>) {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== undefined && value !== null && value !== '') params.set(key, String(value))
  }
  const qs = params.toString()
  return qs ? `${path}${path.includes('?') ? '&' : '?'}${qs}` : path
}

function normalizePath(path: string) {
  const trimmed = path.trim()
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || /^[a-z][a-z0-9+.-]*:/i.test(trimmed)) {
    throw new Error('Lofty API path must be a relative path starting with /')
  }
  return trimmed
}

async function loftyRequest(auth: unknown, path: string, method: HttpMethod = 'GET', body?: Record<string, unknown>, query?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${appendQuery(normalizePath(path), query)}`, {
    method,
    headers: {
      Authorization: authHeader(auth),
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    ...(body !== undefined && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? tryJson(text) : { success: response.ok, status: response.status }
  if (!response.ok) throw new Error(`Lofty API error (${response.status}): ${text}`)
  return data
}

function tryJson(text: string) {
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

const loftyAuth = PieceAuth.CustomAuth({
  displayName: 'Lofty API Access',
  description: 'Use a Lofty OAuth access token or a user-managed API key. OAuth is recommended by Lofty for vendor integrations.',
  required: true,
  props: {
    accessToken: PieceAuth.SecretText({
      displayName: 'OAuth Access Token',
      description: 'Bearer access token from the approved Lofty OAuth flow.',
      required: false,
    }),
    apiKey: PieceAuth.SecretText({
      displayName: 'API Key',
      description: 'Lofty user-managed or migrated legacy API key.',
      required: false,
    }),
  },
})

const listLeadsAction = createAction({
  name: 'list_leads',
  displayName: 'List Leads',
  description: 'Search Lofty leads by documented query parameters such as stage, source, tag, created time, or updated time.',
  requireAuth: true,
  props: {
    query: Property.Json({ displayName: 'Query Parameters', required: false }),
  },
  async run(context) {
    const { query } = context.propsValue as unknown as { query?: Record<string, unknown> }
    return loftyRequest(context.auth, '/v1.0/leads', 'GET', undefined, query)
  },
})

const getLeadAction = createAction({
  name: 'get_lead',
  displayName: 'Get Lead',
  description: 'Get a Lofty lead by ID.',
  requireAuth: true,
  props: {
    leadId: Property.ShortText({ displayName: 'Lead ID', required: true }),
  },
  async run(context) {
    const { leadId } = context.propsValue as unknown as { leadId: string }
    return loftyRequest(context.auth, `/v1.0/leads/${encodeURIComponent(leadId)}`)
  },
})

const createLeadAction = createAction({
  name: 'create_lead',
  displayName: 'Create Lead',
  description: 'Create a Lofty lead.',
  requireAuth: true,
  props: {
    body: Property.Json({ displayName: 'Lead Body', required: true }),
  },
  async run(context) {
    const { body } = context.propsValue as unknown as { body: Record<string, unknown> }
    return loftyRequest(context.auth, '/v1.0/leads', 'POST', body)
  },
})

const updateLeadAction = createAction({
  name: 'update_lead',
  displayName: 'Update Lead',
  description: 'Update a Lofty lead.',
  requireAuth: true,
  props: {
    leadId: Property.ShortText({ displayName: 'Lead ID', required: true }),
    body: Property.Json({ displayName: 'Lead Update Body', required: true }),
  },
  async run(context) {
    const { leadId, body } = context.propsValue as unknown as { leadId: string; body: Record<string, unknown> }
    return loftyRequest(context.auth, `/v1.0/leads/${encodeURIComponent(leadId)}`, 'PUT', body)
  },
})

const deleteLeadAction = createAction({
  name: 'delete_lead',
  displayName: 'Delete Lead',
  description: 'Delete a Lofty lead.',
  requireAuth: true,
  props: {
    leadId: Property.ShortText({ displayName: 'Lead ID', required: true }),
  },
  async run(context) {
    const { leadId } = context.propsValue as unknown as { leadId: string }
    return loftyRequest(context.auth, `/v1.0/leads/${encodeURIComponent(leadId)}`, 'DELETE')
  },
})

const resolveAssigneeAction = createAction({
  name: 'resolve_lead_assignee',
  displayName: 'Resolve Lead Assignee',
  description: 'Resolve the Lofty assignee for lead data using the documented assignee endpoint.',
  requireAuth: true,
  props: {
    body: Property.Json({ displayName: 'Assignee Resolution Body', required: true }),
  },
  async run(context) {
    const { body } = context.propsValue as unknown as { body: Record<string, unknown> }
    return loftyRequest(context.auth, '/v1.0/leads/assignee', 'POST', body)
  },
})

const updateLeadAssignmentAction = createAction({
  name: 'update_lead_assignment',
  displayName: 'Update Lead Assignment',
  description: 'Update a Lofty lead assignment.',
  requireAuth: true,
  props: {
    leadId: Property.ShortText({ displayName: 'Lead ID', required: true }),
    body: Property.Json({ displayName: 'Assignment Body', required: true }),
  },
  async run(context) {
    const { leadId, body } = context.propsValue as unknown as { leadId: string; body: Record<string, unknown> }
    return loftyRequest(context.auth, `/v1.0/leads/${encodeURIComponent(leadId)}/assignment`, 'PUT', body)
  },
})

const addLeadInquiryAction = createAction({
  name: 'add_lead_inquiry',
  displayName: 'Add Lead Inquiry',
  description: 'Attach an inquiry to a Lofty lead.',
  requireAuth: true,
  props: {
    leadId: Property.ShortText({ displayName: 'Lead ID', required: true }),
    body: Property.Json({ displayName: 'Inquiry Body', required: true }),
  },
  async run(context) {
    const { leadId, body } = context.propsValue as unknown as { leadId: string; body: Record<string, unknown> }
    return loftyRequest(context.auth, `/v1.0/leads/${encodeURIComponent(leadId)}/inquiry`, 'POST', body)
  },
})

const addLeadPropertyAction = createAction({
  name: 'add_lead_property',
  displayName: 'Add Lead Property',
  description: 'Attach a property record to a Lofty lead.',
  requireAuth: true,
  props: {
    leadId: Property.ShortText({ displayName: 'Lead ID', required: true }),
    body: Property.Json({ displayName: 'Property Body', required: true }),
  },
  async run(context) {
    const { leadId, body } = context.propsValue as unknown as { leadId: string; body: Record<string, unknown> }
    return loftyRequest(context.auth, `/v1.0/leads/${encodeURIComponent(leadId)}/property`, 'POST', body)
  },
})

const listLeadActivitiesAction = createAction({
  name: 'list_lead_activities',
  displayName: 'List Lead Activities',
  description: 'List call, text, and email activities for a Lofty lead using the V2 activity timeline.',
  requireAuth: true,
  props: {
    leadId: Property.ShortText({ displayName: 'Lead ID', required: true }),
    query: Property.Json({ displayName: 'Query Parameters', required: false }),
  },
  async run(context) {
    const { leadId, query } = context.propsValue as unknown as { leadId: string; query?: Record<string, unknown> }
    return loftyRequest(context.auth, `/v2.0/leads/${encodeURIComponent(leadId)}/activities`, 'GET', undefined, query)
  },
})

const listNotesAction = createAction({
  name: 'list_notes',
  displayName: 'List Notes',
  description: 'List notes for a Lofty lead.',
  requireAuth: true,
  props: {
    query: Property.Json({ displayName: 'Query Parameters', required: false }),
  },
  async run(context) {
    const { query } = context.propsValue as unknown as { query?: Record<string, unknown> }
    return loftyRequest(context.auth, '/v1.0/notes', 'GET', undefined, query)
  },
})

const createNoteAction = createAction({
  name: 'create_note',
  displayName: 'Create Note',
  description: 'Create a Lofty note.',
  requireAuth: true,
  props: {
    body: Property.Json({ displayName: 'Note Body', required: true }),
  },
  async run(context) {
    const { body } = context.propsValue as unknown as { body: Record<string, unknown> }
    return loftyRequest(context.auth, '/v1.0/notes', 'POST', body)
  },
})

const updateNoteAction = createAction({
  name: 'update_note',
  displayName: 'Update Note',
  description: 'Update a Lofty note.',
  requireAuth: true,
  props: {
    noteId: Property.ShortText({ displayName: 'Note ID', required: true }),
    body: Property.Json({ displayName: 'Note Update Body', required: true }),
  },
  async run(context) {
    const { noteId, body } = context.propsValue as unknown as { noteId: string; body: Record<string, unknown> }
    return loftyRequest(context.auth, `/v1.0/notes/${encodeURIComponent(noteId)}`, 'PUT', body)
  },
})

const deleteNoteAction = createAction({
  name: 'delete_note',
  displayName: 'Delete Note',
  description: 'Delete a Lofty note.',
  requireAuth: true,
  props: {
    noteId: Property.ShortText({ displayName: 'Note ID', required: true }),
  },
  async run(context) {
    const { noteId } = context.propsValue as unknown as { noteId: string }
    return loftyRequest(context.auth, `/v1.0/notes/${encodeURIComponent(noteId)}`, 'DELETE')
  },
})

const listTasksAction = createAction({
  name: 'list_tasks',
  displayName: 'List Tasks',
  description: 'List Lofty tasks and appointments for a lead.',
  requireAuth: true,
  props: {
    leadId: Property.ShortText({ displayName: 'Lead ID', required: true }),
  },
  async run(context) {
    const { leadId } = context.propsValue as unknown as { leadId: string }
    return loftyRequest(context.auth, '/v2.0/tasks', 'GET', undefined, { leadId })
  },
})

const createTaskAction = createAction({
  name: 'create_task',
  displayName: 'Create Task',
  description: 'Create a Lofty task or appointment.',
  requireAuth: true,
  props: {
    body: Property.Json({ displayName: 'Task Body', required: true }),
  },
  async run(context) {
    const { body } = context.propsValue as unknown as { body: Record<string, unknown> }
    return loftyRequest(context.auth, '/v2.0/tasks', 'POST', body)
  },
})

const updateTaskAction = createAction({
  name: 'update_task',
  displayName: 'Update Task',
  description: 'Update a Lofty task or appointment.',
  requireAuth: true,
  props: {
    taskId: Property.ShortText({ displayName: 'Task ID', required: true }),
    body: Property.Json({ displayName: 'Task Update Body', required: true }),
  },
  async run(context) {
    const { taskId, body } = context.propsValue as unknown as { taskId: string; body: Record<string, unknown> }
    return loftyRequest(context.auth, `/v2.0/tasks/${encodeURIComponent(taskId)}`, 'PUT', body)
  },
})

const finishTaskAction = createAction({
  name: 'finish_task',
  displayName: 'Finish Task',
  description: 'Mark a Lofty task or appointment as completed.',
  requireAuth: true,
  props: {
    taskId: Property.ShortText({ displayName: 'Task ID', required: true }),
  },
  async run(context) {
    const { taskId } = context.propsValue as unknown as { taskId: string }
    return loftyRequest(context.auth, `/v2.0/tasks/${encodeURIComponent(taskId)}/finish`, 'POST')
  },
})

const unfinishTaskAction = createAction({
  name: 'unfinish_task',
  displayName: 'Unfinish Task',
  description: 'Reopen a completed Lofty task or appointment.',
  requireAuth: true,
  props: {
    taskId: Property.ShortText({ displayName: 'Task ID', required: true }),
  },
  async run(context) {
    const { taskId } = context.propsValue as unknown as { taskId: string }
    return loftyRequest(context.auth, `/v2.0/tasks/${encodeURIComponent(taskId)}/unfinish`, 'POST')
  },
})

const deleteTaskAction = createAction({
  name: 'delete_task',
  displayName: 'Delete Task',
  description: 'Delete a Lofty task or appointment.',
  requireAuth: true,
  props: {
    taskId: Property.ShortText({ displayName: 'Task ID', required: true }),
  },
  async run(context) {
    const { taskId } = context.propsValue as unknown as { taskId: string }
    return loftyRequest(context.auth, `/v2.0/tasks/${encodeURIComponent(taskId)}`, 'DELETE')
  },
})

const sendTextAction = createAction({
  name: 'send_text',
  displayName: 'Send Text',
  description: 'Send an SMS/text communication to a Lofty lead when the authorized account has messaging permission.',
  requireAuth: true,
  props: {
    body: Property.Json({ displayName: 'Text Body', required: true }),
  },
  async run(context) {
    const { body } = context.propsValue as unknown as { body: Record<string, unknown> }
    return loftyRequest(context.auth, '/v1.0/communication/text', 'POST', body)
  },
})

const sendEmailAction = createAction({
  name: 'send_email',
  displayName: 'Send Email',
  description: 'Send an email communication to a Lofty lead when the authorized account has email permission.',
  requireAuth: true,
  props: {
    body: Property.Json({ displayName: 'Email Body', required: true }),
  },
  async run(context) {
    const { body } = context.propsValue as unknown as { body: Record<string, unknown> }
    return loftyRequest(context.auth, '/v1.0/communication/email', 'POST', body)
  },
})

const getCommunicationAction = createAction({
  name: 'get_communication',
  displayName: 'Get Communication',
  description: 'Get a Lofty V2 text, email, or call communication by ID.',
  requireAuth: true,
  props: {
    type: Property.StaticDropdown({
      displayName: 'Communication Type',
      required: true,
      options: { options: [
        { label: 'Text', value: 'text' },
        { label: 'Email', value: 'email' },
        { label: 'Call', value: 'call' },
      ] },
    }),
    communicationId: Property.ShortText({ displayName: 'Communication ID', required: true }),
  },
  async run(context) {
    const { type, communicationId } = context.propsValue as unknown as { type: string; communicationId: string }
    return loftyRequest(context.auth, `/v2.0/communication/${encodeURIComponent(type)}/${encodeURIComponent(communicationId)}`)
  },
})

const listTransactionsAction = createAction({
  name: 'list_transactions',
  displayName: 'List Transactions',
  description: 'Search Lofty transactions.',
  requireAuth: true,
  props: {
    query: Property.Json({ displayName: 'Query Parameters', required: false }),
  },
  async run(context) {
    const { query } = context.propsValue as unknown as { query?: Record<string, unknown> }
    return loftyRequest(context.auth, '/v2.0/transactions', 'GET', undefined, query)
  },
})

const updateTransactionAction = createAction({
  name: 'update_transaction',
  displayName: 'Update Transaction',
  description: 'Update a Lofty transaction attached to a lead.',
  requireAuth: true,
  props: {
    leadId: Property.ShortText({ displayName: 'Lead ID', required: true }),
    transactionId: Property.ShortText({ displayName: 'Transaction ID', required: true }),
    body: Property.Json({ displayName: 'Transaction Update Body', required: true }),
  },
  async run(context) {
    const { leadId, transactionId, body } = context.propsValue as unknown as { leadId: string; transactionId: string; body: Record<string, unknown> }
    return loftyRequest(context.auth, `/v1.0/leads/${encodeURIComponent(leadId)}/transaction/${encodeURIComponent(transactionId)}`, 'PUT', body)
  },
})

const createCalendarEventAction = createAction({
  name: 'create_calendar_event',
  displayName: 'Create Calendar Event',
  description: 'Create a Lofty V2 calendar task or appointment.',
  requireAuth: true,
  props: {
    body: Property.Json({ displayName: 'Calendar Event Body', required: true }),
  },
  async run(context) {
    const { body } = context.propsValue as unknown as { body: Record<string, unknown> }
    return loftyRequest(context.auth, '/v2.0/calendar', 'POST', body)
  },
})

const updateCalendarEventAction = createAction({
  name: 'update_calendar_event',
  displayName: 'Update Calendar Event',
  description: 'Update a Lofty calendar task or appointment by composite calendar ID.',
  requireAuth: true,
  props: {
    calendarId: Property.ShortText({ displayName: 'Calendar ID', required: true }),
    body: Property.Json({ displayName: 'Calendar Update Body', required: true }),
  },
  async run(context) {
    const { calendarId, body } = context.propsValue as unknown as { calendarId: string; body: Record<string, unknown> }
    return loftyRequest(context.auth, `/v2.0/calendar/${encodeURIComponent(calendarId)}`, 'PUT', body)
  },
})

const deleteCalendarEventAction = createAction({
  name: 'delete_calendar_event',
  displayName: 'Delete Calendar Event',
  description: 'Delete a Lofty calendar task or appointment by composite calendar ID.',
  requireAuth: true,
  props: {
    calendarId: Property.ShortText({ displayName: 'Calendar ID', required: true }),
  },
  async run(context) {
    const { calendarId } = context.propsValue as unknown as { calendarId: string }
    return loftyRequest(context.auth, `/v2.0/calendar/${encodeURIComponent(calendarId)}`, 'DELETE')
  },
})

const listListingsAction = createAction({
  name: 'search_listings',
  displayName: 'Search Listings',
  description: 'Search Lofty listings using the documented V2 listing search endpoint.',
  requireAuth: true,
  props: {
    query: Property.Json({ displayName: 'Query Parameters', required: false }),
    body: Property.Json({ displayName: 'Search Body', required: false }),
  },
  async run(context) {
    const { query, body } = context.propsValue as unknown as { query?: Record<string, unknown>; body?: Record<string, unknown> }
    return loftyRequest(context.auth, '/v2.0/listings/search', body ? 'POST' : 'GET', body, query)
  },
})

const createWebhookAction = createAction({
  name: 'create_webhook',
  displayName: 'Create Webhook',
  description: 'Create a Lofty webhook subscription for a documented event list ID.',
  requireAuth: true,
  props: {
    callbackUrl: Property.ShortText({ displayName: 'Callback URL', required: true }),
    listId: Property.Number({ displayName: 'Event List ID', description: 'Documented Lofty event list ID, for example 2 for Lead Info or 10 for Task.', required: true }),
    permissionMode: Property.Number({ displayName: 'Permission Mode', required: false }),
    extraFields: Property.Json({ displayName: 'Additional Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { callbackUrl: string; listId: number; permissionMode?: number; extraFields?: Record<string, unknown> }
    return loftyRequest(context.auth, '/v1.0/webhook', 'POST', compact({
      url: props.callbackUrl,
      listId: props.listId,
      permissionMode: props.permissionMode,
      ...(props.extraFields ?? {}),
    }))
  },
})

const deleteWebhookAction = createAction({
  name: 'delete_webhook',
  displayName: 'Delete Webhook',
  description: 'Delete a Lofty webhook subscription.',
  requireAuth: true,
  props: {
    subscribeId: Property.ShortText({ displayName: 'Subscribe ID', required: true }),
  },
  async run(context) {
    const { subscribeId } = context.propsValue as unknown as { subscribeId: string }
    return loftyRequest(context.auth, `/v1.0/webhook/${encodeURIComponent(subscribeId)}`, 'DELETE')
  },
})

const webhookEventReceivedTrigger = createTrigger({
  name: 'webhook_event_received',
  displayName: 'Webhook Event Received',
  description: 'Receive Lofty webhook payloads. Use Create Webhook or Lofty developer settings to subscribe this URL.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {
    actionFilter: Property.ShortText({ displayName: 'Action Filter', description: 'Optional event/action filter from the Lofty payload.', required: false }),
  },
  sampleData: {
    listId: 2,
    action: 'updated',
    leadId: 563172647619608,
  },
  async onEnable() {},
  async onDisable() {},
  async run(context) {
    const { actionFilter } = context.propsValue as unknown as { actionFilter?: string }
    const body = context.payload.body as Record<string, unknown>
    if (actionFilter && body?.action !== actionFilter && body?.event !== actionFilter && body?.type !== actionFilter) return []
    return [body]
  },
})

function loftyWebhookTrigger(name: string, displayName: string, listId: number, sampleData: Record<string, unknown>) {
  return createTrigger({
    name,
    displayName,
    description: `Register and receive Lofty ${displayName.toLowerCase()} webhook events.`,
    type: TriggerStrategy.WEBHOOK,
    requireAuth: true,
    props: {
      permissionMode: Property.Number({ displayName: 'Permission Mode', required: false }),
    },
    sampleData,
    async onEnable(context) {
      const props = context.propsValue as unknown as { permissionMode?: number }
      const response = await loftyRequest(context.auth, '/v1.0/webhook', 'POST', compact({
        url: context.webhookUrl,
        listId,
        permissionMode: props.permissionMode,
      })) as Record<string, unknown>
      await context.store.put('subscribeId', response.subscribeId ?? response.id ?? response.data)
    },
    async onDisable(context) {
      const subscribeId = await context.store.get('subscribeId')
      if (subscribeId) {
        await loftyRequest(context.auth, `/v1.0/webhook/${encodeURIComponent(String(subscribeId))}`, 'DELETE')
        await context.store.delete('subscribeId')
      }
    },
    async run(context) {
      return [context.payload.body]
    },
  })
}

const leadInfoTrigger = loftyWebhookTrigger('lead_info_event', 'Lead Info Event', 2, { listId: 2, leadId: 563172647619608 })
const transactionTrigger = loftyWebhookTrigger('transaction_event', 'Transaction Event', 5, { listId: 5, transactionId: 123 })
const taskTrigger = loftyWebhookTrigger('task_event', 'Task Event', 10, { listId: 10, taskId: 123 })
const appointmentTrigger = loftyWebhookTrigger('appointment_event', 'Appointment Event', 11, { listId: 11, appointmentId: 123 })

export const lofty = createPiece({
  displayName: 'Lofty',
  description: 'Real estate CRM, lead routing, communications, task, transaction, listing, and webhook automation.',
  logoUrl: 'https://weavz.io/integrations/lofty.svg',
  authors: [],
  categories: [PieceCategory.SALES_AND_CRM],
  auth: loftyAuth,
  actions: [
    listLeadsAction,
    getLeadAction,
    createLeadAction,
    updateLeadAction,
    deleteLeadAction,
    resolveAssigneeAction,
    updateLeadAssignmentAction,
    addLeadInquiryAction,
    addLeadPropertyAction,
    listLeadActivitiesAction,
    listNotesAction,
    createNoteAction,
    updateNoteAction,
    deleteNoteAction,
    listTasksAction,
    createTaskAction,
    updateTaskAction,
    finishTaskAction,
    unfinishTaskAction,
    deleteTaskAction,
    sendTextAction,
    sendEmailAction,
    getCommunicationAction,
    listTransactionsAction,
    updateTransactionAction,
    createCalendarEventAction,
    updateCalendarEventAction,
    deleteCalendarEventAction,
    listListingsAction,
    createWebhookAction,
    deleteWebhookAction,
  ],
  triggers: [webhookEventReceivedTrigger, leadInfoTrigger, transactionTrigger, taskTrigger, appointmentTrigger],
})
