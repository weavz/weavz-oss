import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'
import { normalizePublicHttpsServiceUrl } from '../url-safety'

type JsonObject = Record<string, unknown>
type SpotOnAuth = { apiKey: string; baseUrl?: string }

const DEFAULT_BASE_URL = 'https://api.spoton.com'

function authProps(auth: unknown): SpotOnAuth {
  return customAuthProps<SpotOnAuth>(auth, 'SpotOn Restaurant authentication')
}

function qs(values: Record<string, string | number | boolean | undefined>) {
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

async function spotonRequest(auth: unknown, path: string, method = 'GET', body?: JsonObject): Promise<unknown> {
  const { apiKey, baseUrl } = authProps(auth)
  if (!path.startsWith('/')) throw new Error('Path must start with /.')
  const serviceUrl = normalizePublicHttpsServiceUrl(baseUrl, 'SpotOn Restaurant API base URL', DEFAULT_BASE_URL)
  const response = await fetch(`${serviceUrl}${path}`, {
    method,
    headers: {
      'x-api-key': apiKey,
      Accept: 'application/json',
      ...(body && method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const payload = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`SpotOn API error (${response.status}): ${JSON.stringify(payload)}`)
  return payload
}

const locationId = Property.ShortText({ displayName: 'Location ID', required: true })
const startDate = Property.ShortText({ displayName: 'Start Date', description: 'ISO date/time lower bound supported by the SpotOn export endpoint.', required: false })
const endDate = Property.ShortText({ displayName: 'End Date', description: 'ISO date/time upper bound supported by the SpotOn export endpoint.', required: false })

function listAction(name: string, displayName: string, resource: string, description: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      locationId,
      startDate,
      endDate,
      limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
      offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
    },
    async run(context) {
      const props = context.propsValue as { locationId: string; startDate?: string; endDate?: string; limit?: number; offset?: number }
      return spotonRequest(context.auth, `/v1/locations/${encodeURIComponent(props.locationId)}/${resource}${qs({
        startDate: props.startDate,
        endDate: props.endDate,
        limit: props.limit ?? 100,
        offset: props.offset ?? 0,
      })}`)
    },
  })
}

const getLocationAction = createAction({
  name: 'get_location',
  displayName: 'Get Location',
  description: 'Get one SpotOn Restaurant POS location that the API key can access.',
  requireAuth: true,
  props: { locationId },
  async run(context) {
    const props = context.propsValue as { locationId: string }
    return spotonRequest(context.auth, `/v1/locations/${encodeURIComponent(props.locationId)}`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a bounded custom call to the SpotOn Restaurant API.',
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
    if (props.method !== 'GET') requireConfirm(props.confirmMutation, `Custom ${props.method} SpotOn API call`)
    return spotonRequest(context.auth, props.path, props.method, props.body)
  },
})

const changedOrdersTrigger = createTrigger({
  name: 'new_or_updated_orders',
  displayName: 'New or Updated Orders',
  description: 'Poll SpotOn location orders and emit changed records after the initial baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: { locationId, limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }) },
  sampleData: { id: 'order_123', updatedAt: '2026-06-22T00:00:00Z' },
  async test(context) { return poll(context, 'orders', 'orders') },
  async onEnable(context) { await poll(context, 'orders', 'orders') },
  async onDisable() {},
  async run(context) { return poll(context, 'orders', 'orders') },
})

async function poll(context: any, key: string, resource: string) {
  const props = context.propsValue as { locationId: string; limit?: number }
  const previous = await context.store.get(key) as Record<string, string> | null
  const payload = await spotonRequest(context.auth, `/v1/locations/${encodeURIComponent(props.locationId)}/${resource}${qs({ limit: props.limit ?? 100 })}`) as JsonObject
  const records = Array.isArray(payload) ? payload as JsonObject[] : (payload.data || payload[resource] || payload.items || []) as JsonObject[]
  const next: Record<string, string> = {}
  const events: JsonObject[] = []
  records.forEach((record, index) => {
    const id = String(record.id ?? record.orderId ?? record.uuid ?? index)
    const version = String(record.updatedAt ?? record.modifiedAt ?? record.businessDate ?? JSON.stringify(record))
    next[id] = version
    if (previous && previous[id] !== version) events.push({ ...record, _dedupe_key: `spoton:${resource}:${id}:${version}` })
  })
  await context.store.put(key, { ...(previous ?? {}), ...next })
  return previous ? events : []
}

export const spotonRestaurant = createPiece({
  displayName: 'SpotOn Restaurant',
  description: 'Export SpotOn Restaurant POS locations, orders, menu, modifiers, payments, employees, and operational reference data.',
  logoUrl: 'https://weavz.io/integrations/spoton-restaurant.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  auth: PieceAuth.CustomAuth({
    displayName: 'SpotOn API Key',
    description: 'Use a SpotOn Restaurant POS Export API key. Access is granted per location.',
    required: true,
    props: {
      apiKey: PieceAuth.SecretText({ displayName: 'API Key', required: true }),
      baseUrl: Property.ShortText({ displayName: 'Base URL', required: false, defaultValue: DEFAULT_BASE_URL }),
    },
  }),
  actions: [
    getLocationAction,
    listAction('list_orders', 'List Orders', 'orders', 'List POS orders for a SpotOn location.'),
    listAction('list_menu_items', 'List Menu Items', 'menu-items', 'List menu items for a SpotOn location.'),
    listAction('list_modifiers', 'List Modifiers', 'modifiers', 'List menu modifiers for a SpotOn location.'),
    listAction('list_modifier_options', 'List Modifier Options', 'modifier-options', 'List modifier options for a SpotOn location.'),
    listAction('list_payment_options', 'List Payment Options', 'payment-options', 'List payment options for a SpotOn location.'),
    listAction('list_order_types', 'List Order Types', 'order-types', 'List dine-in, takeout, delivery, and other order types.'),
    listAction('list_employees', 'List Employees', 'employees', 'List employees for a SpotOn location.'),
    customApiCallAction,
  ],
  triggers: [changedOrdersTrigger],
})
