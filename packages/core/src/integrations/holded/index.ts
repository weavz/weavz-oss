import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type JsonObject = Record<string, unknown>

type HoldedAuth = {
  apiKey: string
}

const BASE_URL = 'https://api.holded.com/api/invoicing/v1'

function authProps(auth: unknown): HoldedAuth {
  const value = customAuthProps<HoldedAuth>(auth, 'Holded authentication')
  if (!value.apiKey) throw new Error('Holded API key is required.')
  return value
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function encodeSegment(value: unknown, label: string): string {
  const segment = String(value ?? '').trim()
  if (!segment || segment === '.' || segment === '..' || /[\/\\?#\0]/.test(segment)) {
    throw new Error(`Holded ${label} must be a single path segment.`)
  }
  return encodeURIComponent(segment)
}

function cleanObject(values: JsonObject): JsonObject {
  const cleaned: JsonObject = {}
  for (const [key, value] of Object.entries(values)) {
    if (!hasValue(value)) continue
    cleaned[key] = value
  }
  return cleaned
}

function jsonObject(value: unknown, label: string): JsonObject {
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

async function holdedRequest(auth: unknown, path: string, options: { method?: string; query?: JsonObject; body?: unknown } = {}): Promise<unknown> {
  const url = new URL(`${BASE_URL}${path}`)
  for (const [key, value] of Object.entries(options.query ?? {})) {
    if (hasValue(value)) url.searchParams.set(key, String(value))
  }
  const method = options.method ?? 'GET'
  const response = await fetch(url.toString(), {
    method,
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      key: authProps(auth).apiKey,
    },
    ...(options.body !== undefined && method !== 'GET' ? { body: JSON.stringify(options.body) } : {}),
  })
  const parsed = await parseResponse(response)
  if (!response.ok) throw new Error(`Holded API error (${response.status}): ${typeof parsed === 'string' ? parsed : JSON.stringify(parsed)}`)
  return parsed
}

function pageProps(extra: Record<string, any> = {}) {
  return {
    ...extra,
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    limit: Property.Number({ displayName: 'Limit', description: 'Maximum records to request when supported by Holded.', required: false, defaultValue: 50 }),
  }
}

function listAction(name: string, displayName: string, description: string, path: string, extraProps: Record<string, any> = {}) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: pageProps(extraProps),
    async run(context) {
      const props = context.propsValue as JsonObject
      return holdedRequest(context.auth, path, {
        query: cleanObject({ page: props.page, limit: props.limit, updatedSince: props.updatedSince, contactid: props.contactId }),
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
      return holdedRequest(context.auth, path(encodeSegment((context.propsValue as JsonObject).id, idLabel)))
    },
  })
}

function bodyAction(config: {
  name: string
  displayName: string
  description: string
  method: string
  path: (props: JsonObject) => string
  confirmLabel?: string
}) {
  return createAction({
    name: config.name,
    displayName: config.displayName,
    description: config.description,
    requireAuth: true,
    props: {
      id: Property.ShortText({ displayName: 'ID', required: config.name.includes('update') || config.name.includes('delete') || config.name.includes('send') }),
      body: Property.Json({ displayName: 'Official JSON Body', description: 'Holded request payload exactly as documented for this endpoint.', required: !['delete_document', 'send_document'].includes(config.name) }),
      confirm: Property.Checkbox({ displayName: config.confirmLabel ?? 'Confirm Financial Change', required: false, defaultValue: false }),
    },
    async run(context) {
      const props = context.propsValue as JsonObject
      if (config.confirmLabel && props.confirm !== true) throw new Error(`${config.displayName} requires confirmation.`)
      return holdedRequest(context.auth, config.path(props), { method: config.method, body: Object.keys(jsonObject(props.body, 'Official JSON Body')).length ? jsonObject(props.body, 'Official JSON Body') : undefined })
    },
  })
}

const createContactAction = bodyAction({
  name: 'create_contact',
  displayName: 'Create Contact',
  description: 'Create a Holded contact/customer/supplier using the official contact payload.',
  method: 'POST',
  path: () => '/contacts',
})

const updateContactAction = bodyAction({
  name: 'update_contact',
  displayName: 'Update Contact',
  description: 'Update a Holded contact by exact contact ID.',
  method: 'PUT',
  path: props => `/contacts/${encodeSegment(props.id, 'Contact ID')}`,
})

const createSalesInvoiceAction = bodyAction({
  name: 'create_sales_invoice',
  displayName: 'Create Sales Invoice',
  description: 'Create a Holded sales invoice document with explicit customer, items, tax, date, and currency fields in the official payload.',
  method: 'POST',
  path: () => '/documents/invoice',
  confirmLabel: 'Confirm Create Invoice',
})

const updateSalesInvoiceAction = bodyAction({
  name: 'update_sales_invoice',
  displayName: 'Update Sales Invoice',
  description: 'Update a Holded sales invoice by exact document ID.',
  method: 'PUT',
  path: props => `/documents/invoice/${encodeSegment(props.id, 'Invoice ID')}`,
  confirmLabel: 'Confirm Update Invoice',
})

const deleteSalesInvoiceAction = bodyAction({
  name: 'delete_sales_invoice',
  displayName: 'Delete Sales Invoice',
  description: 'Delete a Holded sales invoice by exact document ID.',
  method: 'DELETE',
  path: props => `/documents/invoice/${encodeSegment(props.id, 'Invoice ID')}`,
  confirmLabel: 'Confirm Delete Invoice',
})

const sendSalesInvoiceAction = bodyAction({
  name: 'send_sales_invoice',
  displayName: 'Send Sales Invoice',
  description: 'Send a Holded sales invoice by exact document ID using Holded email delivery.',
  method: 'POST',
  path: props => `/documents/invoice/${encodeSegment(props.id, 'Invoice ID')}/send`,
  confirmLabel: 'Confirm Send Invoice',
})

export const holded = createPiece({
  displayName: 'Holded',
  description: 'Spanish SMB accounting and invoicing: contacts, products, sales invoices, purchases, payments, and document lifecycle actions.',
  logoUrl: 'https://weavz.io/integrations/holded.svg',
  authors: [],
  categories: [PieceCategory.ACCOUNTING, PieceCategory.COMMERCE],
  auth: PieceAuth.CustomAuth({
    displayName: 'Holded API Key',
    description: 'Holded API token sent in the official key header.',
    required: true,
    props: {
      apiKey: PieceAuth.SecretText({ displayName: 'API Key', required: true }),
    },
  }),
  actions: [
    listAction('list_contacts', 'List Contacts', 'List Holded contacts with bounded pagination.', '/contacts'),
    getAction('get_contact', 'Get Contact', 'Get one Holded contact by ID.', id => `/contacts/${id}`, 'Contact ID'),
    createContactAction,
    updateContactAction,
    listAction('list_products', 'List Products', 'List Holded products.', '/products'),
    listAction('list_sales_invoices', 'List Sales Invoices', 'List Holded sales invoice documents.', '/documents/invoice', {
      contactId: Property.ShortText({ displayName: 'Contact ID', required: false }),
      updatedSince: Property.ShortText({ displayName: 'Updated Since', description: 'Optional provider-supported updated-since filter.', required: false }),
    }),
    getAction('get_sales_invoice', 'Get Sales Invoice', 'Get one Holded sales invoice by ID.', id => `/documents/invoice/${id}`, 'Invoice ID'),
    createSalesInvoiceAction,
    updateSalesInvoiceAction,
    sendSalesInvoiceAction,
    deleteSalesInvoiceAction,
    listAction('list_purchase_documents', 'List Purchase Documents', 'List Holded purchase documents.', '/documents/purchase'),
    listAction('list_payments', 'List Payments', 'List Holded payments.', '/payments'),
  ],
  triggers: [],
})
