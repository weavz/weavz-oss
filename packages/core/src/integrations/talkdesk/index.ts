import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://api.talkdeskapp.com'

async function talkdeskRequest(accessToken: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await response.json()
  if (!response.ok) throw new Error(`Talkdesk API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

// --- Actions ---

const listContactsAction = createAction({
  name: 'list_contacts',
  displayName: 'List Contacts',
  description: 'List contacts in Talkdesk',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false }),
    per_page: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 20 }),
  },
  async run(context) {
    const { page, per_page } = context.propsValue as unknown as { page?: number; per_page?: number }
    const params = new URLSearchParams()
    if (page !== undefined) params.set('page', String(page))
    params.set('per_page', String(per_page ?? 20))
    const qs = params.toString()
    return talkdeskRequest(
      (context.auth as unknown as { access_token: string }).access_token,
      `/contacts${qs ? '?' + qs : ''}`,
    )
  },
})

const getContactAction = createAction({
  name: 'get_contact',
  displayName: 'Get Contact',
  description: 'Get a specific contact by ID',
  requireAuth: true,
  props: {
    contactId: Property.ShortText({ displayName: 'Contact ID', required: true }),
  },
  async run(context) {
    const { contactId } = context.propsValue as unknown as { contactId: string }
    return talkdeskRequest(
      (context.auth as unknown as { access_token: string }).access_token,
      `/contacts/${contactId}`,
    )
  },
})

const listAgentsAction = createAction({
  name: 'list_agents',
  displayName: 'List Agents',
  description: 'List agents in Talkdesk',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false }),
  },
  async run(context) {
    const { page } = context.propsValue as unknown as { page?: number }
    const params = page !== undefined ? `?page=${page}` : ''
    return talkdeskRequest(
      (context.auth as unknown as { access_token: string }).access_token,
      `/agents${params}`,
    )
  },
})

const getCallAction = createAction({
  name: 'get_call',
  displayName: 'Get Call',
  description: 'Get details of a specific call',
  requireAuth: true,
  props: {
    callId: Property.ShortText({ displayName: 'Call ID', required: true }),
  },
  async run(context) {
    const { callId } = context.propsValue as unknown as { callId: string }
    return talkdeskRequest(
      (context.auth as unknown as { access_token: string }).access_token,
      `/calls/${callId}`,
    )
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Talkdesk API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method', required: true,
      options: { options: [
        { label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' },
        { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' },
        { label: 'DELETE', value: 'DELETE' },
      ]},
    }),
    path: Property.ShortText({ displayName: 'Path', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
    queryParams: Property.Object({ displayName: 'Query Parameters', required: false }),
  },
  async run(context) {
    const { method, path, body, queryParams } = context.propsValue as unknown as {
      method: string; path: string; body?: Record<string, unknown>; queryParams?: Record<string, string>
    }
    const params = queryParams && Object.keys(queryParams).length > 0 ? '?' + new URLSearchParams(queryParams).toString() : ''
    return talkdeskRequest(
      (context.auth as unknown as { access_token: string }).access_token,
      `${path}${params}`, method, body ?? undefined,
    )
  },
})

// --- Triggers ---

const callEndedTrigger = createTrigger({
  name: 'call_ended',
  displayName: 'Call Ended',
  description: 'Triggers when a call is finished',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: {
    call_id: '123',
    duration: 120,
    agent_id: 'a1',
  },
  async onEnable(context) {
    const res = await talkdeskRequest(
      (context.auth as unknown as { access_token: string }).access_token,
      '/webhooks', 'POST', {
        url: context.webhookUrl,
        events: ['call.finished'],
      },
    )
    await context.store.put('webhookId', (res as { id: string }).id)
  },
  async onDisable(context) {
    const webhookId = (await context.store.get('webhookId')) as string | null
    if (webhookId) {
      try {
        await talkdeskRequest(
          (context.auth as unknown as { access_token: string }).access_token,
          `/webhooks/${webhookId}`, 'DELETE',
        )
      } catch { /* ignore cleanup errors */ }
    }
  },
  async run(context) {
    return [context.payload.body]
  },
})

const contactCreatedTrigger = createTrigger({
  name: 'contact_created',
  displayName: 'Contact Created',
  description: 'Triggers when a new contact is created',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: {
    contact_id: '123',
    name: 'John Doe',
  },
  async onEnable(context) {
    const res = await talkdeskRequest(
      (context.auth as unknown as { access_token: string }).access_token,
      '/webhooks', 'POST', {
        url: context.webhookUrl,
        events: ['contact.created'],
      },
    )
    await context.store.put('webhookId', (res as { id: string }).id)
  },
  async onDisable(context) {
    const webhookId = (await context.store.get('webhookId')) as string | null
    if (webhookId) {
      try {
        await talkdeskRequest(
          (context.auth as unknown as { access_token: string }).access_token,
          `/webhooks/${webhookId}`, 'DELETE',
        )
      } catch { /* ignore cleanup errors */ }
    }
  },
  async run(context) {
    return [context.payload.body]
  },
})

// --- Piece ---

export const talkdesk = createPiece({
  displayName: 'Talkdesk',
  description: 'Cloud contact center platform for customer service and engagement',
  logoUrl: 'https://weavz.io/integrations/talkdesk.svg',
  authors: [],
  categories: [PieceCategory.COMMUNICATION],
  auth: PieceAuth.OAuth2({
    displayName: 'Authentication',
    description: 'Connect your Talkdesk account',
    required: true,
    authUrl: 'https://account.talkdeskid.com/oauth/authorize',
    tokenUrl: 'https://account.talkdeskid.com/oauth/token',
    scope: ['contacts:read', 'contacts:write', 'calls:read', 'agents:read'],
  }),
  actions: [listContactsAction, getContactAction, listAgentsAction, getCallAction, customApiCallAction],
  triggers: [callEndedTrigger, contactCreatedTrigger],
})
