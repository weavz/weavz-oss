import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://openapi.etsy.com/v3/application'

async function etsyRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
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
    throw new Error(`Etsy API error (${response.status}): ${error}`)
  }
  return response.json()
}

const listListingsAction = createAction({
  name: 'list_listings',
  displayName: 'List Listings',
  description: 'List active listings for a shop',
  requireAuth: true,
  props: {
    shopId: Property.ShortText({ displayName: 'Shop ID', description: 'Etsy shop ID (numeric)', required: true }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
    sortOn: Property.StaticDropdown({
      displayName: 'Sort By', required: false,
      options: { options: [{ label: 'Created', value: 'created' }, { label: 'Price', value: 'price' }, { label: 'Updated', value: 'updated' }, { label: 'Score', value: 'score' }] },
    }),
  },
  async run(context) {
    const { shopId, limit, offset, sortOn } = context.propsValue as unknown as { shopId: string; limit?: number; offset?: number; sortOn?: string }
    const token = (context.auth as unknown as { access_token: string }).access_token
    const params = new URLSearchParams()
    params.set('limit', String(limit ?? 25))
    params.set('offset', String(offset ?? 0))
    if (sortOn) params.set('sort_on', sortOn)
    return etsyRequest(token, `/shops/${shopId}/listings/active?${params}`)
  },
})

const getListingAction = createAction({
  name: 'get_listing',
  displayName: 'Get Listing',
  description: 'Get a specific listing by ID',
  requireAuth: true,
  props: {
    listingId: Property.ShortText({ displayName: 'Listing ID', required: true }),
  },
  async run(context) {
    const { listingId } = context.propsValue as unknown as { listingId: string }
    const token = (context.auth as unknown as { access_token: string }).access_token
    return etsyRequest(token, `/listings/${listingId}`)
  },
})

const createListingAction = createAction({
  name: 'create_listing',
  displayName: 'Create Listing',
  description: 'Create a new draft listing in your Etsy shop',
  requireAuth: true,
  props: {
    shopId: Property.ShortText({ displayName: 'Shop ID', required: true }),
    title: Property.ShortText({ displayName: 'Title', required: true }),
    description: Property.LongText({ displayName: 'Description', required: true }),
    price: Property.Number({ displayName: 'Price', description: 'Price in your shop currency', required: true }),
    quantity: Property.Number({ displayName: 'Quantity', required: true, defaultValue: 1 }),
    taxonomyId: Property.Number({ displayName: 'Taxonomy ID', description: 'Etsy taxonomy (category) ID', required: true }),
    whoMade: Property.StaticDropdown({
      displayName: 'Who Made', required: true,
      options: { options: [{ label: 'I Did', value: 'i_did' }, { label: 'Someone Else', value: 'someone_else' }, { label: 'Collective', value: 'collective' }] },
    }),
    whenMade: Property.StaticDropdown({
      displayName: 'When Made', required: true,
      options: {
        options: [
          { label: 'Made to Order', value: 'made_to_order' },
          { label: '2020-2025', value: '2020_2025' },
          { label: '2010s', value: '2010_2019' },
          { label: 'Before 2010', value: 'before_2010' },
        ],
      },
    }),
    isSupply: Property.Checkbox({ displayName: 'Is Supply', description: 'Whether this is a craft supply', required: false, defaultValue: false }),
  },
  async run(context) {
    const { shopId, title, description, price, quantity, taxonomyId, whoMade, whenMade, isSupply } = context.propsValue as unknown as {
      shopId: string; title: string; description: string; price: number; quantity: number;
      taxonomyId: number; whoMade: string; whenMade: string; isSupply?: boolean
    }
    const token = (context.auth as unknown as { access_token: string }).access_token
    return etsyRequest(token, `/shops/${shopId}/listings`, 'POST', {
      title,
      description,
      price: price,
      quantity,
      taxonomy_id: taxonomyId,
      who_made: whoMade,
      when_made: whenMade,
      is_supply: isSupply ?? false,
    })
  },
})

const listReceiptsAction = createAction({
  name: 'list_receipts',
  displayName: 'List Receipts (Orders)',
  description: 'List shop receipts (orders) for a shop',
  requireAuth: true,
  props: {
    shopId: Property.ShortText({ displayName: 'Shop ID', required: true }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
    minCreated: Property.Number({ displayName: 'Min Created (Unix Timestamp)', description: 'Filter receipts created after this timestamp', required: false }),
    wasPaid: Property.Checkbox({ displayName: 'Was Paid', required: false, defaultValue: true }),
  },
  async run(context) {
    const { shopId, limit, offset, minCreated, wasPaid } = context.propsValue as unknown as {
      shopId: string; limit?: number; offset?: number; minCreated?: number; wasPaid?: boolean
    }
    const token = (context.auth as unknown as { access_token: string }).access_token
    const params = new URLSearchParams()
    params.set('limit', String(limit ?? 25))
    params.set('offset', String(offset ?? 0))
    if (minCreated) params.set('min_created', String(minCreated))
    if (wasPaid !== undefined) params.set('was_paid', String(wasPaid))
    return etsyRequest(token, `/shops/${shopId}/receipts?${params}`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Etsy API',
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
    return etsyRequest(token, path, method, body ?? undefined)
  },
})

const newOrderTrigger = createTrigger({
  name: 'new_order',
  displayName: 'New Order',
  description: 'Triggers when a new order (receipt) is placed in your Etsy shop',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    shopId: Property.ShortText({ displayName: 'Shop ID', required: true }),
  },
  sampleData: {
    receipt_id: 1234567890,
    buyer_email: 'buyer@example.com',
    name: 'Jane Doe',
    grandtotal: { amount: 2999, divisor: 100, currency_code: 'USD' },
    create_timestamp: 1705305600,
    was_paid: true,
  },
  async onEnable(context) {
    await context.store.put('lastPoll', Math.floor(Date.now() / 1000))
  },
  async onDisable(context) {
    await context.store.delete('lastPoll')
  },
  async run(context) {
    const { shopId } = context.propsValue as unknown as { shopId: string }
    const token = (context.auth as unknown as { access_token: string }).access_token
    const lastPoll = (await context.store.get<number>('lastPoll')) ?? 0
    const now = Math.floor(Date.now() / 1000)
    const params = new URLSearchParams()
    params.set('min_created', String(lastPoll))
    params.set('limit', '100')
    params.set('was_paid', 'true')
    const result = await etsyRequest(token, `/shops/${shopId}/receipts?${params}`) as { results?: unknown[] }
    await context.store.put('lastPoll', now)
    return result.results ?? []
  },
})

export const etsy = createPiece({
  displayName: 'Etsy',
  description: 'Global marketplace for handmade, vintage, and creative goods',
  logoUrl: 'https://weavz.io/integrations/etsy.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  auth: PieceAuth.OAuth2({
    displayName: 'Etsy Account',
    description: 'Connect your Etsy shop',
    required: true,
    authUrl: 'https://www.etsy.com/oauth/connect',
    tokenUrl: 'https://api.etsy.com/v3/public/oauth/token',
    scope: ['listings_r', 'listings_w', 'transactions_r', 'transactions_w'],
    pkce: true,
  }),
  actions: [listListingsAction, getListingAction, createListingAction, listReceiptsAction, customApiCallAction],
  triggers: [newOrderTrigger],
})
