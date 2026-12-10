import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://api.calendly.com'

async function calendlyRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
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
    throw new Error(`Calendly API error (${response.status}): ${error}`)
  }
  return response.json()
}

async function getCurrentUserUri(token: string): Promise<string> {
  const data = await calendlyRequest(token, '/users/me') as { resource: { uri: string; current_organization: string } }
  return data.resource.uri
}

async function getCurrentOrgUri(token: string): Promise<string> {
  const data = await calendlyRequest(token, '/users/me') as { resource: { uri: string; current_organization: string } }
  return data.resource.current_organization
}

const listEventTypesAction = createAction({
  name: 'list_event_types',
  displayName: 'List Event Types',
  description: 'List all event types for the authenticated user',
  requireAuth: true,
  props: {
    active: Property.StaticDropdown({
      displayName: 'Active',
      required: false,
      options: {
        options: [
          { label: 'All', value: '' },
          { label: 'Active', value: 'true' },
          { label: 'Inactive', value: 'false' },
        ],
      },
    }),
    count: Property.Number({ displayName: 'Count', required: false, defaultValue: 20 }),
  },
  async run(context) {
    const { active, count } = context.propsValue as unknown as { active?: string; count?: number }
    const userUri = await getCurrentUserUri(context.auth as unknown as string)
    const params = new URLSearchParams()
    params.set('user', userUri)
    params.set('count', String(count ?? 20))
    if (active) params.set('active', active)
    return calendlyRequest(context.auth as unknown as string, `/event_types?${params}`)
  },
})

const getEventTypeAction = createAction({
  name: 'get_event_type',
  displayName: 'Get Event Type',
  description: 'Get details of a specific event type by UUID',
  requireAuth: true,
  props: {
    eventTypeUuid: Property.ShortText({ displayName: 'Event Type UUID', required: true }),
  },
  async run(context) {
    const { eventTypeUuid } = context.propsValue as unknown as { eventTypeUuid: string }
    return calendlyRequest(context.auth as unknown as string, `/event_types/${eventTypeUuid}`)
  },
})

const listScheduledEventsAction = createAction({
  name: 'list_scheduled_events',
  displayName: 'List Scheduled Events',
  description: 'List scheduled events for the authenticated user',
  requireAuth: true,
  props: {
    count: Property.Number({ displayName: 'Count', required: false, defaultValue: 20 }),
    status: Property.StaticDropdown({
      displayName: 'Status',
      required: false,
      options: {
        options: [
          { label: 'All', value: '' },
          { label: 'Active', value: 'active' },
          { label: 'Canceled', value: 'canceled' },
        ],
      },
    }),
    minStartTime: Property.ShortText({
      displayName: 'Min Start Time',
      description: 'ISO 8601 datetime (e.g. 2024-01-01T00:00:00Z)',
      required: false,
    }),
    maxStartTime: Property.ShortText({
      displayName: 'Max Start Time',
      description: 'ISO 8601 datetime (e.g. 2024-12-31T23:59:59Z)',
      required: false,
    }),
  },
  async run(context) {
    const { count, status, minStartTime, maxStartTime } = context.propsValue as unknown as {
      count?: number; status?: string; minStartTime?: string; maxStartTime?: string
    }
    const userUri = await getCurrentUserUri(context.auth as unknown as string)
    const params = new URLSearchParams()
    params.set('user', userUri)
    params.set('count', String(count ?? 20))
    if (status) params.set('status', status)
    if (minStartTime) params.set('min_start_time', minStartTime)
    if (maxStartTime) params.set('max_start_time', maxStartTime)
    return calendlyRequest(context.auth as unknown as string, `/scheduled_events?${params}`)
  },
})

const getEventAction = createAction({
  name: 'get_event',
  displayName: 'Get Event',
  description: 'Get details of a specific scheduled event by UUID',
  requireAuth: true,
  props: {
    eventUuid: Property.ShortText({ displayName: 'Event UUID', required: true }),
  },
  async run(context) {
    const { eventUuid } = context.propsValue as unknown as { eventUuid: string }
    return calendlyRequest(context.auth as unknown as string, `/scheduled_events/${eventUuid}`)
  },
})

