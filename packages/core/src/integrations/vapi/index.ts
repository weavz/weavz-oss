import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://api.vapi.ai'

async function vapiRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await response.json()
  if (!response.ok) throw new Error(`Vapi API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

// --- Actions ---

const createAssistantAction = createAction({
  name: 'create_assistant',
  displayName: 'Create Assistant',
  description: 'Create a new voice AI assistant',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Assistant Name', required: true }),
    model: Property.ShortText({ displayName: 'Model', description: 'LLM model to use', required: true }),
    firstMessage: Property.LongText({ displayName: 'First Message', description: 'The first message the assistant says when a call starts', required: true }),
  },
  async run(context) {
    const { name, model, firstMessage } = context.propsValue as unknown as { name: string; model: string; firstMessage: string }
    return vapiRequest(context.auth as unknown as string, '/assistant', 'POST', {
      name,
      model: { provider: 'openai', model },
      firstMessage,
    })
  },
})

const listAssistantsAction = createAction({
  name: 'list_assistants',
  displayName: 'List Assistants',
  description: 'List all voice assistants',
  requireAuth: true,
  props: {},
  async run(context) {
    return vapiRequest(context.auth as unknown as string, '/assistant')
  },
})

const createCallAction = createAction({
  name: 'create_call',
  displayName: 'Create Call',
  description: 'Initiate a new phone call with an assistant',
  requireAuth: true,
  props: {
    assistantId: Property.ShortText({ displayName: 'Assistant ID', required: true }),
    customer: Property.Json({
      displayName: 'Customer',
      description: 'Customer object with phone number, e.g. {"number": "+1234567890"}',
      required: true,
    }),
  },
  async run(context) {
    const { assistantId, customer } = context.propsValue as unknown as { assistantId: string; customer: unknown }
    return vapiRequest(context.auth as unknown as string, '/call', 'POST', {
      assistantId,
      customer,
    })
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
    return vapiRequest(context.auth as unknown as string, `/call/${callId}`)
  },
})

const listCallsAction = createAction({
  name: 'list_calls',
  displayName: 'List Calls',
  description: 'List all calls',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
  },
  async run(context) {
    const { limit } = context.propsValue as unknown as { limit?: number }
    const params = limit ? `?limit=${limit}` : ''
    return vapiRequest(context.auth as unknown as string, `/call${params}`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Vapi API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method', required: true,
      options: { options: [{ label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' }, { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' }, { label: 'DELETE', value: 'DELETE' }] },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'API path (e.g. /assistant)', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    return vapiRequest(context.auth as unknown as string, path, method, body ?? undefined)
  },
})

// --- Triggers ---

const callCompletedTrigger = createTrigger({
  name: 'call_completed',
  displayName: 'Call Completed',
  description: 'Triggers when a phone call completes',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: {
    call_id: '123',
    duration: 120,
    status: 'completed',
    transcript: 'Hello, how can I help you?',
  },
  async onEnable(context) {
    const res = await vapiRequest(context.auth as unknown as string, '/webhook', 'POST', {
      event: 'call.completed',
      url: context.webhookUrl,
    })
    await context.store.put('webhookId', (res as { id: string }).id)
  },
  async onDisable(context) {
    const webhookId = (await context.store.get('webhookId')) as string | null
    if (webhookId) {
      try { await vapiRequest(context.auth as unknown as string, `/webhook/${webhookId}`, 'DELETE') } catch {}
    }
  },
  async run(context) {
    return [context.payload.body]
  },
})

const callStartedTrigger = createTrigger({
  name: 'call_started',
  displayName: 'Call Started',
  description: 'Triggers when a phone call starts',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: {
    call_id: '456',
    assistant_id: 'asst_789',
    started_at: '2025-01-01T00:00:00.000Z',
  },
  async onEnable(context) {
    const res = await vapiRequest(context.auth as unknown as string, '/webhook', 'POST', {
      event: 'call.started',
      url: context.webhookUrl,
    })
    await context.store.put('webhookId', (res as { id: string }).id)
  },
  async onDisable(context) {
    const webhookId = (await context.store.get('webhookId')) as string | null
    if (webhookId) {
      try { await vapiRequest(context.auth as unknown as string, `/webhook/${webhookId}`, 'DELETE') } catch {}
    }
  },
  async run(context) {
    return [context.payload.body]
  },
})

export const vapi = createPiece({
  displayName: 'Vapi',
  description: 'Voice AI platform for building phone agents',
  logoUrl: 'https://weavz.io/integrations/vapi.svg',
  authors: [],
  categories: [PieceCategory.ARTIFICIAL_INTELLIGENCE],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your Vapi API key',
    required: true,
  }),
  actions: [createAssistantAction, listAssistantsAction, createCallAction, getCallAction, listCallsAction, customApiCallAction],
  triggers: [callCompletedTrigger, callStartedTrigger],
})
