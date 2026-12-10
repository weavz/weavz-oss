import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://api.clover.com'

function token(auth: unknown) {
  return (auth as { access_token: string }).access_token
}

function query(params: Record<string, string | number | boolean | undefined>) {
  const search = new URLSearchParams()
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== '') search.set(key, String(value))
  })
  const text = search.toString()
  return text ? `?${text}` : ''
}

function requireConfirm(value: unknown, action: string) {
  if (value !== true) throw new Error(`${action} requires explicit confirmation.`)
}

async function cloverRequest(accessToken: string, path: string, method = 'GET', body?: JsonObject) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  if (!response.ok) {
    const text = await response.text()
    throw new Error(`Clover API error (${response.status}): ${text}`)
  }
  if (response.status === 204) return {}
  return response.json()
}

function merchantPath(merchantId: string, path: string) {
  return `/v3/merchants/${encodeURIComponent(merchantId)}${path}`
}

async function pollElements(context: any, storeKey: string, path: string, idField = 'id') {
  const props = context.propsValue as { merchantId: string; limit?: number; modifiedTimeMin?: number }
  const data = await cloverRequest(token(context.auth), merchantPath(props.merchantId, `${path}${query({
    limit: props.limit ?? 50,
    orderBy: 'modifiedTime DESC',
    filter: props.modifiedTimeMin ? `modifiedTime>${props.modifiedTimeMin}` : undefined,
  })}`)) as JsonObject
  const elements = Array.isArray(data.elements) ? data.elements as JsonObject[] : []
  const previous = await context.store.get(storeKey) as Record<string, string> | null
  const next: Record<string, string> = {}
  const events: JsonObject[] = []
  elements.forEach((record, index) => {
    const id = String(record[idField] ?? record.id ?? index)
    const version = String(record.modifiedTime ?? record.createdTime ?? JSON.stringify(record))
    next[id] = version
    if (previous && previous[id] !== version) events.push({ ...record, _dedupe_key: `clover:${storeKey}:${id}:${version}` })
  })
  await context.store.put(storeKey, { ...(previous ?? {}), ...next })
  return previous ? events : []
}

const merchantIdProp = Property.ShortText({ displayName: 'Merchant ID', required: true })
const limitProp = Property.Number({ displayName: 'Limit', description: 'Maximum records to return. Clover defaults to 100 and supports up to 1000.', required: false, defaultValue: 50 })
const offsetProp = Property.Number({ displayName: 'Offset', description: 'Clover offset for pagination.', required: false, defaultValue: 0 })

const getMerchantAction = createAction({
  name: 'get_merchant',
  displayName: 'Get Merchant',
  description: 'Get merchant profile and account details.',
  requireAuth: true,
  props: { merchantId: merchantIdProp },
  async run(context) {
    const { merchantId } = context.propsValue as { merchantId: string }
    return cloverRequest(token(context.auth), merchantPath(merchantId, ''))
  },
})

