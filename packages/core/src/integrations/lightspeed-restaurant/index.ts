import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

// ============================================================================
// Lightspeed Restaurant — Cloud-based restaurant POS and management
// ============================================================================

const BASE_URL = 'https://api.lightspeedapp.com/API/V3'

async function lightspeedRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>): Promise<any> {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await response.json()
  if (!response.ok) throw new Error(`Lightspeed API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

function toQuery(params: Record<string, string | number | boolean | undefined>) {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') query.set(key, String(value))
  }
  const text = query.toString()
  return text ? `?${text}` : ''
}

function requireConfirmation(value: unknown, action: string) {
  if (value !== true) throw new Error(`${action} requires explicit confirmation.`)
}

const accountIdProp = Property.ShortText({ displayName: 'Account ID', description: 'The Lightspeed account ID', required: true })
const paginationProps = {
  limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
  offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
}

// --- Actions ---

const listAccountsAction = createAction({
  name: 'list_accounts',
  displayName: 'List Accounts',
  description: 'List Lightspeed accounts available to the authenticated user.',
  requireAuth: true,
  props: {},
  async run(context) {
    const token = (context.auth as any).access_token
    return lightspeedRequest(token, '/Account.json')
  },
})

const listOrdersAction = createAction({
  name: 'list_orders',
  displayName: 'List Orders',
  description: 'List orders for an account',
  requireAuth: true,
  props: {
    accountID: accountIdProp,
    ...paginationProps,
  },
  async run(context) {
    const { accountID, limit, offset } = context.propsValue as any
    const token = (context.auth as any).access_token
    return lightspeedRequest(token, `/Account/${accountID}/Order.json${toQuery({ limit: limit ?? 50, offset: offset ?? 0 })}`)
  },
})

const getOrderAction = createAction({
  name: 'get_order',
  displayName: 'Get Order',
  description: 'Get order details by ID',
  requireAuth: true,
  props: {
    accountID: accountIdProp,
    orderID: Property.ShortText({ displayName: 'Order ID', description: 'The order ID', required: true }),
  },
  async run(context) {
    const { accountID, orderID } = context.propsValue as any
    const token = (context.auth as any).access_token
    return lightspeedRequest(token, `/Account/${accountID}/Order/${orderID}.json`)
  },
})

const updateOrderAction = createAction({
  name: 'update_order',
  displayName: 'Update Order',
  description: 'Update a Lightspeed Restaurant order by exact order ID. Requires confirmation.',
  requireAuth: true,
  props: {
    accountID: accountIdProp,
    orderID: Property.ShortText({ displayName: 'Order ID', required: true }),
    fields: Property.Json({ displayName: 'Fields', required: true }),
    confirmUpdate: Property.Checkbox({ displayName: 'Confirm Update', required: true, defaultValue: false }),
  },
  async run(context) {
    const { accountID, orderID, fields, confirmUpdate } = context.propsValue as any
    requireConfirmation(confirmUpdate, 'Updating a Lightspeed Restaurant order')
    const token = (context.auth as any).access_token
    return lightspeedRequest(token, `/Account/${accountID}/Order/${orderID}.json`, 'PUT', fields)
  },
})

const listMenuItemsAction = createAction({
  name: 'list_menu_items',
  displayName: 'List Menu Items',
  description: 'List menu items for an account',
  requireAuth: true,
  props: {
    accountID: accountIdProp,
    ...paginationProps,
  },
  async run(context) {
    const { accountID, limit, offset } = context.propsValue as any
    const token = (context.auth as any).access_token
    return lightspeedRequest(token, `/Account/${accountID}/Item.json${toQuery({ limit: limit ?? 50, offset: offset ?? 0 })}`)
  },
})

const getMenuItemAction = createAction({
  name: 'get_menu_item',
  displayName: 'Get Menu Item',
  description: 'Get one menu item by exact item ID.',
  requireAuth: true,
  props: {
    accountID: accountIdProp,
    itemID: Property.ShortText({ displayName: 'Item ID', required: true }),
  },
  async run(context) {
    const { accountID, itemID } = context.propsValue as any
    const token = (context.auth as any).access_token
    return lightspeedRequest(token, `/Account/${accountID}/Item/${itemID}.json`)
  },
})

const updateMenuItemAction = createAction({
  name: 'update_menu_item',
  displayName: 'Update Menu Item',
  description: 'Update a menu item by exact item ID. Requires confirmation.',
  requireAuth: true,
  props: {
    accountID: accountIdProp,
    itemID: Property.ShortText({ displayName: 'Item ID', required: true }),
    fields: Property.Json({ displayName: 'Fields', required: true }),
    confirmUpdate: Property.Checkbox({ displayName: 'Confirm Update', required: true, defaultValue: false }),
  },
  async run(context) {
    const { accountID, itemID, fields, confirmUpdate } = context.propsValue as any
    requireConfirmation(confirmUpdate, 'Updating a Lightspeed Restaurant menu item')
    const token = (context.auth as any).access_token
    return lightspeedRequest(token, `/Account/${accountID}/Item/${itemID}.json`, 'PUT', fields)
  },
})

const listCustomersAction = createAction({
  name: 'list_customers',
  displayName: 'List Customers',
  description: 'List customers for an account.',
  requireAuth: true,
  props: { accountID: accountIdProp, ...paginationProps },
  async run(context) {
    const { accountID, limit, offset } = context.propsValue as any
    const token = (context.auth as any).access_token
    return lightspeedRequest(token, `/Account/${accountID}/Customer.json${toQuery({ limit: limit ?? 50, offset: offset ?? 0 })}`)
  },
})

const getCustomerAction = createAction({
  name: 'get_customer',
  displayName: 'Get Customer',
  description: 'Get one customer by exact customer ID.',
  requireAuth: true,
  props: {
    accountID: accountIdProp,
    customerID: Property.ShortText({ displayName: 'Customer ID', required: true }),
  },
  async run(context) {
    const { accountID, customerID } = context.propsValue as any
    const token = (context.auth as any).access_token
    return lightspeedRequest(token, `/Account/${accountID}/Customer/${customerID}.json`)
  },
})

const createCustomerAction = createAction({
  name: 'create_customer',
  displayName: 'Create Customer',
  description: 'Create a customer record. Requires explicit confirmation.',
  requireAuth: true,
  props: {
    accountID: accountIdProp,
    customer: Property.Json({ displayName: 'Customer', required: true }),
    confirmCreate: Property.Checkbox({ displayName: 'Confirm Create', required: true, defaultValue: false }),
  },
  async run(context) {
    const { accountID, customer, confirmCreate } = context.propsValue as any
    requireConfirmation(confirmCreate, 'Creating a Lightspeed Restaurant customer')
    const token = (context.auth as any).access_token
    return lightspeedRequest(token, `/Account/${accountID}/Customer.json`, 'POST', customer)
  },
})

const getEmployeeAction = createAction({
  name: 'get_employee',
  displayName: 'Get Employee',
  description: 'Get employee details by ID',
  requireAuth: true,
  props: {
    accountID: accountIdProp,
    employeeID: Property.ShortText({ displayName: 'Employee ID', description: 'The employee ID', required: true }),
  },
  async run(context) {
    const { accountID, employeeID } = context.propsValue as any
    const token = (context.auth as any).access_token
    return lightspeedRequest(token, `/Account/${accountID}/Employee/${employeeID}.json`)
  },
})

const getTableAction = createAction({
  name: 'get_table',
  displayName: 'Get Table',
  description: 'Get table details by ID',
  requireAuth: true,
  props: {
    accountID: accountIdProp,
    tableID: Property.ShortText({ displayName: 'Table ID', description: 'The table ID', required: true }),
  },
  async run(context) {
    const { accountID, tableID } = context.propsValue as any
    const token = (context.auth as any).access_token
    return lightspeedRequest(token, `/Account/${accountID}/Table/${tableID}.json`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Lightspeed API',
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
    const { method, path, body, confirmMutation } = context.propsValue as any
    if (!String(path).startsWith('/')) throw new Error('Path must start with /.')
    if (method !== 'GET') requireConfirmation(confirmMutation, `Custom ${method} Lightspeed API call`)
    const token = (context.auth as any).access_token
    return lightspeedRequest(token, path, method, body ?? undefined)
  },
})

// --- Triggers ---

const newOrderTrigger = createTrigger({
  name: 'new_order',
  displayName: 'New Order',
  description: 'Triggers when a new order is created',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {
    accountID: accountIdProp,
  },
  sampleData: { orderID: '12345', accountID: '678', total: '45.99' },
  async onEnable(context) {
    const token = (context.auth as any).access_token
    const { accountID } = context.propsValue as any
    const res = await lightspeedRequest(token, `/Account/${accountID}/Webhook.json`, 'POST', {
      url: context.webhookUrl,
      event: 'Order.created',
    })
    await context.store.put('webhookId', res.Webhook?.webhookID || res.id)
  },
  async onDisable(context) {
    const token = (context.auth as any).access_token
    const { accountID } = context.propsValue as any
    const id = await context.store.get('webhookId')
    if (id) await lightspeedRequest(token, `/Account/${accountID}/Webhook/${id}.json`, 'DELETE')
  },
  async run(context) {
    return [context.payload.body]
  },
})

const paymentReceivedTrigger = createTrigger({
  name: 'payment_received',
  displayName: 'Payment Received',
  description: 'Triggers when a payment is received',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {
    accountID: accountIdProp,
  },
  sampleData: { paymentID: '12345', orderID: '678', amount: '45.99' },
  async onEnable(context) {
    const token = (context.auth as any).access_token
    const { accountID } = context.propsValue as any
    const res = await lightspeedRequest(token, `/Account/${accountID}/Webhook.json`, 'POST', {
      url: context.webhookUrl,
      event: 'Payment.created',
    })
    await context.store.put('webhookId', res.Webhook?.webhookID || res.id)
  },
  async onDisable(context) {
    const token = (context.auth as any).access_token
    const { accountID } = context.propsValue as any
    const id = await context.store.get('webhookId')
    if (id) await lightspeedRequest(token, `/Account/${accountID}/Webhook/${id}.json`, 'DELETE')
  },
  async run(context) {
    return [context.payload.body]
  },
})

// --- Piece Definition ---

export const lightspeedRestaurant = createPiece({
  displayName: 'Lightspeed Restaurant',
  description: 'Cloud-based restaurant POS and management',
  auth: PieceAuth.OAuth2({
    displayName: 'Authentication',
    required: true,
    authUrl: 'https://cloud.lightspeedapp.com/oauth/authorize',
    tokenUrl: 'https://cloud.lightspeedapp.com/oauth/token',
    scope: [],
  }),
  minimumSupportedRelease: '0.0.1',
  logoUrl: 'https://weavz.io/integrations/lightspeed-restaurant.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  actions: [
    listAccountsAction,
    listOrdersAction,
    getOrderAction,
    updateOrderAction,
    listMenuItemsAction,
    getMenuItemAction,
    updateMenuItemAction,
    listCustomersAction,
    getCustomerAction,
    createCustomerAction,
    getEmployeeAction,
    getTableAction,
    customApiCallAction,
  ],
  triggers: [newOrderTrigger, paymentReceivedTrigger],
})
