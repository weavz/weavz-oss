import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://api.yotpo.com'

async function getUtoken(appKey: string, secretKey: string): Promise<string> {
  const response = await fetch(`${BASE_URL}/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      client_id: appKey,
      client_secret: secretKey,
      grant_type: 'client_credentials',
    }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Yotpo auth error (${response.status}): ${error}`)
  }
  const data = await response.json() as { access_token: string }
  return data.access_token
}

async function yotpoRequest(auth: { appKey: string; secretKey: string }, path: string, method = 'GET', body?: Record<string, unknown>) {
  const utoken = await getUtoken(auth.appKey, auth.secretKey)
  const separator = path.includes('?') ? '&' : '?'
  const url = `${BASE_URL}${path}${separator}utoken=${utoken}`
  const response = await fetch(url, {
    method,
    headers: {
      'Content-Type': 'application/json',
    },
    ...(body && { body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Yotpo API error (${response.status}): ${error}`)
  }
  return response.json()
}

const listReviewsAction = createAction({
  name: 'list_reviews',
  displayName: 'List Reviews',
  description: 'List all reviews for your Yotpo app',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    count: Property.Number({ displayName: 'Count', required: false, defaultValue: 20 }),
    since: Property.ShortText({ displayName: 'Since Date', description: 'ISO 8601 date to filter reviews (e.g., 2025-01-01)', required: false }),
  },
  async run(context) {
    const { page, count, since } = context.propsValue as unknown as { page?: number; count?: number; since?: string }
    const auth = context.auth as unknown as { appKey: string; secretKey: string }
    const params = new URLSearchParams()
    params.set('page', String(page ?? 1))
    params.set('count', String(count ?? 20))
    if (since) params.set('since_date', since)
    return yotpoRequest(auth, `/v1/apps/${auth.appKey}/reviews?${params}`)
  },
})

const getReviewAction = createAction({
  name: 'get_review',
  displayName: 'Get Review',
  description: 'Get a specific review by ID',
  requireAuth: true,
  props: {
    reviewId: Property.ShortText({ displayName: 'Review ID', required: true }),
  },
  async run(context) {
    const { reviewId } = context.propsValue as unknown as { reviewId: string }
    const auth = context.auth as unknown as { appKey: string; secretKey: string }
    return yotpoRequest(auth, `/v1/apps/${auth.appKey}/reviews/${reviewId}`)
  },
})

const createReviewRequestAction = createAction({
  name: 'create_review_request',
  displayName: 'Create Review Request',
  description: 'Send a review request email to a customer',
  requireAuth: true,
  props: {
    email: Property.ShortText({ displayName: 'Customer Email', required: true }),
    name: Property.ShortText({ displayName: 'Customer Name', required: true }),
    orderId: Property.ShortText({ displayName: 'Order ID', required: true }),
    productName: Property.ShortText({ displayName: 'Product Name', required: false }),
    productUrl: Property.ShortText({ displayName: 'Product URL', required: false }),
    productImageUrl: Property.ShortText({ displayName: 'Product Image URL', required: false }),
  },
  async run(context) {
    const { email, name, orderId, productName, productUrl, productImageUrl } = context.propsValue as unknown as {
      email: string; name: string; orderId: string; productName?: string; productUrl?: string; productImageUrl?: string
    }
    const auth = context.auth as unknown as { appKey: string; secretKey: string }
    const order: Record<string, unknown> = {
      email,
      name,
      order_id: orderId,
    }
    if (productName || productUrl) {
      const product: Record<string, unknown> = {}
      if (productName) product.name = productName
      if (productUrl) product.url = productUrl
      if (productImageUrl) product.image = productImageUrl
      order.products = [product]
    }
    return yotpoRequest(auth, `/v1/apps/${auth.appKey}/reminders/send`, 'POST', order)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Yotpo API',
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
    const auth = context.auth as unknown as { appKey: string; secretKey: string }
    return yotpoRequest(auth, path, method, body ?? undefined)
  },
})

const newReviewTrigger = createTrigger({
  name: 'new_review',
  displayName: 'New Review',
  description: 'Triggers when a new review is submitted via Yotpo',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: {
    event: 'review_create',
    data: {
      id: 12345,
      title: 'Amazing product',
      content: 'I love this product, highly recommend!',
      score: 5,
      user: { display_name: 'Happy Customer', email: 'customer@example.com' },
      product: { name: 'Widget Pro', url: 'https://example.com/widget-pro' },
      created_at: '2025-01-15T10:00:00Z',
    },
  },
  async onEnable(context) {
    const auth = context.auth as unknown as { appKey: string; secretKey: string }
    const webhookUrl = context.webhookUrl
    const response = await yotpoRequest(auth, `/v1/apps/${auth.appKey}/webhooks`, 'POST', {
      webhook: {
        event_name: 'review_create',
        webhook_url: webhookUrl,
      },
    })
    const webhookId = (response as any)?.webhook?.id ?? (response as any)?.id
    await context.store.put('webhookId', webhookId)
  },
  async onDisable(context) {
    const auth = context.auth as unknown as { appKey: string; secretKey: string }
    const webhookId = await context.store.get('webhookId')
    if (webhookId) {
      await yotpoRequest(auth, `/v1/apps/${auth.appKey}/webhooks/${webhookId}`, 'DELETE')
    }
  },
  async run(context) {
    return [context.payload.body]
  },
})

export const yotpo = createPiece({
  displayName: 'Yotpo',
  description: 'E-commerce marketing platform for reviews, loyalty, and referrals',
  logoUrl: 'https://weavz.io/integrations/yotpo.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'Your Yotpo API credentials',
    required: true,
    props: {
      appKey: Property.ShortText({ displayName: 'App Key', description: 'Yotpo app key (found in Settings > General)', required: true }),
      secretKey: PieceAuth.SecretText({ displayName: 'Secret Key', description: 'Yotpo secret key', required: true }),
    },
  }),
  actions: [listReviewsAction, getReviewAction, createReviewRequestAction, customApiCallAction],
  triggers: [newReviewTrigger],
})
