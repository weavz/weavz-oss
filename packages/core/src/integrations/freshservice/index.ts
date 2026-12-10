import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

// ============================================================================
// Freshservice — IT service management platform
// ============================================================================

function compactObject(input: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(input).filter(([, value]) => value !== undefined && value !== null && value !== ''),
  )
}

function freshserviceDomain(domain: unknown): string {
  const value = String(domain ?? '').trim().replace(/^https?:\/\//, '').replace(/\/.*$/, '')
  const subdomain = value.endsWith('.freshservice.com') ? value.slice(0, -'.freshservice.com'.length) : value
  if (!/^[a-z0-9][a-z0-9-]*$/i.test(subdomain)) {
    throw new Error('Freshservice domain must be the subdomain only, for example mycompany')
  }
  return subdomain
}

function boundedNumber(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(max, Math.max(min, Math.trunc(parsed)))
}

async function freshserviceRequest(token: string, domain: string, path: string, method = 'GET', body?: Record<string, unknown>): Promise<any> {
  const baseUrl = `https://${freshserviceDomain(domain)}.freshservice.com/api/v2`
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      'Authorization': `Basic ${btoa(token + ':X')}`,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : null
  if (!response.ok) throw new Error(`Freshservice API error (${response.status}): ${text || response.statusText}`)
  return data ?? { status: response.status }
}

// --- Actions ---

const createTicketAction = createAction({
  name: 'create_ticket',
  displayName: 'Create Ticket',
  description: 'Create a new ticket in Freshservice',
  requireAuth: true,
  props: {
    domain: Property.ShortText({ displayName: 'Domain', description: 'Your Freshservice subdomain (e.g. mycompany)', required: true }),
    subject: Property.ShortText({ displayName: 'Subject', required: true }),
    description: Property.LongText({ displayName: 'Description', required: true }),
    email: Property.ShortText({ displayName: 'Requester Email', required: true }),
    priority: Property.StaticDropdown({
      displayName: 'Priority', required: true, defaultValue: '1',
      options: { options: [
        { label: 'Low', value: '1' },
        { label: 'Medium', value: '2' },
        { label: 'High', value: '3' },
        { label: 'Urgent', value: '4' },
      ]},
    }),
    status: Property.StaticDropdown({
      displayName: 'Status', required: true, defaultValue: '2',
      options: { options: [
        { label: 'Open', value: '2' },
        { label: 'Pending', value: '3' },
        { label: 'Resolved', value: '4' },
        { label: 'Closed', value: '5' },
      ]},
    }),
    requester_id: Property.Number({ displayName: 'Requester ID', required: false }),
    responder_id: Property.Number({ displayName: 'Responder ID', required: false }),
    group_id: Property.Number({ displayName: 'Group ID', required: false }),
    workspace_id: Property.Number({ displayName: 'Workspace ID', required: false }),
    type: Property.ShortText({ displayName: 'Ticket Type', description: 'For example Incident or Service Request.', required: false }),
    custom_fields: Property.Json({ displayName: 'Custom Fields', required: false }),
  },
  async run(context) {
    const { domain, subject, description, email, priority, status, requester_id, responder_id, group_id, workspace_id, type, custom_fields } = context.propsValue as any
    const token = context.auth as unknown as string
    return freshserviceRequest(token, domain, '/tickets', 'POST', compactObject({
      subject,
      description,
      email,
      priority: Number(priority),
      status: Number(status),
      requester_id,
      responder_id,
      group_id,
      workspace_id,
      type,
      custom_fields,
    }))
  },
})

const listTicketsAction = createAction({
  name: 'list_tickets',
  displayName: 'List Tickets',
  description: 'List tickets in Freshservice',
  requireAuth: true,
  props: {
    domain: Property.ShortText({ displayName: 'Domain', description: 'Your Freshservice subdomain', required: true }),
    per_page: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 30 }),
    page: Property.Number({ displayName: 'Page', required: false }),
    updated_since: Property.ShortText({ displayName: 'Updated Since', description: 'Optional ISO timestamp.', required: false }),
    include: Property.ShortText({ displayName: 'Include', description: 'Optional Freshservice include parameter.', required: false }),
  },
  async run(context) {
    const { domain, per_page, page, updated_since, include } = context.propsValue as any
    const token = context.auth as unknown as string
    const params = new URLSearchParams()
    if (per_page) params.set('per_page', String(boundedNumber(per_page, 30, 1, 100)))
    if (page) params.set('page', String(page))
    if (updated_since) params.set('updated_since', String(updated_since))
    if (include) params.set('include', String(include))
    return freshserviceRequest(token, domain, `/tickets?${params}`)
  },
})

