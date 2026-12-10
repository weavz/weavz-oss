import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'
import { normalizePublicHttpsServiceOrigin } from '../url-safety'

type JsonObject = Record<string, unknown>
type OnBuyAuth = {
  apiBaseUrl?: string
  consumerKey?: string
  secretKey?: string
}

const DEFAULT_API_BASE_URL = 'https://api.onbuy.com'

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function requireText(value: unknown, label: string): string {
  if (typeof value === 'string' && value.trim()) return value.trim()
  throw new Error(`${label} is required.`)
}

function auth(authInput: unknown): { apiBaseUrl: string; consumerKey: string; secretKey: string } {
  const props = customAuthProps<OnBuyAuth>(authInput, 'OnBuy authentication')
  return {
    apiBaseUrl: normalizePublicHttpsServiceOrigin(props.apiBaseUrl, 'OnBuy API base URL', DEFAULT_API_BASE_URL),
    consumerKey: requireText(props.consumerKey, 'OnBuy Consumer Key'),
    secretKey: requireText(props.secretKey, 'OnBuy Secret Key'),
  }
}

function addQuery(path: string, values: JsonObject): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(values)) {
    if (!hasValue(value)) continue
    params.set(key, String(value))
  }
  const query = params.toString()
  return query ? `${path}?${query}` : path
}

async function parseResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return { success: true, status: response.status }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

async function requestToken(authInput: unknown): Promise<{ apiBaseUrl: string; accessToken: string }> {
  const resolved = auth(authInput)
  const body = new URLSearchParams()
  body.set('secret_key', resolved.secretKey)
  body.set('consumer_key', resolved.consumerKey)
  const response = await fetch(`${resolved.apiBaseUrl}/v2/auth/request-token`, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: body.toString(),
  })
  const data = await parseResponse(response) as JsonObject
  if (!response.ok) throw new Error(`OnBuy token request error (${response.status}): ${JSON.stringify(data)}`)
  const accessToken = typeof data.access_token === 'string' && data.access_token.trim() ? data.access_token.trim() : ''
  if (!accessToken) throw new Error('OnBuy token response did not include an access_token.')
  return { apiBaseUrl: resolved.apiBaseUrl, accessToken }
}

