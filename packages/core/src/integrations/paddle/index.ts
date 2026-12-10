import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { customAuthProps, secretTextValue } from '../auth-helpers'

type PaddleAuth = {
  apiKey: string
  environment?: 'live' | 'sandbox'
}

const PADDLE_API_BASE_URLS: Record<'live' | 'sandbox', string> = {
  live: 'https://api.paddle.com',
  sandbox: 'https://sandbox-api.paddle.com',
}

function getPaddleAuth(auth: unknown): PaddleAuth {
  if (typeof auth === 'string' || (auth && typeof auth === 'object' && !Array.isArray(auth) && 'secret_text' in auth)) {
    return { apiKey: secretTextValue(auth, 'Paddle API key'), environment: 'live' }
  }
  const props = customAuthProps<PaddleAuth>(auth, 'Paddle authentication')
  if (!props.apiKey) throw new Error('Paddle API key is required.')
  return { apiKey: props.apiKey, environment: props.environment === 'sandbox' ? 'sandbox' : 'live' }
}

function clampPageSize(value: unknown, defaultValue: number, max: number): number {
  const parsed = typeof value === 'number' && Number.isFinite(value) ? Math.floor(value) : defaultValue
  return Math.min(Math.max(parsed, 1), max)
}

function addOptionalParam(params: URLSearchParams, key: string, value: unknown): void {
  if (typeof value === 'string' && value.trim().length > 0) {
    params.set(key, value.trim())
  }
}

function buildQuery(params: URLSearchParams): string {
  const query = params.toString()
  return query ? `?${query}` : ''
}

