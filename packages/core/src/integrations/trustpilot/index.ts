import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://api.trustpilot.com/v1'

async function trustpilotRequest(apiKey: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const separator = path.includes('?') ? '&' : '?'
  const url = `${BASE_URL}${path}${separator}apikey=${apiKey}`
  const response = await fetch(url, {
    method,
    headers: {
      'Content-Type': 'application/json',
    },
    ...(body && { body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Trustpilot API error (${response.status}): ${error}`)
  }
  return response.json()
}

const listReviewsAction = createAction({
  name: 'list_reviews',
  displayName: 'List Reviews',
  description: 'List reviews for a business unit',
  requireAuth: true,
  props: {
    businessUnitId: Property.ShortText({ displayName: 'Business Unit ID', description: 'Trustpilot business unit ID', required: true }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 20 }),
    stars: Property.StaticDropdown({
      displayName: 'Star Rating', required: false,
      options: { options: [{ label: '1 Star', value: '1' }, { label: '2 Stars', value: '2' }, { label: '3 Stars', value: '3' }, { label: '4 Stars', value: '4' }, { label: '5 Stars', value: '5' }] },
    }),
    orderBy: Property.StaticDropdown({
      displayName: 'Order By', required: false, defaultValue: 'createdat.desc',
      options: { options: [{ label: 'Newest First', value: 'createdat.desc' }, { label: 'Oldest First', value: 'createdat.asc' }, { label: 'Highest Rating', value: 'stars.desc' }, { label: 'Lowest Rating', value: 'stars.asc' }] },
    }),
  },
  async run(context) {
    const { businessUnitId, page, perPage, stars, orderBy } = context.propsValue as unknown as {
      businessUnitId: string; page?: number; perPage?: number; stars?: string; orderBy?: string
    }
    const params = new URLSearchParams()
    params.set('page', String(page ?? 1))
    params.set('perPage', String(perPage ?? 20))
    if (stars) params.set('stars', stars)
    if (orderBy) params.set('orderBy', orderBy)
    return trustpilotRequest(context.auth as unknown as string, `/business-units/${businessUnitId}/reviews?${params}`)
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
    return trustpilotRequest(context.auth as unknown as string, `/reviews/${reviewId}`)
  },
})

const replyToReviewAction = createAction({
  name: 'reply_to_review',
  displayName: 'Reply to Review',
  description: 'Post a reply to a review (requires business authentication)',
  requireAuth: true,
  props: {
    reviewId: Property.ShortText({ displayName: 'Review ID', required: true }),
    message: Property.LongText({ displayName: 'Reply Message', required: true }),
  },
  async run(context) {
    const { reviewId, message } = context.propsValue as unknown as { reviewId: string; message: string }
    return trustpilotRequest(context.auth as unknown as string, `/private/reviews/${reviewId}/reply`, 'POST', { message })
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Trustpilot API',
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
    return trustpilotRequest(context.auth as unknown as string, path, method, body ?? undefined)
  },
})

const newReviewTrigger = createTrigger({
  name: 'new_review',
  displayName: 'New Review',
  description: 'Triggers when a new review is posted for your business',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    businessUnitId: Property.ShortText({ displayName: 'Business Unit ID', required: true }),
  },
  sampleData: {
    id: 'abc123def456',
    stars: 5,
    title: 'Great service',
    text: 'Excellent experience from start to finish.',
    createdAt: '2025-01-15T10:00:00Z',
    consumer: { displayName: 'John D.' },
  },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('lastPoll')
  },
  async run(context) {
    const { businessUnitId } = context.propsValue as unknown as { businessUnitId: string }
    const lastPoll = (await context.store.get<string>('lastPoll')) ?? new Date(0).toISOString()
    const now = new Date().toISOString()
    const params = new URLSearchParams()
    params.set('orderBy', 'createdat.desc')
    params.set('perPage', '100')
    const result = await trustpilotRequest(
      context.auth as unknown as string,
      `/business-units/${businessUnitId}/reviews?${params}`,
    ) as { reviews?: Array<{ createdAt: string; [key: string]: unknown }> }
    const reviews = (result.reviews ?? []).filter(r => r.createdAt > lastPoll)
    await context.store.put('lastPoll', now)
    return reviews
  },
})

export const trustpilot = createPiece({
  displayName: 'Trustpilot',
  description: 'Online review platform for building trust and collecting customer feedback',
  logoUrl: 'https://weavz.io/integrations/trustpilot.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your Trustpilot Business API key',
    required: true,
  }),
  actions: [listReviewsAction, getReviewAction, replyToReviewAction, customApiCallAction],
  triggers: [newReviewTrigger],
})
