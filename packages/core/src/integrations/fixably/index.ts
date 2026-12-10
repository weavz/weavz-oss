import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import {
  appendQuery,
  baselineState,
  changedItems,
  customAuth,
  JsonObject,
  jsonBodyProp,
  normalizePublicOrigin,
  pageLimitProps,
  parseJsonObject,
  recordsFromResponse,
  requestJson,
  requiredString,
} from '../niche-regional-ops-common'

type FixablyAuth = {
  baseUrl: string
  authorization: string
}

type FixablyAuthProps = {
  baseUrl: string
  credentialType?: 'api_key' | 'bearer_token'
  token?: string
  bearerToken?: string
  apiKey?: string
}

function normalizeTenantBaseUrl(baseUrl: unknown): string {
  const origin = normalizePublicOrigin(baseUrl, 'Fixably tenant URL')
  if (!origin.endsWith('.fixably.com')) throw new Error('Fixably tenant URL must be a public *.fixably.com origin.')
  return `${origin}/api/v3`
}

function bearerAuthorization(tokenInput: unknown): string {
  const token = requiredString(tokenInput, 'Fixably OAuth bearer token')
  return token.toLowerCase().startsWith('bearer ') ? token : `Bearer ${token}`
}

function apiKeyAuthorization(apiKeyInput: unknown): string {
  return requiredString(apiKeyInput, 'Fixably API key')
}

const fixablyAuth = PieceAuth.CustomAuth({
  displayName: 'Fixably API Key or Bearer Token',
  description: 'Use a Fixably API key, or paste an already-issued OAuth bearer token. Managed OAuth setup is tracked separately until Fixably token exchange details are provider-verified.',
  required: true,
  props: {
    baseUrl: Property.ShortText({ displayName: 'Tenant URL', description: 'Your Fixably tenant URL, for example https://demo.fixably.com.', required: true }),
    credentialType: Property.StaticDropdown({
      displayName: 'Credential Type',
      required: true,
      defaultValue: 'api_key',
      options: {
        options: [
          { label: 'API Key', value: 'api_key' },
          { label: 'OAuth Bearer Token', value: 'bearer_token' },
        ],
      },
    }),
    token: PieceAuth.SecretText({ displayName: 'API Key or Bearer Token', description: 'Fixably API key from User Settings > Integrations > API, or an already-issued OAuth bearer token. The Bearer prefix is optional for bearer tokens.', required: true }),
  },
})

function auth(authInput: unknown): FixablyAuth {
  const props = customAuth<FixablyAuthProps>(authInput, 'Fixably authentication')
  const baseUrl = normalizeTenantBaseUrl(props.baseUrl)
  const credentialType = props.credentialType ?? (props.bearerToken ? 'bearer_token' : 'api_key')
  const token = props.token ?? props.bearerToken ?? props.apiKey
  if (credentialType === 'bearer_token') {
    return {
      baseUrl,
      authorization: bearerAuthorization(token),
    }
  }
  return {
    baseUrl,
    authorization: apiKeyAuthorization(token),
  }
}

async function fixablyRequest(authInput: unknown, path: string, method = 'GET', body?: JsonObject, query?: JsonObject) {
  const details = auth(authInput)
  const url = new URL(`${details.baseUrl}${path}`)
  appendQuery(url, query)
  return requestJson('Fixably', url.toString(), {
    method,
    headers: {
      Accept: 'application/json',
      Authorization: details.authorization,
      'Content-Type': 'application/json',
    },
    body: body ? JSON.stringify(body) : undefined,
  })
}

const listOrdersAction = createAction({
  name: 'list_orders',
  displayName: 'List Orders',
  description: 'List Fixably repair orders with bounded pagination and optional q search.',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Search Query', description: 'Fixably q syntax, for example isClosed:false or createdAt:[2026-01-01,].', required: false }),
    expand: Property.ShortText({ displayName: 'Expand', description: 'Comma-separated expansions such as customer,device,lines(items).', required: false }),
    ...pageLimitProps,
  },
  async run(context) {
    const props = context.propsValue as { query?: string; expand?: string; page?: number; limit?: number }
    return fixablyRequest(context.auth, '/orders', 'GET', undefined, {
      q: props.query,
      expand: props.expand,
      page: props.page ?? 1,
      limit: props.limit ?? 50,
    })
  },
})

const getOrderAction = createAction({
  name: 'get_order',
  displayName: 'Get Order',
  description: 'Fetch one Fixably order. Expanding customer/device/lines can return sensitive repair details.',
  requireAuth: true,
  props: {
    orderId: Property.ShortText({ displayName: 'Order ID', required: true }),
    expand: Property.ShortText({ displayName: 'Expand', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { orderId: string; expand?: string }
    return fixablyRequest(context.auth, `/orders/${encodeURIComponent(props.orderId)}`, 'GET', undefined, { expand: props.expand })
  },
})

const createOrderAction = createAction({
  name: 'create_order',
  displayName: 'Create Order',
  description: 'Create a Fixably repair order using the official JSON body.',
  requireAuth: true,
  props: jsonBodyProp,
  async run(context) {
    return fixablyRequest(context.auth, '/orders', 'POST', parseJsonObject((context.propsValue as { body?: unknown }).body, 'Order body'))
  },
})

const updateOrderAction = createAction({
  name: 'update_order',
  displayName: 'Update Order',
  description: 'Update a Fixably order by exact ID.',
  requireAuth: true,
  props: {
    orderId: Property.ShortText({ displayName: 'Order ID', required: true }),
    ...jsonBodyProp,
  },
  async run(context) {
    const props = context.propsValue as { orderId: string; body?: unknown }
    return fixablyRequest(context.auth, `/orders/${encodeURIComponent(props.orderId)}`, 'PATCH', parseJsonObject(props.body, 'Order body'))
  },
})

function orderLifecycleAction(name: string, displayName: string, suffix: string, description: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      orderId: Property.ShortText({ displayName: 'Order ID', required: true }),
      body: Property.Json({ displayName: 'Request Body', required: false }),
    },
    async run(context) {
      const props = context.propsValue as { orderId: string; body?: unknown }
      return fixablyRequest(context.auth, `/orders/${encodeURIComponent(props.orderId)}/${suffix}`, 'POST', parseJsonObject(props.body, 'Request body'))
    },
  })
}

