import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://api.aircall.io/v1'

function getAuth(context: { auth: unknown }): string {
  const auth = context.auth as any
  return btoa(auth.username + ':' + auth.password)
}

async function aircallRequest(auth: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Basic ${auth}`,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await response.json()
  if (!response.ok) throw new Error(`Aircall API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

// --- Actions ---

const createCallAction = createAction({
  name: 'create_call',
  displayName: 'Create Call',
  description: 'Initiate a new outbound call via Aircall',
  requireAuth: true,
  props: {
    number_id: Property.Number({ displayName: 'Number ID', description: 'Aircall number ID to call from', required: true }),
    to: Property.ShortText({ displayName: 'To', description: 'Phone number to dial', required: true }),
  },
  async run(context) {
    const { number_id, to } = context.propsValue as unknown as { number_id: number; to: string }
    return aircallRequest(getAuth(context), '/calls', 'POST', { number_id, to })
  },
})

const listCallsAction = createAction({
  name: 'list_calls',
  displayName: 'List Calls',
  description: 'List calls in Aircall',
  requireAuth: true,
  props: {
    per_page: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 25 }),
    page: Property.Number({ displayName: 'Page', required: false }),
    direction: Property.StaticDropdown({
      displayName: 'Direction', required: false,
      options: { options: [{ label: 'Inbound', value: 'inbound' }, { label: 'Outbound', value: 'outbound' }] },
    }),
  },
  async run(context) {
    const { per_page, page, direction } = context.propsValue as unknown as {
      per_page?: number; page?: number; direction?: string
    }
    const params = new URLSearchParams()
    if (per_page) params.set('per_page', String(per_page))
    if (page) params.set('page', String(page))
    if (direction) params.set('direction', direction)
    const query = params.toString() ? `?${params}` : ''
    return aircallRequest(getAuth(context), `/calls${query}`)
  },
})

const listContactsAction = createAction({
  name: 'list_contacts',
  displayName: 'List Contacts',
  description: 'List contacts in Aircall',
  requireAuth: true,
  props: {
    per_page: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 25 }),
    page: Property.Number({ displayName: 'Page', required: false }),
  },
  async run(context) {
    const { per_page, page } = context.propsValue as unknown as { per_page?: number; page?: number }
    const params = new URLSearchParams()
    if (per_page) params.set('per_page', String(per_page))
    if (page) params.set('page', String(page))
    const query = params.toString() ? `?${params}` : ''
    return aircallRequest(getAuth(context), `/contacts${query}`)
  },
})

const listUsersAction = createAction({
  name: 'list_users',
  displayName: 'List Users',
  description: 'List users (agents) in Aircall',
  requireAuth: true,
  props: {},
  async run(context) {
    return aircallRequest(getAuth(context), '/users')
  },
})

const listNumbersAction = createAction({
  name: 'list_numbers',
  displayName: 'List Numbers',
  description: 'List phone numbers in Aircall',
  requireAuth: true,
  props: {},
  async run(context) {
    return aircallRequest(getAuth(context), '/numbers')
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Aircall API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method', required: true,
      options: { options: [{ label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' }, { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' }, { label: 'DELETE', value: 'DELETE' }] },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'API path (e.g. /calls)', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    return aircallRequest(getAuth(context), path, method, body ?? undefined)
  },
})

// --- Triggers ---

const callCreatedTrigger = createTrigger({
  name: 'call_created',
  displayName: 'Call Created',
  description: 'Triggers when a new call is created in Aircall',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: {
    event: 'call.created',
    data: { id: 123456, direction: 'inbound', status: 'ringing', started_at: 1705312000 },
  },
  async onEnable(context) {
    const res = await aircallRequest(getAuth(context), '/webhooks', 'POST', {
      url: context.webhookUrl,
      events: ['call.created'],
    })
    await context.store.put('webhookId', (res as { webhook: { id: number } }).webhook.id)
  },
  async onDisable(context) {
    const webhookId = (await context.store.get('webhookId')) as number | null
    if (webhookId) {
      try { await aircallRequest(getAuth(context), `/webhooks/${webhookId}`, 'DELETE') } catch { /* ignore */ }
    }
  },
  async run(context) {
    return [context.payload.body]
  },
})

const callEndedTrigger = createTrigger({
  name: 'call_ended',
  displayName: 'Call Ended',
  description: 'Triggers when a call ends in Aircall',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: {
    event: 'call.ended',
    data: { id: 123456, direction: 'inbound', status: 'done', duration: 120, ended_at: 1705312120 },
  },
  async onEnable(context) {
    const res = await aircallRequest(getAuth(context), '/webhooks', 'POST', {
      url: context.webhookUrl,
      events: ['call.ended'],
    })
    await context.store.put('webhookId', (res as { webhook: { id: number } }).webhook.id)
  },
  async onDisable(context) {
    const webhookId = (await context.store.get('webhookId')) as number | null
    if (webhookId) {
      try { await aircallRequest(getAuth(context), `/webhooks/${webhookId}`, 'DELETE') } catch { /* ignore */ }
    }
  },
  async run(context) {
    return [context.payload.body]
  },
})

const voicemailTrigger = createTrigger({
  name: 'voicemail',
  displayName: 'Voicemail Left',
  description: 'Triggers when a voicemail is left in Aircall',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: {
    event: 'call.voicemail_left',
    data: { id: 123456, voicemail: { url: 'https://example.com/voicemail.mp3', duration: 30 } },
  },
  async onEnable(context) {
    const res = await aircallRequest(getAuth(context), '/webhooks', 'POST', {
      url: context.webhookUrl,
      events: ['call.voicemail_left'],
    })
    await context.store.put('webhookId', (res as { webhook: { id: number } }).webhook.id)
  },
  async onDisable(context) {
    const webhookId = (await context.store.get('webhookId')) as number | null
    if (webhookId) {
      try { await aircallRequest(getAuth(context), `/webhooks/${webhookId}`, 'DELETE') } catch { /* ignore */ }
    }
  },
  async run(context) {
    return [context.payload.body]
  },
})

export const aircall = createPiece({
  displayName: 'Aircall',
  description: 'Cloud-based phone system for business communication',
  logoUrl: 'https://weavz.io/integrations/aircall.svg',
  authors: [],
  categories: [PieceCategory.COMMUNICATION],
  auth: PieceAuth.BasicAuth({
    displayName: 'Authentication',
    description: 'Your Aircall API ID and API Token',
    required: true,
    username: { displayName: 'API ID', description: 'Your Aircall API ID' },
    password: { displayName: 'API Token', description: 'Your Aircall API Token' },
  }),
  actions: [createCallAction, listCallsAction, listContactsAction, listUsersAction, listNumbersAction, customApiCallAction],
  triggers: [callCreatedTrigger, callEndedTrigger, voicemailTrigger],
})
