import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

type JsonObject = Record<string, unknown>
type PollingStore = { get(key: string): Promise<unknown>; put(key: string, value: unknown): Promise<unknown>; delete(key: string): Promise<unknown> }

const BASE_URL = 'https://app.atera.com/api/v3'

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = Number(value ?? fallback)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(Math.max(Math.trunc(parsed), min), max)
}

function encodeSegment(value: unknown, label = 'ID'): string {
  const text = String(value ?? '').trim()
  if (!text || text === '.' || text === '..' || /[/?#\\\0]/.test(text)) throw new Error(`Atera ${label} must be a single path segment.`)
  return encodeURIComponent(text)
}

function compact(values: JsonObject): JsonObject {
  const result: JsonObject = {}
  for (const [key, value] of Object.entries(values)) {
    if (hasValue(value)) result[key] = value
  }
  return result
}

function appendQuery(path: string, query: JsonObject): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (hasValue(value)) params.set(key, String(value))
  }
  const suffix = params.toString()
  return suffix ? `${path}?${suffix}` : path
}

function parseJsonObject(value: unknown, label: string): JsonObject {
  if (!hasValue(value)) return {}
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value) as unknown
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as JsonObject
    } catch {
      throw new Error(`${label} must be valid JSON.`)
    }
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as JsonObject
  throw new Error(`${label} must be a JSON object.`)
}

