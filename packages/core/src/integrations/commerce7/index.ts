import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
type JsonObject = Record<string, unknown>
type Commerce7Auth = {
  tenant: string
  username: string
  password: string
}

const BASE_URL = 'https://api.commerce7.com/v1'
const TENANT_PATTERN = /^[a-z0-9][a-z0-9-]{1,62}[a-z0-9]$/

const RESOURCE_OPTIONS = [
  { label: 'Customers', value: 'customer' },
  { label: 'Customer Addresses', value: 'customer-address' },
  { label: 'Club Memberships', value: 'club-membership' },
  { label: 'Orders', value: 'order' },
  { label: 'Fulfillments', value: 'fulfillment' },
  { label: 'Products', value: 'product' },
  { label: 'Inventory', value: 'inventory' },
  { label: 'Reservations', value: 'reservation' },
  { label: 'Coupons', value: 'coupon' },
  { label: 'Gift Cards', value: 'gift-card' },
  { label: 'Vendors', value: 'vendor' },
  { label: 'Tags', value: 'tag' },
  { label: 'Notes', value: 'note' },
]

function authProps(auth: unknown) {
  const props = customAuthProps<Commerce7Auth>(auth, 'Commerce7 authentication')
  if (!TENANT_PATTERN.test(props.tenant)) throw new Error('Commerce7 Tenant must be a strict tenant slug such as example-winery.')
  return props
}

function queryString(query?: JsonObject) {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== undefined && value !== null && value !== '') params.set(key, String(value))
  }
  const serialized = params.toString()
  return serialized ? `?${serialized}` : ''
}

function resourcePath(resource: string, id?: string) {
  return id ? `/${resource}/${encodeURIComponent(id)}` : `/${resource}`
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

async function commerce7Request(auth: unknown, path: string, method: HttpMethod = 'GET', body?: JsonObject, query?: JsonObject) {
  const props = authProps(auth)
  const response = await fetch(`${BASE_URL}${path}${queryString(query)}`, {
    method,
    headers: {
      Authorization: `Basic ${btoa(`${props.username}:${props.password}`)}`,
      Tenant: props.tenant,
      Accept: 'application/json',
      ...(body !== undefined && method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body !== undefined && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await readResponse(response)
  if (!response.ok) throw new Error(`Commerce7 API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

const listRecordsAction = createAction({
  name: 'list_records',
  displayName: 'List Records',
  description: 'List Commerce7 records for winery commerce operations.',
  requireAuth: true,
  props: {
    resource: Property.StaticDropdown({ displayName: 'Resource', required: true, options: { options: RESOURCE_OPTIONS } }),
    query: Property.Json({ displayName: 'Query Parameters', required: false }),
  },
  async run(context) {
    const { resource, query } = context.propsValue as unknown as { resource: string; query?: JsonObject }
    return commerce7Request(context.auth, resourcePath(resource), 'GET', undefined, query)
  },
})

const getRecordAction = createAction({
  name: 'get_record',
  displayName: 'Get Record',
  description: 'Get a Commerce7 record by ID.',
  requireAuth: true,
  props: {
    resource: Property.StaticDropdown({ displayName: 'Resource', required: true, options: { options: RESOURCE_OPTIONS } }),
    recordId: Property.ShortText({ displayName: 'Record ID', required: true }),
  },
  async run(context) {
    const { resource, recordId } = context.propsValue as unknown as { resource: string; recordId: string }
    return commerce7Request(context.auth, resourcePath(resource, recordId))
  },
})

const writeRecordAction = (name: string, displayName: string, method: 'POST' | 'PUT' | 'PATCH') => createAction({
  name,
  displayName,
  description: `${displayName} in Commerce7.`,
  requireAuth: true,
  props: {
    resource: Property.StaticDropdown({ displayName: 'Resource', required: true, options: { options: RESOURCE_OPTIONS } }),
    recordId: Property.ShortText({ displayName: 'Record ID', description: 'Required for update actions.', required: method !== 'POST' }),
    body: Property.Json({ displayName: 'Request Body', required: true }),
  },
  async run(context) {
    const { resource, recordId, body } = context.propsValue as unknown as { resource: string; recordId?: string; body: JsonObject }
    return commerce7Request(context.auth, resourcePath(resource, recordId), method, body)
  },
})

const deleteRecordAction = createAction({
  name: 'delete_record',
  displayName: 'Delete Record',
  description: 'Delete a Commerce7 record by ID where the API permits deletion.',
  requireAuth: true,
  props: {
    resource: Property.StaticDropdown({ displayName: 'Resource', required: true, options: { options: RESOURCE_OPTIONS } }),
    recordId: Property.ShortText({ displayName: 'Record ID', required: true }),
  },
  async run(context) {
    const { resource, recordId } = context.propsValue as unknown as { resource: string; recordId: string }
    return commerce7Request(context.auth, resourcePath(resource, recordId), 'DELETE')
  },
})

const webhookEventTrigger = createTrigger({
  name: 'webhook_event',
  displayName: 'Webhook Event',
  description: 'Receive Commerce7 webhook payloads configured under Developer > Web Hooks.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {},
  sampleData: { object: 'order', action: 'created', id: 'order-id' },
  async onEnable() {},
  async onDisable() {},
  async run(context) {
    return [context.payload.body]
  },
})

export const commerce7 = createPiece({
  displayName: 'Commerce7',
  description: 'Winery commerce operations for customers, clubs, products, inventory, orders, reservations, fulfillments, and webhooks.',
  auth: PieceAuth.CustomAuth({
    displayName: 'Commerce7 API Credentials',
    description: 'Commerce7 API tenant plus app username and app password.',
    required: true,
    props: {
      tenant: Property.ShortText({ displayName: 'Tenant', description: 'Commerce7 tenant slug, for example example-winery.', required: true }),
      username: PieceAuth.SecretText({ displayName: 'App Username', required: true }),
      password: PieceAuth.SecretText({ displayName: 'App Password', required: true }),
    },
  }),
  minimumSupportedRelease: '0.0.1',
  logoUrl: 'https://weavz.io/integrations/commerce7.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  actions: [
    listRecordsAction,
    getRecordAction,
    writeRecordAction('create_record', 'Create Record', 'POST'),
    writeRecordAction('update_record', 'Update Record', 'PUT'),
    writeRecordAction('patch_record', 'Patch Record', 'PATCH'),
    deleteRecordAction,
  ],
  triggers: [webhookEventTrigger],
})