const getTicketAction = createAction({
  name: 'get_ticket',
  displayName: 'Get Ticket',
  description: 'Get one Freshservice ticket by ID.',
  requireAuth: true,
  props: {
    domain: Property.ShortText({ displayName: 'Domain', description: 'Your Freshservice subdomain', required: true }),
    ticketId: Property.Number({ displayName: 'Ticket ID', required: true }),
    include: Property.ShortText({ displayName: 'Include', required: false }),
  },
  async run(context) {
    const { domain, ticketId, include } = context.propsValue as any
    const token = context.auth as unknown as string
    const params = new URLSearchParams()
    if (include) params.set('include', String(include))
    const query = params.toString()
    return freshserviceRequest(token, domain, `/tickets/${ticketId}${query ? `?${query}` : ''}`)
  },
})

const updateTicketAction = createAction({
  name: 'update_ticket',
  displayName: 'Update Ticket',
  description: 'Update an existing ticket in Freshservice',
  requireAuth: true,
  props: {
    domain: Property.ShortText({ displayName: 'Domain', description: 'Your Freshservice subdomain', required: true }),
    ticketId: Property.Number({ displayName: 'Ticket ID', required: true }),
    status: Property.StaticDropdown({
      displayName: 'Status', required: false,
      options: { options: [
        { label: 'Open', value: '2' },
        { label: 'Pending', value: '3' },
        { label: 'Resolved', value: '4' },
        { label: 'Closed', value: '5' },
      ]},
    }),
    priority: Property.StaticDropdown({
      displayName: 'Priority', required: false,
      options: { options: [
        { label: 'Low', value: '1' },
        { label: 'Medium', value: '2' },
        { label: 'High', value: '3' },
        { label: 'Urgent', value: '4' },
      ]},
    }),
    responder_id: Property.Number({ displayName: 'Responder ID', description: 'Freshservice agent ID to assign as responder.', required: false }),
    group_id: Property.Number({ displayName: 'Group ID', required: false }),
    custom_fields: Property.Json({ displayName: 'Custom Fields', required: false }),
  },
  async run(context) {
    const { domain, ticketId, status, priority, responder_id, group_id, custom_fields } = context.propsValue as any
    const token = context.auth as unknown as string
    const body: Record<string, unknown> = {}
    if (status) body.status = Number(status)
    if (priority) body.priority = Number(priority)
    if (responder_id) body.responder_id = Number(responder_id)
    if (group_id) body.group_id = Number(group_id)
    if (custom_fields) body.custom_fields = custom_fields
    return freshserviceRequest(token, domain, `/tickets/${ticketId}`, 'PUT', body)
  },
})

const deleteTicketAction = createAction({
  name: 'delete_ticket',
  displayName: 'Delete Ticket',
  description: 'Delete a Freshservice ticket by exact ticket ID.',
  requireAuth: true,
  props: {
    domain: Property.ShortText({ displayName: 'Domain', description: 'Your Freshservice subdomain', required: true }),
    ticketId: Property.Number({ displayName: 'Ticket ID', required: true }),
    confirm: Property.ShortText({ displayName: 'Confirmation', description: 'Type DELETE followed by the ticket ID, for example: DELETE 123.', required: true }),
  },
  async run(context) {
    const { domain, ticketId, confirm } = context.propsValue as any
    const expected = `DELETE ${ticketId}`
    if (confirm !== expected) throw new Error(`Confirmation must exactly equal "${expected}"`)
    const token = context.auth as unknown as string
    await freshserviceRequest(token, domain, `/tickets/${ticketId}`, 'DELETE')
    return { success: true, deleted: ticketId }
  },
})