async function ateraRequest(auth: unknown, path: string, method = 'GET', body?: JsonObject): Promise<unknown> {
  if (!path.startsWith('/')) throw new Error('Atera API path must start with "/".')
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'X-API-KEY': secretTextValue(auth, 'Atera API token'),
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) as unknown : { success: true, status: response.status }
  if (!response.ok) throw new Error(`Atera API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  return data
}

function listProps() {
  return {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 50 }),
  }
}

const listAgentsAction = createAction({
  name: 'list_agents',
  displayName: 'List Agents',
  description: 'List Atera agents with bounded pagination.',
  requireAuth: true,
  props: {
    ...listProps(),
    customerId: Property.ShortText({ displayName: 'Customer ID', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { page?: number; pageSize?: number; customerId?: string }
    return ateraRequest(context.auth, appendQuery('/agents', compact({
      page: clampInt(props.page, 1, 1, 100000),
      itemsInPage: clampInt(props.pageSize, 50, 1, 200),
      customerId: props.customerId,
    })))
  },
})

const deleteAgentAction = createAction({
  name: 'delete_agent',
  displayName: 'Delete Agent',
  description: 'Delete a specific Atera agent by exact agent ID.',
  requireAuth: true,
  props: {
    agentId: Property.ShortText({ displayName: 'Agent ID', required: true }),
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete Agent', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { agentId: string; confirmDelete?: boolean }
    if (props.confirmDelete !== true) throw new Error('Confirm Delete Agent before running this action.')
    return ateraRequest(context.auth, `/agents/${encodeSegment(props.agentId, 'agent ID')}`, 'DELETE')
  },
})

const listTicketsAction = createAction({
  name: 'list_tickets',
  displayName: 'List Tickets',
  description: 'List Atera tickets with optional customer/status filters.',
  requireAuth: true,
  props: {
    ...listProps(),
    customerId: Property.ShortText({ displayName: 'Customer ID', required: false }),
    status: Property.ShortText({ displayName: 'Status', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { page?: number; pageSize?: number; customerId?: string; status?: string }
    return ateraRequest(context.auth, appendQuery('/tickets', compact({
      page: clampInt(props.page, 1, 1, 100000),
      itemsInPage: clampInt(props.pageSize, 50, 1, 200),
      customerId: props.customerId,
      ticketStatus: props.status,
    })))
  },
})

const getTicketAction = createAction({
  name: 'get_ticket',
  displayName: 'Get Ticket',
  description: 'Get a specific Atera ticket by exact ticket ID.',
  requireAuth: true,
  props: {
    ticketId: Property.ShortText({ displayName: 'Ticket ID', required: true }),
  },
  async run(context) {
    const { ticketId } = context.propsValue as { ticketId: string }
    return ateraRequest(context.auth, `/tickets/${encodeSegment(ticketId, 'ticket ID')}`)
  },
})

const createTicketAction = createAction({
  name: 'create_ticket',
  displayName: 'Create Ticket',
  description: 'Create a support ticket in Atera.',
  requireAuth: true,
  props: {
    title: Property.ShortText({ displayName: 'Title', required: true }),
    description: Property.LongText({ displayName: 'Description', required: true }),
    customerId: Property.ShortText({ displayName: 'Customer ID', required: false }),
    contactId: Property.ShortText({ displayName: 'Contact ID', required: false }),
    priority: Property.ShortText({ displayName: 'Priority', required: false }),
    status: Property.ShortText({ displayName: 'Status', required: false }),
    extraFields: Property.Json({ displayName: 'Extra Fields', description: 'Optional documented Atera ticket fields as a JSON object.', required: false }),
    confirmCreate: Property.Checkbox({ displayName: 'Confirm Create Ticket', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { title: string; description: string; customerId?: string; contactId?: string; priority?: string; status?: string; extraFields?: unknown; confirmCreate?: boolean }
    if (props.confirmCreate !== true) throw new Error('Confirm Create Ticket before running this action.')
    return ateraRequest(context.auth, '/tickets', 'POST', {
      ...parseJsonObject(props.extraFields, 'Extra Fields'),
      TicketTitle: props.title,
      TicketDescription: props.description,
      CustomerID: props.customerId,
      EndUserID: props.contactId,
      TicketPriority: props.priority,
      TicketStatus: props.status,
    })
  },
})

const updateTicketAction = createAction({
  name: 'update_ticket',
  displayName: 'Update Ticket',
  description: 'Update a specific Atera ticket by exact ticket ID.',
  requireAuth: true,
  props: {
    ticketId: Property.ShortText({ displayName: 'Ticket ID', required: true }),
    fields: Property.Json({ displayName: 'Fields', description: 'Documented Atera ticket fields to update as a JSON object.', required: true }),
    confirmUpdate: Property.Checkbox({ displayName: 'Confirm Update Ticket', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { ticketId: string; fields: unknown; confirmUpdate?: boolean }
    if (props.confirmUpdate !== true) throw new Error('Confirm Update Ticket before running this action.')
    return ateraRequest(context.auth, `/tickets/${encodeSegment(props.ticketId, 'ticket ID')}`, 'PUT', parseJsonObject(props.fields, 'Fields'))
  },
})

const listAlertsAction = createAction({
  name: 'list_alerts',
  displayName: 'List Alerts',
  description: 'List Atera alerts with optional status/severity filters.',
  requireAuth: true,
  props: {
    ...listProps(),
    status: Property.ShortText({ displayName: 'Status', required: false }),
    severity: Property.ShortText({ displayName: 'Severity', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { page?: number; pageSize?: number; status?: string; severity?: string }
    return ateraRequest(context.auth, appendQuery('/alerts', compact({
      page: clampInt(props.page, 1, 1, 100000),
      itemsInPage: clampInt(props.pageSize, 50, 1, 200),
      status: props.status,
      severity: props.severity,
    })))
  },
})

function extractRecords(value: unknown): JsonObject[] {
  if (Array.isArray(value)) return value as JsonObject[]
  if (!value || typeof value !== 'object') return []
  const object = value as JsonObject
  for (const key of ['items', 'Items', 'data', 'Data', 'alerts', 'Alerts', 'tickets', 'Tickets']) {
    if (Array.isArray(object[key])) return object[key] as JsonObject[]
  }
  return []
}

function recordId(record: JsonObject, index: number): string {
  return String(record.AlertID ?? record.TicketID ?? record.id ?? record.ID ?? index)
}

function recordTimestamp(record: JsonObject): string {
  return String(record.CreatedOn ?? record.LastModified ?? record.CreatedDate ?? record.Timestamp ?? record.timestamp ?? '')
}

async function pollAtera(store: PollingStore, key: string, records: JsonObject[]): Promise<JsonObject[]> {
  const seen = await store.get(key) as string[] | undefined
  const fingerprints = records.map((record, index) => `${recordId(record, index)}:${recordTimestamp(record)}`)
  await store.put(key, fingerprints)
  if (!seen) return []
  const previous = new Set(seen)
  return records.filter((record, index) => !previous.has(`${recordId(record, index)}:${recordTimestamp(record)}`))
}

const newAlertTrigger = createTrigger({
  name: 'new_alert',
  displayName: 'New Alert',
  description: 'Triggers when Atera alert polling observes a new alert after the first baseline run.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: { AlertID: 123, Title: 'Disk space low', Source: 'agent' },
  async onEnable(context) {
    await context.store.put('atera:new_alert', [])
  },
  async onDisable(context) {
    await context.store.delete('atera:new_alert')
  },
  async run(context) {
    const data = await ateraRequest(context.auth, '/alerts?page=1&itemsInPage=100')
    return pollAtera(context.store as PollingStore, 'atera:new_alert', extractRecords(data))
  },
})

export const atera = createPiece({
  displayName: 'Atera',
  description: 'IT management platform for RMM, helpdesk tickets, agents, devices, and alerts.',
  logoUrl: 'https://www.atera.com/favicon.ico',
  authors: [],
  categories: [PieceCategory.CUSTOMER_SUPPORT, PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.SecretText({
    displayName: 'API Token',
    description: 'Atera API token sent in the X-API-KEY header.',
    required: true,
  }),
  actions: [
    listAgentsAction,
    deleteAgentAction,
    listTicketsAction,
    getTicketAction,
    createTicketAction,
    updateTicketAction,
    listAlertsAction,
  ],
  triggers: [newAlertTrigger],
})
