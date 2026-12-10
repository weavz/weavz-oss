import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type AutotaskAuth = {
  username: string
  secret: string
  integrationCode: string
  baseUrl: string
}

async function autotaskRequest(auth: AutotaskAuth, path: string, method = 'GET', body?: Record<string, unknown>) {
  const url = `${auth.baseUrl.replace(/\/$/, '')}${path}`
  const response = await fetch(url, {
    method,
    headers: {
      'ApiIntegrationCode': auth.integrationCode,
      'UserName': auth.username,
      'Secret': auth.secret,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await response.json()
  if (!response.ok) throw new Error(`Autotask API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

function getAuth(context: { auth: unknown }): AutotaskAuth {
  return context.auth as AutotaskAuth
}

// --- Actions ---

const createTicketAction = createAction({
  name: 'create_ticket',
  displayName: 'Create Ticket',
  description: 'Create a new ticket in Autotask',
  requireAuth: true,
  props: {
    title: Property.ShortText({ displayName: 'Title', required: true }),
    description: Property.LongText({ displayName: 'Description', required: true }),
    companyID: Property.Number({ displayName: 'Company ID', required: true }),
    priority: Property.Number({ displayName: 'Priority', description: 'Priority value (e.g. 1=Critical, 2=High, 3=Medium, 4=Low)', required: false }),
    status: Property.Number({ displayName: 'Status', description: 'Status value', required: false }),
  },
  async run(context) {
    const { title, description, companyID, priority, status } = context.propsValue as unknown as {
      title: string; description: string; companyID: number; priority?: number; status?: number
    }
    return autotaskRequest(getAuth(context), '/Tickets', 'POST', {
      title,
      description,
      companyID,
      ...(priority && { priority }),
      ...(status && { status }),
    })
  },
})

const listTicketsAction = createAction({
  name: 'list_tickets',
  displayName: 'List Tickets',
  description: 'Query tickets using Autotask filter syntax',
  requireAuth: true,
  props: {
    filter: Property.Json({ displayName: 'Filter', description: 'Autotask query filter object', required: true }),
  },
  async run(context) {
    const { filter } = context.propsValue as unknown as { filter: Record<string, unknown> }
    return autotaskRequest(getAuth(context), '/Tickets/query', 'POST', { filter })
  },
})

const updateTicketAction = createAction({
  name: 'update_ticket',
  displayName: 'Update Ticket',
  description: 'Update an existing ticket',
  requireAuth: true,
  props: {
    ticketId: Property.ShortText({ displayName: 'Ticket ID', required: true }),
    data: Property.Json({ displayName: 'Data', description: 'Fields to update as JSON', required: true }),
  },
  async run(context) {
    const { ticketId, data } = context.propsValue as unknown as { ticketId: string; data: Record<string, unknown> }
    return autotaskRequest(getAuth(context), `/Tickets/${ticketId}`, 'PATCH', data)
  },
})

const listCompaniesAction = createAction({
  name: 'list_companies',
  displayName: 'List Companies',
  description: 'Query companies using Autotask filter syntax',
  requireAuth: true,
  props: {
    filter: Property.Json({ displayName: 'Filter', description: 'Autotask query filter object (optional)', required: false }),
  },
  async run(context) {
    const { filter } = context.propsValue as unknown as { filter?: Record<string, unknown> }
    return autotaskRequest(getAuth(context), '/Companies/query', 'POST', { filter: filter || {} })
  },
})

const listContactsAction = createAction({
  name: 'list_contacts',
  displayName: 'List Contacts',
  description: 'Query contacts using Autotask filter syntax',
  requireAuth: true,
  props: {
    filter: Property.Json({ displayName: 'Filter', description: 'Autotask query filter object (optional)', required: false }),
  },
  async run(context) {
    const { filter } = context.propsValue as unknown as { filter?: Record<string, unknown> }
    return autotaskRequest(getAuth(context), '/Contacts/query', 'POST', { filter: filter || {} })
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Autotask API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method', required: true,
      options: { options: [{ label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' }, { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' }, { label: 'DELETE', value: 'DELETE' }] },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'API path (e.g. /Tickets)', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    return autotaskRequest(getAuth(context), path, method, body ?? undefined)
  },
})

// --- Triggers ---

const ticketCreatedTrigger = createTrigger({
  name: 'ticket_created',
  displayName: 'Ticket Created',
  description: 'Triggers when a new ticket is created',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: {
    id: 12345,
    title: 'Server down',
    description: 'Production server is unreachable',
    companyID: 100,
    priority: 1,
    status: 1,
    createDate: '2025-01-15T10:00:00.000Z',
  },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('lastPoll')
  },
  async run(context) {
    const auth = getAuth(context)
    const lastPoll = (await context.store.get('lastPoll')) as string | null
    const filter: Record<string, unknown> = lastPoll
      ? { field: 'createDate', op: 'gte', value: lastPoll }
      : {}
    const res = (await autotaskRequest(auth, '/Tickets/query', 'POST', {
      filter: Object.keys(filter).length > 0 ? [filter] : [],
      MaxRecords: 100,
    })) as { items?: Array<Record<string, unknown>> }
    await context.store.put('lastPoll', new Date().toISOString())
    return res.items || []
  },
})

const ticketUpdatedTrigger = createTrigger({
  name: 'ticket_updated',
  displayName: 'Ticket Updated',
  description: 'Triggers when a ticket is updated',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: {
    id: 12345,
    title: 'Server down',
    lastActivityDate: '2025-01-15T12:00:00.000Z',
  },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('lastPoll')
  },
  async run(context) {
    const auth = getAuth(context)
    const lastPoll = (await context.store.get('lastPoll')) as string | null
    const filter: Record<string, unknown> = lastPoll
      ? { field: 'lastActivityDate', op: 'gte', value: lastPoll }
      : {}
    const res = (await autotaskRequest(auth, '/Tickets/query', 'POST', {
      filter: Object.keys(filter).length > 0 ? [filter] : [],
      MaxRecords: 100,
    })) as { items?: Array<Record<string, unknown>> }
    await context.store.put('lastPoll', new Date().toISOString())
    return res.items || []
  },
})

export const autotask = createPiece({
  displayName: 'Autotask',
  description: 'Professional services automation and IT management',
  logoUrl: 'https://weavz.io/integrations/autotask.svg',
  authors: [],
  categories: [PieceCategory.CUSTOMER_SUPPORT],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'Enter your Autotask API credentials',
    required: true,
    props: {
      username: Property.ShortText({ displayName: 'Username', required: true }),
      secret: Property.ShortText({ displayName: 'Secret', required: true }),
      integrationCode: Property.ShortText({ displayName: 'Integration Code', required: true }),
      baseUrl: Property.ShortText({
        displayName: 'API URL',
        description: 'e.g. https://webservices18.autotask.net/ATServicesRest',
        required: true,
      }),
    },
  }),
  actions: [createTicketAction, listTicketsAction, updateTicketAction, listCompaniesAction, listContactsAction, customApiCallAction],
  triggers: [ticketCreatedTrigger, ticketUpdatedTrigger],
})
