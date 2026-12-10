import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'
import { normalizePublicHttpsServiceUrl } from '../url-safety'

type JsonObject = Record<string, unknown>
type OloAuth = { apiToken?: string; apiBaseUrl?: string }

const DEFAULT_BASE_URL = 'https://api.olo.com'
const RESOURCES = [
  { label: 'Brands', value: 'brands' },
  { label: 'Vendors', value: 'vendors' },
  { label: 'Menus', value: 'menus' },
  { label: 'Orders', value: 'orders' },
  { label: 'Users', value: 'users' },
]

function auth(authValue: unknown) {
  const props = customAuthProps<OloAuth>(authValue, 'Olo API credentials')
  const apiToken = props.apiToken?.trim()
  if (!apiToken) throw new Error('Olo API token is required.')
  return {
    apiToken,
    apiBaseUrl: normalizePublicHttpsServiceUrl(props.apiBaseUrl, 'Olo API base URL', DEFAULT_BASE_URL),
  }
}

async function readBody(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return { success: response.ok, status: response.status }
  try { return JSON.parse(text) } catch { return text }
}

async function oloRequest(authValue: unknown, path: string, method = 'GET', body?: unknown) {
  const credentials = auth(authValue)
  const response = await fetch(`${credentials.apiBaseUrl}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${credentials.apiToken}`,
      Accept: 'application/json',
      ...(body !== undefined && method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body !== undefined && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await readBody(response)
  if (!response.ok) throw new Error(`Olo API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  return data
}

const listResource = createAction({
  name: 'list_resource',
  displayName: 'List Resource',
  description: 'List Olo partner API resources such as vendors, menus, users, or orders.',
  requireAuth: true,
  props: {
    resource: Property.StaticDropdown({ displayName: 'Resource', required: true, options: { options: RESOURCES } }),
    brandId: Property.ShortText({ displayName: 'Brand ID', required: false }),
  },
  async run(context) {
    const { resource, brandId } = context.propsValue as { resource: string; brandId?: string }
    const prefix = brandId ? `/v1/brands/${encodeURIComponent(brandId)}` : '/v1'
    return oloRequest(context.auth, `${prefix}/${resource}`)
  },
})

const getOrder = createAction({
  name: 'get_order',
  displayName: 'Get Order',
  description: 'Retrieve an Olo order by ID.',
  requireAuth: true,
  props: {
    orderId: Property.ShortText({ displayName: 'Order ID', required: true }),
  },
  async run(context) {
    const { orderId } = context.propsValue as { orderId: string }
    return oloRequest(context.auth, `/v1/orders/${encodeURIComponent(orderId)}`)
  },
})

const createBasket = createAction({
  name: 'create_basket',
  displayName: 'Create Basket',
  description: 'Create an Olo ordering basket for a vendor when Ordering API access is enabled.',
  requireAuth: true,
  props: {
    vendorId: Property.ShortText({ displayName: 'Vendor ID', required: true }),
    basket: Property.Json({ displayName: 'Basket', required: true }),
  },
  async run(context) {
    const { vendorId, basket } = context.propsValue as { vendorId: string; basket: JsonObject }
    return oloRequest(context.auth, `/v1/vendors/${encodeURIComponent(vendorId)}/baskets`, 'POST', basket)
  },
})

const submitOrder = createAction({
  name: 'submit_order',
  displayName: 'Submit Order',
  description: 'Submit an Olo basket/order for fulfillment when enabled for the partner account.',
  requireAuth: true,
  props: {
    basketId: Property.ShortText({ displayName: 'Basket ID', required: true }),
    order: Property.Json({ displayName: 'Order Submission', required: true }),
  },
  async run(context) {
    const { basketId, order } = context.propsValue as { basketId: string; order: JsonObject }
    return oloRequest(context.auth, `/v1/baskets/${encodeURIComponent(basketId)}/submit`, 'POST', order)
  },
})

const orderWebhook = createTrigger({
  name: 'order_webhook',
  displayName: 'Order Webhook',
  description: 'Receive Olo order webhook payloads enabled in Olo Dashboard Developer Tools.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {},
  sampleData: { eventType: 'OrderPlaced', orderId: 'order-id' },
  async onEnable(context) { await context.store.put('webhookUrl', context.webhookUrl) },
  async onDisable(context) { await context.store.delete('webhookUrl') },
  async run(context) { return [context.payload.body] },
})

const menuWebhook = createTrigger({
  name: 'menu_webhook',
  displayName: 'Menu Webhook',
  description: 'Receive Olo menu webhook payloads enabled in Olo Dashboard Developer Tools.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {},
  sampleData: { eventType: 'MenuChanged', vendorId: 'vendor-id' },
  async onEnable(context) { await context.store.put('webhookUrl', context.webhookUrl) },
  async onDisable(context) { await context.store.delete('webhookUrl') },
  async run(context) { return [context.payload.body] },
})

export const olo = createPiece({
  displayName: 'Olo',
  description: 'Olo partner API and dashboard webhooks for restaurant ordering, menus, vendors, users, and order events.',
  auth: PieceAuth.CustomAuth({
    displayName: 'Olo API Token',
    description: 'Olo partner API token issued through Olo Developer Portal access.',
    required: true,
    props: {
      apiToken: PieceAuth.SecretText({ displayName: 'API Token', required: true }),
      apiBaseUrl: Property.ShortText({ displayName: 'API Base URL', required: false, defaultValue: DEFAULT_BASE_URL }),
    },
  }),
  minimumSupportedRelease: '0.0.1',
  logoUrl: 'https://weavz.io/integrations/olo.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  actions: [listResource, getOrder, createBasket, submitOrder],
  triggers: [orderWebhook, menuWebhook],
})
