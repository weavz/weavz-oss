import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { oauthAccessToken } from '../auth-helpers'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://eaccountingapi.vismaonline.com/v2'

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function encodeSegment(value: unknown, label: string): string {
  const segment = String(value ?? '').trim()
  if (!segment || segment === '.' || segment === '..' || /[\/\\?#\0]/.test(segment)) throw new Error(`Visma eAccounting ${label} must be a single path segment.`)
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

async function vismaRequest(auth: unknown, path: string, options: { method?: string; query?: JsonObject; body?: unknown } = {}): Promise<unknown> {
  const url = new URL(`${BASE_URL}${path}`)
  for (const [key, value] of Object.entries(options.query ?? {})) {
    if (hasValue(value)) url.searchParams.set(key, String(value))
  }
  const method = options.method ?? 'GET'
  const response = await fetch(url.toString(), {
    method,
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${oauthAccessToken(auth, 'Visma eAccounting OAuth access token')}`,
      ...(options.body !== undefined && method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(options.body !== undefined && method !== 'GET' ? { body: JSON.stringify(options.body) } : {}),
  })
  const parsed = await parseResponse(response)
  if (!response.ok) throw new Error(`Visma eAccounting API error (${response.status}): ${typeof parsed === 'string' ? parsed : JSON.stringify(parsed)}`)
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
      pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 50 }),
      ...extraProps,
    },
    async run(context) {
      const props = context.propsValue as JsonObject
      return vismaRequest(context.auth, path, {
        query: cleanObject({
          page: props.page,
          pageSize: props.pageSize,
          changedSinceUtc: props.changedSinceUtc,
          customerId: props.customerId,
          status: props.status,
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
      return vismaRequest(context.auth, path(encodeSegment((context.propsValue as JsonObject).id, idLabel)))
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
      body: Property.Json({ displayName: 'Official JSON Body', description: 'Visma eAccounting request payload exactly as documented for this endpoint.', required: config.method !== 'DELETE' }),
      confirm: Property.Checkbox({ displayName: config.confirmLabel ?? 'Confirm Financial Change', required: false, defaultValue: false }),
    },
    async run(context) {
      const props = context.propsValue as JsonObject
      if (config.confirmLabel && props.confirm !== true) throw new Error(`${config.displayName} requires confirmation.`)
      const body = jsonBody(props.body, 'Official JSON Body')
      return vismaRequest(context.auth, config.path(props), { method: config.method ?? 'POST', body: Object.keys(body).length ? body : undefined })
    },
  })
}

const vismaAuth = PieceAuth.OAuth2({
  displayName: 'Visma eAccounting OAuth2',
  description: 'Connect Visma eAccounting through Visma Online OAuth2.',
  required: true,
  authUrl: 'https://identity.vismaonline.com/connect/authorize',
  tokenUrl: 'https://identity.vismaonline.com/connect/token',
  scope: ['ea:api', 'offline_access'],
})
;(vismaAuth as unknown as { authorizationMethod: string }).authorizationMethod = 'HEADER'

export const vismaEaccounting = createPiece({
  displayName: 'Visma eAccounting',
  description: 'Nordic eAccounting API for customers, invoices, supplier invoices, articles, accounts, vouchers, and payments.',
  logoUrl: 'https://weavz.io/integrations/visma-eaccounting.svg',
  authors: [],
  categories: [PieceCategory.ACCOUNTING, PieceCategory.COMMERCE],
  auth: vismaAuth,
  actions: [
    listAction('list_customers', 'List Customers', 'List Visma eAccounting customers.', '/customers', {
      changedSinceUtc: Property.ShortText({ displayName: 'Changed Since UTC', required: false }),
    }),
    getAction('get_customer', 'Get Customer', 'Get a Visma eAccounting customer by ID.', id => `/customers/${id}`, 'Customer ID'),
    mutationAction({ name: 'create_customer', displayName: 'Create Customer', description: 'Create a Visma eAccounting customer using the official customer payload.', path: () => '/customers' }),
    mutationAction({ name: 'update_customer', displayName: 'Update Customer', description: 'Update a Visma eAccounting customer by exact ID.', path: props => `/customers/${encodeSegment(props.id, 'Customer ID')}`, method: 'PUT', requiresId: true }),
    listAction('list_articles', 'List Articles', 'List Visma eAccounting articles/products.', '/articles'),
    mutationAction({ name: 'create_article', displayName: 'Create Article', description: 'Create a Visma eAccounting article/product.', path: () => '/articles' }),
    listAction('list_customer_invoices', 'List Customer Invoices', 'List Visma eAccounting customer invoices.', '/customerinvoices', {
      customerId: Property.ShortText({ displayName: 'Customer ID', required: false }),
      status: Property.ShortText({ displayName: 'Status', required: false }),
      changedSinceUtc: Property.ShortText({ displayName: 'Changed Since UTC', required: false }),
    }),
    getAction('get_customer_invoice', 'Get Customer Invoice', 'Get a Visma eAccounting customer invoice by ID.', id => `/customerinvoices/${id}`, 'Customer Invoice ID'),
    mutationAction({ name: 'create_customer_invoice', displayName: 'Create Customer Invoice', description: 'Create a Visma eAccounting customer invoice with documented rows, VAT, currency, due date, and customer fields.', path: () => '/customerinvoices', confirmLabel: 'Confirm Create Customer Invoice' }),
    mutationAction({ name: 'bookkeep_customer_invoice', displayName: 'Bookkeep Customer Invoice', description: 'Bookkeep/finalize a Visma eAccounting customer invoice by exact ID where supported.', path: props => `/customerinvoices/${encodeSegment(props.id, 'Customer Invoice ID')}/bookkeep`, requiresId: true, confirmLabel: 'Confirm Bookkeep Invoice' }),
    mutationAction({ name: 'cancel_customer_invoice', displayName: 'Cancel Customer Invoice', description: 'Cancel a Visma eAccounting customer invoice by exact ID where supported.', path: props => `/customerinvoices/${encodeSegment(props.id, 'Customer Invoice ID')}/cancel`, requiresId: true, confirmLabel: 'Confirm Cancel Invoice' }),
    listAction('list_supplier_invoices', 'List Supplier Invoices', 'List Visma eAccounting supplier invoices.', '/supplierinvoices', {
      status: Property.ShortText({ displayName: 'Status', required: false }),
      changedSinceUtc: Property.ShortText({ displayName: 'Changed Since UTC', required: false }),
    }),
    mutationAction({ name: 'create_supplier_invoice', displayName: 'Create Supplier Invoice', description: 'Create a Visma eAccounting supplier invoice/AP bill using the official payload.', path: () => '/supplierinvoices', confirmLabel: 'Confirm Create Supplier Invoice' }),
    listAction('list_accounts', 'List Accounts', 'List Visma eAccounting chart of accounts.', '/accounts'),
    listAction('list_vouchers', 'List Vouchers', 'List Visma eAccounting vouchers.', '/vouchers'),
    mutationAction({ name: 'create_voucher', displayName: 'Create Voucher', description: 'Create a Visma eAccounting voucher with documented accounting rows, VAT, dimensions, and dates.', path: () => '/vouchers', confirmLabel: 'Confirm Create Voucher' }),
  ],
  triggers: [],
})