function listItsmRecordsAction(resource: 'problems' | 'changes') {
  const singular = resource === 'problems' ? 'Problem' : 'Change'
  return createAction({
    name: `list_${resource}`,
    displayName: `List ${singular}s`,
    description: `List Freshservice ${resource}.`,
    requireAuth: true,
    props: {
      domain: Property.ShortText({ displayName: 'Domain', description: 'Your Freshservice subdomain', required: true }),
      per_page: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 30 }),
      page: Property.Number({ displayName: 'Page', required: false }),
      updated_since: Property.ShortText({ displayName: 'Updated Since', required: false }),
    },
    async run(context) {
      const { domain, per_page, page, updated_since } = context.propsValue as any
      const params = new URLSearchParams()
      if (per_page) params.set('per_page', String(boundedNumber(per_page, 30, 1, 100)))
      if (page) params.set('page', String(page))
      if (updated_since) params.set('updated_since', String(updated_since))
      return freshserviceRequest(context.auth as unknown as string, domain, `/${resource}?${params}`)
    },
  })
}

function createItsmRecordAction(resource: 'problems' | 'changes') {
  const singular = resource === 'problems' ? 'Problem' : 'Change'
  return createAction({
    name: `create_${resource.slice(0, -1)}`,
    displayName: `Create ${singular}`,
    description: `Create a Freshservice ${singular.toLowerCase()} with explicit fields.`,
    requireAuth: true,
    props: {
      domain: Property.ShortText({ displayName: 'Domain', description: 'Your Freshservice subdomain', required: true }),
      fields: Property.Json({ displayName: `${singular} Fields`, description: `Freshservice ${singular.toLowerCase()} request body fields.`, required: true }),
    },
    async run(context) {
      const { domain, fields } = context.propsValue as any
      return freshserviceRequest(context.auth as unknown as string, domain, `/${resource}`, 'POST', fields)
    },
  })
}

function updateItsmRecordAction(resource: 'problems' | 'changes') {
  const singular = resource === 'problems' ? 'Problem' : 'Change'
  return createAction({
    name: `update_${resource.slice(0, -1)}`,
    displayName: `Update ${singular}`,
    description: `Update a Freshservice ${singular.toLowerCase()} by exact ID.`,
    requireAuth: true,
    props: {
      domain: Property.ShortText({ displayName: 'Domain', description: 'Your Freshservice subdomain', required: true }),
      id: Property.Number({ displayName: `${singular} ID`, required: true }),
      fields: Property.Json({ displayName: `${singular} Fields`, required: true }),
    },
    async run(context) {
      const { domain, id, fields } = context.propsValue as any
      return freshserviceRequest(context.auth as unknown as string, domain, `/${resource}/${id}`, 'PUT', fields)
    },
  })
}

function deleteItsmRecordAction(resource: 'problems' | 'changes') {
  const singular = resource === 'problems' ? 'Problem' : 'Change'
  return createAction({
    name: `delete_${resource.slice(0, -1)}`,
    displayName: `Delete ${singular}`,
    description: `Delete a Freshservice ${singular.toLowerCase()} by exact ID.`,
    requireAuth: true,
    props: {
      domain: Property.ShortText({ displayName: 'Domain', description: 'Your Freshservice subdomain', required: true }),
      id: Property.Number({ displayName: `${singular} ID`, required: true }),
      confirm: Property.ShortText({ displayName: 'Confirmation', description: `Type DELETE followed by the ${singular.toLowerCase()} ID, for example: DELETE 123.`, required: true }),
    },
    async run(context) {
      const { domain, id, confirm } = context.propsValue as any
      const expected = `DELETE ${id}`
      if (confirm !== expected) throw new Error(`Confirmation must exactly equal "${expected}"`)
      await freshserviceRequest(context.auth as unknown as string, domain, `/${resource}/${id}`, 'DELETE')
      return { success: true, deleted: id }
    },
  })
}

const listAgentsAction = createAction({
  name: 'list_agents',
  displayName: 'List Agents',
  description: 'List all agents in Freshservice',
  requireAuth: true,
  props: {
    domain: Property.ShortText({ displayName: 'Domain', description: 'Your Freshservice subdomain', required: true }),
  },
  async run(context) {
    const { domain } = context.propsValue as any
    const token = context.auth as unknown as string
    return freshserviceRequest(token, domain, '/agents')
  },
})

