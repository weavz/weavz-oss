import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

const LEMON_SQUEEZY_API_BASE_URL = 'https://api.lemonsqueezy.com/v1'

function clampPageSize(value: unknown): number {
  const parsed = typeof value === 'number' && Number.isFinite(value) ? Math.floor(value) : 10
  return Math.min(Math.max(parsed, 1), 100)
}

function clampPageNumber(value: unknown): number {
  const parsed = typeof value === 'number' && Number.isFinite(value) ? Math.floor(value) : 1
  return Math.max(parsed, 1)
}

function addOptionalParam(params: URLSearchParams, key: string, value: unknown): void {
  if (typeof value === 'string' && value.trim().length > 0) {
    params.set(key, value.trim())
  }
}

function addPagination(params: URLSearchParams, pageNumber: unknown, pageSize: unknown): void {
  params.set('page[number]', String(clampPageNumber(pageNumber)))
  params.set('page[size]', String(clampPageSize(pageSize)))
}

function buildQuery(params: URLSearchParams): string {
  const query = params.toString()
  return query ? `?${query}` : ''
}

async function lemonSqueezyRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${LEMON_SQUEEZY_API_BASE_URL}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.api+json',
      'Content-Type': 'application/vnd.api+json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) {
    throw new Error(`Lemon Squeezy API error (${response.status}): ${text}`)
  }
  return data
}

const pageProps = {
  pageNumber: Property.Number({ displayName: 'Page Number', required: false, defaultValue: 1 }),
  pageSize: Property.Number({ displayName: 'Page Size', description: '1-100 results.', required: false, defaultValue: 10 }),
}

const listStoresAction = createAction({
  name: 'list_stores',
  displayName: 'List Stores',
  description: 'List Lemon Squeezy stores available to the API key.',
  requireAuth: true,
  props: pageProps,
  async run(context) {
    const { pageNumber, pageSize } = context.propsValue as unknown as { pageNumber?: number; pageSize?: number }
    const params = new URLSearchParams()
    addPagination(params, pageNumber, pageSize)
    return lemonSqueezyRequest(secretTextValue(context.auth, 'Lemon Squeezy API key'), `/stores${buildQuery(params)}`)
  },
})

const listProductsAction = createAction({
  name: 'list_products',
  displayName: 'List Products',
  description: 'List Lemon Squeezy products, optionally scoped to a store.',
  requireAuth: true,
  props: {
    storeId: Property.ShortText({ displayName: 'Store ID', required: false }),
    ...pageProps,
  },
  async run(context) {
    const { storeId, pageNumber, pageSize } = context.propsValue as unknown as {
      storeId?: string
      pageNumber?: number
      pageSize?: number
    }
    const params = new URLSearchParams()
    addOptionalParam(params, 'filter[store_id]', storeId)
    addPagination(params, pageNumber, pageSize)
    return lemonSqueezyRequest(secretTextValue(context.auth, 'Lemon Squeezy API key'), `/products${buildQuery(params)}`)
  },
})

const getProductAction = createAction({
  name: 'get_product',
  displayName: 'Get Product',
  description: 'Get a Lemon Squeezy product by ID.',
  requireAuth: true,
  props: {
    productId: Property.ShortText({ displayName: 'Product ID', required: true }),
  },
  async run(context) {
    const { productId } = context.propsValue as unknown as { productId: string }
    return lemonSqueezyRequest(secretTextValue(context.auth, 'Lemon Squeezy API key'), `/products/${encodeURIComponent(productId)}`)
  },
})

const listVariantsAction = createAction({
  name: 'list_variants',
  displayName: 'List Variants',
  description: 'List Lemon Squeezy variants, optionally scoped to a product.',
  requireAuth: true,
  props: {
    productId: Property.ShortText({ displayName: 'Product ID', required: false }),
    ...pageProps,
  },
  async run(context) {
    const { productId, pageNumber, pageSize } = context.propsValue as unknown as {
      productId?: string
      pageNumber?: number
      pageSize?: number
    }
    const params = new URLSearchParams()
    addOptionalParam(params, 'filter[product_id]', productId)
    addPagination(params, pageNumber, pageSize)
    return lemonSqueezyRequest(secretTextValue(context.auth, 'Lemon Squeezy API key'), `/variants${buildQuery(params)}`)
  },
})

