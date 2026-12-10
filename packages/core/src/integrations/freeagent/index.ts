import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { oauthAccessToken } from '../auth-helpers'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://api.freeagent.com/v2'

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function encodeSegment(value: unknown, label: string): string {
  const segment = String(value ?? '').trim()
  if (!segment || segment === '.' || segment === '..' || /[\/\\?#\0]/.test(segment)) throw new Error(`FreeAgent ${label} must be a single path segment.`)
  return encodeURIComponent(segment)
}

function cleanObject(values: JsonObject): JsonObject {
  const result: JsonObject = {}
  for (const [key, value] of Object.entries(values)) {
    if (hasValue(value)) result[key] = value
  }
  return result
}

function jsonBody(value: unknown, label: string): JsonObject {
  if (!hasValue(value)) return {}
  if (typeof value === 'string') {
    const parsed = JSON.parse(value) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error(`${label} must be a JSON object.`)
    return parsed as JsonObject
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as JsonObject
  throw new Error(`${label} must be a JSON object.`)
}

async function parseResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return { success: true, status: response.status }
  try {
    return JSON.parse(text) as unknown
  } catch {
    return text
  }
}

async function freeAgentRequest(auth: unknown, path: string, options: { method?: string; query?: JsonObject; body?: unknown } = {}): Promise<unknown> {
  const url = new URL(`${BASE_URL}${path}`)
  for (const [key, value] of Object.entries(options.query ?? {})) {
    if (hasValue(value)) url.searchParams.set(key, String(value))
  }
  const method = options.method ?? 'GET'
  const response = await fetch(url.toString(), {
    method,
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${oauthAccessToken(auth, 'FreeAgent OAuth access token')}`,
      ...(options.body !== undefined && method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(options.body !== undefined && method !== 'GET' ? { body: JSON.stringify(options.body) } : {}),
  })
  const parsed = await parseResponse(response)
  if (!response.ok) throw new Error(`FreeAgent API error (${response.status}): ${typeof parsed === 'string' ? parsed : JSON.stringify(parsed)}`)
  return parsed
}

function listAction(name: string, displayName: string, description: string, path: string, extraProps: Record<string, any> = {}) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
      perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 50 }),
      ...extraProps,
    },
    async run(context) {
      const props = context.propsValue as JsonObject
      return freeAgentRequest(context.auth, path, {
        query: cleanObject({
          page: props.page,
          per_page: props.perPage,
          view: props.view,
          contact: props.contactUrl,
          updated_since: props.updatedSince,
          from_date: props.fromDate,
          to_date: props.toDate,
        }),
      })
    },
  })
}

function getAction(name: string, displayName: string, description: string, path: (id: string) => string, idLabel: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: { id: Property.ShortText({ displayName: idLabel, required: true }) },
    async run(context) {
      return freeAgentRequest(context.auth, path(encodeSegment((context.propsValue as JsonObject).id, idLabel)))
    },
  })
}

function bodyAction(config: { name: string; displayName: string; description: string; path: (props: JsonObject) => string; method?: string; requiresId?: boolean; confirmLabel?: string }) {
  return createAction({
    name: config.name,
    displayName: config.displayName,
    description: config.description,
    requireAuth: true,
    props: {
      id: Property.ShortText({ displayName: 'ID', required: config.requiresId ?? false }),
      body: Property.Json({ displayName: 'Official JSON Body', description: 'FreeAgent request payload exactly as documented for this resource.', required: config.method !== 'DELETE' }),
      confirm: Property.Checkbox({ displayName: config.confirmLabel ?? 'Confirm Financial Change', required: false, defaultValue: false }),
    },
    async run(context) {
      const props = context.propsValue as JsonObject
      if (config.confirmLabel && props.confirm !== true) throw new Error(`${config.displayName} requires confirmation.`)
      const body = jsonBody(props.body, 'Official JSON Body')
      return freeAgentRequest(context.auth, config.path(props), { method: config.method ?? 'POST', body: Object.keys(body).length ? body : undefined })
    },
  })
}

export const freeagent = createPiece({
  displayName: 'FreeAgent',
  description: 'UK accounting API for contacts, invoices, bills, expenses, bank transactions, projects, tax timeline, and payroll-adjacent accounting records.',
  logoUrl: 'https://weavz.io/integrations/freeagent.svg',
  authors: [],
  categories: [PieceCategory.ACCOUNTING],
  auth: (() => {
    const auth = PieceAuth.OAuth2({
    displayName: 'FreeAgent OAuth2',
    description: 'Connect FreeAgent with the hosted OAuth2 authorization-code flow.',
    required: true,
    authUrl: 'https://api.freeagent.com/v2/approve_app',
    tokenUrl: 'https://api.freeagent.com/v2/token_endpoint',
    scope: [],
    })
    ;(auth as unknown as { authorizationMethod: string }).authorizationMethod = 'HEADER'
    return auth
  })(),
  actions: [
    createAction({
      name: 'get_company',
      displayName: 'Get Company',
      description: 'Get FreeAgent company profile details for the connected account.',
      requireAuth: true,
      props: {},
      async run(context) {
        return freeAgentRequest(context.auth, '/company')
      },
    }),
    listAction('list_contacts', 'List Contacts', 'List FreeAgent contacts.', '/contacts', {
      view: Property.ShortText({ displayName: 'View', description: 'Optional FreeAgent contact view filter.', required: false }),
      updatedSince: Property.ShortText({ displayName: 'Updated Since', required: false }),
    }),
    getAction('get_contact', 'Get Contact', 'Get a FreeAgent contact by ID.', id => `/contacts/${id}`, 'Contact ID'),
    bodyAction({ name: 'create_contact', displayName: 'Create Contact', description: 'Create a FreeAgent contact using the official contact payload.', path: () => '/contacts' }),
    bodyAction({ name: 'update_contact', displayName: 'Update Contact', description: 'Update a FreeAgent contact by exact ID.', path: props => `/contacts/${encodeSegment(props.id, 'Contact ID')}`, method: 'PUT', requiresId: true }),
    listAction('list_invoices', 'List Invoices', 'List FreeAgent invoices.', '/invoices', {
      view: Property.ShortText({ displayName: 'View', required: false }),
      contactUrl: Property.ShortText({ displayName: 'Contact URL', description: 'FreeAgent contact URL filter when supported.', required: false }),
      updatedSince: Property.ShortText({ displayName: 'Updated Since', required: false }),
    }),
    getAction('get_invoice', 'Get Invoice', 'Get a FreeAgent invoice by ID.', id => `/invoices/${id}`, 'Invoice ID'),
    bodyAction({ name: 'create_invoice', displayName: 'Create Invoice', description: 'Create a FreeAgent invoice with explicit contact, dated line items, currency, VAT/tax fields, and terms in the official payload.', path: () => '/invoices', confirmLabel: 'Confirm Create Invoice' }),
    bodyAction({ name: 'update_invoice', displayName: 'Update Invoice', description: 'Update a FreeAgent invoice by exact invoice ID.', path: props => `/invoices/${encodeSegment(props.id, 'Invoice ID')}`, method: 'PUT', requiresId: true, confirmLabel: 'Confirm Update Invoice' }),
    bodyAction({ name: 'delete_invoice', displayName: 'Delete Invoice', description: 'Delete a FreeAgent invoice by exact invoice ID.', path: props => `/invoices/${encodeSegment(props.id, 'Invoice ID')}`, method: 'DELETE', requiresId: true, confirmLabel: 'Confirm Delete Invoice' }),
    listAction('list_bills', 'List Bills', 'List FreeAgent bills.', '/bills', {
      fromDate: Property.ShortText({ displayName: 'From Date', required: false }),
      toDate: Property.ShortText({ displayName: 'To Date', required: false }),
    }),
    bodyAction({ name: 'create_bill', displayName: 'Create Bill', description: 'Create a FreeAgent bill using the official bill payload.', path: () => '/bills', confirmLabel: 'Confirm Create Bill' }),
    listAction('list_expenses', 'List Expenses', 'List FreeAgent expenses.', '/expenses', {
      fromDate: Property.ShortText({ displayName: 'From Date', required: false }),
      toDate: Property.ShortText({ displayName: 'To Date', required: false }),
    }),
    bodyAction({ name: 'create_expense', displayName: 'Create Expense', description: 'Create a FreeAgent expense using the official expense payload.', path: () => '/expenses', confirmLabel: 'Confirm Create Expense' }),
    listAction('list_bank_transactions', 'List Bank Transactions', 'List FreeAgent bank transactions.', '/bank_transactions'),
    listAction('list_tax_timeline', 'List Tax Timeline', 'List FreeAgent tax timeline entries.', '/tax_timeline'),
  ],
  triggers: [],
})
