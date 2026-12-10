import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import {
  baselineState,
  changedItems,
  customAuth,
  hasValue,
  JsonObject,
  jsonBodyProp,
  normalizeSubdomain,
  pageLimitProps,
  parseJsonObject,
  recordsFromResponse,
  requestJson,
  requiredString,
} from '../niche-regional-ops-common'

type BooqableAuth = {
  companySlug: string
  accessToken: string
}

function auth(authInput: unknown): BooqableAuth {
  const props = customAuth<BooqableAuth>(authInput, 'Booqable authentication')
  return {
    companySlug: normalizeSubdomain(props.companySlug, 'Booqable company slug'),
    accessToken: requiredString(props.accessToken, 'Booqable access token'),
  }
}

function url(authInput: unknown, path: string, query: JsonObject = {}): string {
  const { companySlug } = auth(authInput)
  const result = new URL(`https://${companySlug}.booqable.com/api/4${path}`)
  for (const [key, value] of Object.entries(query)) {
    if (!hasValue(value)) continue
    result.searchParams.set(key, String(value))
  }
  return result.toString()
}

async function booqableRequest(authInput: unknown, path: string, method = 'GET', body?: JsonObject, query?: JsonObject) {
  const { accessToken } = auth(authInput)
  return requestJson('Booqable', url(authInput, path, query), {
    method,
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: body ? JSON.stringify(body) : undefined,
  })
}

const listOrdersAction = createAction({
  name: 'list_orders',
  displayName: 'List Orders',
  description: 'List rental orders with bounded pagination. Add status/date filters to avoid broad customer exports.',
  requireAuth: true,
  props: {
    status: Property.ShortText({ displayName: 'Status', description: 'Optional order status filter, for example reserved, started, stopped, canceled, or archived.', required: false }),
    updatedAfter: Property.ShortText({ displayName: 'Updated After', description: 'ISO timestamp lower bound for filter[updated_at][gte].', required: false }),
    include: Property.ShortText({ displayName: 'Include', description: 'Comma-separated includes, for example customer or lines.', required: false }),
    page: pageLimitProps.page,
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 25 }),
  },
  async run(context) {
    const props = context.propsValue as { status?: string; updatedAfter?: string; include?: string; page?: number; pageSize?: number }
    return booqableRequest(context.auth, '/orders', 'GET', undefined, {
      include: props.include,
      'filter[status]': props.status,
      'filter[updated_at][gte]': props.updatedAfter,
      'page[number]': props.page ?? 1,
      'page[size]': props.pageSize ?? 25,
      sort: '-updated_at',
    })
  },
})