const getVariantAction = createAction({
  name: 'get_variant',
  displayName: 'Get Variant',
  description: 'Get a Lemon Squeezy variant by ID.',
  requireAuth: true,
  props: {
    variantId: Property.ShortText({ displayName: 'Variant ID', required: true }),
  },
  async run(context) {
    const { variantId } = context.propsValue as unknown as { variantId: string }
    return lemonSqueezyRequest(secretTextValue(context.auth, 'Lemon Squeezy API key'), `/variants/${encodeURIComponent(variantId)}`)
  },
})

const listOrdersAction = createAction({
  name: 'list_orders',
  displayName: 'List Orders',
  description: 'List Lemon Squeezy orders for reconciliation.',
  requireAuth: true,
  props: {
    storeId: Property.ShortText({ displayName: 'Store ID', required: false }),
    userEmail: Property.ShortText({ displayName: 'User Email', description: 'Exact customer email filter.', required: false }),
    orderNumber: Property.ShortText({ displayName: 'Order Number', required: false }),
    ...pageProps,
  },
  async run(context) {
    const { storeId, userEmail, orderNumber, pageNumber, pageSize } = context.propsValue as unknown as {
      storeId?: string
      userEmail?: string
      orderNumber?: string
      pageNumber?: number
      pageSize?: number
    }
    const params = new URLSearchParams()
    addOptionalParam(params, 'filter[store_id]', storeId)
    addOptionalParam(params, 'filter[user_email]', userEmail)
    addOptionalParam(params, 'filter[order_number]', orderNumber)
    addPagination(params, pageNumber, pageSize)
    return lemonSqueezyRequest(secretTextValue(context.auth, 'Lemon Squeezy API key'), `/orders${buildQuery(params)}`)
  },
})

const getOrderAction = createAction({
  name: 'get_order',
  displayName: 'Get Order',
  description: 'Get a Lemon Squeezy order by ID.',
  requireAuth: true,
  props: {
    orderId: Property.ShortText({ displayName: 'Order ID', required: true }),
  },
  async run(context) {
    const { orderId } = context.propsValue as unknown as { orderId: string }
    return lemonSqueezyRequest(secretTextValue(context.auth, 'Lemon Squeezy API key'), `/orders/${encodeURIComponent(orderId)}`)
  },
})

const listSubscriptionsAction = createAction({
  name: 'list_subscriptions',
  displayName: 'List Subscriptions',
  description: 'List Lemon Squeezy subscriptions with safe filters.',
  requireAuth: true,
  props: {
    storeId: Property.ShortText({ displayName: 'Store ID', required: false }),
    productId: Property.ShortText({ displayName: 'Product ID', required: false }),
    variantId: Property.ShortText({ displayName: 'Variant ID', required: false }),
    userEmail: Property.ShortText({ displayName: 'User Email', description: 'Exact subscriber email filter.', required: false }),
    status: Property.StaticDropdown({
      displayName: 'Status',
      required: false,
      options: {
        options: [
          { label: 'On Trial', value: 'on_trial' },
          { label: 'Active', value: 'active' },
          { label: 'Paused', value: 'paused' },
          { label: 'Past Due', value: 'past_due' },
          { label: 'Unpaid', value: 'unpaid' },
          { label: 'Cancelled', value: 'cancelled' },
          { label: 'Expired', value: 'expired' },
        ],
      },
    }),
    ...pageProps,
  },
  async run(context) {
    const { storeId, productId, variantId, userEmail, status, pageNumber, pageSize } = context.propsValue as unknown as {
      storeId?: string
      productId?: string
      variantId?: string
      userEmail?: string
      status?: string
      pageNumber?: number
      pageSize?: number
    }
    const params = new URLSearchParams()
    addOptionalParam(params, 'filter[store_id]', storeId)
    addOptionalParam(params, 'filter[product_id]', productId)
    addOptionalParam(params, 'filter[variant_id]', variantId)
    addOptionalParam(params, 'filter[user_email]', userEmail)
    addOptionalParam(params, 'filter[status]', status)
    addPagination(params, pageNumber, pageSize)
    return lemonSqueezyRequest(secretTextValue(context.auth, 'Lemon Squeezy API key'), `/subscriptions${buildQuery(params)}`)
  },
})

