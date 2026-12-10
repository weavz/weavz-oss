import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
type JsonObject = Record<string, unknown>
type PrecoroAuth = { apiKey?: string; region?: 'global' | 'us' }

const BASE_URLS: Record<NonNullable<PrecoroAuth['region']>, string> = {
  global: 'https://api.precoro.com',
  us: 'https://api.precoro.us',
}

const RESOURCE_OPTIONS = [
  { label: 'Purchase Orders', value: 'purchaseorders' },
  { label: 'Invoices', value: 'invoices' },
  { label: 'Receipts', value: 'receipts' },
  { label: 'Payments', value: 'payments' },
  { label: 'Suppliers', value: 'suppliers' },
  { label: 'Products', value: 'products' },
  { label: 'Contracts', value: 'contracts' },
  { label: 'Categories', value: 'categories' },
  { label: 'Units', value: 'units' },
  { label: 'Locations', value: 'locations' },
  { label: 'Legal Entities', value: 'legalentities' },
  { label: 'Users', value: 'users' },
  { label: 'Document Custom Fields', value: 'documentcustomfields' },
  { label: 'Product Custom Fields', value: 'productcustomfields' },
]

function clean(values: JsonObject = {}): JsonObject {
  return Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined && value !== null && value !== ''))
}

function parseObject(value: unknown, label: string): JsonObject {
  if (value === undefined || value === null || value === '') return {}
  if (typeof value === 'string') {
    const parsed = JSON.parse(value) as unknown
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as JsonObject
  }
  if (typeof value === 'object' && !Array.isArray(value)) return value as JsonObject
  throw new Error(`${label} must be a JSON object.`)
}

function queryString(query?: JsonObject) {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(clean(query))) params.set(key, String(value))
  const serialized = params.toString()
  return serialized ? `?${serialized}` : ''
}

function authProps(auth: unknown) {
  const props = customAuthProps<PrecoroAuth>(auth, 'Precoro authentication')
  const apiKey = props.apiKey?.trim()
  if (!apiKey) throw new Error('Precoro API key is required.')
  const region: keyof typeof BASE_URLS = props.region === 'us' ? 'us' : 'global'
  return { apiKey, baseUrl: BASE_URLS[region] }
}