const getOrderAction = createAction({
  name: 'get_order',
  displayName: 'Get Order',
  description: 'Fetch one Booqable rental order. Include customer/lines only when the workflow needs those details.',
  requireAuth: true,
  props: {
    orderId: Property.ShortText({ displayName: 'Order ID', required: true }),
    include: Property.ShortText({ displayName: 'Include', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { orderId: string; include?: string }
    return booqableRequest(context.auth, `/orders/${encodeURIComponent(props.orderId)}`, 'GET', undefined, { include: props.include })
  },
})

const createOrderAction = createAction({
  name: 'create_order',
  displayName: 'Create Order',
  description: 'Create a Booqable rental order. Body should use documented JSON:API data attributes such as starts_at, stops_at, customer_id, and status.',
  requireAuth: true,
  props: jsonBodyProp,
  async run(context) {
    return booqableRequest(context.auth, '/orders', 'POST', parseJsonObject((context.propsValue as { body?: unknown }).body, 'Order body'))
  },
})

const updateOrderAction = createAction({
  name: 'update_order',
  displayName: 'Update Order',
  description: 'Update one Booqable order using documented JSON:API attributes.',
  requireAuth: true,
  props: {
    orderId: Property.ShortText({ displayName: 'Order ID', required: true }),
    ...jsonBodyProp,
  },
  async run(context) {
    const props = context.propsValue as { orderId: string; body?: unknown }
    return booqableRequest(context.auth, `/orders/${encodeURIComponent(props.orderId)}`, 'PATCH', parseJsonObject(props.body, 'Order body'))
  },
})

const orderStatusTransitionAction = createAction({
  name: 'create_order_status_transition',
  displayName: 'Create Order Status Transition',
  description: 'Transition a rental order status through Booqable order_status_transitions, for example reserve, start, stop, cancel, or archive when supported by the account workflow.',
  requireAuth: true,
  props: {
    orderId: Property.ShortText({ displayName: 'Order ID', required: true }),
    transitionTo: Property.ShortText({ displayName: 'Transition To', description: 'Target transition/status from Booqable docs/account workflow.', required: true }),
    transitionFrom: Property.ShortText({ displayName: 'Transition From', required: false }),
    body: Property.Json({ displayName: 'Additional Body Attributes', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { orderId: string; transitionTo: string; transitionFrom?: string; body?: unknown }
    const extra = parseJsonObject(props.body, 'Additional body attributes')
    return booqableRequest(context.auth, '/order_status_transitions', 'POST', {
      data: {
        type: 'order_status_transitions',
        attributes: {
          order_id: props.orderId,
          transition_to: props.transitionTo,
          ...(props.transitionFrom ? { transition_from: props.transitionFrom } : {}),
          ...extra,
        },
      },
    })
  },
})

const bookProductsAction = createAction({
  name: 'book_order_products',
  displayName: 'Book Order Products',
  description: 'Book products or stock items onto an order with Booqable order_fulfillments. This allocates inventory; provide the exact documented action body.',
  requireAuth: true,
  props: jsonBodyProp,
  async run(context) {
    return booqableRequest(context.auth, '/order_fulfillments', 'POST', parseJsonObject((context.propsValue as { body?: unknown }).body, 'Order fulfillment body'))
  },
})

const createCustomerAction = createAction({
  name: 'create_customer',
  displayName: 'Create Customer',
  description: 'Create a customer. Customer bodies are PII-heavy; provide only fields required for the rental workflow.',
  requireAuth: true,
  props: jsonBodyProp,
  async run(context) {
    return booqableRequest(context.auth, '/customers', 'POST', parseJsonObject((context.propsValue as { body?: unknown }).body, 'Customer body'))
  },
})

const listCustomersAction = createAction({
  name: 'list_customers',
  displayName: 'List Customers',
  description: 'Search customers with bounded pagination. Prefer q/status filters before using detail actions.',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Search Query', description: 'Filter value for filter[q].', required: false }),
    status: Property.ShortText({ displayName: 'Status', required: false }),
    ...pageLimitProps,
  },
  async run(context) {
    const props = context.propsValue as { query?: string; status?: string; page?: number; limit?: number }
    return booqableRequest(context.auth, '/customers', 'GET', undefined, {
      'filter[q]': props.query,
      'filter[status]': props.status,
      'page[number]': props.page ?? 1,
      'page[size]': props.limit ?? 50,
    })
  },
})

const orderPollingTrigger = createTrigger({
  name: 'order_created_or_updated',
  displayName: 'Order Created or Updated',
  description: 'Poll recent Booqable orders after an initial baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    status: Property.ShortText({ displayName: 'Status', required: false }),
  },
  sampleData: { id: '54808378-a247-4715-89f6-0a8da2e7ad62', type: 'orders', attributes: { updated_at: '2026-06-22T00:00:00Z' } },
  async onEnable(context) {
    const result = await booqableRequest(context.auth, '/orders', 'GET', undefined, { 'page[size]': 50, sort: '-updated_at' })
    await baselineState(context, 'booqable:orders', recordsFromResponse(result))
  },
  async onDisable(context) {
    await context.store.delete('booqable:orders')
  },
  async run(context) {
    const props = context.propsValue as { status?: string }
    const result = await booqableRequest(context.auth, '/orders', 'GET', undefined, {
      'filter[status]': props.status,
      'page[size]': 50,
      sort: '-updated_at',
    })
    return changedItems(context, 'booqable:orders', recordsFromResponse(result))
  },
})

export const booqable = createPiece({
  displayName: 'Booqable',
  description: 'Equipment rental operations for orders, inventory booking, customers, and rental lifecycle transitions.',
  logoUrl: 'https://weavz.io/integrations/booqable.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE, PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.CustomAuth({
    description: 'Use a Booqable access token from account settings. The company slug is the subdomain in https://{company}.booqable.com.',
    required: true,
    props: {
      companySlug: Property.ShortText({ displayName: 'Company Slug', required: true }),
      accessToken: PieceAuth.SecretText({ displayName: 'Access Token', required: true }),
    },
  }),
  actions: [
    listOrdersAction,
    getOrderAction,
    createOrderAction,
    updateOrderAction,
    orderStatusTransitionAction,
    bookProductsAction,
    listCustomersAction,
    createCustomerAction,
  ],
  triggers: [orderPollingTrigger],
})
