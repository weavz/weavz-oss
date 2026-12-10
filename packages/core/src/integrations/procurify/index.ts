import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'
import { normalizePublicHttpsServiceUrl } from '../url-safety'

type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
type JsonObject = Record<string, unknown>
type ProcurifyAuth = { apiBaseUrl?: string; accessToken?: string }

const RESOURCE_OPTIONS = [
  { label: 'Vendors', value: 'vendors' },
  { label: 'Catalog Items', value: 'catalog/items' },
  { label: 'Catalog Bundles', value: 'catalog/bundles' },
  { label: 'Purchase Orders', value: 'purchase-orders' },
  { label: 'Order Items', value: 'order-items' },
  { label: 'Requisitions', value: 'requisitions' },
  { label: 'Bills', value: 'ap/bills' },
  { label: 'Payments', value: 'ap/payments' },
  { label: 'Vendor Payment Methods', value: 'ap/vendor-payment-methods' },
  { label: 'Company Payment Methods', value: 'ap/company-payment-methods' },
  { label: 'Receipt Items', value: 'receipt/items' },
  { label: 'Users', value: 'users' },
  { label: 'Locations', value: 'locations' },
  { label: 'Departments', value: 'departments' },
  { label: 'Account Codes', value: 'account-codes' },
  { label: 'Accounts', value: 'accounts' },
  { label: 'Currencies', value: 'currencies' },
]

const PURCHASE_ORDER_ACTIONS = [
  { label: 'Revise Purchase Order', value: 'revise', method: 'PUT' },
  { label: 'Update Purchase Order', value: 'update', method: 'PUT' },
  { label: 'Close Purchase Order', value: 'close', method: 'POST' },
  { label: 'Reopen Purchase Order', value: 'reopen', method: 'POST' },
]

