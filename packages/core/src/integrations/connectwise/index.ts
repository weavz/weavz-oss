import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

function buildBaseUrl(siteUrl: string) {
  return `https://${siteUrl}/v4_6_release/apis/3.0`
}

async function cwRequest(
  apiKey: string,
  clientId: string,
  siteUrl: string,
  path: string,
  method = 'GET',
  body?: Record<string, unknown>,
  queryParams?: Record<string, string>,
) {
  const baseUrl = buildBaseUrl(siteUrl)
  let url = `${baseUrl}${path}`
  if (queryParams && Object.keys(queryParams).length > 0) {
    url += '?' + new URLSearchParams(queryParams).toString()
  }
  const response = await fetch(url, {
    method,
    headers: {
      'Authorization': `Basic ${btoa(apiKey)}`,
      'clientId': clientId,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await response.json()
  if (!response.ok) throw new Error(`ConnectWise API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

// --- Actions ---

const createTicketAction = createAction({
  name: 'create_ticket',
  displayName: 'Create Ticket',
  description: 'Create a new service ticket in ConnectWise',
  requireAuth: true,
  props: {
    siteUrl: Property.ShortText({ displayName: 'Site URL', description: 'Your ConnectWise site URL (e.g., api-na.myconnectwise.net)', required: true }),
    clientId: Property.ShortText({ displayName: 'Client ID', description: 'Your ConnectWise API client ID', required: true }),
    summary: Property.ShortText({ displayName: 'Summary', required: true }),
    company: Property.Json({ displayName: 'Company', description: 'Company object with id, e.g. {"id": 123}', required: true }),
    priority: Property.Json({ displayName: 'Priority', description: 'Priority object with id, e.g. {"id": 1}', required: false }),
    status: Property.Json({ displayName: 'Status', description: 'Status object with id, e.g. {"id": 1}', required: false }),
  },
  async run(context) {
    const { siteUrl, clientId, summary, company, priority, status } = context.propsValue as unknown as {
      siteUrl: string; clientId: string; summary: string; company: Record<string, unknown>;
      priority?: Record<string, unknown>; status?: Record<string, unknown>
    }
    const body: Record<string, unknown> = { summary, company }
    if (priority) body.priority = priority
    if (status) body.status = status
    return cwRequest(context.auth as unknown as string, clientId, siteUrl, '/service/tickets', 'POST', body)
  },
})

const listTicketsAction = createAction({
  name: 'list_tickets',
  displayName: 'List Tickets',
  description: 'List service tickets with optional filtering',
  requireAuth: true,
  props: {
    siteUrl: Property.ShortText({ displayName: 'Site URL', required: true }),
    clientId: Property.ShortText({ displayName: 'Client ID', required: true }),
    conditions: Property.ShortText({ displayName: 'Conditions', description: 'ConnectWise query syntax filter', required: false }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 25 }),
  },
  async run(context) {
    const { siteUrl, clientId, conditions, pageSize } = context.propsValue as unknown as {
      siteUrl: string; clientId: string; conditions?: string; pageSize?: number
    }
    const params: Record<string, string> = { pageSize: String(pageSize ?? 25) }
    if (conditions) params.conditions = conditions
    return cwRequest(context.auth as unknown as string, clientId, siteUrl, '/service/tickets', 'GET', undefined, params)
  },
})

const updateTicketAction = createAction({
  name: 'update_ticket',
  displayName: 'Update Ticket',
  description: 'Update a service ticket using JSON Patch operations',
  requireAuth: true,
  props: {
    siteUrl: Property.ShortText({ displayName: 'Site URL', required: true }),
    clientId: Property.ShortText({ displayName: 'Client ID', required: true }),
    ticketId: Property.Number({ displayName: 'Ticket ID', required: true }),
    operations: Property.Json({ displayName: 'Operations', description: 'JSON Patch array, e.g. [{"op": "replace", "path": "summary", "value": "new"}]', required: true }),
  },
  async run(context) {
    const { siteUrl, clientId, ticketId, operations } = context.propsValue as unknown as {
      siteUrl: string; clientId: string; ticketId: number; operations: unknown
    }
    const baseUrl = buildBaseUrl(siteUrl)
    const response = await fetch(`${baseUrl}/service/tickets/${ticketId}`, {
      method: 'PATCH',
      headers: {
        'Authorization': `Basic ${btoa(context.auth as unknown as string)}`,
        'clientId': clientId,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(operations),
    })
    const data = await response.json()
    if (!response.ok) throw new Error(`ConnectWise API error (${response.status}): ${JSON.stringify(data)}`)
    return data
  },
})

const listCompaniesAction = createAction({
  name: 'list_companies',
  displayName: 'List Companies',
  description: 'List companies in ConnectWise',
  requireAuth: true,
  props: {
    siteUrl: Property.ShortText({ displayName: 'Site URL', required: true }),
    clientId: Property.ShortText({ displayName: 'Client ID', required: true }),
    conditions: Property.ShortText({ displayName: 'Conditions', description: 'ConnectWise query syntax filter', required: false }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 25 }),
  },
  async run(context) {
    const { siteUrl, clientId, conditions, pageSize } = context.propsValue as unknown as {
      siteUrl: string; clientId: string; conditions?: string; pageSize?: number
    }
    const params: Record<string, string> = { pageSize: String(pageSize ?? 25) }
    if (conditions) params.conditions = conditions
    return cwRequest(context.auth as unknown as string, clientId, siteUrl, '/company/companies', 'GET', undefined, params)
  },
})

const listContactsAction = createAction({
  name: 'list_contacts',
  displayName: 'List Contacts',
  description: 'List contacts in ConnectWise',
  requireAuth: true,
  props: {
    siteUrl: Property.ShortText({ displayName: 'Site URL', required: true }),
    clientId: Property.ShortText({ displayName: 'Client ID', required: true }),
    conditions: Property.ShortText({ displayName: 'Conditions', description: 'ConnectWise query syntax filter', required: false }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 25 }),
  },
  async run(context) {
    const { siteUrl, clientId, conditions, pageSize } = context.propsValue as unknown as {
      siteUrl: string; clientId: string; conditions?: string; pageSize?: number
    }
    const params: Record<string, string> = { pageSize: String(pageSize ?? 25) }
    if (conditions) params.conditions = conditions
    return cwRequest(context.auth as unknown as string, clientId, siteUrl, '/company/contacts', 'GET', undefined, params)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the ConnectWise API',
  requireAuth: true,
  props: {
    siteUrl: Property.ShortText({ displayName: 'Site URL', required: true }),
    clientId: Property.ShortText({ displayName: 'Client ID', required: true }),
    method: Property.StaticDropdown({
      displayName: 'Method', required: true,
      options: { options: [
        { label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' },
        { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' },
        { label: 'DELETE', value: 'DELETE' },
      ]},
    }),
    path: Property.ShortText({ displayName: 'Path', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
    queryParams: Property.Object({ displayName: 'Query Parameters', required: false }),
  },
  async run(context) {
    const { siteUrl, clientId, method, path, body, queryParams } = context.propsValue as unknown as {
      siteUrl: string; clientId: string; method: string; path: string;
      body?: Record<string, unknown>; queryParams?: Record<string, string>
    }
    const params = queryParams && Object.keys(queryParams).length > 0
      ? Object.fromEntries(Object.entries(queryParams))
      : undefined
    return cwRequest(context.auth as unknown as string, clientId, siteUrl, path, method, body ?? undefined, params)
  },
})

// --- Triggers ---

const newTicketTrigger = createTrigger({
  name: 'new_ticket',
  displayName: 'New Ticket',
  description: 'Triggers when a new service ticket is created',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    siteUrl: Property.ShortText({ displayName: 'Site URL', required: true }),
    clientId: Property.ShortText({ displayName: 'Client ID', required: true }),
  },
  sampleData: {
    id: 123,
    summary: 'New ticket',
    company: { id: 1, name: 'Acme Corp' },
    status: { name: 'New' },
  },
  async onEnable(context) {
    await context.store.put('lastTicketId', 0)
  },
  async onDisable(context) {
    await context.store.put('lastTicketId', null)
  },
  async run(context) {
    const { siteUrl, clientId } = context.propsValue as unknown as { siteUrl: string; clientId: string }
    const lastTicketId = (await context.store.get('lastTicketId') as number | null) ?? 0

    const tickets = await cwRequest(
      context.auth as unknown as string, clientId, siteUrl,
      '/service/tickets', 'GET', undefined,
      { orderBy: 'id desc', pageSize: '50' },
    ) as Array<Record<string, unknown>>

    const newTickets = (tickets ?? []).filter((t) => (t.id as number) > lastTicketId)
    if (newTickets.length > 0) {
      await context.store.put('lastTicketId', newTickets[0].id as number)
    }

    return newTickets
  },
})

const ticketUpdatedTrigger = createTrigger({
  name: 'ticket_updated',
  displayName: 'Ticket Updated',
  description: 'Triggers when a service ticket is updated',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    siteUrl: Property.ShortText({ displayName: 'Site URL', required: true }),
    clientId: Property.ShortText({ displayName: 'Client ID', required: true }),
  },
  sampleData: {
    id: 123,
    summary: 'Updated ticket',
    lastUpdated: '2024-01-01T00:00:00Z',
  },
  async onEnable(context) {
    await context.store.put('lastUpdated', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.put('lastUpdated', null)
  },
  async run(context) {
    const { siteUrl, clientId } = context.propsValue as unknown as { siteUrl: string; clientId: string }
    const lastUpdated = (await context.store.get('lastUpdated') as string | null) ?? '1970-01-01T00:00:00Z'

    const tickets = await cwRequest(
      context.auth as unknown as string, clientId, siteUrl,
      '/service/tickets', 'GET', undefined,
      { orderBy: 'lastUpdated desc', pageSize: '50' },
    ) as Array<Record<string, unknown>>

    const updatedTickets = (tickets ?? []).filter((t) => {
      const updated = t.lastUpdated as string | undefined
      return updated && updated > lastUpdated
    })

    if (updatedTickets.length > 0) {
      const newest = updatedTickets[0].lastUpdated as string
      if (newest) await context.store.put('lastUpdated', newest)
    }

    return updatedTickets
  },
})

// --- Piece ---

export const connectwise = createPiece({
  displayName: 'ConnectWise',
  description: 'IT service management and business automation platform for MSPs and IT teams',
  logoUrl: 'https://weavz.io/integrations/connectwise.svg',
  authors: [],
  categories: [PieceCategory.CUSTOMER_SUPPORT],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'ConnectWise API key in format companyId+publicKey:privateKey',
    required: true,
  }),
  actions: [createTicketAction, listTicketsAction, updateTicketAction, listCompaniesAction, listContactsAction, customApiCallAction],
  triggers: [newTicketTrigger, ticketUpdatedTrigger],
})
