import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

// ============================================================================
// Toast POS — Restaurant point-of-sale and management platform
// ============================================================================

const BASE_URL = 'https://ws-api.toasttab.com'

function requireConfirm(value: unknown, action: string) {
  if (value !== true) throw new Error(`${action} requires explicit confirmation.`)
}

async function toastRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await response.json() as any
  if (!response.ok) throw new Error(`Toast API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

// --- Actions ---

const listRestaurantsAction = createAction({
  name: 'list_restaurants',
  displayName: 'List Restaurants',
  description: 'List Toast restaurants available to the authenticated partner/client.',
  requireAuth: true,
  props: {
    managementGroupGuid: Property.ShortText({ displayName: 'Management Group GUID', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { managementGroupGuid?: string }
    const token = (context.auth as any).access_token
    const params = new URLSearchParams()
    if (props.managementGroupGuid) params.set('managementGroupGuid', props.managementGroupGuid)
    const qs = params.toString()
    return toastRequest(token, `/partners/v1/restaurants${qs ? '?' + qs : ''}`)
  },
})

const getOrderAction = createAction({
  name: 'get_order',
  displayName: 'Get Order',
  description: 'Get order details by GUID',
  requireAuth: true,
  props: {
    restaurantGuid: Property.ShortText({ displayName: 'Restaurant GUID', description: 'The GUID of the restaurant', required: true }),
    orderGuid: Property.ShortText({ displayName: 'Order GUID', description: 'The GUID of the order', required: true }),
  },
  async run(context) {
    const { restaurantGuid, orderGuid } = context.propsValue as any
    const token = (context.auth as any).access_token
    return toastRequest(token, `/orders/v2/orders/${orderGuid}?restaurantGuid=${restaurantGuid}`)
  },
})

const listOrdersAction = createAction({
  name: 'list_orders',
  displayName: 'List Orders',
  description: 'List orders for a restaurant within a date range',
  requireAuth: true,
  props: {
    restaurantGuid: Property.ShortText({ displayName: 'Restaurant GUID', description: 'The GUID of the restaurant', required: true }),
    startDate: Property.ShortText({ displayName: 'Start Date', description: 'Start date in ISO format (YYYY-MM-DDTHH:mm:ssZ)', required: true }),
    endDate: Property.ShortText({ displayName: 'End Date', description: 'End date in ISO format (YYYY-MM-DDTHH:mm:ssZ)', required: true }),
  },
  async run(context) {
    const { restaurantGuid, startDate, endDate } = context.propsValue as any
    const token = (context.auth as any).access_token
    const params = new URLSearchParams({ restaurantGuid, startDate, endDate })
    return toastRequest(token, `/orders/v2/orders?${params}`)
  },
})

const createOrderAction = createAction({
  name: 'create_order',
  displayName: 'Create Order',
  description: 'Create a Toast order/check/payment payload for a restaurant. Requires confirmation.',
  requireAuth: true,
  props: {
    restaurantGuid: Property.ShortText({ displayName: 'Restaurant GUID', required: true }),
    order: Property.Json({ displayName: 'Order', required: true }),
    confirmCreate: Property.Checkbox({ displayName: 'Confirm Create', required: true, defaultValue: false }),
  },
  async run(context) {
    const { restaurantGuid, order, confirmCreate } = context.propsValue as any
    requireConfirm(confirmCreate, 'Creating a Toast order')
    const token = (context.auth as any).access_token
    return toastRequest(token, `/orders/v2/orders?restaurantGuid=${encodeURIComponent(restaurantGuid)}`, 'POST', order)
  },
})

const updateOrderAction = createAction({
  name: 'update_order',
  displayName: 'Update Order',
  description: 'Update a Toast order by GUID. Requires confirmation.',
  requireAuth: true,
  props: {
    restaurantGuid: Property.ShortText({ displayName: 'Restaurant GUID', required: true }),
    orderGuid: Property.ShortText({ displayName: 'Order GUID', required: true }),
    order: Property.Json({ displayName: 'Order', required: true }),
    confirmUpdate: Property.Checkbox({ displayName: 'Confirm Update', required: true, defaultValue: false }),
  },
  async run(context) {
    const { restaurantGuid, orderGuid, order, confirmUpdate } = context.propsValue as any
    requireConfirm(confirmUpdate, 'Updating a Toast order')
    const token = (context.auth as any).access_token
    return toastRequest(token, `/orders/v2/orders/${encodeURIComponent(orderGuid)}?restaurantGuid=${encodeURIComponent(restaurantGuid)}`, 'PATCH', order)
  },
})

const voidOrderAction = createAction({
  name: 'void_order',
  displayName: 'Void Order',
  description: 'Void a Toast order by GUID. Requires confirmation.',
  requireAuth: true,
  props: {
    restaurantGuid: Property.ShortText({ displayName: 'Restaurant GUID', required: true }),
    orderGuid: Property.ShortText({ displayName: 'Order GUID', required: true }),
    voidRequest: Property.Json({ displayName: 'Void Request', required: false }),
    confirmVoid: Property.Checkbox({ displayName: 'Confirm Void', required: true, defaultValue: false }),
  },
  async run(context) {
    const { restaurantGuid, orderGuid, voidRequest, confirmVoid } = context.propsValue as any
    requireConfirm(confirmVoid, 'Voiding a Toast order')
    const token = (context.auth as any).access_token
    return toastRequest(token, `/orders/v2/orders/${encodeURIComponent(orderGuid)}/void?restaurantGuid=${encodeURIComponent(restaurantGuid)}`, 'POST', voidRequest ?? {})
  },
})

const listMenuAction = createAction({
  name: 'list_menu',
  displayName: 'List Menu',
  description: 'Get the menu for a restaurant',
  requireAuth: true,
  props: {
    restaurantGuid: Property.ShortText({ displayName: 'Restaurant GUID', description: 'The GUID of the restaurant', required: true }),
  },
  async run(context) {
    const { restaurantGuid } = context.propsValue as any
    const token = (context.auth as any).access_token
    return toastRequest(token, `/menus/v2/menus?restaurantGuid=${restaurantGuid}`)
  },
})

const listMenuItemsAction = createAction({
  name: 'list_menu_items',
  displayName: 'List Menu Items',
  description: 'Return the item entities from the fully resolved Toast menu payload.',
  requireAuth: true,
  props: {
    restaurantGuid: Property.ShortText({ displayName: 'Restaurant GUID', required: true }),
  },
  async run(context) {
    const { restaurantGuid } = context.propsValue as any
    const token = (context.auth as any).access_token
    const menus = await toastRequest(token, `/menus/v2/menus?restaurantGuid=${encodeURIComponent(restaurantGuid)}`) as any
    const items: unknown[] = []
    for (const menu of menus.menus ?? menus ?? []) {
      for (const group of menu.menuGroups ?? []) {
        if (Array.isArray(group.menuItems)) items.push(...group.menuItems)
      }
    }
    return { items, raw: menus }
  },
})

const getEmployeeAction = createAction({
  name: 'get_employee',
  displayName: 'Get Employee',
  description: 'Get employee details by GUID',
  requireAuth: true,
  props: {
    restaurantGuid: Property.ShortText({ displayName: 'Restaurant GUID', description: 'The GUID of the restaurant', required: true }),
    employeeGuid: Property.ShortText({ displayName: 'Employee GUID', description: 'The GUID of the employee', required: true }),
  },
  async run(context) {
    const { restaurantGuid, employeeGuid } = context.propsValue as any
    const token = (context.auth as any).access_token
    return toastRequest(token, `/labor/v1/employees/${employeeGuid}?restaurantGuid=${restaurantGuid}`)
  },
})

const getRestaurantAction = createAction({
  name: 'get_restaurant',
  displayName: 'Get Restaurant',
  description: 'Get restaurant details by GUID',
  requireAuth: true,
  props: {
    restaurantGuid: Property.ShortText({ displayName: 'Restaurant GUID', description: 'The GUID of the restaurant', required: true }),
  },
  async run(context) {
    const { restaurantGuid } = context.propsValue as any
    const token = (context.auth as any).access_token
    return toastRequest(token, `/restaurants/v1/restaurants/${restaurantGuid}`)
  },
})

const listRestaurantAvailabilityAction = createAction({
  name: 'list_restaurant_availability',
  displayName: 'List Restaurant Availability',
  description: 'Get restaurant availability and ordering state for Toast locations.',
  requireAuth: true,
  props: {
    restaurantGuid: Property.ShortText({ displayName: 'Restaurant GUID', required: true }),
  },
  async run(context) {
    const { restaurantGuid } = context.propsValue as any
    const token = (context.auth as any).access_token
    return toastRequest(token, `/restaurant-availability/v1/availability?restaurantGuid=${encodeURIComponent(restaurantGuid)}`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Toast API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      options: { options: [{ label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' }, { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' }, { label: 'DELETE', value: 'DELETE' }] },
    }),
    path: Property.ShortText({ displayName: 'Path', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
    confirmMutation: Property.Checkbox({ displayName: 'Confirm Non-GET Call', required: false, defaultValue: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as any
    const token = (context.auth as any).access_token
    if (!String(path).startsWith('/')) throw new Error('Path must start with /.')
    if (method !== 'GET') requireConfirm((context.propsValue as any).confirmMutation, `Custom ${method} Toast API call`)
    return toastRequest(token, path, method, body ?? undefined)
  },
})

// --- Triggers ---

const newOrderTrigger = createTrigger({
  name: 'new_order',
  displayName: 'New Order',
  description: 'Triggers when a new order is created',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: { guid: 'abc-123', entityType: 'orders', restaurantGuid: 'rest-456' },
  async onEnable(context) {
    const token = (context.auth as any).access_token
    const res = await toastRequest(token, '/webhooks/v1/webhooks', 'POST', {
      url: context.webhookUrl,
      events: ['ORDER_CREATED'],
    })
    await context.store.put('webhookId', res.id || res.guid)
  },
  async onDisable(context) {
    const token = (context.auth as any).access_token
    const id = await context.store.get('webhookId')
    if (id) await toastRequest(token, `/webhooks/v1/webhooks/${id}`, 'DELETE')
  },
  async run(context) {
    return [context.payload.body]
  },
})

const orderUpdatedTrigger = createTrigger({
  name: 'order_updated',
  displayName: 'Order Updated',
  description: 'Triggers when an order is updated',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: { guid: 'abc-123', entityType: 'orders', restaurantGuid: 'rest-456' },
  async onEnable(context) {
    const token = (context.auth as any).access_token
    const res = await toastRequest(token, '/webhooks/v1/webhooks', 'POST', {
      url: context.webhookUrl,
      events: ['ORDER_UPDATED'],
    })
    await context.store.put('webhookId', res.id || res.guid)
  },
  async onDisable(context) {
    const token = (context.auth as any).access_token
    const id = await context.store.get('webhookId')
    if (id) await toastRequest(token, `/webhooks/v1/webhooks/${id}`, 'DELETE')
  },
  async run(context) {
    return [context.payload.body]
  },
})

function toastWebhookTrigger(name: string, displayName: string, events: string[], sampleData: Record<string, unknown>) {
  return createTrigger({
    name,
    displayName,
    description: `Triggers when Toast sends ${events.join(', ')}.`,
    type: TriggerStrategy.WEBHOOK,
    requireAuth: true,
    props: {},
    sampleData,
    async onEnable(context) {
      const token = (context.auth as any).access_token
      const res = await toastRequest(token, '/webhooks/v1/webhooks', 'POST', {
        url: context.webhookUrl,
        events,
      })
      await context.store.put('webhookId', res.id || res.guid)
    },
    async onDisable(context) {
      const token = (context.auth as any).access_token
      const id = await context.store.get('webhookId')
      if (id) await toastRequest(token, `/webhooks/v1/webhooks/${id}`, 'DELETE')
    },
    async run(context) {
      return [context.payload.body]
    },
  })
}

// --- Piece Definition ---

export const toastPos = createPiece({
  displayName: 'Toast POS',
  description: 'Restaurant point-of-sale and management platform',
  auth: PieceAuth.OAuth2({
    displayName: 'Authentication',
    required: true,
    authUrl: 'https://identity.toasttab.com/oauth2/authorize',
    tokenUrl: 'https://identity.toasttab.com/oauth2/token',
    scope: ['orders.read', 'orders.write', 'menus.read', 'labor.read', 'restaurants.read', 'restaurant-availability.read'],
  }),
  minimumSupportedRelease: '0.0.1',
  logoUrl: '',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  actions: [
    listRestaurantsAction,
    getRestaurantAction,
    listRestaurantAvailabilityAction,
    getOrderAction,
    listOrdersAction,
    createOrderAction,
    updateOrderAction,
    voidOrderAction,
    listMenuAction,
    listMenuItemsAction,
    getEmployeeAction,
    customApiCallAction,
  ],
  triggers: [
    newOrderTrigger,
    orderUpdatedTrigger,
    toastWebhookTrigger('order_voided', 'Order Voided', ['ORDER_VOIDED'], { guid: 'order_123', restaurantGuid: 'rest_123' }),
    toastWebhookTrigger('menu_updated', 'Menu Updated', ['MENU_UPDATED'], { restaurantGuid: 'rest_123', entityType: 'menus' }),
    toastWebhookTrigger('payment_updated', 'Payment Updated', ['PAYMENT_UPDATED'], { restaurantGuid: 'rest_123', entityType: 'payments' }),
  ],
})
