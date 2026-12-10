import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://substack.com/api/v1'

async function substackRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await response.json()
  if (!response.ok) throw new Error(`Substack API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

// --- Actions ---

const listPostsAction = createAction({
  name: 'list_posts',
  displayName: 'List Posts',
  description: 'List posts from your Substack publication',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
    offset: Property.Number({ displayName: 'Offset', required: false }),
  },
  async run(context) {
    const { limit, offset } = context.propsValue as unknown as { limit?: number; offset?: number }
    const params = new URLSearchParams()
    if (limit) params.set('limit', String(limit))
    if (offset) params.set('offset', String(offset))
    const query = params.toString()
    return substackRequest(context.auth as unknown as string, `/posts${query ? `?${query}` : ''}`)
  },
})

const getSubscribersAction = createAction({
  name: 'get_subscribers',
  displayName: 'Get Subscribers',
  description: 'Get a list of subscribers',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
    offset: Property.Number({ displayName: 'Offset', required: false }),
  },
  async run(context) {
    const { limit, offset } = context.propsValue as unknown as { limit?: number; offset?: number }
    const params = new URLSearchParams()
    if (limit) params.set('limit', String(limit))
    if (offset) params.set('offset', String(offset))
    const query = params.toString()
    return substackRequest(context.auth as unknown as string, `/subscribers${query ? `?${query}` : ''}`)
  },
})

const getStatsAction = createAction({
  name: 'get_stats',
  displayName: 'Get Stats',
  description: 'Get publication statistics',
  requireAuth: true,
  props: {},
  async run(context) {
    return substackRequest(context.auth as unknown as string, '/stats')
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Substack API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method', required: true,
      options: { options: [{ label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' }, { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' }, { label: 'DELETE', value: 'DELETE' }] },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'API path (e.g. /posts)', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    return substackRequest(context.auth as unknown as string, path, method, body ?? undefined)
  },
})

// --- Triggers ---

const newSubscriberTrigger = createTrigger({
  name: 'new_subscriber',
  displayName: 'New Subscriber',
  description: 'Triggers when a new subscriber is added',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: {
    id: 'sub_123',
    email: 'reader@example.com',
    name: 'Jane Doe',
    created_at: '2025-01-15T10:00:00.000Z',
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
    const res = (await substackRequest(token, '/subscribers?sort=-created_at&limit=100')) as {
      subscribers?: Array<Record<string, unknown>>
    }
    const subscribers = res.subscribers || (Array.isArray(res) ? res : [])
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

export const substack = createPiece({
  displayName: 'Substack',
  description: 'Newsletter and subscription publishing platform',
  logoUrl: 'https://weavz.io/integrations/substack.svg',
  authors: [],
  categories: [PieceCategory.CONTENT_AND_FILES],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your Substack API key',
    required: true,
  }),
  actions: [listPostsAction, getSubscribersAction, getStatsAction, customApiCallAction],
  triggers: [newSubscriberTrigger],
})
