import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

async function gumroadRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const sep = path.includes('?') ? '&' : '?'
  const url = `https://api.gumroad.com/v2${path}${sep}access_token=${token}`
  const response = await fetch(url, {
    method,
    headers: {
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await response.json()
  if (!response.ok) throw new Error(`Gumroad API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

// --- Actions ---

const listProductsAction = createAction({
  name: 'list_products',
  displayName: 'List Products',
  description: 'List all products in your Gumroad account',
  requireAuth: true,
  props: {},
  async run(context) {
    return gumroadRequest(context.auth as unknown as string, '/products')
  },
})

const getProductAction = createAction({
  name: 'get_product',
  displayName: 'Get Product',
  description: 'Get details for a specific product',
  requireAuth: true,
  props: {
    id: Property.ShortText({ displayName: 'Product ID', required: true }),
  },
  async run(context) {
    const { id } = context.propsValue as unknown as { id: string }
    return gumroadRequest(context.auth as unknown as string, `/products/${id}`)
  },
})

const listSalesAction = createAction({
  name: 'list_sales',
  displayName: 'List Sales',
  description: 'List sales from your Gumroad account',
  requireAuth: true,
  props: {
    before: Property.ShortText({ displayName: 'Before', description: 'Only return sales before this date (YYYY-MM-DD)', required: false }),
    after: Property.ShortText({ displayName: 'After', description: 'Only return sales after this date (YYYY-MM-DD)', required: false }),
    page: Property.Number({ displayName: 'Page', required: false }),
  },
  async run(context) {
    const { before, after, page } = context.propsValue as unknown as { before?: string; after?: string; page?: number }
    const params = new URLSearchParams()
    if (before) params.set('before', before)
    if (after) params.set('after', after)
    if (page) params.set('page', String(page))
    const query = params.toString()
    return gumroadRequest(context.auth as unknown as string, `/sales${query ? `?${query}` : ''}`)
  },
})

const getSubscriberAction = createAction({
  name: 'get_subscriber',
  displayName: 'Get Subscriber',
  description: 'Get details for a specific subscriber',
  requireAuth: true,
  props: {
    id: Property.ShortText({ displayName: 'Subscriber ID', required: true }),
  },
  async run(context) {
    const { id } = context.propsValue as unknown as { id: string }
    return gumroadRequest(context.auth as unknown as string, `/subscribers/${id}`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Gumroad API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method', required: true,
      options: { options: [{ label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' }, { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' }, { label: 'DELETE', value: 'DELETE' }] },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'API path (e.g. /products)', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    return gumroadRequest(context.auth as unknown as string, path, method, body ?? undefined)
  },
})

// --- Triggers ---

const newSaleTrigger = createTrigger({
  name: 'new_sale',
  displayName: 'New Sale',
  description: 'Triggers when a new sale is made',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: {
    id: 'sale_123',
    product_id: 'prod_abc',
    email: 'buyer@example.com',
    price: 1999,
    currency: 'usd',
    created_at: '2025-01-15T10:00:00Z',
  },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('lastPoll')
  },
  async run(context) {
    const token = context.auth as unknown as string
    const lastPoll = (await context.store.get('lastPoll')) as string | null
    const res = (await gumroadRequest(token, '/sales')) as { sales?: Array<Record<string, unknown>> }
    const sales = res.sales || []
    const newItems = lastPoll
      ? sales.filter((s: Record<string, unknown>) => {
          const createdAt = s.created_at as string
          return createdAt && new Date(createdAt).getTime() > new Date(lastPoll).getTime()
        })
      : sales
    await context.store.put('lastPoll', new Date().toISOString())
    return newItems
  },
})

const newSubscriberTrigger = createTrigger({
  name: 'new_subscriber',
  displayName: 'New Subscriber',
  description: 'Triggers when a new subscriber is added',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    productId: Property.ShortText({ displayName: 'Product ID', required: true }),
  },
  sampleData: {
    id: 'sub_123',
    product_id: 'prod_abc',
    email: 'subscriber@example.com',
    status: 'alive',
    created_at: '2025-01-15T10:00:00Z',
  },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('lastPoll')
  },
  async run(context) {
    const { productId } = context.propsValue as unknown as { productId: string }
    const token = context.auth as unknown as string
    const lastPoll = (await context.store.get('lastPoll')) as string | null
    const res = (await gumroadRequest(token, `/products/${productId}/subscribers`)) as {
      subscribers?: Array<Record<string, unknown>>
    }
    const subscribers = res.subscribers || []
    const newItems = lastPoll
      ? subscribers.filter((s: Record<string, unknown>) => {
          const createdAt = s.created_at as string
          return createdAt && new Date(createdAt).getTime() > new Date(lastPoll).getTime()
        })
      : subscribers
    await context.store.put('lastPoll', new Date().toISOString())
    return newItems
  },
})

export const gumroad = createPiece({
  displayName: 'Gumroad',
  description: 'Platform for selling digital products and memberships',
  logoUrl: 'https://weavz.io/integrations/gumroad.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  auth: PieceAuth.SecretText({
    displayName: 'Access Token',
    description: 'Your Gumroad access token',
    required: true,
  }),
  actions: [listProductsAction, getProductAction, listSalesAction, getSubscriberAction, customApiCallAction],
  triggers: [newSaleTrigger, newSubscriberTrigger],
})
