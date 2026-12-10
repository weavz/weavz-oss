import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://api.retellai.com'

async function retellRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await response.json()
  if (!response.ok) throw new Error(`Retell AI API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

// --- Actions ---

const createAgentAction = createAction({
  name: 'create_agent',
  displayName: 'Create Agent',
  description: 'Create a new voice agent',
  requireAuth: true,
  props: {
    agent_name: Property.ShortText({ displayName: 'Agent Name', required: true }),
    llm_websocket_url: Property.ShortText({ displayName: 'LLM WebSocket URL', description: 'WebSocket URL for the LLM', required: true }),
    voice_id: Property.ShortText({ displayName: 'Voice ID', description: 'Voice to use for the agent', required: true }),
  },
  async run(context) {
    const { agent_name, llm_websocket_url, voice_id } = context.propsValue as unknown as {
      agent_name: string; llm_websocket_url: string; voice_id: string
    }
    return retellRequest(context.auth as unknown as string, '/create-agent', 'POST', {
      agent_name,
      llm_websocket_url,
      voice_id,
    })
  },
})

const getAgentAction = createAction({
  name: 'get_agent',
  displayName: 'Get Agent',
  description: 'Get details of a specific agent',
  requireAuth: true,
  props: {
    agentId: Property.ShortText({ displayName: 'Agent ID', required: true }),
  },
  async run(context) {
    const { agentId } = context.propsValue as unknown as { agentId: string }
    return retellRequest(context.auth as unknown as string, `/get-agent/${agentId}`)
  },
})

const createCallAction = createAction({
  name: 'create_call',
  displayName: 'Create Phone Call',
  description: 'Initiate a new outbound phone call',
  requireAuth: true,
  props: {
    agent_id: Property.ShortText({ displayName: 'Agent ID', required: true }),
    from_number: Property.ShortText({ displayName: 'From Number', description: 'Caller phone number', required: true }),
    to_number: Property.ShortText({ displayName: 'To Number', description: 'Recipient phone number', required: true }),
  },
  async run(context) {
    const { agent_id, from_number, to_number } = context.propsValue as unknown as {
      agent_id: string; from_number: string; to_number: string
    }
    return retellRequest(context.auth as unknown as string, '/create-phone-call', 'POST', {
      agent_id,
      from_number,
      to_number,
    })
  },
})

const listCallsAction = createAction({
  name: 'list_calls',
  displayName: 'List Calls',
  description: 'List all phone calls',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    sort_order: Property.StaticDropdown({
      displayName: 'Sort Order', required: false,
      options: { options: [{ label: 'Ascending', value: 'ascending' }, { label: 'Descending', value: 'descending' }] },
    }),
  },
  async run(context) {
    const { limit, sort_order } = context.propsValue as unknown as { limit?: number; sort_order?: string }
    const params = new URLSearchParams()
    if (limit) params.set('limit', String(limit))
    if (sort_order) params.set('sort_order', sort_order)
    const query = params.toString() ? `?${params}` : ''
    return retellRequest(context.auth as unknown as string, `/list-calls${query}`)
  },
})

const getTranscriptAction = createAction({
  name: 'get_transcript',
  displayName: 'Get Call Transcript',
  description: 'Get the transcript for a specific call',
  requireAuth: true,
  props: {
    callId: Property.ShortText({ displayName: 'Call ID', required: true }),
  },
  async run(context) {
    const { callId } = context.propsValue as unknown as { callId: string }
    return retellRequest(context.auth as unknown as string, `/get-call/${callId}`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Retell AI API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method', required: true,
      options: { options: [{ label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' }, { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' }, { label: 'DELETE', value: 'DELETE' }] },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'API path (e.g. /list-calls)', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    return retellRequest(context.auth as unknown as string, path, method, body ?? undefined)
  },
})

// --- Triggers ---

const callCompletedTrigger = createTrigger({
  name: 'call_completed',
  displayName: 'Call Completed',
  description: 'Triggers when a phone call ends',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: {
    event: 'call_ended',
    call_id: 'call_123',
    agent_id: 'agent_456',
    duration_ms: 120000,
    status: 'completed',
  },
  async onEnable(context) {
    const res = await retellRequest(context.auth as unknown as string, '/webhooks', 'POST', {
      event: 'call_ended',
      url: context.webhookUrl,
    })
    await context.store.put('webhookId', (res as { id: string }).id)
  },
  async onDisable(context) {
    const webhookId = (await context.store.get('webhookId')) as string | null
    if (webhookId) {
      try { await retellRequest(context.auth as unknown as string, `/webhooks/${webhookId}`, 'DELETE') } catch {}
    }
  },
  async run(context) {
    return [context.payload.body]
  },
})

const callAnalyzedTrigger = createTrigger({
  name: 'call_analyzed',
  displayName: 'Call Analyzed',
  description: 'Triggers when call analysis is complete',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: {
    event: 'call_analyzed',
    call_id: 'call_123',
    sentiment: 'positive',
    summary: 'Customer was satisfied with the service.',
  },
  async onEnable(context) {
    const res = await retellRequest(context.auth as unknown as string, '/webhooks', 'POST', {
      event: 'call_analyzed',
      url: context.webhookUrl,
    })
    await context.store.put('webhookId', (res as { id: string }).id)
  },
  async onDisable(context) {
    const webhookId = (await context.store.get('webhookId')) as string | null
    if (webhookId) {
      try { await retellRequest(context.auth as unknown as string, `/webhooks/${webhookId}`, 'DELETE') } catch {}
    }
  },
  async run(context) {
    return [context.payload.body]
  },
})

export const retellAi = createPiece({
  displayName: 'Retell AI',
  description: 'Conversational voice AI platform for building phone agents',
  logoUrl: 'https://weavz.io/integrations/retell-ai.svg',
  authors: [],
  categories: [PieceCategory.ARTIFICIAL_INTELLIGENCE],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your Retell AI API key',
    required: true,
  }),
  actions: [createAgentAction, getAgentAction, createCallAction, listCallsAction, getTranscriptAction, customApiCallAction],
  triggers: [callCompletedTrigger, callAnalyzedTrigger],
})
