import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type JsonObject = Record<string, unknown>

type PennylaneAuth = {
  apiToken: string
}

const BASE_URL = 'https://app.pennylane.com/api/external/v2'

function getAuth(auth: unknown): PennylaneAuth {
  const value = customAuthProps<PennylaneAuth>(auth, 'Pennylane authentication')
  if (!value.apiToken) throw new Error('Pennylane API token is required.')
  return value
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function encodeSegment(value: unknown, label: string): string {
  const segment = String(value ?? '').trim()
  if (!segment || segment === '.' || segment === '..' || /[\/\\?#\0]/.test(segment)) throw new Error(`Pennylane ${label} must be a single path segment.`)
  return encodeURIComponent(segment)
}

function cleanObject(values: JsonObject): JsonObject {
  const result: JsonObject = {}
  for (const [key, value] of Object.entries(values)) {
    if (hasValue(value)) result[key] = value
  }
  return result
}

function parseJsonObject(value: unknown, label: string): JsonObject {
  if (!hasValue(value)) return {}
  if (typeof value === 'string') {
    const parsed = JSON.parse(value) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error(`${label} must be a JSON object.`)
    return parsed as JsonObject
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as JsonObject
  throw new Error(`${label} must be a JSON object.`)
}

async function readResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return { success: true, status: response.status }
  try {
    return JSON.parse(text) as unknown
  } catch {
    return text
  }
}

async function pennylaneRequest(auth: unknown, path: string, options: { method?: string; query?: JsonObject; body?: unknown } = {}): Promise<unknown> {
  const url = new URL(`${BASE_URL}${path}`)
  for (const [key, value] of Object.entries(options.query ?? {})) {
    if (hasValue(value)) url.searchParams.set(key, String(value))
  }
  const method = options.method ?? 'GET'
  const response = await fetch(url.toString(), {
    method,
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${getAuth(auth).apiToken}`,
      ...(options.body !== undefined && method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(options.body !== undefined && method !== 'GET' ? { body: JSON.stringify(options.body) } : {}),
  })
  const parsed = await readResponse(response)
  if (!response.ok) throw new Error(`Pennylane API error (${response.status}): ${typeof parsed === 'string' ? parsed : JSON.stringify(parsed)}`)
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
      return pennylaneRequest(context.auth, path, {
        query: cleanObject({
          page: props.page,
          per_page: props.perPage,
          updated_since: props.updatedSince,
          status: props.status,
          customer_id: props.customerId,
          supplier_id: props.supplierId,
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
      return pennylaneRequest(context.auth, path(encodeSegment((context.propsValue as JsonObject).id, idLabel)))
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
      body: Property.Json({ displayName: 'Official JSON Body', description: 'Pennylane request payload exactly as documented for this endpoint.', required: config.method !== 'DELETE' }),
      confirm: Property.Checkbox({ displayName: config.confirmLabel ?? 'Confirm Financial Change', required: false, defaultValue: false }),
    },
    async run(context) {
      const props = context.propsValue as JsonObject
      if (config.confirmLabel && props.confirm !== true) throw new Error(`${config.displayName} requires confirmation.`)
      const body = parseJsonObject(props.body, 'Official JSON Body')
      return pennylaneRequest(context.auth, config.path(props), {
        method: config.method ?? 'POST',
        body: Object.keys(body).length ? body : undefined,
      })
    },
  })
}

const createCustomerInvoiceAction = bodyAction({
  name: 'create_customer_invoice',
  displayName: 'Create Customer Invoice',
  description: 'Import or create a customer invoice in Pennylane with explicit customer, lines, tax, dates, currency, and file metadata from the official API payload.',
  path: () => '/customer_invoices',
  confirmLabel: 'Confirm Create Customer Invoice',
})

const createSupplierInvoiceAction = bodyAction({
  name: 'create_supplier_invoice',
  displayName: 'Create Supplier Invoice',
  description: 'Import a supplier invoice/bill into Pennylane using the official supplier invoice payload.',
  path: () => '/supplier_invoices',
  confirmLabel: 'Confirm Create Supplier Invoice',
})

const createCustomerAction = bodyAction({
  name: 'create_customer',
  displayName: 'Create Customer',
  description: 'Create a Pennylane customer using the official customers payload.',
  path: () => '/customers',
})

const createSupplierAction = bodyAction({
  name: 'create_supplier',
  displayName: 'Create Supplier',
  description: 'Create a Pennylane supplier using the official suppliers payload.',
  path: () => '/suppliers',
})

export const pennylane = createPiece({
  displayName: 'Pennylane',
  description: 'French accounting platform for customer invoices, supplier invoices, customers, suppliers, accounting exports, and document import workflows.',
  logoUrl: 'https://weavz.io/integrations/pennylane.svg',
  authors: [],
  categories: [PieceCategory.ACCOUNTING],
  auth: PieceAuth.CustomAuth({
    displayName: 'Pennylane API Token',
    description: 'Pennylane API token sent as Authorization: Bearer.',
    required: true,
    props: {
      apiToken: PieceAuth.SecretText({ displayName: 'API Token', required: true }),
    },
  }),
  actions: [
    listAction('list_customers', 'List Customers', 'List Pennylane customers with bounded pagination.', '/customers', {
      updatedSince: Property.ShortText({ displayName: 'Updated Since', required: false }),
    }),
    getAction('get_customer', 'Get Customer', 'Get a Pennylane customer by ID.', id => `/customers/${id}`, 'Customer ID'),
    createCustomerAction,
    listAction('list_suppliers', 'List Suppliers', 'List Pennylane suppliers with bounded pagination.', '/suppliers', {
      updatedSince: Property.ShortText({ displayName: 'Updated Since', required: false }),
    }),
    getAction('get_supplier', 'Get Supplier', 'Get a Pennylane supplier by ID.', id => `/suppliers/${id}`, 'Supplier ID'),
    createSupplierAction,
    listAction('list_customer_invoices', 'List Customer Invoices', 'List Pennylane customer invoices.', '/customer_invoices', {
      status: Property.ShortText({ displayName: 'Status', required: false }),
      customerId: Property.ShortText({ displayName: 'Customer ID', required: false }),
      updatedSince: Property.ShortText({ displayName: 'Updated Since', required: false }),
    }),
    getAction('get_customer_invoice', 'Get Customer Invoice', 'Get a Pennylane customer invoice by ID.', id => `/customer_invoices/${id}`, 'Customer Invoice ID'),
    createCustomerInvoiceAction,
    listAction('list_supplier_invoices', 'List Supplier Invoices', 'List Pennylane supplier invoices.', '/supplier_invoices', {
      status: Property.ShortText({ displayName: 'Status', required: false }),
      supplierId: Property.ShortText({ displayName: 'Supplier ID', required: false }),
      updatedSince: Property.ShortText({ displayName: 'Updated Since', required: false }),
    }),
    getAction('get_supplier_invoice', 'Get Supplier Invoice', 'Get a Pennylane supplier invoice by ID.', id => `/supplier_invoices/${id}`, 'Supplier Invoice ID'),
    createSupplierInvoiceAction,
  ],
  triggers: [],
})
