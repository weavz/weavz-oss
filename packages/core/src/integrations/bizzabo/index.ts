import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://api.bizzabo.com/api'

async function bizzaboRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data: any = await response.json()
  if (!response.ok) throw new Error(`Bizzabo API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

// --- Actions ---

const listEventsAction = createAction({
  name: 'list_events',
  displayName: 'List Events',
  description: 'List events from Bizzabo',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 25 }),
  },
  async run(context) {
    const { page, pageSize } = context.propsValue as unknown as { page?: number; pageSize?: number }
    const params = new URLSearchParams()
    if (page !== undefined) params.set('page', String(page))
    params.set('pageSize', String(pageSize ?? 25))
    const query = params.toString() ? `?${params}` : ''
    return bizzaboRequest(context.auth as unknown as string, `/events${query}`)
  },
})

const getEventAction = createAction({
  name: 'get_event',
  displayName: 'Get Event',
  description: 'Get an event by ID from Bizzabo',
  requireAuth: true,
  props: {
    eventId: Property.Number({ displayName: 'Event ID', required: true }),
  },
  async run(context) {
    const { eventId } = context.propsValue as unknown as { eventId: number }
    return bizzaboRequest(context.auth as unknown as string, `/events/${eventId}`)
  },
})

const listAttendeesAction = createAction({
  name: 'list_attendees',
  displayName: 'List Attendees',
  description: 'List registrations for an event in Bizzabo',
  requireAuth: true,
  props: {
    eventId: Property.Number({ displayName: 'Event ID', required: true }),
  },
  async run(context) {
    const { eventId } = context.propsValue as unknown as { eventId: number }
    return bizzaboRequest(context.auth as unknown as string, `/events/${eventId}/registrations`)
  },
})

const createRegistrationAction = createAction({
  name: 'create_registration',
  displayName: 'Create Registration',
  description: 'Register an attendee for an event in Bizzabo',
  requireAuth: true,
  props: {
    eventId: Property.Number({ displayName: 'Event ID', required: true }),
    firstName: Property.ShortText({ displayName: 'First Name', required: true }),
    lastName: Property.ShortText({ displayName: 'Last Name', required: true }),
    email: Property.ShortText({ displayName: 'Email', required: true }),
  },
  async run(context) {
    const { eventId, firstName, lastName, email } = context.propsValue as unknown as {
      eventId: number; firstName: string; lastName: string; email: string
    }
    return bizzaboRequest(context.auth as unknown as string, `/events/${eventId}/registrations`, 'POST', {
      firstName, lastName, email,
    })
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Bizzabo API',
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
    return bizzaboRequest(context.auth as unknown as string, path, method, body ?? undefined)
  },
})

// --- Triggers ---

const registrationCreatedTrigger = createTrigger({
  name: 'registration_created',
  displayName: 'Registration Created',
  description: 'Triggers when a new registration is created in Bizzabo',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: {},
  async onEnable(context) {
    const token = context.auth as unknown as string
    const result = await bizzaboRequest(token, '/webhooks', 'POST', {
      url: context.webhookUrl,
      events: ['registration.created'],
    })
    await context.store.put('webhookId', result.id)
  },
  async onDisable(context) {
    const webhookId = await context.store.get('webhookId') as string
    if (webhookId) {
      const token = context.auth as unknown as string
      await bizzaboRequest(token, `/webhooks/${webhookId}`, 'DELETE')
      await context.store.delete('webhookId')
    }
  },
  async run(context) {
    return [context.payload.body]
  },
})

const checkInTrigger = createTrigger({
  name: 'check_in',
  displayName: 'Check In',
  description: 'Triggers when an attendee checks in at a Bizzabo event',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: { id: 123, attendeeId: 456 },
  async onEnable(context) {
    const token = context.auth as unknown as string
    const result = await bizzaboRequest(token, '/webhooks', 'POST', {
      url: context.webhookUrl,
      events: ['checkin.created'],
    })
    await context.store.put('webhookId', result.id)
  },
  async onDisable(context) {
    const webhookId = await context.store.get('webhookId') as string
    if (webhookId) {
      const token = context.auth as unknown as string
      await bizzaboRequest(token, `/webhooks/${webhookId}`, 'DELETE')
      await context.store.delete('webhookId')
    }
  },
  async run(context) {
    return [context.payload.body]
  },
})

// --- Piece ---

export const bizzabo = createPiece({
  displayName: 'Bizzabo',
  description: 'Event management and experience platform',
  logoUrl: 'https://weavz.io/integrations/bizzabo.svg',
  authors: [],
  categories: [PieceCategory.MARKETING],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your Bizzabo API key',
    required: true,
  }),
  actions: [listEventsAction, getEventAction, listAttendeesAction, createRegistrationAction, customApiCallAction],
  triggers: [registrationCreatedTrigger, checkInTrigger],
})