const listItemsAction = createAction({
  name: 'list_items',
  displayName: 'List Items',
  description: 'List inventory items for a merchant with Clover pagination.',
  requireAuth: true,
  props: {
    merchantId: merchantIdProp,
    limit: limitProp,
    offset: offsetProp,
    filter: Property.ShortText({ displayName: 'Filter', description: 'Optional Clover filter expression, such as modifiedTime>1700000000000.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { merchantId: string; limit?: number; offset?: number; filter?: string }
    return cloverRequest(token(context.auth), merchantPath(props.merchantId, `/items${query({ limit: props.limit ?? 50, offset: props.offset ?? 0, filter: props.filter })}`))
  },
})

const getItemAction = createAction({
  name: 'get_item',
  displayName: 'Get Item',
  description: 'Get one inventory item by exact item ID.',
  requireAuth: true,
  props: {
    merchantId: merchantIdProp,
    itemId: Property.ShortText({ displayName: 'Item ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { merchantId: string; itemId: string }
    return cloverRequest(token(context.auth), merchantPath(props.merchantId, `/items/${encodeURIComponent(props.itemId)}`))
  },
})

const createItemAction = createAction({
  name: 'create_item',
  displayName: 'Create Item',
  description: 'Create a Clover inventory item. Price is in minor currency units.',
  requireAuth: true,
  props: {
    merchantId: merchantIdProp,
    name: Property.ShortText({ displayName: 'Name', required: true }),
    price: Property.Number({ displayName: 'Price', description: 'Minor currency units, for example cents.', required: false }),
    sku: Property.ShortText({ displayName: 'SKU', required: false }),
    code: Property.ShortText({ displayName: 'Code', required: false }),
    confirmCreate: Property.Checkbox({ displayName: 'Confirm Create', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { merchantId: string; name: string; price?: number; sku?: string; code?: string; confirmCreate?: boolean }
    requireConfirm(props.confirmCreate, 'Creating a Clover item')
    return cloverRequest(token(context.auth), merchantPath(props.merchantId, '/items'), 'POST', {
      name: props.name,
      price: props.price,
      sku: props.sku,
      code: props.code,
    })
  },
})

const updateItemAction = createAction({
  name: 'update_item',
  displayName: 'Update Item',
  description: 'Update selected fields on a Clover inventory item.',
  requireAuth: true,
  props: {
    merchantId: merchantIdProp,
    itemId: Property.ShortText({ displayName: 'Item ID', required: true }),
    fields: Property.Json({ displayName: 'Fields', description: 'Clover item fields to update.', required: true }),
    confirmUpdate: Property.Checkbox({ displayName: 'Confirm Update', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { merchantId: string; itemId: string; fields: JsonObject; confirmUpdate?: boolean }
    requireConfirm(props.confirmUpdate, 'Updating a Clover item')
    return cloverRequest(token(context.auth), merchantPath(props.merchantId, `/items/${encodeURIComponent(props.itemId)}`), 'POST', props.fields)
  },
})

const listOrdersAction = createAction({
  name: 'list_orders',
  displayName: 'List Orders',
  description: 'List merchant orders with optional Clover pagination/filtering.',
  requireAuth: true,
  props: {
    merchantId: merchantIdProp,
    limit: limitProp,
    offset: offsetProp,
    filter: Property.ShortText({ displayName: 'Filter', description: 'Optional Clover filter expression.', required: false }),
    expand: Property.ShortText({ displayName: 'Expand', description: 'Optional comma-separated expansions.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { merchantId: string; limit?: number; offset?: number; filter?: string; expand?: string }
    return cloverRequest(token(context.auth), merchantPath(props.merchantId, `/orders${query({
      limit: props.limit ?? 50,
      offset: props.offset ?? 0,
      filter: props.filter,
      expand: props.expand,
    })}`))
  },
})

const getOrderAction = createAction({
  name: 'get_order',
  displayName: 'Get Order',
  description: 'Get one merchant order by exact order ID.',
  requireAuth: true,
  props: {
    merchantId: merchantIdProp,
    orderId: Property.ShortText({ displayName: 'Order ID', required: true }),
    expand: Property.ShortText({ displayName: 'Expand', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { merchantId: string; orderId: string; expand?: string }
    return cloverRequest(token(context.auth), merchantPath(props.merchantId, `/orders/${encodeURIComponent(props.orderId)}${query({ expand: props.expand })}`))
  },
})

const createOrderAction = createAction({
  name: 'create_order',
  displayName: 'Create Order',
  description: 'Create a Clover order. Requires confirmation.',
  requireAuth: true,
  props: {
    merchantId: merchantIdProp,
    order: Property.Json({ displayName: 'Order', description: 'Clover order payload.', required: true }),
    confirmCreate: Property.Checkbox({ displayName: 'Confirm Create', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { merchantId: string; order: JsonObject; confirmCreate?: boolean }
    requireConfirm(props.confirmCreate, 'Creating a Clover order')
    return cloverRequest(token(context.auth), merchantPath(props.merchantId, '/orders'), 'POST', props.order)
  },
})

const updateOrderAction = createAction({
  name: 'update_order',
  displayName: 'Update Order',
  description: 'Update selected fields on a Clover order. Requires confirmation.',
  requireAuth: true,
  props: {
    merchantId: merchantIdProp,
    orderId: Property.ShortText({ displayName: 'Order ID', required: true }),
    fields: Property.Json({ displayName: 'Fields', required: true }),
    confirmUpdate: Property.Checkbox({ displayName: 'Confirm Update', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { merchantId: string; orderId: string; fields: JsonObject; confirmUpdate?: boolean }
    requireConfirm(props.confirmUpdate, 'Updating a Clover order')
    return cloverRequest(token(context.auth), merchantPath(props.merchantId, `/orders/${encodeURIComponent(props.orderId)}`), 'POST', props.fields)
  },
})

const closeOrderAction = createAction({
  name: 'close_order',
  displayName: 'Close Order',
  description: 'Close a Clover order by exact order ID. Requires confirmation.',
  requireAuth: true,
  props: {
    merchantId: merchantIdProp,
    orderId: Property.ShortText({ displayName: 'Order ID', required: true }),
    confirmClose: Property.Checkbox({ displayName: 'Confirm Close', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { merchantId: string; orderId: string; confirmClose?: boolean }
    requireConfirm(props.confirmClose, 'Closing a Clover order')
    return cloverRequest(token(context.auth), merchantPath(props.merchantId, `/orders/${encodeURIComponent(props.orderId)}/closeout`), 'POST', {})
  },
})

const listPaymentsAction = createAction({
  name: 'list_payments',
  displayName: 'List Payments',
  description: 'List Clover payments with optional pagination and filters.',
  requireAuth: true,
  props: {
    merchantId: merchantIdProp,
    limit: limitProp,
    offset: offsetProp,
    filter: Property.ShortText({ displayName: 'Filter', description: 'Optional Clover filter expression.', required: false }),
    expand: Property.ShortText({ displayName: 'Expand', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { merchantId: string; limit?: number; offset?: number; filter?: string; expand?: string }
    return cloverRequest(token(context.auth), merchantPath(props.merchantId, `/payments${query({
      limit: props.limit ?? 50,
      offset: props.offset ?? 0,
      filter: props.filter,
      expand: props.expand,
    })}`))
  },
})

const getPaymentAction = createAction({
  name: 'get_payment',
  displayName: 'Get Payment',
  description: 'Get one Clover payment by exact payment ID.',
  requireAuth: true,
  props: {
    merchantId: merchantIdProp,
    paymentId: Property.ShortText({ displayName: 'Payment ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { merchantId: string; paymentId: string }
    return cloverRequest(token(context.auth), merchantPath(props.merchantId, `/payments/${encodeURIComponent(props.paymentId)}`))
  },
})

const listCustomersAction = createAction({
  name: 'list_customers',
  displayName: 'List Customers',
  description: 'List Clover customers. PII is returned according to the connected app scopes.',
  requireAuth: true,
  props: { merchantId: merchantIdProp, limit: limitProp, offset: offsetProp },
  async run(context) {
    const props = context.propsValue as { merchantId: string; limit?: number; offset?: number }
    return cloverRequest(token(context.auth), merchantPath(props.merchantId, `/customers${query({ limit: props.limit ?? 50, offset: props.offset ?? 0 })}`))
  },
})

const getCustomerAction = createAction({
  name: 'get_customer',
  displayName: 'Get Customer',
  description: 'Get one customer by exact customer ID.',
  requireAuth: true,
  props: {
    merchantId: merchantIdProp,
    customerId: Property.ShortText({ displayName: 'Customer ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { merchantId: string; customerId: string }
    return cloverRequest(token(context.auth), merchantPath(props.merchantId, `/customers/${encodeURIComponent(props.customerId)}`))
  },
})

const createCustomerAction = createAction({
  name: 'create_customer',
  displayName: 'Create Customer',
  description: 'Create a Clover customer using explicitly provided contact fields.',
  requireAuth: true,
  props: {
    merchantId: merchantIdProp,
    firstName: Property.ShortText({ displayName: 'First Name', required: false }),
    lastName: Property.ShortText({ displayName: 'Last Name', required: false }),
    emailAddress: Property.ShortText({ displayName: 'Email Address', required: false }),
    phoneNumber: Property.ShortText({ displayName: 'Phone Number', required: false }),
    confirmCreate: Property.Checkbox({ displayName: 'Confirm Create', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { merchantId: string; firstName?: string; lastName?: string; emailAddress?: string; phoneNumber?: string; confirmCreate?: boolean }
    requireConfirm(props.confirmCreate, 'Creating a Clover customer')
    const body: JsonObject = { firstName: props.firstName, lastName: props.lastName }
    if (props.emailAddress) body.emailAddresses = [{ emailAddress: props.emailAddress }]
    if (props.phoneNumber) body.phoneNumbers = [{ phoneNumber: props.phoneNumber }]
    return cloverRequest(token(context.auth), merchantPath(props.merchantId, '/customers'), 'POST', body)
  },
})

const refundPaymentAction = createAction({
  name: 'refund_payment',
  displayName: 'Refund Payment',
  description: 'Refund a payment by exact payment ID. Requires confirmation and optional minor-unit amount.',
  requireAuth: true,
  props: {
    merchantId: merchantIdProp,
    paymentId: Property.ShortText({ displayName: 'Payment ID', required: true }),
    amount: Property.Number({ displayName: 'Amount', description: 'Minor currency units. Leave empty only when Clover should refund the full eligible amount.', required: false }),
    fullRefund: Property.Checkbox({ displayName: 'Full Refund', description: 'Confirm that omitting Amount is intentional.', required: false, defaultValue: false }),
    confirmRefund: Property.Checkbox({ displayName: 'Confirm Refund', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { merchantId: string; paymentId: string; amount?: number; fullRefund?: boolean; confirmRefund?: boolean }
    requireConfirm(props.confirmRefund, 'Refunding a Clover payment')
    if (props.amount === undefined && props.fullRefund !== true) throw new Error('Set Amount or check Full Refund.')
    return cloverRequest(token(context.auth), merchantPath(props.merchantId, `/payments/${encodeURIComponent(props.paymentId)}/refunds`), 'POST', props.amount === undefined ? {} : { amount: props.amount })
  },
})

const newOrUpdatedOrdersTrigger = createTrigger({
  name: 'new_or_updated_orders',
  displayName: 'New or Updated Orders',
  description: 'Poll Clover orders and emit new or changed records after the initial baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    merchantId: merchantIdProp,
    limit: limitProp,
    modifiedTimeMin: Property.Number({ displayName: 'Modified Time Min', description: 'Optional Clover epoch-millisecond lower bound.', required: false }),
  },
  sampleData: { id: 'O123', modifiedTime: 1760000000000, _dedupe_key: 'clover:orders:O123:1760000000000' },
  async test(context) {
    return pollElements(context, 'orders', '/orders')
  },
  async onEnable(context) {
    await pollElements(context, 'orders', '/orders')
  },
  async onDisable() {},
  async run(context) {
    return pollElements(context, 'orders', '/orders')
  },
})

const newOrUpdatedItemsTrigger = createTrigger({
  name: 'new_or_updated_items',
  displayName: 'New or Updated Items',
  description: 'Poll Clover inventory items and emit new or changed records after the initial baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: { merchantId: merchantIdProp, limit: limitProp },
  sampleData: { id: 'I123', name: 'Example item', _dedupe_key: 'clover:items:I123:1760000000000' },
  async test(context) {
    return pollElements(context, 'items', '/items')
  },
  async onEnable(context) {
    await pollElements(context, 'items', '/items')
  },
  async onDisable() {},
  async run(context) {
    return pollElements(context, 'items', '/items')
  },
})

const newOrUpdatedPaymentsTrigger = createTrigger({
  name: 'new_or_updated_payments',
  displayName: 'New or Updated Payments',
  description: 'Poll Clover payments and emit new or changed records after the initial baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    merchantId: merchantIdProp,
    limit: limitProp,
    modifiedTimeMin: Property.Number({ displayName: 'Modified Time Min', required: false }),
  },
  sampleData: { id: 'P123', modifiedTime: 1760000000000, _dedupe_key: 'clover:payments:P123:1760000000000' },
  async test(context) {
    return pollElements(context, 'payments', '/payments')
  },
  async onEnable(context) {
    await pollElements(context, 'payments', '/payments')
  },
  async onDisable() {},
  async run(context) {
    return pollElements(context, 'payments', '/payments')
  },
})

export const clover = createPiece({
  displayName: 'Clover',
  description: 'Manage Clover merchants, inventory, orders, customers, and POS workflows.',
  auth: PieceAuth.OAuth2({
    displayName: 'Clover OAuth2',
    required: true,
    authUrl: 'https://www.clover.com/oauth/v2/authorize',
    tokenUrl: 'https://api.clover.com/oauth/v2/token',
    scope: [],
  }),
  minimumSupportedRelease: '0.0.1',
  logoUrl: 'https://weavz.io/integrations/clover.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  actions: [
    getMerchantAction,
    listItemsAction,
    getItemAction,
    createItemAction,
    updateItemAction,
    listOrdersAction,
    getOrderAction,
    createOrderAction,
    updateOrderAction,
    closeOrderAction,
    listPaymentsAction,
    getPaymentAction,
    listCustomersAction,
    getCustomerAction,
    createCustomerAction,
    refundPaymentAction,
  ],
  triggers: [newOrUpdatedOrdersTrigger, newOrUpdatedItemsTrigger, newOrUpdatedPaymentsTrigger],
})
