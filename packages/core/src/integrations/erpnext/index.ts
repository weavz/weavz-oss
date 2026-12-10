import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'
import { normalizePublicHttpsServiceUrl } from '../url-safety'

type JsonObject = Record<string, unknown>

type ErpNextAuth = {
  siteUrl?: string
  apiKey?: string
  apiToken?: string
}

const MAX_LIMIT = 500

// Official Frappe REST API docs checked 2026-06-22:
// https://docs.frappe.io/framework/user/en/api/rest
// https://docs.frappe.io/framework/user/en/guides/integration/rest_api/token_based_authentication

const erpNextAuth = PieceAuth.CustomAuth({
  displayName: 'ERPNext API Token',
  required: true,
  props: {
    siteUrl: Property.ShortText({
      displayName: 'ERPNext Site URL',
      description: 'Public HTTPS URL for your ERPNext or Frappe site.',
      required: true,
    }),
    apiKey: Property.ShortText({
      displayName: 'API Key',
      required: true,
    }),
    apiToken: PieceAuth.SecretText({
      displayName: 'API Secret',
      description: 'ERPNext/Frappe API Secret paired with the API Key.',
      required: true,
    }),
  },
})

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function cleanObject(values: JsonObject): JsonObject {
  const result: JsonObject = {}
  for (const [key, value] of Object.entries(values)) {
    if (!hasValue(value)) continue
    if (Array.isArray(value) && value.length === 0) continue
    result[key] = value
  }
  return result
}

function parseJsonObject(value: unknown, label: string, fallback: JsonObject = {}): JsonObject {
  if (!hasValue(value)) return fallback
  if (typeof value === 'string') {
    const parsed = JSON.parse(value) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error(`${label} must be a JSON object.`)
    return parsed as JsonObject
  }
  if (typeof value === 'object' && !Array.isArray(value)) return value as JsonObject
  throw new Error(`${label} must be a JSON object.`)
}

function parseJsonArray(value: unknown, label: string): unknown[] | undefined {
  if (!hasValue(value)) return undefined
  if (Array.isArray(value)) return value
  if (typeof value === 'string') {
    const parsed = JSON.parse(value) as unknown
    if (Array.isArray(parsed)) return parsed
  }
  throw new Error(`${label} must be a JSON array.`)
}

