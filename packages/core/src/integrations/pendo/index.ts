import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://app.pendo.io/api/v1'

async function pendoRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'x-pendo-integration-key': token,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await response.json()
  if (!response.ok) throw new Error(`Pendo API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

// --- Actions ---

const listVisitorsAction = createAction({
  name: 'list_visitors',
  displayName: 'List Visitors',
  description: 'Run an aggregation query to list visitors',
  requireAuth: true,
  props: {
    query: Property.Json({
      displayName: 'Aggregation Query',
      description: 'Pendo aggregation query JSON',
      required: true,
    }),
  },
  async run(context) {
    const { query } = context.propsValue as unknown as { query: unknown }
    return pendoRequest(context.auth as unknown as string, '/aggregation', 'POST', query as Record<string, unknown>)
  },
})

const getFeatureUsageAction = createAction({
  name: 'get_feature_usage',
  displayName: 'Get Feature Usage',
  description: 'Get usage data for a specific feature',
  requireAuth: true,
  props: {
    featureId: Property.ShortText({ displayName: 'Feature ID', required: true }),
  },
  async run(context) {
    const { featureId } = context.propsValue as unknown as { featureId: string }
    return pendoRequest(context.auth as unknown as string, `/feature/${featureId}`)
  },
})

const listGuidesAction = createAction({
  name: 'list_guides',
  displayName: 'List Guides',
  description: 'List all in-app guides',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const { limit } = context.propsValue as unknown as { limit?: number }
    const params = limit ? `?limit=${limit}` : ''
    return pendoRequest(context.auth as unknown as string, `/guide${params}`)
  },
})

const trackEventAction = createAction({
  name: 'track_event',
  displayName: 'Track Event',
  description: 'Track a custom event for a visitor',
  requireAuth: true,
  props: {
    type: Property.ShortText({ displayName: 'Event Type', required: true }),
    visitorId: Property.ShortText({ displayName: 'Visitor ID', required: true }),
    properties: Property.Json({ displayName: 'Properties', description: 'Event properties', required: false }),
  },
  async run(context) {
    const { type, visitorId, properties } = context.propsValue as unknown as {
      type: string; visitorId: string; properties?: Record<string, unknown>
    }
    const body: Record<string, unknown> = { type, visitorId }
    if (properties) body.properties = properties
    return pendoRequest(context.auth as unknown as string, '/track', 'POST', body)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Pendo API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method', required: true,
      options: { options: [{ label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' }, { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' }, { label: 'DELETE', value: 'DELETE' }] },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'API path (e.g. /guide)', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    return pendoRequest(context.auth as unknown as string, path, method, body ?? undefined)
  },
})

// --- Triggers ---

const guideSeenTrigger = createTrigger({
  name: 'guide_seen',
  displayName: 'Guide Seen',
  description: 'Triggers when a guide has been seen by new visitors (polling)',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: {
    id: 'guide_123',
    name: 'Welcome Tour',
    views: 150,
    last_seen_at: '2025-01-01T00:00:00.000Z',
  },
  async onEnable(context) {
    const guides = await pendoRequest(context.auth as unknown as string, '/guide?limit=100') as Array<{
      id: string; [key: string]: unknown
    }>
    const statsMap: Record<string, unknown> = {}
    if (Array.isArray(guides)) {
      for (const g of guides) {
        statsMap[g.id] = g
      }
    }
    await context.store.put('lastGuideStats', JSON.stringify(statsMap))
  },
  async onDisable() {},
  async run(context) {
    const lastStatsStr = (await context.store.get('lastGuideStats')) as string | null
    const lastStats = lastStatsStr ? JSON.parse(lastStatsStr) as Record<string, { numVisitorsSeen?: number; [key: string]: unknown }> : {}
    const guides = await pendoRequest(context.auth as unknown as string, '/guide?limit=100') as Array<{
      id: string; numVisitorsSeen?: number; [key: string]: unknown
    }>
    const guideList = Array.isArray(guides) ? guides : []
    const updatedGuides = guideList.filter((g) => {
      const prev = lastStats[g.id]
      if (!prev) return true
      return (g.numVisitorsSeen ?? 0) > (prev.numVisitorsSeen ?? 0)
    })
    const newStats: Record<string, unknown> = {}
    for (const g of guideList) newStats[g.id] = g
    await context.store.put('lastGuideStats', JSON.stringify(newStats))
    return updatedGuides
  },
})

export const pendo = createPiece({
  displayName: 'Pendo',
  description: 'Product analytics and user guidance platform',
  logoUrl: 'https://weavz.io/integrations/pendo.svg',
  authors: [],
  categories: [PieceCategory.BUSINESS_INTELLIGENCE],
  auth: PieceAuth.SecretText({
    displayName: 'Integration Key',
    description: 'Your Pendo integration key',
    required: true,
  }),
  actions: [listVisitorsAction, getFeatureUsageAction, listGuidesAction, trackEventAction, customApiCallAction],
  triggers: [guideSeenTrigger],
})
