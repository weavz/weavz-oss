import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://api.ebay.com'

async function ebayRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body && { body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`eBay API error (${response.status}): ${error}`)
  }
  return response.json()
}

const searchItemsAction = createAction({
  name: 'search_items',
  displayName: 'Search Items',
  description: 'Search for items on eBay using the Browse API',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Search Query', description: 'Keywords to search for', required: true }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
    categoryIds: Property.ShortText({ displayName: 'Category IDs', description: 'Comma-separated eBay category IDs to filter', required: false }),
    sort: Property.StaticDropdown({
      displayName: 'Sort By', required: false,
      options: {
        options: [
          { label: 'Best Match', value: 'BEST_MATCH' },
          { label: 'Price Low to High', value: 'price' },
          { label: 'Price High to Low', value: '-price' },
          { label: 'Newly Listed', value: 'newlyListed' },
          { label: 'Ending Soonest', value: 'endingSoonest' },
        ],
      },
    }),
    filter: Property.ShortText({ displayName: 'Filter', description: 'Filter string (e.g., price:[50..100],priceCurrency:USD)', required: false }),
  },
  async run(context) {
    const { query, limit, offset, categoryIds, sort, filter } = context.propsValue as unknown as {
      query: string; limit?: number; offset?: number; categoryIds?: string; sort?: string; filter?: string
    }
    const token = (context.auth as unknown as { access_token: string }).access_token
    const params = new URLSearchParams()
    params.set('q', query)
    params.set('limit', String(limit ?? 50))
    params.set('offset', String(offset ?? 0))
    if (categoryIds) params.set('category_ids', categoryIds)
    if (sort) params.set('sort', sort)
    if (filter) params.set('filter', filter)
    return ebayRequest(token, `/buy/browse/v1/item_summary/search?${params}`)
  },
})

const getItemAction = createAction({
  name: 'get_item',
  displayName: 'Get Item',
  description: 'Get details of a specific item by item ID',
  requireAuth: true,
  props: {
    itemId: Property.ShortText({ displayName: 'Item ID', description: 'eBay item ID (e.g., v1|123456789|0)', required: true }),
  },
  async run(context) {
    const { itemId } = context.propsValue as unknown as { itemId: string }
    const token = (context.auth as unknown as { access_token: string }).access_token
    return ebayRequest(token, `/buy/browse/v1/item/${encodeURIComponent(itemId)}`)
  },
})

const listOrdersAction = createAction({
  name: 'list_orders',
  displayName: 'List Orders',
  description: 'List sell orders using the Fulfillment API',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
    filter: Property.ShortText({ displayName: 'Filter', description: 'Filter string (e.g., orderfulfillmentstatus:{NOT_STARTED|IN_PROGRESS})', required: false }),
  },
  async run(context) {
    const { limit, offset, filter } = context.propsValue as unknown as { limit?: number; offset?: number; filter?: string }
    const token = (context.auth as unknown as { access_token: string }).access_token
    const params = new URLSearchParams()
    params.set('limit', String(limit ?? 50))
    params.set('offset', String(offset ?? 0))
    if (filter) params.set('filter', filter)
    return ebayRequest(token, `/sell/fulfillment/v1/order?${params}`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the eBay API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method', required: true,
      options: { options: [{ label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' }, { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' }, { label: 'DELETE', value: 'DELETE' }] },
    }),
    path: Property.ShortText({ displayName: 'Path', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    const token = (context.auth as unknown as { access_token: string }).access_token
    return ebayRequest(token, path, method, body ?? undefined)
  },
})

const itemSoldTrigger = createTrigger({
  name: 'item_sold',
  displayName: 'Item Sold',
  description: 'Triggers when an item is sold on eBay (polls sell orders)',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: {
    orderId: '12-34567-89012',
    creationDate: '2025-01-15T10:00:00.000Z',
    orderFulfillmentStatus: 'NOT_STARTED',
    orderPaymentStatus: 'PAID',
    pricingSummary: { total: { value: '49.99', currency: 'USD' } },
    buyer: { username: 'buyer123' },
  },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('lastPoll')
  },
  async run(context) {
    const token = (context.auth as unknown as { access_token: string }).access_token
    const lastPoll = (await context.store.get<string>('lastPoll')) ?? new Date(0).toISOString()
    const now = new Date().toISOString()
    const filter = `creationdate:[${lastPoll}..${now}]`
    const params = new URLSearchParams()
    params.set('filter', filter)
    params.set('limit', '100')
    const result = await ebayRequest(token, `/sell/fulfillment/v1/order?${params}`) as { orders?: unknown[] }
    await context.store.put('lastPoll', now)
    return result.orders ?? []
  },
})

export const ebay = createPiece({
  displayName: 'eBay',
  description: 'Global online marketplace for buying and selling goods',
  logoUrl: 'https://weavz.io/integrations/ebay.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  auth: PieceAuth.OAuth2({
    displayName: 'eBay Account',
    description: 'Connect your eBay account',
    required: true,
    authUrl: 'https://auth.ebay.com/oauth2/authorize',
    tokenUrl: 'https://api.ebay.com/identity/v1/oauth2/token',
    scope: ['https://api.ebay.com/oauth/api_scope', 'https://api.ebay.com/oauth/api_scope/sell.fulfillment', 'https://api.ebay.com/oauth/api_scope/buy.browse'],
  }),
  actions: [searchItemsAction, getItemAction, listOrdersAction, customApiCallAction],
  triggers: [itemSoldTrigger],
})
