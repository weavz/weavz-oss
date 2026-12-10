import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

async function azRequest(apiKey: string, baseUrl: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${baseUrl}/api/v1${path}`, {
    method,
    headers: {
      'X-API-KEY': apiKey,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data: any = await response.json()
  if (!response.ok) throw new Error(`AgencyZoom API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

// --- Actions ---

const batchCreateContactsAction = createAction({
  name: 'batch_create_contacts',
  displayName: 'Batch Create Contacts',
  description: 'Create multiple contacts at once in AgencyZoom',
  requireAuth: true,
  props: {
    contacts: Property.Json({
      displayName: 'Contacts',
      description: 'Array of contacts, each with firstName, lastName, email, phone',
      required: true,
    }),
  },
  async run(context) {
    const { contacts } = context.propsValue as unknown as { contacts: unknown }
    const auth = context.auth as unknown as { apiKey: string; instanceUrl: string }
    const parsed = typeof contacts === 'string' ? JSON.parse(contacts) : contacts
    return azRequest(auth.apiKey, auth.instanceUrl, '/contacts/batch', 'POST', { contacts: parsed })
  },
})

const createLeadAction = createAction({
  name: 'create_lead',
  displayName: 'Create Lead',
  description: 'Create a new lead in AgencyZoom',
  requireAuth: true,
  props: {
    firstName: Property.ShortText({ displayName: 'First Name', required: true }),
    lastName: Property.ShortText({ displayName: 'Last Name', required: true }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
    phone: Property.ShortText({ displayName: 'Phone', required: false }),
    source: Property.ShortText({ displayName: 'Source', required: false }),
  },
  async run(context) {
    const { firstName, lastName, email, phone, source } = context.propsValue as unknown as {
      firstName: string; lastName: string; email?: string; phone?: string; source?: string
    }
    const auth = context.auth as unknown as { apiKey: string; instanceUrl: string }
    const body: Record<string, unknown> = { firstName, lastName }
    if (email) body.email = email
    if (phone) body.phone = phone
    if (source) body.source = source
    return azRequest(auth.apiKey, auth.instanceUrl, '/leads', 'POST', body)
  },
})

const deleteLeadAction = createAction({
  name: 'delete_lead',
  displayName: 'Delete Lead',
  description: 'Delete a lead from AgencyZoom',
  requireAuth: true,
  props: {
    leadId: Property.ShortText({ displayName: 'Lead ID', required: true }),
  },
  async run(context) {
    const { leadId } = context.propsValue as unknown as { leadId: string }
    const auth = context.auth as unknown as { apiKey: string; instanceUrl: string }
    return azRequest(auth.apiKey, auth.instanceUrl, `/leads/${leadId}`, 'DELETE')
  },
})

const updateStatusAction = createAction({
  name: 'update_status',
  displayName: 'Update Lead Status',
  description: 'Update the status of a lead in AgencyZoom',
  requireAuth: true,
  props: {
    leadId: Property.ShortText({ displayName: 'Lead ID', required: true }),
    status: Property.ShortText({ displayName: 'Status', required: true }),
  },
  async run(context) {
    const { leadId, status } = context.propsValue as unknown as { leadId: string; status: string }
    const auth = context.auth as unknown as { apiKey: string; instanceUrl: string }
    return azRequest(auth.apiKey, auth.instanceUrl, `/leads/${leadId}`, 'PATCH', { status })
  },
})

const createNoteAction = createAction({
  name: 'create_note',
  displayName: 'Create Note',
  description: 'Add a note to a lead in AgencyZoom',
  requireAuth: true,
  props: {
    leadId: Property.ShortText({ displayName: 'Lead ID', required: true }),
    content: Property.LongText({ displayName: 'Content', required: true }),
  },
  async run(context) {
    const { leadId, content } = context.propsValue as unknown as { leadId: string; content: string }
    const auth = context.auth as unknown as { apiKey: string; instanceUrl: string }
    return azRequest(auth.apiKey, auth.instanceUrl, `/leads/${leadId}/notes`, 'POST', { content })
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the AgencyZoom API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method', required: true, defaultValue: 'GET',
      options: { options: [
        { label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' },
        { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' },
        { label: 'DELETE', value: 'DELETE' },
      ]},
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'API path (e.g. /leads)', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    const auth = context.auth as unknown as { apiKey: string; instanceUrl: string }
    return azRequest(auth.apiKey, auth.instanceUrl, path, method, body ?? undefined)
  },
})

// --- Triggers ---

const leadCreatedTrigger = createTrigger({
  name: 'lead_created',
  displayName: 'Lead Created',
  description: 'Triggers when a new lead is created in AgencyZoom',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: {},
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable() {},
  async run(context) {
    const auth = context.auth as unknown as { apiKey: string; instanceUrl: string }
    const lastPoll = (await context.store.get('lastPoll') as string) || new Date(0).toISOString()
    const result = await azRequest(auth.apiKey, auth.instanceUrl, '/leads?sort=-createdAt')
    await context.store.put('lastPoll', new Date().toISOString())
    const leads = Array.isArray(result) ? result : (result.data || [])
    return leads.filter((l: any) => new Date(l.createdAt) > new Date(lastPoll))
  },
})

const taskUpdatedTrigger = createTrigger({
  name: 'task_updated',
  displayName: 'Task Updated',
  description: 'Triggers when a task is updated in AgencyZoom',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: { id: '123', title: 'Follow up' },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable() {},
  async run(context) {
    const auth = context.auth as unknown as { apiKey: string; instanceUrl: string }
    const lastPoll = (await context.store.get('lastPoll') as string) || new Date(0).toISOString()
    const result = await azRequest(auth.apiKey, auth.instanceUrl, '/tasks?sort=-updatedAt')
    await context.store.put('lastPoll', new Date().toISOString())
    const tasks = Array.isArray(result) ? result : (result.data || [])
    return tasks.filter((t: any) => new Date(t.updatedAt) > new Date(lastPoll))
  },
})

// --- Piece ---

export const agencyzoom = createPiece({
  displayName: 'AgencyZoom',
  description: 'Insurance agency management platform for leads, contacts, and workflow automation',
  logoUrl: 'https://weavz.io/integrations/agencyzoom.svg',
  authors: [],
  categories: [PieceCategory.SALES_AND_CRM],
  auth: PieceAuth.CustomAuth({
    displayName: 'AgencyZoom Authentication',
    description: 'Your AgencyZoom API credentials',
    required: true,
    props: {
      apiKey: Property.ShortText({ displayName: 'API Key', required: true }),
      instanceUrl: Property.ShortText({
        displayName: 'Instance URL',
        description: 'e.g. https://yourinstance.agencyzoom.com',
        required: true,
      }),
    },
  }),
  actions: [
    batchCreateContactsAction, createLeadAction, deleteLeadAction,
    updateStatusAction, createNoteAction, customApiCallAction,
  ],
  triggers: [leadCreatedTrigger, taskUpdatedTrigger],
})