const getSubscriptionAction = createAction({
  name: 'get_subscription',
  displayName: 'Get Subscription',
  description: 'Get a Lemon Squeezy subscription by ID.',
  requireAuth: true,
  props: {
    subscriptionId: Property.ShortText({ displayName: 'Subscription ID', required: true }),
  },
  async run(context) {
    const { subscriptionId } = context.propsValue as unknown as { subscriptionId: string }
    return lemonSqueezyRequest(secretTextValue(context.auth, 'Lemon Squeezy API key'), `/subscriptions/${encodeURIComponent(subscriptionId)}`)
  },
})

const listSubscriptionInvoicesAction = createAction({
  name: 'list_subscription_invoices',
  displayName: 'List Subscription Invoices',
  description: 'List Lemon Squeezy subscription invoices without refund or payment actions.',
  requireAuth: true,
  props: {
    storeId: Property.ShortText({ displayName: 'Store ID', required: false }),
    subscriptionId: Property.ShortText({ displayName: 'Subscription ID', required: false }),
    status: Property.StaticDropdown({
      displayName: 'Status',
      required: false,
      options: {
        options: [
          { label: 'Paid', value: 'paid' },
          { label: 'Pending', value: 'pending' },
          { label: 'Past Due', value: 'past_due' },
          { label: 'Failed', value: 'failed' },
        ],
      },
    }),
    refunded: Property.StaticDropdown({
      displayName: 'Refunded',
      required: false,
      options: {
        options: [
          { label: 'Refunded only', value: 'true' },
          { label: 'Not refunded only', value: 'false' },
        ],
      },
    }),
    ...pageProps,
  },
  async run(context) {
    const { storeId, subscriptionId, status, refunded, pageNumber, pageSize } = context.propsValue as unknown as {
      storeId?: string
      subscriptionId?: string
      status?: string
      refunded?: string
      pageNumber?: number
      pageSize?: number
    }
    const params = new URLSearchParams()
    addOptionalParam(params, 'filter[store_id]', storeId)
    addOptionalParam(params, 'filter[subscription_id]', subscriptionId)
    addOptionalParam(params, 'filter[status]', status)
    addOptionalParam(params, 'filter[refunded]', refunded)
    addPagination(params, pageNumber, pageSize)
    return lemonSqueezyRequest(secretTextValue(context.auth, 'Lemon Squeezy API key'), `/subscription-invoices${buildQuery(params)}`)
  },
})

const getSubscriptionInvoiceAction = createAction({
  name: 'get_subscription_invoice',
  displayName: 'Get Subscription Invoice',
  description: 'Get a Lemon Squeezy subscription invoice by ID.',
  requireAuth: true,
  props: {
    subscriptionInvoiceId: Property.ShortText({ displayName: 'Subscription Invoice ID', required: true }),
  },
  async run(context) {
    const { subscriptionInvoiceId } = context.propsValue as unknown as { subscriptionInvoiceId: string }
    return lemonSqueezyRequest(secretTextValue(context.auth, 'Lemon Squeezy API key'), `/subscription-invoices/${encodeURIComponent(subscriptionInvoiceId)}`)
  },
})

const listCheckoutsAction = createAction({
  name: 'list_checkouts',
  displayName: 'List Checkouts',
  description: 'List Lemon Squeezy checkouts.',
  requireAuth: true,
  props: {
    storeId: Property.ShortText({ displayName: 'Store ID', required: false }),
    variantId: Property.ShortText({ displayName: 'Variant ID', required: false }),
    ...pageProps,
  },
  async run(context) {
    const { storeId, variantId, pageNumber, pageSize } = context.propsValue as unknown as {
      storeId?: string
      variantId?: string
      pageNumber?: number
      pageSize?: number
    }
    const params = new URLSearchParams()
    addOptionalParam(params, 'filter[store_id]', storeId)
    addOptionalParam(params, 'filter[variant_id]', variantId)
    addPagination(params, pageNumber, pageSize)
    return lemonSqueezyRequest(secretTextValue(context.auth, 'Lemon Squeezy API key'), `/checkouts${buildQuery(params)}`)
  },
})