function clean(values: JsonObject = {}) {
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
  const props = customAuthProps<ProcurifyAuth>(auth, 'Procurify authentication')
  const apiBaseUrl = props.apiBaseUrl ? normalizePublicHttpsServiceUrl(props.apiBaseUrl, 'Procurify API base URL') : undefined
  const accessToken = props.accessToken?.trim()
  if (!apiBaseUrl) throw new Error('A valid Procurify HTTPS API base URL is required.')
  if (!accessToken) throw new Error('Procurify access token is required.')
  return { apiBaseUrl, accessToken }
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

async function procurifyRequest(auth: unknown, path: string, method: HttpMethod = 'GET', body?: JsonObject, query?: JsonObject) {
  const { apiBaseUrl, accessToken } = authProps(auth)
  const response = await fetch(`${apiBaseUrl}/${path.replace(/^\/+/, '')}${queryString(query)}`, {
    method,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: 'application/json',
      ...(body !== undefined && method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body !== undefined && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await readResponse(response)
  if (!response.ok) throw new Error(`Procurify API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

function confirm(value: unknown, label: string) {
  if (value !== true) throw new Error(`${label} requires confirmation.`)
}

function itemsFrom(data: unknown): unknown[] {
  if (Array.isArray(data)) return data
  if (data && typeof data === 'object') {
    const record = data as JsonObject
    for (const key of ['data', 'results', 'items', 'vendors', 'orders', 'purchase_orders']) {
      if (Array.isArray(record[key])) return record[key] as unknown[]
    }
  }
  return []
}

const listRecordsAction = createAction({
  name: 'list_records',
  displayName: 'List Records',
  description: 'List documented Procurify resources such as vendors, catalog items, requisitions, purchase orders, bills, payments, receipts, users, locations, departments, and account codes.',
  requireAuth: true,
  props: {
    resource: Property.StaticDropdown({ displayName: 'Resource', required: true, options: { options: RESOURCE_OPTIONS } }),
    query: Property.Json({ displayName: 'Query Parameters', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return procurifyRequest(context.auth, String(props.resource), 'GET', undefined, parseObject(props.query, 'Query Parameters'))
  },
})

const getRecordAction = createAction({
  name: 'get_record',
  displayName: 'Get Record',
  description: 'Get one documented Procurify resource by ID.',
  requireAuth: true,
  props: {
    resource: Property.StaticDropdown({ displayName: 'Resource', required: true, options: { options: RESOURCE_OPTIONS } }),
    recordId: Property.ShortText({ displayName: 'Record ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return procurifyRequest(context.auth, `${props.resource}/${encodeURIComponent(String(props.recordId))}`)
  },
})

const writeRecordAction = (name: string, displayName: string, method: 'POST' | 'PUT' | 'PATCH') => createAction({
  name,
  displayName,
  description: `${displayName} for documented Procurify resources such as vendors, users, locations, departments, account codes, catalog items, requisitions, bills, payments, or receipt items.`,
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
    const path = props.recordId ? `${props.resource}/${encodeURIComponent(String(props.recordId))}` : String(props.resource)
    return procurifyRequest(context.auth, path, method, parseObject(props.body, 'Request Body'))
  },
})

const purchaseOrderAction = createAction({
  name: 'submit_purchase_order_action',
  displayName: 'Submit Purchase Order Action',
  description: 'Revise, update, close, or reopen a Procurify purchase order.',
  requireAuth: true,
  props: {
    purchaseOrderId: Property.ShortText({ displayName: 'Purchase Order ID', required: true }),
    action: Property.StaticDropdown({ displayName: 'Action', required: true, options: { options: PURCHASE_ORDER_ACTIONS.map(({ label, value }) => ({ label, value })) } }),
    body: Property.Json({ displayName: 'Request Body', required: false }),
    confirmAction: Property.Checkbox({ displayName: 'Confirm Purchase Order Action', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    confirm(props.confirmAction, 'Purchase order action')
    const action = PURCHASE_ORDER_ACTIONS.find((candidate) => candidate.value === props.action)
    if (!action) throw new Error('Unsupported purchase order action.')
    return procurifyRequest(
      context.auth,
      `purchase-orders/${encodeURIComponent(String(props.purchaseOrderId))}/${action.value}`,
      action.method as HttpMethod,
      parseObject(props.body, 'Request Body'),
    )
  },
})

const newOrUpdatedPurchaseOrderTrigger = createTrigger({
  name: 'new_or_updated_purchase_order',
  displayName: 'New or Updated Purchase Order',
  description: 'Poll Procurify purchase orders and emit records whose timestamp advanced since the prior poll.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    query: Property.Json({ displayName: 'Query Parameters', required: false }),
  },
  sampleData: { id: 'po-id', updated_at: '2026-06-22T00:00:00Z' },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable() {},
  async run(context) {
    const props = context.propsValue as JsonObject
    const lastPoll = ((await context.store.get('lastPoll')) as string | undefined) ?? new Date(0).toISOString()
    const now = new Date().toISOString()
    const data = await procurifyRequest(context.auth, 'purchase-orders', 'GET', undefined, parseObject(props.query, 'Query Parameters'))
    await context.store.put('lastPoll', now)
    return itemsFrom(data).filter((item) => {
      if (!item || typeof item !== 'object') return false
      const record = item as JsonObject
      const stamp = String(record.updated_at ?? record.updatedAt ?? record.modified_at ?? record.created_at ?? '')
      return stamp ? new Date(stamp) > new Date(lastPoll) : false
    })
  },
})

export const procurify = createPiece({
  displayName: 'Procurify',
  description: 'Procure-to-pay API for vendors, catalog items, requisitions, purchase orders, receipts, bills, payments, users, and accounting dimensions.',
  auth: PieceAuth.CustomAuth({
    displayName: 'Procurify Access Token',
    description: 'Procurify API base URL plus bearer access token from the documented OAuth authentication flow.',
    required: true,
    props: {
      apiBaseUrl: Property.ShortText({ displayName: 'API Base URL', description: 'Your Procurify API root, including any documented version path.', required: true }),
      accessToken: PieceAuth.SecretText({ displayName: 'Access Token', required: true }),
    },
  }),
  minimumSupportedRelease: '0.0.1',
  logoUrl: 'https://weavz.io/integrations/procurify.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  actions: [
    listRecordsAction,
    getRecordAction,
    writeRecordAction('create_record', 'Create Record', 'POST'),
    writeRecordAction('update_record', 'Update Record', 'PUT'),
    writeRecordAction('patch_record', 'Patch Record', 'PATCH'),
    purchaseOrderAction,
  ],
  triggers: [newOrUpdatedPurchaseOrderTrigger],
})
