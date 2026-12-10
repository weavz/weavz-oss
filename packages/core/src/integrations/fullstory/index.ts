import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://api.fullstory.com'

async function fullstoryRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Basic ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await response.json()
  if (!response.ok) throw new Error(`FullStory API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

// --- Actions ---

const searchSessionsAction = createAction({
  name: 'search_sessions',
  displayName: 'Search Sessions',
  description: 'Search for user sessions with a query',
  requireAuth: true,
  props: {
    query: Property.Json({
      displayName: 'Search Query',
      description: 'FullStory search query JSON',
      required: true,
    }),
  },
  async run(context) {
    const { query } = context.propsValue as unknown as { query: unknown }
    return fullstoryRequest(context.auth as unknown as string, '/sessions/v2/search', 'POST', query as Record<string, unknown>)
  },
})

const getEventsAction = createAction({
  name: 'get_events',
  displayName: 'Get Events',
  description: 'Get events for a specific user',
  requireAuth: true,
  props: {
    userId: Property.ShortText({ displayName: 'User ID', required: true }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const { userId, limit } = context.propsValue as unknown as { userId: string; limit?: number }
    const params = new URLSearchParams({ userId })
    if (limit) params.set('limit', String(limit))
    return fullstoryRequest(context.auth as unknown as string, `/events/v2?${params}`)
  },
})

const listSegmentsAction = createAction({
  name: 'list_segments',
  displayName: 'List Segments',
  description: 'List all user segments',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const { limit } = context.propsValue as unknown as { limit?: number }
    const params = limit ? `?limit=${limit}` : ''
    return fullstoryRequest(context.auth as unknown as string, `/segments/v1${params}`)
  },
})

const createNoteAction = createAction({
  name: 'create_note',
  displayName: 'Create Note',
  description: 'Add a note to a session',
  requireAuth: true,
  props: {
    sessionId: Property.ShortText({ displayName: 'Session ID', required: true }),
    text: Property.LongText({ displayName: 'Note Text', required: true }),
  },
  async run(context) {
    const { sessionId, text } = context.propsValue as unknown as { sessionId: string; text: string }
    return fullstoryRequest(context.auth as unknown as string, `/sessions/v2/${sessionId}/notes`, 'POST', { text })
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the FullStory API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method', required: true,
      options: { options: [{ label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' }, { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' }, { label: 'DELETE', value: 'DELETE' }] },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'API path (e.g. /segments/v1)', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    return fullstoryRequest(context.auth as unknown as string, path, method, body ?? undefined)
  },
})

// --- Triggers ---

const rageClickDetectedTrigger = createTrigger({
  name: 'rage_click_detected',
  displayName: 'Rage Click Detected',
  description: 'Triggers when rage click events are detected (polling)',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: {},
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable() {},
  async run(context) {
    const lastPoll = (await context.store.get('lastPoll')) as string | null
    const data = await fullstoryRequest(context.auth as unknown as string, '/events/v2?type=rage_click&limit=20') as Array<{
      id: string; timestamp: string; [key: string]: unknown
    }>
    const events = Array.isArray(data) ? data : []
    const newEvents = events.filter((e) => {
      if (lastPoll && new Date(e.timestamp) <= new Date(lastPoll)) return false
      return true
    })
    await context.store.put('lastPoll', new Date().toISOString())
    return newEvents
  },
})

export const fullstory = createPiece({
  displayName: 'FullStory',
  description: 'Digital experience analytics and session replay',
  logoUrl: 'https://weavz.io/integrations/fullstory.svg',
  authors: [],
  categories: [PieceCategory.BUSINESS_INTELLIGENCE],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your FullStory API key',
    required: true,
  }),
  actions: [searchSessionsAction, getEventsAction, listSegmentsAction, createNoteAction, customApiCallAction],
  triggers: [rageClickDetectedTrigger],
})
