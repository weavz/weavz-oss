import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'
import { normalizePublicHttpsServiceUrl } from '../url-safety'

type JsonObject = Record<string, unknown>
type PopmenuAuth = { apiKey?: string; apiBaseUrl?: string }

const DEFAULT_BASE_URL = 'https://api.popmenu.com'
const RESOURCES = [
  { label: 'Restaurants', value: 'restaurants' },
  { label: 'Menus', value: 'menus' },
  { label: 'Guests', value: 'guests' },
  { label: 'Orders', value: 'orders' },
]

function auth(authValue: unknown) {
  const props = customAuthProps<PopmenuAuth>(authValue, 'Popmenu API credentials')
  const apiKey = props.apiKey?.trim()
  if (!apiKey) throw new Error('Popmenu API key is required.')
  return {
    apiKey,
    apiBaseUrl: normalizePublicHttpsServiceUrl(props.apiBaseUrl, 'Popmenu API base URL', DEFAULT_BASE_URL),
  }
}

async function readBody(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return { success: response.ok, status: response.status }
  try { return JSON.parse(text) } catch { return text }
}

async function popmenuRequest(authValue: unknown, path: string, method = 'GET', body?: unknown) {
  const credentials = auth(authValue)
  const response = await fetch(`${credentials.apiBaseUrl}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${credentials.apiKey}`,
      Accept: 'application/json',
      ...(body !== undefined && method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body !== undefined && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await readBody(response)
  if (!response.ok) throw new Error(`Popmenu API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  return data
}

const listResource = createAction({
  name: 'list_resource',
  displayName: 'List Resource',
  description: 'List Popmenu restaurants, menus, guests, or orders.',
  requireAuth: true,
  props: {
    resource: Property.StaticDropdown({ displayName: 'Resource', required: true, options: { options: RESOURCES } }),
  },
  async run(context) {
    const { resource } = context.propsValue as { resource: string }
    return popmenuRequest(context.auth, `/developer-api/${resource}`)
  },
})

const updateMenu = createAction({
  name: 'update_menu',
  displayName: 'Update Menu',
  description: 'Update Popmenu menu data for a restaurant location.',
  requireAuth: true,
  props: {
    menuId: Property.ShortText({ displayName: 'Menu ID', required: true }),
    menu: Property.Json({ displayName: 'Menu Update', required: true }),
  },
  async run(context) {
    const { menuId, menu } = context.propsValue as { menuId: string; menu: JsonObject }
    return popmenuRequest(context.auth, `/developer-api/menus/${encodeURIComponent(menuId)}`, 'PATCH', menu)
  },
})

const createOrder = createAction({
  name: 'create_order',
  displayName: 'Create Order',
  description: 'Create a Popmenu order when enabled for the partner account.',
  requireAuth: true,
  props: {
    order: Property.Json({ displayName: 'Order', required: true }),
  },
  async run(context) {
    const { order } = context.propsValue as { order: JsonObject }
    return popmenuRequest(context.auth, '/developer-api/orders', 'POST', order)
  },
})

const updateOrder = createAction({
  name: 'update_order',
  displayName: 'Update Order',
  description: 'Update Popmenu order status or fulfillment metadata.',
  requireAuth: true,
  props: {
    orderId: Property.ShortText({ displayName: 'Order ID', required: true }),
    order: Property.Json({ displayName: 'Order Update', required: true }),
  },
  async run(context) {
    const { orderId, order } = context.propsValue as { orderId: string; order: JsonObject }
    return popmenuRequest(context.auth, `/developer-api/orders/${encodeURIComponent(orderId)}`, 'PATCH', order)
  },
})

const newOrderWebhook = createTrigger({
  name: 'new_order_webhook',
  displayName: 'New Order Webhook',
  description: 'Receive Popmenu order webhook payloads.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {},
  sampleData: { id: 'order-id', status: 'created' },
  async onEnable(context) { await context.store.put('webhookUrl', context.webhookUrl) },
  async onDisable(context) { await context.store.delete('webhookUrl') },
  async run(context) { return [context.payload.body] },
})

export const popmenu = createPiece({
  displayName: 'Popmenu',
  description: 'Popmenu developer API for restaurant menus, guests, orders, and order webhooks.',
  auth: PieceAuth.CustomAuth({
    displayName: 'Popmenu API Key',
    description: 'Popmenu developer API key issued for a partner integration.',
    required: true,
    props: {
      apiKey: PieceAuth.SecretText({ displayName: 'API Key', required: true }),
      apiBaseUrl: Property.ShortText({ displayName: 'API Base URL', required: false, defaultValue: DEFAULT_BASE_URL }),
    },
  }),
  minimumSupportedRelease: '0.0.1',
  logoUrl: 'https://weavz.io/integrations/popmenu.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE, PieceCategory.MARKETING],
  actions: [listResource, updateMenu, createOrder, updateOrder],
  triggers: [newOrderWebhook],
})
