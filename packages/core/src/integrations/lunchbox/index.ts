import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'
import { normalizePublicHttpsServiceUrl } from '../url-safety'

type JsonObject = Record<string, unknown>
type LunchboxAuth = { apiKey?: string; apiBaseUrl?: string }

const DEFAULT_BASE_URL = 'https://api.lunchbox.io'
const RESOURCES = [
  { label: 'Locations', value: 'locations' },
  { label: 'Menus', value: 'menus' },
  { label: 'Items', value: 'items' },
  { label: 'Guests', value: 'guests' },
  { label: 'Orders', value: 'orders' },
]

function auth(authValue: unknown) {
  const props = customAuthProps<LunchboxAuth>(authValue, 'Lunchbox Open API credentials')
  const apiKey = props.apiKey?.trim()
  if (!apiKey) throw new Error('Lunchbox API key is required.')
  return {
    apiKey,
    apiBaseUrl: normalizePublicHttpsServiceUrl(props.apiBaseUrl, 'Lunchbox API base URL', DEFAULT_BASE_URL),
  }
}

async function readBody(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return { success: response.ok, status: response.status }
  try { return JSON.parse(text) } catch { return text }
}

function queryString(query?: JsonObject) {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== undefined && value !== null && value !== '') params.set(key, String(value))
  }
  return params.toString() ? `?${params}` : ''
}

async function lunchboxRequest(authValue: unknown, path: string, method = 'GET', body?: unknown, query?: JsonObject) {
  const credentials = auth(authValue)
  const response = await fetch(`${credentials.apiBaseUrl}${path}${queryString(query)}`, {
    method,
    headers: {
      Authorization: `Bearer ${credentials.apiKey}`,
      Accept: 'application/json',
      ...(body !== undefined && method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body !== undefined && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await readBody(response)
  if (!response.ok) throw new Error(`Lunchbox API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  return data
}

const listResource = createAction({
  name: 'list_resource',
  displayName: 'List Resource',
  description: 'List Lunchbox Open API locations, menu data, guests, or orders.',
  requireAuth: true,
  props: {
    resource: Property.StaticDropdown({ displayName: 'Resource', required: true, options: { options: RESOURCES } }),
    query: Property.Json({ displayName: 'Query Parameters', required: false }),
  },
  async run(context) {
    const { resource, query } = context.propsValue as { resource: string; query?: JsonObject }
    return lunchboxRequest(context.auth, `/open-api/${resource}`, 'GET', undefined, query)
  },
})

const getResource = createAction({
  name: 'get_resource',
  displayName: 'Get Resource',
  description: 'Get one Lunchbox Open API resource by ID.',
  requireAuth: true,
  props: {
    resource: Property.StaticDropdown({ displayName: 'Resource', required: true, options: { options: RESOURCES } }),
    id: Property.ShortText({ displayName: 'ID', required: true }),
  },
  async run(context) {
    const { resource, id } = context.propsValue as { resource: string; id: string }
    return lunchboxRequest(context.auth, `/open-api/${resource}/${encodeURIComponent(id)}`)
  },
})

const createGuest = createAction({
  name: 'create_guest',
  displayName: 'Create Guest',
  description: 'Create a Lunchbox guest account using the Open API guest-account use case.',
  requireAuth: true,
  props: {
    guest: Property.Json({ displayName: 'Guest', required: true }),
  },
  async run(context) {
    const { guest } = context.propsValue as { guest: JsonObject }
    return lunchboxRequest(context.auth, '/open-api/guests', 'POST', guest)
  },
})

const createOrder = createAction({
  name: 'create_order',
  displayName: 'Create Order',
  description: 'Inject a Lunchbox order into the configured restaurant/POS flow.',
  requireAuth: true,
  props: {
    order: Property.Json({ displayName: 'Order', required: true }),
  },
  async run(context) {
    const { order } = context.propsValue as { order: JsonObject }
    return lunchboxRequest(context.auth, '/open-api/orders', 'POST', order)
  },
})

const cancelOrder = createAction({
  name: 'cancel_order',
  displayName: 'Cancel Order',
  description: 'Cancel a Lunchbox order when the customer account exposes order cancellation.',
  requireAuth: true,
  props: {
    orderId: Property.ShortText({ displayName: 'Order ID', required: true }),
    reason: Property.LongText({ displayName: 'Reason', required: false }),
  },
  async run(context) {
    const { orderId, reason } = context.propsValue as { orderId: string; reason?: string }
    return lunchboxRequest(context.auth, `/open-api/orders/${encodeURIComponent(orderId)}/cancel`, 'POST', reason ? { reason } : {})
  },
})

const orderWebhook = createTrigger({
  name: 'order_webhook',
  displayName: 'Order Webhook',
  description: 'Receive Lunchbox custom webhook order payloads.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {},
  sampleData: { id: 'order-id', status: 'created' },
  async onEnable(context) { await context.store.put('webhookUrl', context.webhookUrl) },
  async onDisable(context) { await context.store.delete('webhookUrl') },
  async run(context) { return [context.payload.body] },
})

export const lunchbox = createPiece({
  displayName: 'Lunchbox',
  description: 'Lunchbox Open API for locations, menu consumption, guest accounts, POS order injection, last-mile delivery webhooks, and order lifecycle updates.',
  auth: PieceAuth.CustomAuth({
    displayName: 'Lunchbox Open API Key',
    description: 'Lunchbox Open API key issued for an enterprise restaurant integration.',
    required: true,
    props: {
      apiKey: PieceAuth.SecretText({ displayName: 'API Key', required: true }),
      apiBaseUrl: Property.ShortText({ displayName: 'API Base URL', required: false, defaultValue: DEFAULT_BASE_URL }),
    },
  }),
  minimumSupportedRelease: '0.0.1',
  logoUrl: 'https://weavz.io/integrations/lunchbox.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  actions: [listResource, getResource, createGuest, createOrder, cancelOrder],
  triggers: [orderWebhook],
})