const getEventInviteesAction = createAction({
  name: 'get_event_invitees',
  displayName: 'Get Event Invitees',
  description: 'List invitees for a specific scheduled event',
  requireAuth: true,
  props: {
    eventUuid: Property.ShortText({ displayName: 'Event UUID', required: true }),
    count: Property.Number({ displayName: 'Count', required: false, defaultValue: 20 }),
    status: Property.StaticDropdown({
      displayName: 'Status',
      required: false,
      options: {
        options: [
          { label: 'All', value: '' },
          { label: 'Active', value: 'active' },
          { label: 'Canceled', value: 'canceled' },
        ],
      },
    }),
  },
  async run(context) {
    const { eventUuid, count, status } = context.propsValue as unknown as { eventUuid: string; count?: number; status?: string }
    const params = new URLSearchParams()
    params.set('count', String(count ?? 20))
    if (status) params.set('status', status)
    return calendlyRequest(context.auth as unknown as string, `/scheduled_events/${eventUuid}/invitees?${params}`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Calendly API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      options: {
        options: [
          { label: 'GET', value: 'GET' },
          { label: 'POST', value: 'POST' },
          { label: 'PUT', value: 'PUT' },
          { label: 'PATCH', value: 'PATCH' },
          { label: 'DELETE', value: 'DELETE' },
        ],
      },
    }),
    path: Property.ShortText({ displayName: 'Path', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    return calendlyRequest(context.auth as unknown as string, path, method, body ?? undefined)
  },
})

const inviteeCreatedTrigger = createTrigger({
  name: 'invitee_created',
  displayName: 'Invitee Created',
  description: 'Triggers when a new invitee books an event',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: {
    event: 'invitee.created',
    payload: {
      event_type: { uuid: 'abc123', kind: 'One-on-One', name: 'Meeting', duration: 30 },
      event: { uuid: 'evt123', start_time: '2024-06-01T10:00:00Z', end_time: '2024-06-01T10:30:00Z' },
      invitee: { uuid: 'inv123', name: 'John Doe', email: 'john@example.com', status: 'active' },
    },
  },
  async onEnable(context) {
    const orgUri = await getCurrentOrgUri(context.auth as unknown as string)
    const res = await calendlyRequest(context.auth as unknown as string, '/webhook_subscriptions', 'POST', {
      url: context.webhookUrl,
      events: ['invitee.created'],
      organization: orgUri,
      scope: 'organization',
    })
    await context.store.put('webhookId', (res as { resource: { uri: string } }).resource.uri)
  },
  async onDisable(context) {
    const webhookUri = (await context.store.get('webhookId')) as string | null
    if (webhookUri) {
      const uuidMatch = webhookUri.match(/webhook_subscriptions\/(.+)$/)
      if (uuidMatch) {
        try {
          await calendlyRequest(context.auth as unknown as string, `/webhook_subscriptions/${uuidMatch[1]}`, 'DELETE')
        } catch { /* ignore cleanup errors */ }
      }
    }
  },
  async run(context) {
    return [context.payload.body]
  },
})

const inviteeCanceledTrigger = createTrigger({
  name: 'invitee_canceled',
  displayName: 'Invitee Canceled',
  description: 'Triggers when an invitee cancels a scheduled event',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: {
    event: 'invitee.canceled',
    payload: {
      event_type: { uuid: 'abc123', kind: 'One-on-One', name: 'Meeting', duration: 30 },
      event: { uuid: 'evt123', start_time: '2024-06-01T10:00:00Z', end_time: '2024-06-01T10:30:00Z' },
      invitee: { uuid: 'inv123', name: 'John Doe', email: 'john@example.com', status: 'canceled' },
      cancellation: { canceled_by: 'John Doe', reason: 'No longer needed' },
    },
  },
  async onEnable(context) {
    const orgUri = await getCurrentOrgUri(context.auth as unknown as string)
    const res = await calendlyRequest(context.auth as unknown as string, '/webhook_subscriptions', 'POST', {
      url: context.webhookUrl,
      events: ['invitee.canceled'],
      organization: orgUri,
      scope: 'organization',
    })
    await context.store.put('webhookId', (res as { resource: { uri: string } }).resource.uri)
  },
  async onDisable(context) {
    const webhookUri = (await context.store.get('webhookId')) as string | null
    if (webhookUri) {
      const uuidMatch = webhookUri.match(/webhook_subscriptions\/(.+)$/)
      if (uuidMatch) {
        try {
          await calendlyRequest(context.auth as unknown as string, `/webhook_subscriptions/${uuidMatch[1]}`, 'DELETE')
        } catch { /* ignore cleanup errors */ }
      }
    }
  },
  async run(context) {
    return [context.payload.body]
  },
})

export const calendly = createPiece({
  displayName: 'Calendly',
  description: 'Scheduling automation platform for meetings and appointments',
  logoUrl: 'https://weavz.io/integrations/calendly.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.SecretText({
    displayName: 'Personal Access Token',
    description: 'Your Calendly Personal Access Token. Generate one at https://calendly.com/integrations/api_webhooks',
    required: true,
  }),
  actions: [
    listEventTypesAction,
    getEventTypeAction,
    listScheduledEventsAction,
    getEventAction,
    getEventInviteesAction,
    customApiCallAction,
  ],
  triggers: [inviteeCreatedTrigger, inviteeCanceledTrigger],
})
