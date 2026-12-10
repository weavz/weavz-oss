import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

async function pbRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`https://api.phantombuster.com/api/v2${path}`, {
    method,
    headers: {
      'X-Phantombuster-Key': token,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await response.json()
  if (!response.ok) throw new Error(`Phantombuster error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

// --- Actions ---

const launchAgentAction = createAction({
  name: 'launch_agent',
  displayName: 'Launch Agent',
  description: 'Launch a Phantombuster agent with optional input arguments',
  requireAuth: true,
  props: {
    agentId: Property.ShortText({ displayName: 'Agent ID', description: 'The ID of the agent to launch', required: true }),
    argument: Property.Json({ displayName: 'Argument', description: 'Input arguments for the agent as JSON', required: false }),
  },
  async run(context) {
    const { agentId, argument } = context.propsValue as unknown as { agentId: string; argument?: Record<string, unknown> }
    const body: Record<string, unknown> = { id: agentId }
    if (argument) body.argument = argument
    return pbRequest(context.auth as unknown as string, '/agents/launch', 'POST', body)
  },
})

const getOutputAction = createAction({
  name: 'get_output',
  displayName: 'Get Agent Output',
  description: 'Fetch the output of the latest agent run',
  requireAuth: true,
  props: {
    agentId: Property.ShortText({ displayName: 'Agent ID', description: 'The ID of the agent', required: true }),
  },
  async run(context) {
    const { agentId } = context.propsValue as unknown as { agentId: string }
    return pbRequest(context.auth as unknown as string, `/agents/fetch-output?id=${encodeURIComponent(agentId)}`)
  },
})

const listAgentsAction = createAction({
  name: 'list_agents',
  displayName: 'List Agents',
  description: 'List all agents in your Phantombuster account',
  requireAuth: true,
  props: {},
  async run(context) {
    return pbRequest(context.auth as unknown as string, '/agents/fetch-all')
  },
})

const getAgentAction = createAction({
  name: 'get_agent',
  displayName: 'Get Agent',
  description: 'Get details of a specific agent',
  requireAuth: true,
  props: {
    agentId: Property.ShortText({ displayName: 'Agent ID', description: 'The ID of the agent', required: true }),
  },
  async run(context) {
    const { agentId } = context.propsValue as unknown as { agentId: string }
    return pbRequest(context.auth as unknown as string, `/agents/fetch?id=${encodeURIComponent(agentId)}`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Phantombuster API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method', required: true,
      options: { options: [{ label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' }, { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' }, { label: 'DELETE', value: 'DELETE' }] },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'API path (e.g. /agents/fetch-all)', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    return pbRequest(context.auth as unknown as string, path, method, body ?? undefined)
  },
})

// --- Triggers ---

const agentCompletedTrigger = createTrigger({
  name: 'agent_completed',
  displayName: 'Agent Completed',
  description: 'Triggers when an agent run completes',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    agentId: Property.ShortText({ displayName: 'Agent ID', description: 'The ID of the agent to monitor', required: true }),
  },
  sampleData: { id: '123', name: 'LinkedIn Scraper', lastEndedAt: '2025-01-15T10:00:00Z' },
  async onEnable(context) {
    await context.store.put('lastEndedAt', new Date().toISOString())
  },
  async onDisable() {},
  async run(context) {
    const lastEndedAt = (await context.store.get('lastEndedAt') as string) || new Date(0).toISOString()
    const { agentId } = context.propsValue as unknown as { agentId: string }
    const result = await pbRequest(context.auth as unknown as string, `/agents/fetch?id=${encodeURIComponent(agentId)}`)
    const agent = result as { lastEndedAt?: string; [key: string]: unknown }
    if (agent.lastEndedAt && new Date(agent.lastEndedAt) > new Date(lastEndedAt)) {
      await context.store.put('lastEndedAt', agent.lastEndedAt)
      return [agent]
    }
    return []
  },
})

export const phantombuster = createPiece({
  displayName: 'PhantomBuster',
  description: 'Cloud-based automation platform for web scraping and data extraction',
  logoUrl: 'https://weavz.io/integrations/phantombuster.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your Phantombuster API key. Find it in your Phantombuster account under Settings.',
    required: true,
  }),
  actions: [launchAgentAction, getOutputAction, listAgentsAction, getAgentAction, customApiCallAction],
  triggers: [agentCompletedTrigger],
})