async function paddleRequest(auth: PaddleAuth, path: string) {
  const response = await fetch(`${PADDLE_API_BASE_URLS[auth.environment || 'live']}${path}`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${auth.apiKey}`,
      Accept: 'application/json',
    },
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) {
    throw new Error(`Paddle API error (${response.status}): ${text}`)
  }
  return data
}

const productStatus = Property.StaticDropdown({
  displayName: 'Status',
  required: false,
  options: {
    options: [
      { label: 'Active', value: 'active' },
      { label: 'Archived', value: 'archived' },
    ],
  },
})

const listProductsAction = createAction({
  name: 'list_products',
  displayName: 'List Products',
  description: 'List Paddle catalog products with cursor pagination and optional price expansion.',
  requireAuth: true,
  props: {
    status: productStatus,
    includePrices: Property.Checkbox({ displayName: 'Include Prices', required: false, defaultValue: false }),
    after: Property.ShortText({ displayName: 'After Cursor', description: 'Paddle ID from meta.pagination.next.', required: false }),
    perPage: Property.Number({ displayName: 'Page Size', description: '1-200 results.', required: false, defaultValue: 50 }),
    orderBy: Property.StaticDropdown({
      displayName: 'Order By',
      required: false,
      defaultValue: 'id[DESC]',
      options: {
        options: [
          { label: 'Newest first', value: 'id[DESC]' },
          { label: 'Oldest first', value: 'id[ASC]' },
          { label: 'Name A-Z', value: 'name[ASC]' },
          { label: 'Name Z-A', value: 'name[DESC]' },
          { label: 'Recently updated', value: 'updated_at[DESC]' },
        ],
      },
    }),
  },
  async run(context) {
    const { status, includePrices, after, perPage, orderBy } = context.propsValue as unknown as {
      status?: string
      includePrices?: boolean
      after?: string
      perPage?: number
      orderBy?: string
    }
    const params = new URLSearchParams()
    params.set('per_page', String(clampPageSize(perPage, 50, 200)))
    addOptionalParam(params, 'status', status)
    addOptionalParam(params, 'after', after)
    addOptionalParam(params, 'order_by', orderBy)
    if (includePrices) params.set('include', 'prices')
    return paddleRequest(getPaddleAuth(context.auth), `/products${buildQuery(params)}`)
  },
})

const getProductAction = createAction({
  name: 'get_product',
  displayName: 'Get Product',
  description: 'Get one Paddle product by ID, optionally including related prices.',
  requireAuth: true,
  props: {
    productId: Property.ShortText({ displayName: 'Product ID', required: true }),
    includePrices: Property.Checkbox({ displayName: 'Include Prices', required: false, defaultValue: false }),
  },
  async run(context) {
    const { productId, includePrices } = context.propsValue as unknown as { productId: string; includePrices?: boolean }
    const params = new URLSearchParams()
    if (includePrices) params.set('include', 'prices')
    return paddleRequest(getPaddleAuth(context.auth), `/products/${encodeURIComponent(productId)}${buildQuery(params)}`)
  },
})

const listPricesAction = createAction({
  name: 'list_prices',
  displayName: 'List Prices',
  description: 'List Paddle prices with optional product and status filters.',
  requireAuth: true,
  props: {
    productId: Property.ShortText({ displayName: 'Product ID', required: false }),
    status: productStatus,
    after: Property.ShortText({ displayName: 'After Cursor', description: 'Paddle ID from meta.pagination.next.', required: false }),
    perPage: Property.Number({ displayName: 'Page Size', description: '1-200 results.', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const { productId, status, after, perPage } = context.propsValue as unknown as {
      productId?: string
      status?: string
      after?: string
      perPage?: number
    }
    const params = new URLSearchParams()
    params.set('per_page', String(clampPageSize(perPage, 50, 200)))
    addOptionalParam(params, 'product_id', productId)
    addOptionalParam(params, 'status', status)
    addOptionalParam(params, 'after', after)
    return paddleRequest(getPaddleAuth(context.auth), `/prices${buildQuery(params)}`)
  },
})

const listCustomersAction = createAction({
  name: 'list_customers',
  displayName: 'List Customers',
  description: 'Search or list Paddle customers without creating or updating billing records.',
  requireAuth: true,
  props: {
    email: Property.ShortText({ displayName: 'Email', description: 'Exact email match.', required: false }),
    search: Property.ShortText({ displayName: 'Search', description: 'Search id, name, and email fields.', required: false }),
    status: productStatus,
    after: Property.ShortText({ displayName: 'After Cursor', description: 'Paddle ID from meta.pagination.next.', required: false }),
    perPage: Property.Number({ displayName: 'Page Size', description: '1-200 results.', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const { email, search, status, after, perPage } = context.propsValue as unknown as {
      email?: string
      search?: string
      status?: string
      after?: string
      perPage?: number
    }
    const params = new URLSearchParams()
    params.set('per_page', String(clampPageSize(perPage, 50, 200)))
    addOptionalParam(params, 'email', email)
    addOptionalParam(params, 'search', search)
    addOptionalParam(params, 'status', status)
    addOptionalParam(params, 'after', after)
    return paddleRequest(getPaddleAuth(context.auth), `/customers${buildQuery(params)}`)
  },
})

const getCustomerAction = createAction({
  name: 'get_customer',
  displayName: 'Get Customer',
  description: 'Get a Paddle customer by ID.',
  requireAuth: true,
  props: {
    customerId: Property.ShortText({ displayName: 'Customer ID', required: true }),
  },
  async run(context) {
    const { customerId } = context.propsValue as unknown as { customerId: string }
    return paddleRequest(getPaddleAuth(context.auth), `/customers/${encodeURIComponent(customerId)}`)
  },
})

const listSubscriptionsAction = createAction({
  name: 'list_subscriptions',
  displayName: 'List Subscriptions',
  description: 'List Paddle subscriptions with status, customer, and price filters.',
  requireAuth: true,
  props: {
    status: Property.StaticDropdown({
      displayName: 'Status',
      required: false,
      options: {
        options: [
          { label: 'Active', value: 'active' },
          { label: 'Canceled', value: 'canceled' },
          { label: 'Past Due', value: 'past_due' },
          { label: 'Paused', value: 'paused' },
          { label: 'Trialing', value: 'trialing' },
        ],
      },
    }),
    customerId: Property.ShortText({ displayName: 'Customer ID', required: false }),
    priceId: Property.ShortText({ displayName: 'Price ID', required: false }),
    after: Property.ShortText({ displayName: 'After Cursor', description: 'Paddle ID from meta.pagination.next.', required: false }),
    perPage: Property.Number({ displayName: 'Page Size', description: '1-200 results.', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const { status, customerId, priceId, after, perPage } = context.propsValue as unknown as {
      status?: string
      customerId?: string
      priceId?: string
      after?: string
      perPage?: number
    }
    const params = new URLSearchParams()
    params.set('per_page', String(clampPageSize(perPage, 50, 200)))
    addOptionalParam(params, 'status', status)
    addOptionalParam(params, 'customer_id', customerId)
    addOptionalParam(params, 'price_id', priceId)
    addOptionalParam(params, 'after', after)
    return paddleRequest(getPaddleAuth(context.auth), `/subscriptions${buildQuery(params)}`)
  },
})

const getSubscriptionAction = createAction({
  name: 'get_subscription',
  displayName: 'Get Subscription',
  description: 'Get a specific Paddle subscription by ID.',
  requireAuth: true,
  props: {
    subscriptionId: Property.ShortText({ displayName: 'Subscription ID', required: true }),
    includeNextTransaction: Property.Checkbox({ displayName: 'Include Next Transaction', required: false, defaultValue: false }),
  },
  async run(context) {
    const { subscriptionId, includeNextTransaction } = context.propsValue as unknown as {
      subscriptionId: string
      includeNextTransaction?: boolean
    }
    const params = new URLSearchParams()
    if (includeNextTransaction) params.set('include', 'next_transaction')
    return paddleRequest(getPaddleAuth(context.auth), `/subscriptions/${encodeURIComponent(subscriptionId)}${buildQuery(params)}`)
  },
})

const listTransactionsAction = createAction({
  name: 'list_transactions',
  displayName: 'List Transactions',
  description: 'List Paddle transactions for reconciliation without creating or modifying charges.',
  requireAuth: true,
  props: {
    status: Property.StaticDropdown({
      displayName: 'Status',
      required: false,
      options: {
        options: [
          { label: 'Draft', value: 'draft' },
          { label: 'Ready', value: 'ready' },
          { label: 'Billed', value: 'billed' },
          { label: 'Paid', value: 'paid' },
          { label: 'Completed', value: 'completed' },
          { label: 'Canceled', value: 'canceled' },
          { label: 'Past Due', value: 'past_due' },
        ],
      },
    }),
    customerId: Property.ShortText({ displayName: 'Customer ID', required: false }),
    subscriptionId: Property.ShortText({ displayName: 'Subscription ID', required: false }),
    after: Property.ShortText({ displayName: 'After Cursor', description: 'Paddle ID from meta.pagination.next.', required: false }),
    perPage: Property.Number({ displayName: 'Page Size', description: '1-30 results for transactions.', required: false, defaultValue: 30 }),
  },
  async run(context) {
    const { status, customerId, subscriptionId, after, perPage } = context.propsValue as unknown as {
      status?: string
      customerId?: string
      subscriptionId?: string
      after?: string
      perPage?: number
    }
    const params = new URLSearchParams()
    params.set('per_page', String(clampPageSize(perPage, 30, 30)))
    addOptionalParam(params, 'status', status)
    addOptionalParam(params, 'customer_id', customerId)
    addOptionalParam(params, 'subscription_id', subscriptionId)
    addOptionalParam(params, 'after', after)
    return paddleRequest(getPaddleAuth(context.auth), `/transactions${buildQuery(params)}`)
  },
})

const getTransactionAction = createAction({
  name: 'get_transaction',
  displayName: 'Get Transaction',
  description: 'Get one Paddle transaction by ID.',
  requireAuth: true,
  props: {
    transactionId: Property.ShortText({ displayName: 'Transaction ID', required: true }),
  },
  async run(context) {
    const { transactionId } = context.propsValue as unknown as { transactionId: string }
    return paddleRequest(getPaddleAuth(context.auth), `/transactions/${encodeURIComponent(transactionId)}`)
  },
})

export const paddle = createPiece({
  displayName: 'Paddle',
  description: 'Payment infrastructure and merchant-of-record billing for SaaS companies.',
  logoUrl: 'https://weavz.io/integrations/paddle.svg',
  authors: [],
  categories: [PieceCategory.PAYMENT_PROCESSING],
  auth: PieceAuth.CustomAuth({
    displayName: 'Paddle API Key',
    description: 'Your Paddle server-side API key and environment.',
    required: true,
    props: {
      apiKey: PieceAuth.SecretText({ displayName: 'API Key', required: true }),
      environment: Property.StaticDropdown({
        displayName: 'Environment',
        required: false,
        defaultValue: 'live',
        options: {
          options: [
            { label: 'Live', value: 'live' },
            { label: 'Sandbox', value: 'sandbox' },
          ],
        },
      }),
    },
  }),
  actions: [
    listProductsAction,
    getProductAction,
    listPricesAction,
    listCustomersAction,
    getCustomerAction,
    listSubscriptionsAction,
    getSubscriptionAction,
    listTransactionsAction,
    getTransactionAction,
  ],
  triggers: [],
})