const getCheckoutAction = createAction({
  name: 'get_checkout',
  displayName: 'Get Checkout',
  description: 'Get a Lemon Squeezy checkout by ID.',
  requireAuth: true,
  props: {
    checkoutId: Property.ShortText({ displayName: 'Checkout ID', required: true }),
  },
  async run(context) {
    const { checkoutId } = context.propsValue as unknown as { checkoutId: string }
    return lemonSqueezyRequest(secretTextValue(context.auth, 'Lemon Squeezy API key'), `/checkouts/${encodeURIComponent(checkoutId)}`)
  },
})

const createCheckoutAction = createAction({
  name: 'create_checkout',
  displayName: 'Create Checkout',
  description: 'Create a bounded Lemon Squeezy hosted checkout link for a store and variant.',
  requireAuth: true,
  props: {
    storeId: Property.ShortText({ displayName: 'Store ID', required: true }),
    variantId: Property.ShortText({ displayName: 'Variant ID', required: true }),
    customPrice: Property.Number({ displayName: 'Custom Price', description: 'Optional price in cents.', required: false }),
    expiresAt: Property.ShortText({ displayName: 'Expires At', description: 'ISO 8601 datetime.', required: false }),
    preview: Property.Checkbox({ displayName: 'Return Preview', required: false, defaultValue: false }),
    testMode: Property.Checkbox({ displayName: 'Test Mode', required: false, defaultValue: false }),
    productOptions: Property.Json({ displayName: 'Product Options', description: 'Optional JSON object using Lemon Squeezy checkout product_options.', required: false }),
    checkoutOptions: Property.Json({ displayName: 'Checkout Options', description: 'Optional JSON object using Lemon Squeezy checkout_options.', required: false }),
    checkoutData: Property.Json({ displayName: 'Checkout Data', description: 'Optional JSON object for prefill/custom checkout data.', required: false }),
  },
  async run(context) {
    const { storeId, variantId, customPrice, expiresAt, preview, testMode, productOptions, checkoutOptions, checkoutData } =
      context.propsValue as unknown as {
        storeId: string
        variantId: string
        customPrice?: number
        expiresAt?: string
        preview?: boolean
        testMode?: boolean
        productOptions?: Record<string, unknown>
        checkoutOptions?: Record<string, unknown>
        checkoutData?: Record<string, unknown>
      }
    const attributes: Record<string, unknown> = {}
    if (typeof customPrice === 'number' && Number.isFinite(customPrice)) attributes.custom_price = Math.floor(customPrice)
    if (expiresAt) attributes.expires_at = expiresAt
    if (typeof preview === 'boolean') attributes.preview = preview
    if (typeof testMode === 'boolean') attributes.test_mode = testMode
    if (productOptions && Object.keys(productOptions).length > 0) attributes.product_options = productOptions
    if (checkoutOptions && Object.keys(checkoutOptions).length > 0) attributes.checkout_options = checkoutOptions
    if (checkoutData && Object.keys(checkoutData).length > 0) attributes.checkout_data = checkoutData

    return lemonSqueezyRequest(secretTextValue(context.auth, 'Lemon Squeezy API key'), '/checkouts', 'POST', {
      data: {
        type: 'checkouts',
        attributes,
        relationships: {
          store: { data: { type: 'stores', id: storeId } },
          variant: { data: { type: 'variants', id: variantId } },
        },
      },
    })
  },
})

export const lemonSqueezy = createPiece({
  displayName: 'Lemon Squeezy',
  description: 'Merchant-of-record platform for selling digital products, SaaS subscriptions, and software licenses.',
  logoUrl: 'https://weavz.io/integrations/lemon-squeezy.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your Lemon Squeezy API key from Settings > API.',
    required: true,
  }),
  actions: [
    listStoresAction,
    listProductsAction,
    getProductAction,
    listVariantsAction,
    getVariantAction,
    listOrdersAction,
    getOrderAction,
    listSubscriptionsAction,
    getSubscriptionAction,
    listSubscriptionInvoicesAction,
    getSubscriptionInvoiceAction,
    listCheckoutsAction,
    getCheckoutAction,
    createCheckoutAction,
  ],
  triggers: [],
})
