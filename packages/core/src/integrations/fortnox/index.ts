import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { oauthAccessToken } from '../auth-helpers'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://api.fortnox.se/3'

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function encodeSegment(value: unknown, label: string): string {
  const segment = String(value ?? '').trim()
  if (!segment || segment === '.' || segment === '..' || /[\/\\?#\0]/.test(segment)) throw new Error(`Fortnox ${label} must be a single path segment.`)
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

async function fortnoxRequest(auth: unknown, path: string, options: { method?: string; query?: JsonObject; body?: unknown } = {}): Promise<unknown> {
  const url = new URL(`${BASE_URL}${path}`)
  for (const [key, value] of Object.entries(options.query ?? {})) {
    if (hasValue(value)) url.searchParams.set(key, String(value))
  }
  const method = options.method ?? 'GET'
  const response = await fetch(url.toString(), {
    method,
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${oauthAccessToken(auth, 'Fortnox OAuth access token')}`,
      ...(options.body !== undefined && method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(options.body !== undefined && method !== 'GET' ? { body: JSON.stringify(options.body) } : {}),
  })
  const parsed = await parseResponse(response)
  if (!response.ok) throw new Error(`Fortnox API error (${response.status}): ${typeof parsed === 'string' ? parsed : JSON.stringify(parsed)}`)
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
      limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
      ...extraProps,
    },
    async run(context) {
      const props = context.propsValue as JsonObject
      return fortnoxRequest(context.auth, path, {
        query: cleanObject({
          page: props.page,
          limit: props.limit,
          lastmodified: props.lastModified,
          sortby: props.sortBy,
          filter: props.filter,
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
      return fortnoxRequest(context.auth, path(encodeSegment((context.propsValue as JsonObject).id, idLabel)))
    },
  })
}

function mutationAction(config: { name: string; displayName: string; description: string; path: (props: JsonObject) => string; method?: string; requiresId?: boolean; confirmLabel?: string }) {
  return createAction({
    name: config.name,
    displayName: config.displayName,
    description: config.description,
    requireAuth: true,
    props: {
      id: Property.ShortText({ displayName: 'ID', required: config.requiresId ?? false }),
      body: Property.Json({ displayName: 'Official JSON Body', description: 'Fortnox request payload exactly as documented for this endpoint.', required: config.method !== 'DELETE' }),
      confirm: Property.Checkbox({ displayName: config.confirmLabel ?? 'Confirm Financial Change', required: false, defaultValue: false }),
    },
    async run(context) {
      const props = context.propsValue as JsonObject
      if (config.confirmLabel && props.confirm !== true) throw new Error(`${config.displayName} requires confirmation.`)
      const body = jsonBody(props.body, 'Official JSON Body')
      return fortnoxRequest(context.auth, config.path(props), { method: config.method ?? 'POST', body: Object.keys(body).length ? body : undefined })
    },
  })
}

const fortnoxAuth = PieceAuth.OAuth2({
  displayName: 'Fortnox OAuth2',
  description: 'Connect Fortnox with OAuth2. Request the Fortnox scopes needed for customer, invoice, article, supplier invoice, bookkeeping, and payment actions.',
  required: true,
  authUrl: 'https://apps.fortnox.se/oauth-v1/auth',
  tokenUrl: 'https://apps.fortnox.se/oauth-v1/token',
  scope: ['companyinformation', 'customer', 'invoice', 'article', 'supplierinvoice', 'bookkeeping', 'payment'],
})
;(fortnoxAuth as unknown as { authorizationMethod: string }).authorizationMethod = 'HEADER'

export const fortnox = createPiece({
  displayName: 'Fortnox',
  description: 'Swedish accounting, invoicing, supplier invoices, articles, vouchers, payments, and company administration.',
  logoUrl: 'https://weavz.io/integrations/fortnox.svg',
  authors: [],
  categories: [PieceCategory.ACCOUNTING, PieceCategory.COMMERCE],
  auth: fortnoxAuth,
  actions: [
    createAction({
      name: 'get_company_information',
      displayName: 'Get Company Information',
      description: 'Get Fortnox company information for the connected tenant.',
      requireAuth: true,
      props: {},
      async run(context) {
        return fortnoxRequest(context.auth, '/companyinformation')
      },
    }),
    listAction('list_customers', 'List Customers', 'List Fortnox customers.', '/customers', { lastModified: Property.ShortText({ displayName: 'Last Modified', required: false }) }),
    getAction('get_customer', 'Get Customer', 'Get a Fortnox customer by customer number.', id => `/customers/${id}`, 'Customer Number'),
    mutationAction({ name: 'create_customer', displayName: 'Create Customer', description: 'Create a Fortnox customer using the official Customer payload.', path: () => '/customers' }),
    mutationAction({ name: 'update_customer', displayName: 'Update Customer', description: 'Update a Fortnox customer by customer number.', path: props => `/customers/${encodeSegment(props.id, 'Customer Number')}`, method: 'PUT', requiresId: true }),
    listAction('list_articles', 'List Articles', 'List Fortnox articles/products.', '/articles'),
    mutationAction({ name: 'create_article', displayName: 'Create Article', description: 'Create a Fortnox article/product.', path: () => '/articles' }),
    listAction('list_invoices', 'List Invoices', 'List Fortnox customer invoices.', '/invoices', { filter: Property.ShortText({ displayName: 'Filter', required: false }) }),
    getAction('get_invoice', 'Get Invoice', 'Get a Fortnox invoice by document number.', id => `/invoices/${id}`, 'Invoice Number'),
    mutationAction({ name: 'create_invoice', displayName: 'Create Invoice', description: 'Create a Fortnox customer invoice with documented customer, rows, tax/VAT, date, and currency fields.', path: () => '/invoices', confirmLabel: 'Confirm Create Invoice' }),
    mutationAction({ name: 'update_invoice', displayName: 'Update Invoice', description: 'Update a Fortnox invoice by document number.', path: props => `/invoices/${encodeSegment(props.id, 'Invoice Number')}`, method: 'PUT', requiresId: true, confirmLabel: 'Confirm Update Invoice' }),
    mutationAction({ name: 'bookkeep_invoice', displayName: 'Bookkeep Invoice', description: 'Bookkeep/finalize a Fortnox invoice by exact invoice number.', path: props => `/invoices/${encodeSegment(props.id, 'Invoice Number')}/bookkeep`, requiresId: true, confirmLabel: 'Confirm Bookkeep Invoice' }),
    mutationAction({ name: 'cancel_invoice', displayName: 'Cancel Invoice', description: 'Cancel a Fortnox invoice by exact invoice number where the API permits cancellation.', path: props => `/invoices/${encodeSegment(props.id, 'Invoice Number')}/cancel`, requiresId: true, confirmLabel: 'Confirm Cancel Invoice' }),
    listAction('list_supplier_invoices', 'List Supplier Invoices', 'List Fortnox supplier invoices.', '/supplierinvoices'),
    getAction('get_supplier_invoice', 'Get Supplier Invoice', 'Get a Fortnox supplier invoice by number.', id => `/supplierinvoices/${id}`, 'Supplier Invoice Number'),
    mutationAction({ name: 'create_supplier_invoice', displayName: 'Create Supplier Invoice', description: 'Create a Fortnox supplier invoice/AP bill using the official payload.', path: () => '/supplierinvoices', confirmLabel: 'Confirm Create Supplier Invoice' }),
    listAction('list_vouchers', 'List Vouchers', 'List Fortnox vouchers.', '/vouchers'),
    mutationAction({ name: 'create_voucher', displayName: 'Create Voucher', description: 'Create a Fortnox accounting voucher with documented rows, accounts, VAT, and dimensions.', path: () => '/vouchers', confirmLabel: 'Confirm Create Voucher' }),
  ],
  triggers: [],
})
