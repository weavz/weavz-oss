import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'
import { normalizePublicHttpsServiceUrl } from '../url-safety'

type JsonObject = Record<string, unknown>
type UpserveAuth = { apiKey: string; baseUrl?: string }

const DEFAULT_BASE_URL = 'https://api.breadcrumb.com'

function getAuth(auth: unknown) {
  return customAuthProps<UpserveAuth>(auth, 'Lightspeed Restaurant U-Series authentication')
}

function query(values: Record<string, string | number | boolean | undefined>) {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined && value !== '') params.set(key, String(value))
  }
  const text = params.toString()
  return text ? `?${text}` : ''
}

function requireConfirm(value: unknown, action: string) {
  if (value !== true) throw new Error(`${action} requires explicit confirmation.`)
}

async function upserveRequest(auth: unknown, path: string, method = 'GET', body?: JsonObject): Promise<unknown> {
  const { apiKey, baseUrl } = getAuth(auth)
  if (!path.startsWith('/')) throw new Error('Path must start with /.')
  const serviceUrl = normalizePublicHttpsServiceUrl(baseUrl, 'Lightspeed Restaurant U-Series API base URL', DEFAULT_BASE_URL)
  const response = await fetch(`${serviceUrl}${path}`, {
    method,
    headers: {
      Authorization: `Token token="${apiKey}"`,
      Accept: 'application/json',
      ...(body && method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const payload = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`Lightspeed U-Series API error (${response.status}): ${JSON.stringify(payload)}`)
  return payload
}

const restaurantId = Property.ShortText({ displayName: 'Restaurant ID', required: false })
const pagination = {
  page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
  perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 100 }),
}

function listAction(name: string, displayName: string, resource: string, description: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      restaurantId,
      ...pagination,
      updatedSince: Property.ShortText({ displayName: 'Updated Since', required: false }),
    },
    async run(context) {
      const props = context.propsValue as { restaurantId?: string; page?: number; perPage?: number; updatedSince?: string }
      return upserveRequest(context.auth, `/api/v2/${resource}${query({
        restaurant_id: props.restaurantId,
        page: props.page ?? 1,
        per_page: props.perPage ?? 100,
        updated_since: props.updatedSince,
      })}`)
    },
  })
}

function getAction(name: string, displayName: string, resource: string, description: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: { id: Property.ShortText({ displayName: 'ID', required: true }) },
    async run(context) {
      const props = context.propsValue as { id: string }
      return upserveRequest(context.auth, `/api/v2/${resource}/${encodeURIComponent(props.id)}`)
    },
  })
}

function postAction(name: string, displayName: string, path: string, description: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      body: Property.Json({ displayName: 'Body', required: true }),
      confirmAction: Property.Checkbox({ displayName: 'Confirm Action', required: true, defaultValue: false }),
    },
    async run(context) {
      const props = context.propsValue as { body: JsonObject; confirmAction?: boolean }
      requireConfirm(props.confirmAction, displayName)
      return upserveRequest(context.auth, path, 'POST', props.body)
    },
  })
}

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a bounded custom call to the Lightspeed Restaurant U-Series API.',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      options: { options: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map((value) => ({ label: value, value })) },
    }),
    path: Property.ShortText({ displayName: 'Path', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
    confirmMutation: Property.Checkbox({ displayName: 'Confirm Non-GET Call', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { method: string; path: string; body?: JsonObject; confirmMutation?: boolean }
    if (props.method !== 'GET') requireConfirm(props.confirmMutation, `Custom ${props.method} Lightspeed U-Series API call`)
    return upserveRequest(context.auth, props.path, props.method, props.body)
  },
})

const webhookTrigger = createTrigger({
  name: 'webhook_event',
  displayName: 'Webhook Event',
  description: 'Receive U-Series webhook payloads for orders, payments, menu, or availability changes.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: { event: 'order.created', restaurant_id: 'rest_123', order_id: 'order_123' },
  async onEnable() {},
  async onDisable() {},
  async run(context) { return [context.payload.body] },
})

export const lightspeedRestaurantUSeries = createPiece({
  displayName: 'Lightspeed Restaurant U-Series',
  description: 'Manage Lightspeed Restaurant U-Series/Upserve POS transactions, online ordering, menus, items, checks, tenders, customers, and webhooks.',
  logoUrl: 'https://weavz.io/integrations/lightspeed-restaurant-u-series.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  auth: PieceAuth.CustomAuth({
    displayName: 'U-Series API Key',
    description: 'Use a Lightspeed Restaurant U-Series API partner key.',
    required: true,
    props: {
      apiKey: PieceAuth.SecretText({ displayName: 'API Key', required: true }),
      baseUrl: Property.ShortText({ displayName: 'Base URL', required: false, defaultValue: DEFAULT_BASE_URL }),
    },
  }),
  actions: [
    listAction('list_restaurants', 'List Restaurants', 'restaurants', 'List accessible restaurants.'),
    listAction('list_orders', 'List Orders', 'orders', 'List U-Series orders/checks.'),
    getAction('get_order', 'Get Order', 'orders', 'Get a U-Series order by ID.'),
    listAction('list_menu_items', 'List Menu Items', 'menu_items', 'List menu items.'),
    getAction('get_menu_item', 'Get Menu Item', 'menu_items', 'Get a menu item by ID.'),
    listAction('list_modifiers', 'List Modifiers', 'modifiers', 'List modifiers.'),
    listAction('list_customers', 'List Customers', 'customers', 'List customers.'),
    getAction('get_customer', 'Get Customer', 'customers', 'Get a customer by ID.'),
    listAction('list_payments', 'List Payments', 'payments', 'List payments/tenders.'),
    postAction('submit_online_order', 'Submit Online Order', '/api/v2/olo/orders', 'Submit an online order to U-Series. Requires confirmation.'),
    postAction('validate_online_order_cart', 'Validate Online Order Cart', '/api/v2/olo/carts/validate', 'Validate a U-Series online order cart. Requires confirmation.'),
    postAction('calculate_online_order_cart', 'Calculate Online Order Cart', '/api/v2/olo/carts/calculate', 'Calculate totals for a U-Series online order cart. Requires confirmation.'),
    customApiCallAction,
  ],
  triggers: [webhookTrigger],
})