function encodeSegment(value: unknown, label: string): string {
  const segment = String(value ?? '').trim()
  if (!segment || segment === '.' || segment === '..' || /[\/\\?#\0]/.test(segment)) {
    throw new Error(`ERPNext ${label} must be a single path segment.`)
  }
  return encodeURIComponent(segment)
}

function getAuth(auth: unknown): { siteUrl: string; apiKey: string; apiToken: string } {
  const props = customAuthProps<ErpNextAuth>(auth, 'ERPNext authentication')
  const siteUrl = normalizePublicHttpsServiceUrl(props.siteUrl, 'ERPNext site URL')
  const apiKey = props.apiKey?.trim()
  const apiToken = props.apiToken?.trim()
  if (!apiKey || !apiToken) throw new Error('ERPNext API Key and API Secret are required.')
  return { siteUrl, apiKey, apiToken }
}

function appendQuery(url: URL, query?: JsonObject): void {
  for (const [key, value] of Object.entries(query ?? {})) {
    if (!hasValue(value)) continue
    url.searchParams.set(key, typeof value === 'string' ? value : JSON.stringify(value))
  }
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

function errorMessage(payload: unknown, fallback: string): string {
  if (!payload || typeof payload !== 'object') return String(payload || fallback)
  const record = payload as JsonObject
  const message = record.message ?? record.exception ?? record.exc
  if (typeof message === 'string' && message) return message
  return fallback
}

async function erpNextRequest(
  auth: unknown,
  path: string,
  options: { method?: string; query?: JsonObject; body?: unknown } = {},
): Promise<unknown> {
  const authValue = getAuth(auth)
  const method = options.method ?? 'GET'
  const url = new URL(`${authValue.siteUrl}${path}`)
  appendQuery(url, options.query)
  const response = await fetch(url.toString(), {
    method,
    headers: {
      Accept: 'application/json',
      Authorization: `token ${authValue.apiKey}:${authValue.apiToken}`,
      ...(options.body !== undefined && method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(options.body !== undefined && method !== 'GET' ? { body: JSON.stringify(options.body) } : {}),
  })
  const parsed = await parseResponse(response)
  if (!response.ok) throw new Error(`ERPNext API error (${response.status}): ${errorMessage(parsed, response.statusText)}`)
  return parsed
}

function boundedLimit(value: unknown): number {
  const number = Number(value)
  if (!Number.isFinite(number)) return 100
  return Math.max(1, Math.min(MAX_LIMIT, Math.trunc(number)))
}

function confirmErpChange(value: unknown, action: string): void {
  if (value !== true) throw new Error(`${action} requires ERP data-change confirmation.`)
}

function docTypeDropdown() {
  return Property.StaticDropdown({
    displayName: 'DocType',
    required: true,
    options: {
      options: [
        { label: 'Customer', value: 'Customer' },
        { label: 'Supplier', value: 'Supplier' },
        { label: 'Item', value: 'Item' },
        { label: 'Warehouse', value: 'Warehouse' },
        { label: 'Sales Order', value: 'Sales Order' },
        { label: 'Purchase Order', value: 'Purchase Order' },
        { label: 'Sales Invoice', value: 'Sales Invoice' },
        { label: 'Purchase Invoice', value: 'Purchase Invoice' },
        { label: 'Stock Entry', value: 'Stock Entry' },
        { label: 'Work Order', value: 'Work Order' },
        { label: 'Delivery Note', value: 'Delivery Note' },
        { label: 'Material Request', value: 'Material Request' },
      ],
    },
  })
}

const listDocumentsAction = createAction({
  name: 'list_documents',
  displayName: 'List Documents',
  description: 'List ERPNext/Frappe DocType records with bounded pagination and optional filters.',
  requireAuth: true,
  props: {
    doctype: docTypeDropdown(),
    fields: Property.Json({ displayName: 'Fields', description: 'Optional JSON array of field names.', required: false }),
    filters: Property.Json({ displayName: 'Filters', description: 'Optional Frappe filters JSON array.', required: false }),
    limit: Property.Number({ displayName: 'Limit', description: 'Maximum 500.', required: false, defaultValue: 100 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
    orderBy: Property.ShortText({ displayName: 'Order By', description: 'Example: modified desc', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return erpNextRequest(context.auth, `/api/resource/${encodeSegment(props.doctype, 'DocType')}`, {
      query: cleanObject({
        fields: parseJsonArray(props.fields, 'Fields'),
        filters: parseJsonArray(props.filters, 'Filters'),
        limit_page_length: boundedLimit(props.limit),
        limit_start: Math.max(0, Math.trunc(Number(props.offset ?? 0))),
        order_by: props.orderBy,
      }),
    })
  },
})

const getDocumentAction = createAction({
  name: 'get_document',
  displayName: 'Get Document',
  description: 'Get one ERPNext/Frappe document by DocType and name.',
  requireAuth: true,
  props: {
    doctype: docTypeDropdown(),
    name: Property.ShortText({ displayName: 'Document Name', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return erpNextRequest(context.auth, `/api/resource/${encodeSegment(props.doctype, 'DocType')}/${encodeSegment(props.name, 'document name')}`)
  },
})

const createDocumentAction = createAction({
  name: 'create_document',
  displayName: 'Create Document',
  description: 'Create an ERPNext/Frappe document for a supported DocType.',
  requireAuth: true,
  props: {
    doctype: docTypeDropdown(),
    data: Property.Json({ displayName: 'Document Data', description: 'JSON object for the new document.', required: true }),
    confirmCreate: Property.Checkbox({ displayName: 'Confirm Create', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    confirmErpChange(props.confirmCreate, 'Create document')
    return erpNextRequest(context.auth, `/api/resource/${encodeSegment(props.doctype, 'DocType')}`, {
      method: 'POST',
      body: parseJsonObject(props.data, 'Document Data'),
    })
  },
})

const updateDocumentAction = createAction({
  name: 'update_document',
  displayName: 'Update Document',
  description: 'Update fields on an ERPNext/Frappe document.',
  requireAuth: true,
  props: {
    doctype: docTypeDropdown(),
    name: Property.ShortText({ displayName: 'Document Name', required: true }),
    data: Property.Json({ displayName: 'Document Data', description: 'JSON object of fields to update.', required: true }),
    confirmUpdate: Property.Checkbox({ displayName: 'Confirm Update', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    confirmErpChange(props.confirmUpdate, 'Update document')
    return erpNextRequest(context.auth, `/api/resource/${encodeSegment(props.doctype, 'DocType')}/${encodeSegment(props.name, 'document name')}`, {
      method: 'PUT',
      body: parseJsonObject(props.data, 'Document Data'),
    })
  },
})

const deleteDocumentAction = createAction({
  name: 'delete_document',
  displayName: 'Delete Document',
  description: 'Delete an ERPNext/Frappe document by DocType and name.',
  requireAuth: true,
  props: {
    doctype: docTypeDropdown(),
    name: Property.ShortText({ displayName: 'Document Name', required: true }),
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    confirmErpChange(props.confirmDelete, 'Delete document')
    return erpNextRequest(context.auth, `/api/resource/${encodeSegment(props.doctype, 'DocType')}/${encodeSegment(props.name, 'document name')}`, {
      method: 'DELETE',
    })
  },
})

const submitDocumentAction = createAction({
  name: 'submit_document',
  displayName: 'Submit Document',
  description: 'Submit a draft ERPNext document using frappe.client.submit.',
  requireAuth: true,
  props: {
    document: Property.Json({ displayName: 'Document', description: 'Full ERPNext document JSON including doctype and name.', required: true }),
    confirmSubmit: Property.Checkbox({ displayName: 'Confirm Submit', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    confirmErpChange(props.confirmSubmit, 'Submit document')
    return erpNextRequest(context.auth, '/api/method/frappe.client.submit', {
      method: 'POST',
      body: { doc: parseJsonObject(props.document, 'Document') },
    })
  },
})

const cancelDocumentAction = createAction({
  name: 'cancel_document',
  displayName: 'Cancel Document',
  description: 'Cancel a submitted ERPNext document using frappe.client.cancel.',
  requireAuth: true,
  props: {
    doctype: docTypeDropdown(),
    name: Property.ShortText({ displayName: 'Document Name', required: true }),
    confirmCancel: Property.Checkbox({ displayName: 'Confirm Cancel', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    confirmErpChange(props.confirmCancel, 'Cancel document')
    return erpNextRequest(context.auth, '/api/method/frappe.client.cancel', {
      method: 'POST',
      body: { doctype: props.doctype, name: props.name },
    })
  },
})

const documentUpdatedTrigger = createTrigger({
  name: 'document_updated',
  displayName: 'Document Updated',
  description: 'Poll an ERPNext/Frappe DocType and emit records modified after the initial baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    doctype: docTypeDropdown(),
    limit: Property.Number({ displayName: 'Poll Limit', description: 'Maximum 500.', required: false, defaultValue: 100 }),
  },
  sampleData: { name: 'SO-0001', modified: '2026-06-22 10:00:00.000000' },
  async onEnable(context) {
    await context.store.put('lastModified', new Date().toISOString().replace('T', ' ').replace('Z', ''))
  },
  async onDisable() {},
  async run(context) {
    const props = context.propsValue as JsonObject
    const lastModified = (await context.store.get('lastModified') as string) || '1970-01-01 00:00:00'
    const result = await erpNextRequest(context.auth, `/api/resource/${encodeSegment(props.doctype, 'DocType')}`, {
      query: {
        fields: ['name', 'modified'],
        filters: [['modified', '>', lastModified]],
        order_by: 'modified asc',
        limit_page_length: boundedLimit(props.limit),
      },
    }) as JsonObject
    const rows = Array.isArray(result.data) ? result.data as JsonObject[] : []
    const newest = rows.reduce<string | null>((latest, row) => {
      const modified = typeof row.modified === 'string' ? row.modified : null
      return modified && (!latest || modified > latest) ? modified : latest
    }, null)
    if (newest) await context.store.put('lastModified', newest)
    return rows
  },
})

const webhookReceivedTrigger = createTrigger({
  name: 'webhook_received',
  displayName: 'Webhook Received',
  description: 'Receive a Frappe/ERPNext webhook configured in Desk to POST to the generated webhook URL.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {},
  sampleData: { doctype: 'Sales Order', docname: 'SO-0001', event: 'on_update' },
  async onEnable() {},
  async onDisable() {},
  async run(context) {
    return [context.payload.body]
  },
})

export const erpnext = createPiece({
  displayName: 'ERPNext',
  description: 'Automate ERPNext and Frappe ERP records, documents, inventory, and order workflows.',
  logoUrl: 'https://weavz.io/integrations/erpnext.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE, PieceCategory.PRODUCTIVITY],
  auth: erpNextAuth,
  actions: [
    listDocumentsAction,
    getDocumentAction,
    createDocumentAction,
    updateDocumentAction,
    deleteDocumentAction,
    submitDocumentAction,
    cancelDocumentAction,
  ],
  triggers: [documentUpdatedTrigger, webhookReceivedTrigger],
})
