import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://api-platform.cvent.com/ea'

async function cventRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data: any = await response.json()
  if (!response.ok) throw new Error(`Cvent API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

// --- Actions ---

const listEventsAction = createAction({
  name: 'list_events',
  displayName: 'List Events',
  description: 'List events from Cvent',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
  },
  async run(context) {
    const { limit } = context.propsValue as unknown as { limit?: number }
    const token = (context.auth as any).access_token
    return cventRequest(token, `/events?limit=${limit ?? 25}`)
  },
})

const getEventAction = createAction({
  name: 'get_event',
  displayName: 'Get Event',
  description: 'Get an event by ID from Cvent',
  requireAuth: true,
  props: {
    eventId: Property.ShortText({ displayName: 'Event ID', required: true }),
  },
  async run(context) {
    const { eventId } = context.propsValue as unknown as { eventId: string }
    const token = (context.auth as any).access_token
    return cventRequest(token, `/events/${eventId}`)
  },
})

const listRegistrantsAction = createAction({
  name: 'list_registrants',
  displayName: 'List Registrants',
  description: 'List registrants for an event in Cvent',
  requireAuth: true,
  props: {
    eventId: Property.ShortText({ displayName: 'Event ID', required: true }),
  },
  async run(context) {
    const { eventId } = context.propsValue as unknown as { eventId: string }
    const token = (context.auth as any).access_token
    return cventRequest(token, `/events/${eventId}/registrants`)
  },
})

const getSessionsAction = createAction({
  name: 'get_sessions',
  displayName: 'Get Sessions',
  description: 'List sessions for an event in Cvent',
  requireAuth: true,
  props: {
    eventId: Property.ShortText({ displayName: 'Event ID', required: true }),
  },
  async run(context) {
    const { eventId } = context.propsValue as unknown as { eventId: string }
    const token = (context.auth as any).access_token
    return cventRequest(token, `/events/${eventId}/sessions`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Cvent API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method', required: true, defaultValue: 'GET',
      options: { options: [
        { label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' },
        { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' },
        { label: 'DELETE', value: 'DELETE' },
      ]},
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'API path (e.g. /events)', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    const token = (context.auth as any).access_token
    return cventRequest(token, path, method, body ?? undefined)
  },
})

// --- Triggers ---

const newRegistrationTrigger = createTrigger({
  name: 'new_registration',
  displayName: 'New Registration',
  description: 'Triggers when a new registration is completed in Cvent',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: {},
  async onEnable(context) {
    const token = (context.auth as any).access_token
    const result = await cventRequest(token, '/webhooks', 'POST', {
      url: context.webhookUrl,
      events: ['registration.completed'],
    })
    await context.store.put('webhookId', result.id)
  },
  async onDisable(context) {
    const webhookId = await context.store.get('webhookId') as string
    if (webhookId) {
      const token = (context.auth as any).access_token
      await cventRequest(token, `/webhooks/${webhookId}`, 'DELETE')
      await context.store.delete('webhookId')
    }
  },
  async run(context) {
    return [context.payload.body]
  },
})

const eventUpdatedTrigger = createTrigger({
  name: 'event_updated',
  displayName: 'Event Updated',
  description: 'Triggers when an event is updated in Cvent',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: { eventId: '123', name: 'Annual Conference' },
  async onEnable(context) {
    const token = (context.auth as any).access_token
    const result = await cventRequest(token, '/webhooks', 'POST', {
      url: context.webhookUrl,
      events: ['event.updated'],
    })
    await context.store.put('webhookId', result.id)
  },
  async onDisable(context) {
    const webhookId = await context.store.get('webhookId') as string
    if (webhookId) {
      const token = (context.auth as any).access_token
      await cventRequest(token, `/webhooks/${webhookId}`, 'DELETE')
      await context.store.delete('webhookId')
    }
  },
  async run(context) {
    return [context.payload.body]
  },
})

// --- Piece ---

export const cvent = createPiece({
  displayName: 'Cvent',
  description: 'Event management platform for meetings, conferences, and trade shows',
  logoUrl: 'https://weavz.io/integrations/cvent.svg',
  authors: [],
  categories: [PieceCategory.MARKETING],
  auth: PieceAuth.OAuth2({
    displayName: 'Authentication',
    description: 'Connect your Cvent account',
    required: true,
    authUrl: 'https://sso.cvent.com/as/authorization.oauth2',
    tokenUrl: 'https://sso.cvent.com/as/token.oauth2',
    scope: [],
  }),
  actions: [listEventsAction, getEventAction, listRegistrantsAction, getSessionsAction, customApiCallAction],
  triggers: [newRegistrationTrigger, eventUpdatedTrigger],
})