async function readResponse(response: Response) {
  const text = await response.text()
  if (!text) return { success: response.ok, status: response.status }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

async function precoroRequest(auth: unknown, path: string, method: HttpMethod = 'GET', body?: JsonObject, query?: JsonObject) {
  const { apiKey, baseUrl } = authProps(auth)
  const response = await fetch(`${baseUrl}${path}${queryString(query)}`, {
    method,
    headers: {
      'X-AUTH-KEY': apiKey,
      Accept: 'application/json',
      ...(body !== undefined && method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body !== undefined && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await readResponse(response)
  if (!response.ok) throw new Error(`Precoro API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

function itemsFrom(data: unknown): unknown[] {
  if (Array.isArray(data)) return data
  if (data && typeof data === 'object') {
    const record = data as JsonObject
    for (const key of ['data', 'items', 'results', 'documents', 'suppliers', 'products']) {
      if (Array.isArray(record[key])) return record[key] as unknown[]
    }
  }
  return []
}

function confirm(value: unknown, label: string) {
  if (value !== true) throw new Error(`${label} requires confirmation.`)
}

const listRecordsAction = createAction({
  name: 'list_records',
  displayName: 'List Records',
  description: 'List Precoro purchase orders, invoices, receipts, payments, suppliers, products, contracts, locations, users, or custom fields.',
  requireAuth: true,
  props: {
    resource: Property.StaticDropdown({ displayName: 'Resource', required: true, options: { options: RESOURCE_OPTIONS } }),
    query: Property.Json({ displayName: 'Query Parameters', description: 'Precoro filters such as createDate, modifiedSince, waitingForapprove, status, or pagination fields.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return precoroRequest(context.auth, `/${props.resource}`, 'GET', undefined, parseObject(props.query, 'Query Parameters'))
  },
})

const getRecordAction = createAction({
  name: 'get_record',
  displayName: 'Get Record',
  description: 'Get one Precoro record. Precoro supports comma-separated document IDNs for full document detail endpoints.',
  requireAuth: true,
  props: {
    resource: Property.StaticDropdown({ displayName: 'Resource', required: true, options: { options: RESOURCE_OPTIONS } }),
    recordId: Property.ShortText({ displayName: 'Record ID or IDNs', required: true }),
    query: Property.Json({ displayName: 'Query Parameters', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return precoroRequest(context.auth, `/${props.resource}/${encodeURIComponent(String(props.recordId))}`, 'GET', undefined, parseObject(props.query, 'Query Parameters'))
  },
})

const writeRecordAction = (name: string, displayName: string, method: 'POST' | 'PUT' | 'PATCH') => createAction({
  name,
  displayName,
  description: `${displayName} in Precoro for API-supported resources such as suppliers, products, documents, payments, or custom fields.`,
  requireAuth: true,
  props: {
    resource: Property.StaticDropdown({ displayName: 'Resource', required: true, options: { options: RESOURCE_OPTIONS } }),
    recordId: Property.ShortText({ displayName: 'Record ID', description: 'Required for update/patch actions.', required: method !== 'POST' }),
    body: Property.Json({ displayName: 'Request Body', required: true }),
    confirmMutation: Property.Checkbox({ displayName: 'Confirm Mutation', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    confirm(props.confirmMutation, displayName)
    const path = props.recordId ? `/${props.resource}/${encodeURIComponent(String(props.recordId))}` : `/${props.resource}`
    return precoroRequest(context.auth, path, method, parseObject(props.body, 'Request Body'))
  },
})

const deleteRecordAction = createAction({
  name: 'delete_record',
  displayName: 'Delete Record',
  description: 'Delete a Precoro record when the selected API resource supports deletion.',
  requireAuth: true,
  props: {
    resource: Property.StaticDropdown({ displayName: 'Resource', required: true, options: { options: RESOURCE_OPTIONS } }),
    recordId: Property.ShortText({ displayName: 'Record ID', required: true }),
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    confirm(props.confirmDelete, 'Delete Record')
    return precoroRequest(context.auth, `/${props.resource}/${encodeURIComponent(String(props.recordId))}`, 'DELETE')
  },
})

const documentApprovalAction = createAction({
  name: 'submit_document_approval_action',
  displayName: 'Submit Document Approval Action',
  description: 'Submit a Precoro approval or rejection POST for a document waiting for approval.',
  requireAuth: true,
  props: {
    documentResource: Property.StaticDropdown({
      displayName: 'Document Resource',
      required: true,
      options: { options: [
        { label: 'Purchase Orders', value: 'purchaseorders' },
        { label: 'Invoices', value: 'invoices' },
        { label: 'Receipts', value: 'receipts' },
      ] },
    }),
    documentId: Property.ShortText({ displayName: 'Document ID', required: true }),
    action: Property.StaticDropdown({ displayName: 'Action', required: true, options: { options: [
      { label: 'Approve', value: 'approve' },
      { label: 'Reject', value: 'reject' },
    ] } }),
    body: Property.Json({ displayName: 'Request Body', description: 'Optional approval/rejection body from the Precoro API docs.', required: false }),
    confirmAction: Property.Checkbox({ displayName: 'Confirm Approval Action', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    confirm(props.confirmAction, 'Document approval action')
    return precoroRequest(
      context.auth,
      `/${props.documentResource}/${encodeURIComponent(String(props.documentId))}/${props.action}`,
      'POST',
      parseObject(props.body, 'Request Body'),
    )
  },
})

const newOrUpdatedRecordTrigger = createTrigger({
  name: 'new_or_updated_record',
  displayName: 'New or Updated Record',
  description: 'Poll Precoro records using query filters and emit records whose created/modified timestamp advanced since the prior run.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    resource: Property.StaticDropdown({ displayName: 'Resource', required: true, options: { options: RESOURCE_OPTIONS } }),
    query: Property.Json({ displayName: 'Base Query Parameters', description: 'Optional Precoro filters. Use modified-since filters when available for the resource.', required: false }),
  },
  sampleData: { id: '123', modifiedDate: '2026-06-22T00:00:00Z' },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable() {},
  async run(context) {
    const props = context.propsValue as JsonObject
    const lastPoll = ((await context.store.get('lastPoll')) as string | undefined) ?? new Date(0).toISOString()
    const now = new Date().toISOString()
    const data = await precoroRequest(context.auth, `/${props.resource}`, 'GET', undefined, parseObject(props.query, 'Base Query Parameters'))
    await context.store.put('lastPoll', now)
    return itemsFrom(data).filter((item) => {
      if (!item || typeof item !== 'object') return false
      const record = item as JsonObject
      const stamp = String(record.modifiedDate ?? record.modified_at ?? record.updatedAt ?? record.updated_at ?? record.createDate ?? record.created_at ?? '')
      return stamp ? new Date(stamp) > new Date(lastPoll) : false
    })
  },
})

const webhookEventTrigger = createTrigger({
  name: 'webhook_event',
  displayName: 'Webhook Event',
  description: 'Receive Precoro webhooks configured in Precoro for supported add/update events.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {},
  sampleData: { event: 'purchaseorder.updated', id: '123' },
  async onEnable() {},
  async onDisable() {},
  async run(context) {
    return [context.payload.body]
  },
})

export const precoro = createPiece({
  displayName: 'Precoro',
  description: 'Procurement API for purchase orders, invoices, receipts, payments, suppliers, products, custom fields, and webhooks.',
  auth: PieceAuth.CustomAuth({
    displayName: 'Precoro API Key',
    description: 'Precoro X-AUTH-KEY API key for the selected Precoro region.',
    required: true,
    props: {
      apiKey: PieceAuth.SecretText({ displayName: 'API Key', required: true }),
      region: Property.StaticDropdown({ displayName: 'Region', required: true, defaultValue: 'global', options: { options: [
        { label: 'Global', value: 'global' },
        { label: 'United States', value: 'us' },
      ] } }),
    },
  }),
  minimumSupportedRelease: '0.0.1',
  logoUrl: 'https://weavz.io/integrations/precoro.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  actions: [
    listRecordsAction,
    getRecordAction,
    writeRecordAction('create_record', 'Create Record', 'POST'),
    writeRecordAction('update_record', 'Update Record', 'PUT'),
    writeRecordAction('patch_record', 'Patch Record', 'PATCH'),
    deleteRecordAction,
    documentApprovalAction,
  ],
  triggers: [newOrUpdatedRecordTrigger, webhookEventTrigger],
})