async function onbuyRequest(authInput: unknown, path: string, method = 'GET', body?: unknown): Promise<unknown> {
  const token = await requestToken(authInput)
  const response = await fetch(`${token.apiBaseUrl}${path}`, {
    method,
    headers: {
      Authorization: token.accessToken,
      Accept: 'application/json',
      ...(method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body !== undefined && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await parseResponse(response)
  if (!response.ok) {
    throw new Error(`OnBuy API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  }
  return data
}

const listSitesAction = createAction({
  name: 'list_sites',
  displayName: 'List Sites',
  description: 'List OnBuy regional sites.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
    offset: Property.Number({ displayName: 'Offset', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return onbuyRequest(context.auth, addQuery('/v2/sites', { limit: props.limit ?? 100, offset: props.offset }))
  },
})

const listCategoriesAction = createAction({
  name: 'list_categories',
  displayName: 'List Categories',
  description: 'List OnBuy categories for a regional site.',
  requireAuth: true,
  props: {
    siteId: Property.ShortText({ displayName: 'Site ID', required: true, defaultValue: '2000' }),
  },
  async run(context) {
    const { siteId } = context.propsValue as { siteId: string }
    return onbuyRequest(context.auth, addQuery('/v2/categories', { site_id: siteId }))
  },
})

const searchProductsAction = createAction({
  name: 'search_products',
  displayName: 'Search Products',
  description: 'Search the OnBuy product catalog by name, product code, or other documented field.',
  requireAuth: true,
  props: {
    siteId: Property.ShortText({ displayName: 'Site ID', required: true, defaultValue: '2000' }),
    field: Property.ShortText({ displayName: 'Filter Field', description: 'For example name or product_code.', required: true, defaultValue: 'name' }),
    query: Property.ShortText({ displayName: 'Query', required: true }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 20 }),
    offset: Property.Number({ displayName: 'Offset', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return onbuyRequest(context.auth, addQuery('/v2/products', {
      site_id: props.siteId,
      'filter[field]': props.field,
      'filter[query]': props.query,
      limit: props.limit ?? 20,
      offset: props.offset,
    }))
  },
})

const createProductsAction = createAction({
  name: 'create_products',
  displayName: 'Create Products',
  description: 'Create one or more OnBuy products with the documented product payload.',
  requireAuth: true,
  props: {
    products: Property.Json({ displayName: 'Products Payload', required: true }),
  },
  async run(context) {
    const { products } = context.propsValue as { products: JsonObject }
    return onbuyRequest(context.auth, '/v2/products', 'POST', products)
  },
})

const listListingsAction = createAction({
  name: 'list_listings',
  displayName: 'List Listings',
  description: 'List OnBuy listings for a site with pagination.',
  requireAuth: true,
  props: {
    siteId: Property.ShortText({ displayName: 'Site ID', required: true, defaultValue: '2000' }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    offset: Property.Number({ displayName: 'Offset', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return onbuyRequest(context.auth, addQuery('/v2/listings', {
      site_id: props.siteId,
      limit: props.limit ?? 50,
      offset: props.offset,
    }))
  },
})

const createProductListingAction = createAction({
  name: 'create_product_listing',
  displayName: 'Create Product Listing',
  description: 'Create a listing for an existing OnBuy product code.',
  requireAuth: true,
  props: {
    onbuyProductCode: Property.ShortText({ displayName: 'OnBuy Product Code', required: true }),
    listing: Property.Json({ displayName: 'Listing Payload', required: true }),
  },
  async run(context) {
    const { onbuyProductCode, listing } = context.propsValue as { onbuyProductCode: string; listing: JsonObject }
    return onbuyRequest(context.auth, `/v2/products/${encodeURIComponent(onbuyProductCode)}/listings`, 'POST', listing)
  },
})

const updateListingsAction = createAction({
  name: 'update_listings',
  displayName: 'Update Listings',
  description: 'Update OnBuy listings, stock, price, or listing metadata with the documented listings payload.',
  requireAuth: true,
  props: {
    listings: Property.Json({ displayName: 'Listings Payload', required: true }),
  },
  async run(context) {
    const { listings } = context.propsValue as { listings: JsonObject }
    return onbuyRequest(context.auth, '/v2/listings', 'PUT', listings)
  },
})

const deleteListingsAction = createAction({
  name: 'delete_listings',
  displayName: 'Delete Listings',
  description: 'Delete OnBuy listings with the documented listings payload.',
  requireAuth: true,
  props: {
    listings: Property.Json({ displayName: 'Listings Payload', required: true }),
  },
  async run(context) {
    const { listings } = context.propsValue as { listings: JsonObject }
    return onbuyRequest(context.auth, '/v2/listings', 'DELETE', listings)
  },
})

const listOrdersAction = createAction({
  name: 'list_orders',
  displayName: 'List Orders',
  description: 'List OnBuy orders by site, status, modified date, and pagination.',
  requireAuth: true,
  props: {
    siteId: Property.ShortText({ displayName: 'Site ID', required: true, defaultValue: '2000' }),
    status: Property.ShortText({ displayName: 'Status', required: false }),
    modifiedSince: Property.ShortText({ displayName: 'Modified Since', required: false }),
    previouslyExported: Property.Checkbox({ displayName: 'Previously Exported', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    offset: Property.Number({ displayName: 'Offset', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return onbuyRequest(context.auth, addQuery('/v2/orders', {
      site_id: props.siteId,
      'filter[status]': props.status,
      'filter[modified_since]': props.modifiedSince,
      'filter[previously_exported]': props.previouslyExported === undefined ? undefined : props.previouslyExported ? 1 : 0,
      limit: props.limit ?? 50,
      offset: props.offset,
    }))
  },
})

const getOrderAction = createAction({
  name: 'get_order',
  displayName: 'Get Order',
  description: 'Get an OnBuy order by order ID.',
  requireAuth: true,
  props: {
    siteId: Property.ShortText({ displayName: 'Site ID', required: true, defaultValue: '2000' }),
    orderId: Property.ShortText({ displayName: 'Order ID', required: true }),
  },
  async run(context) {
    const { siteId, orderId } = context.propsValue as { siteId: string; orderId: string }
    return onbuyRequest(context.auth, addQuery(`/v2/orders/${encodeURIComponent(orderId)}`, { site_id: siteId }))
  },
})

const getQueueAction = createAction({
  name: 'get_queue',
  displayName: 'Get Queue',
  description: 'Get an OnBuy asynchronous queue status by queue ID.',
  requireAuth: true,
  props: {
    siteId: Property.ShortText({ displayName: 'Site ID', required: true, defaultValue: '2000' }),
    queueId: Property.ShortText({ displayName: 'Queue ID', required: true }),
  },
  async run(context) {
    const { siteId, queueId } = context.propsValue as { siteId: string; queueId: string }
    return onbuyRequest(context.auth, addQuery(`/v2/queues/${encodeURIComponent(queueId)}`, { site_id: siteId }))
  },
})

export const onbuy = createPiece({
  displayName: 'OnBuy',
  description: 'Manage OnBuy regional marketplace sites, categories, products, listings, orders, and asynchronous queues.',
  logoUrl: 'https://weavz.io/integrations/onbuy.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  auth: PieceAuth.CustomAuth({
    displayName: 'OnBuy API Keys',
    description: 'Use the Consumer Key and Secret Key from the OnBuy Seller Control Panel API settings page.',
    required: true,
    props: {
      apiBaseUrl: Property.ShortText({ displayName: 'API Base URL', required: false, defaultValue: DEFAULT_API_BASE_URL }),
      consumerKey: PieceAuth.SecretText({ displayName: 'Consumer Key', required: true }),
      secretKey: PieceAuth.SecretText({ displayName: 'Secret Key', required: true }),
    },
  }),
  actions: [
    listSitesAction,
    listCategoriesAction,
    searchProductsAction,
    createProductsAction,
    listListingsAction,
    createProductListingAction,
    updateListingsAction,
    deleteListingsAction,
    listOrdersAction,
    getOrderAction,
    getQueueAction,
  ],
  triggers: [],
})