const listRequestersAction = createAction({
  name: 'list_requesters',
  displayName: 'List Requesters',
  description: 'List all requesters in Freshservice',
  requireAuth: true,
  props: {
    domain: Property.ShortText({ displayName: 'Domain', description: 'Your Freshservice subdomain', required: true }),
  },
  async run(context) {
    const { domain } = context.propsValue as any
    const token = context.auth as unknown as string
    return freshserviceRequest(token, domain, '/requesters')
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Freshservice API',
  requireAuth: true,
  props: {
    domain: Property.ShortText({ displayName: 'Domain', description: 'Your Freshservice subdomain', required: true }),
    method: Property.StaticDropdown({
      displayName: 'Method', required: true, defaultValue: 'GET',
      options: { options: [
        { label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' },
        { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' },
        { label: 'DELETE', value: 'DELETE' },
      ]},
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'API path (e.g. /tickets/123)', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
    queryParams: Property.Object({ displayName: 'Query Parameters', required: false }),
  },
  async run(context) {
    const { domain, method, path, body, queryParams } = context.propsValue as any
    const token = context.auth as unknown as string
    if (!String(path).startsWith('/') || String(path).includes('://')) {
      throw new Error('Path must be a relative Freshservice API path such as /tickets/123')
    }
    const params = queryParams ? '?' + new URLSearchParams(queryParams).toString() : ''
    return freshserviceRequest(token, domain, `${path}${params}`, method, body ?? undefined)
  },
})

// --- Triggers ---

const newTicketTrigger = createTrigger({
  name: 'new_ticket',
  displayName: 'New Ticket',
  description: 'Triggers when a new ticket is created in Freshservice',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    domain: Property.ShortText({ displayName: 'Domain', description: 'Your Freshservice subdomain', required: true }),
  },
  sampleData: { ticket: { id: 1, subject: 'Sample Ticket', status: 2, priority: 1, created_at: '2024-01-01T00:00:00Z' } },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable() {},
  async run(context) {
    const token = context.auth as unknown as string
    const { domain } = context.propsValue as any
    const lastPoll = (await context.store.get('lastPoll') as string) || new Date(0).toISOString()
    const params = new URLSearchParams({
      order_by: 'created_at',
      order_type: 'desc',
      updated_since: lastPoll,
    })
    const result = await freshserviceRequest(token, domain, `/tickets?${params}`)
    await context.store.put('lastPoll', new Date().toISOString())
    const tickets = result.tickets || []
    return tickets
      .filter((t: any) => new Date(t.created_at) > new Date(lastPoll))
      .map((ticket: Record<string, unknown>) => ({ ...ticket, _triggerEvent: 'new_ticket' }))
  },
})

const ticketUpdatedTrigger = createTrigger({
  name: 'ticket_updated',
  displayName: 'Ticket Updated',
  description: 'Triggers when a ticket is updated in Freshservice',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    domain: Property.ShortText({ displayName: 'Domain', description: 'Your Freshservice subdomain', required: true }),
  },
  sampleData: { ticket: { id: 1, subject: 'Updated Ticket', status: 4, priority: 2, updated_at: '2024-01-01T12:00:00Z' } },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable() {},
  async run(context) {
    const token = context.auth as unknown as string
    const { domain } = context.propsValue as any
    const lastPoll = (await context.store.get('lastPoll') as string) || new Date(0).toISOString()
    const params = new URLSearchParams({
      order_by: 'updated_at',
      order_type: 'desc',
      updated_since: lastPoll,
    })
    const result = await freshserviceRequest(token, domain, `/tickets?${params}`)
    await context.store.put('lastPoll', new Date().toISOString())
    const tickets = result.tickets || []
    return tickets.map((ticket: Record<string, unknown>) => ({ ...ticket, _triggerEvent: 'ticket_updated' }))
  },
})

// --- Piece ---

export const freshservice = createPiece({
  displayName: 'Freshservice',
  description: 'IT service management platform for incident, problem, and change management',
  logoUrl: 'https://weavz.io/integrations/freshservice.svg',
  authors: [],
  categories: [PieceCategory.CUSTOMER_SUPPORT],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Freshservice API key',
    required: true,
  }),
  actions: [
    createTicketAction,
    listTicketsAction,
    getTicketAction,
    updateTicketAction,
    deleteTicketAction,
    listAgentsAction,
    listRequestersAction,
    listItsmRecordsAction('problems'),
    createItsmRecordAction('problems'),
    updateItsmRecordAction('problems'),
    deleteItsmRecordAction('problems'),
    listItsmRecordsAction('changes'),
    createItsmRecordAction('changes'),
    updateItsmRecordAction('changes'),
    deleteItsmRecordAction('changes'),
    customApiCallAction,
  ],
  triggers: [newTicketTrigger, ticketUpdatedTrigger],
})
