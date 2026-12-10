import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

async function nutshellRpc(auth: string, method: string, params?: Record<string, unknown>) {
  const response = await fetch('https://app.nutshell.com/api/v1/json', {
    method: 'POST',
    headers: {
      'Authorization': 'Basic ' + auth,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ method, params: params || {} }),
  })
  const data = await response.json() as any
  if (data.error) throw new Error(`Nutshell error: ${JSON.stringify(data.error)}`)
  return data.result
}

function getAuth(context: { auth: unknown }): string {
  const auth = context.auth as any
  return btoa(auth.username + ':' + auth.password)
}

// --- Actions ---

const createLeadAction = createAction({
  name: 'create_lead',
  displayName: 'Create Lead',
  description: 'Create a new lead in Nutshell',
  requireAuth: true,
  props: {
    description: Property.ShortText({ displayName: 'Description', required: true }),
    contacts: Property.Json({ displayName: 'Contacts', description: 'Array of contact objects (e.g. [{"id": 1}])', required: false }),
  },
  async run(context) {
    const { description, contacts } = context.propsValue as unknown as {
      description: string; contacts?: Array<Record<string, unknown>>
    }
    return nutshellRpc(getAuth(context), 'newLead', {
      lead: {
        description,
        ...(contacts && { contacts }),
      },
    })
  },
})

const listLeadsAction = createAction({
  name: 'list_leads',
  displayName: 'List Leads',
  description: 'List leads in Nutshell',
  requireAuth: true,
  props: {},
  async run(context) {
    return nutshellRpc(getAuth(context), 'findLeads', { query: {} })
  },
})

const createContactAction = createAction({
  name: 'create_contact',
  displayName: 'Create Contact',
  description: 'Create a new contact in Nutshell',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Name', required: true }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
  },
  async run(context) {
    const { name, email } = context.propsValue as unknown as { name: string; email?: string }
    return nutshellRpc(getAuth(context), 'newContact', {
      contact: {
        name,
        ...(email && { email }),
      },
    })
  },
})

const listContactsAction = createAction({
  name: 'list_contacts',
  displayName: 'List Contacts',
  description: 'List contacts in Nutshell',
  requireAuth: true,
  props: {},
  async run(context) {
    return nutshellRpc(getAuth(context), 'findContacts')
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom JSON-RPC call to the Nutshell API',
  requireAuth: true,
  props: {
    method: Property.ShortText({ displayName: 'Method', description: 'JSON-RPC method name (e.g. findLeads)', required: true }),
    params: Property.Json({ displayName: 'Params', description: 'JSON-RPC params object', required: false }),
  },
  async run(context) {
    const { method, params } = context.propsValue as unknown as { method: string; params?: Record<string, unknown> }
    return nutshellRpc(getAuth(context), method, params ?? undefined)
  },
})

// --- Triggers ---

const leadCreatedTrigger = createTrigger({
  name: 'lead_created',
  displayName: 'Lead Created',
  description: 'Triggers when a new lead is created in Nutshell',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: {
    id: 1001,
    description: 'New opportunity from website',
    createdTime: '2025-01-15T10:00:00Z',
    status: 0,
  },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('lastPoll')
  },
  async run(context) {
    const lastPoll = (await context.store.get<string>('lastPoll')) ?? new Date(0).toISOString()
    const now = new Date().toISOString()
    const result = await nutshellRpc(getAuth(context), 'findLeads', {
      query: {},
      orderBy: 'createdTime',
      orderDirection: 'DESC',
    }) as Array<{ createdTime?: string; [key: string]: unknown }>
    const leads = (result ?? []).filter(l => (l.createdTime ?? '') > lastPoll)
    await context.store.put('lastPoll', now)
    return leads
  },
})

const leadWonTrigger = createTrigger({
  name: 'lead_won',
  displayName: 'Lead Won',
  description: 'Triggers when a lead is marked as won in Nutshell',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: {
    id: 1002,
    description: 'Closed deal with Acme',
    status: 11,
    closedTime: '2025-01-15T14:00:00Z',
  },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('lastPoll')
  },
  async run(context) {
    const lastPoll = (await context.store.get<string>('lastPoll')) ?? new Date(0).toISOString()
    const now = new Date().toISOString()
    const result = await nutshellRpc(getAuth(context), 'findLeads', {
      query: { status: 'won' },
      orderBy: 'closedTime',
      orderDirection: 'DESC',
    }) as Array<{ closedTime?: string; [key: string]: unknown }>
    const leads = (result ?? []).filter(l => (l.closedTime ?? '') > lastPoll)
    await context.store.put('lastPoll', now)
    return leads
  },
})

export const nutshell = createPiece({
  displayName: 'Nutshell',
  description: 'Simple yet powerful CRM for small businesses to manage sales pipelines',
  logoUrl: 'https://weavz.io/integrations/nutshell.svg',
  authors: [],
  categories: [PieceCategory.SALES_AND_CRM],
  auth: PieceAuth.BasicAuth({
    displayName: 'Authentication',
    description: 'Your Nutshell username and API key (used as password)',
    required: true,
    username: { displayName: 'Username', description: 'Your Nutshell email' },
    password: { displayName: 'API Key', description: 'Your Nutshell API key' },
  }),
  actions: [createLeadAction, listLeadsAction, createContactAction, listContactsAction, customApiCallAction],
  triggers: [leadCreatedTrigger, leadWonTrigger],
})