const createOrderLineAction = createAction({
  name: 'create_order_line',
  displayName: 'Create Order Line',
  description: 'Add a product or service line to a Fixably order.',
  requireAuth: true,
  props: {
    orderId: Property.ShortText({ displayName: 'Order ID', required: true }),
    ...jsonBodyProp,
  },
  async run(context) {
    const props = context.propsValue as { orderId: string; body?: unknown }
    return fixablyRequest(context.auth, `/orders/${encodeURIComponent(props.orderId)}/lines`, 'POST', parseJsonObject(props.body, 'Order line body'))
  },
})

const deleteOrderLineAction = createAction({
  name: 'delete_order_line',
  displayName: 'Delete Order Line',
  description: 'Delete one Fixably order line by exact order and line IDs.',
  requireAuth: true,
  props: {
    orderId: Property.ShortText({ displayName: 'Order ID', required: true }),
    lineId: Property.ShortText({ displayName: 'Line ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { orderId: string; lineId: string }
    return fixablyRequest(context.auth, `/orders/${encodeURIComponent(props.orderId)}/lines/${encodeURIComponent(props.lineId)}`, 'DELETE')
  },
})

const chargeInvoiceAction = createAction({
  name: 'charge_invoice',
  displayName: 'Charge Invoice',
  description: 'Charge a Fixably invoice using the documented invoice charge endpoint. This is money-moving and should be approval-gated.',
  requireAuth: true,
  props: {
    invoiceId: Property.ShortText({ displayName: 'Invoice ID', required: true }),
    ...jsonBodyProp,
  },
  async run(context) {
    const props = context.propsValue as { invoiceId: string; body?: unknown }
    return fixablyRequest(context.auth, `/invoices/${encodeURIComponent(props.invoiceId)}/charge`, 'POST', parseJsonObject(props.body, 'Charge body'))
  },
})

function resourceActions(resource: 'customers' | 'devices', label: string) {
  return [
    createAction({
      name: `list_${resource}`,
      displayName: `List ${label}s`,
      description: `List Fixably ${label.toLowerCase()} records with bounded pagination.`,
      requireAuth: true,
      props: { query: Property.ShortText({ displayName: 'Search Query', required: false }), ...pageLimitProps },
      async run(context) {
        const props = context.propsValue as { query?: string; page?: number; limit?: number }
        return fixablyRequest(context.auth, `/${resource}`, 'GET', undefined, { q: props.query, page: props.page ?? 1, limit: props.limit ?? 50 })
      },
    }),
    createAction({
      name: `create_${label.toLowerCase()}`,
      displayName: `Create ${label}`,
      description: `Create a Fixably ${label.toLowerCase()}.`,
      requireAuth: true,
      props: jsonBodyProp,
      async run(context) {
        return fixablyRequest(context.auth, `/${resource}`, 'POST', parseJsonObject((context.propsValue as { body?: unknown }).body, `${label} body`))
      },
    }),
  ]
}

const orderPollingTrigger = createTrigger({
  name: 'order_created_or_updated',
  displayName: 'Order Created or Updated',
  description: 'Poll Fixably repair orders after an initial baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Search Query', description: 'Optional q filter, for example isClosed:false.', required: false }),
  },
  sampleData: { id: 20000000, createdAt: '2026-06-22T00:00:00Z' },
  async onEnable(context) {
    const result = await fixablyRequest(context.auth, '/orders', 'GET', undefined, { page: 1, limit: 50 })
    await baselineState(context, 'fixably:orders', recordsFromResponse(result, ['items']))
  },
  async onDisable(context) {
    await context.store.delete('fixably:orders')
  },
  async run(context) {
    const props = context.propsValue as { query?: string }
    const result = await fixablyRequest(context.auth, '/orders', 'GET', undefined, { q: props.query, page: 1, limit: 50 })
    return changedItems(context, 'fixably:orders', recordsFromResponse(result, ['items']))
  },
})

export const fixably = createPiece({
  displayName: 'Fixably',
  description: 'Repair and refurbishment operations for orders, devices, customers, order lines, dispatch, closeout, and invoice charging.',
  logoUrl: 'https://weavz.io/integrations/fixably.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE, PieceCategory.CUSTOMER_SUPPORT],
  auth: fixablyAuth,
  actions: [
    listOrdersAction,
    getOrderAction,
    createOrderAction,
    updateOrderAction,
    orderLifecycleAction('close_order', 'Close Order', 'close', 'Close a Fixably repair order.'),
    orderLifecycleAction('dispatch_order', 'Dispatch Order', 'dispatch', 'Dispatch a Fixably order.'),
    orderLifecycleAction('create_order_invoice', 'Create Order Invoice', 'invoice', 'Create an invoice for a Fixably order.'),
    createOrderLineAction,
    deleteOrderLineAction,
    chargeInvoiceAction,
    ...resourceActions('customers', 'Customer'),
    ...resourceActions('devices', 'Device'),
  ],
  triggers: [orderPollingTrigger],
})
