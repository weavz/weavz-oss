import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://www.streak.com/api/v2'

async function streakRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Basic ${btoa(token + ':')}`,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await response.json()
  if (!response.ok) throw new Error(`Streak API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

// --- Actions ---

const createBoxAction = createAction({
  name: 'create_box',
  displayName: 'Create Box',
  description: 'Create a new box (deal) in a Streak pipeline',
  requireAuth: true,
  props: {
    pipelineKey: Property.ShortText({ displayName: 'Pipeline Key', required: true }),
    name: Property.ShortText({ displayName: 'Box Name', required: true }),
    stageKey: Property.ShortText({ displayName: 'Stage Key', required: false }),
  },
  async run(context) {
    const { pipelineKey, name, stageKey } = context.propsValue as unknown as {
      pipelineKey: string; name: string; stageKey?: string
    }
    return streakRequest(context.auth as unknown as string, `/pipelines/${pipelineKey}/boxes`, 'POST', {
      name,
      ...(stageKey && { stageKey }),
    })
  },
})

const listBoxesAction = createAction({
  name: 'list_boxes',
  displayName: 'List Boxes',
  description: 'List boxes (deals) in a Streak pipeline',
  requireAuth: true,
  props: {
    pipelineKey: Property.ShortText({ displayName: 'Pipeline Key', required: true }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
  },
  async run(context) {
    const { pipelineKey, limit } = context.propsValue as unknown as { pipelineKey: string; limit?: number }
    const params = new URLSearchParams()
    if (limit) params.set('limit', String(limit))
    const query = params.toString() ? `?${params}` : ''
    return streakRequest(context.auth as unknown as string, `/pipelines/${pipelineKey}/boxes${query}`)
  },
})

const getBoxAction = createAction({
  name: 'get_box',
  displayName: 'Get Box',
  description: 'Get a specific box by key',
  requireAuth: true,
  props: {
    boxKey: Property.ShortText({ displayName: 'Box Key', required: true }),
  },
  async run(context) {
    const { boxKey } = context.propsValue as unknown as { boxKey: string }
    return streakRequest(context.auth as unknown as string, `/boxes/${boxKey}`)
  },
})

const createPipelineAction = createAction({
  name: 'create_pipeline',
  displayName: 'Create Pipeline',
  description: 'Create a new pipeline in Streak',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Pipeline Name', required: true }),
  },
  async run(context) {
    const { name } = context.propsValue as unknown as { name: string }
    return streakRequest(context.auth as unknown as string, '/pipelines', 'POST', { name })
  },
})

const listPipelinesAction = createAction({
  name: 'list_pipelines',
  displayName: 'List Pipelines',
  description: 'List all pipelines in Streak',
  requireAuth: true,
  props: {},
  async run(context) {
    return streakRequest(context.auth as unknown as string, '/pipelines')
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Streak API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method', required: true,
      options: { options: [{ label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' }, { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' }, { label: 'DELETE', value: 'DELETE' }] },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'API path (e.g. /pipelines)', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    return streakRequest(context.auth as unknown as string, path, method, body ?? undefined)
  },
})

// --- Triggers ---

const boxCreatedTrigger = createTrigger({
  name: 'box_created',
  displayName: 'Box Created',
  description: 'Triggers when a new box is created in Streak',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: {
    event: 'BOX_CREATE',
    boxKey: 'abc123',
    pipelineKey: 'pipe_456',
    name: 'New Deal',
    creationTimestamp: 1705312000000,
  },
  async onEnable(context) {
    const res = await streakRequest(context.auth as unknown as string, '/webhooks', 'POST', {
      targetUrl: context.webhookUrl,
      event: 'BOX_CREATE',
    })
    await context.store.put('webhookId', (res as { key: string }).key)
  },
  async onDisable(context) {
    const webhookId = (await context.store.get('webhookId')) as string | null
    if (webhookId) {
      try { await streakRequest(context.auth as unknown as string, `/webhooks/${webhookId}`, 'DELETE') } catch { /* ignore */ }
    }
  },
  async run(context) {
    return [context.payload.body]
  },
})

const boxUpdatedTrigger = createTrigger({
  name: 'box_updated',
  displayName: 'Box Updated',
  description: 'Triggers when a box is updated in Streak',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: {
    event: 'BOX_EDIT',
    boxKey: 'abc123',
    pipelineKey: 'pipe_456',
    name: 'Updated Deal',
    lastUpdatedTimestamp: 1705312000000,
  },
  async onEnable(context) {
    const res = await streakRequest(context.auth as unknown as string, '/webhooks', 'POST', {
      targetUrl: context.webhookUrl,
      event: 'BOX_EDIT',
    })
    await context.store.put('webhookId', (res as { key: string }).key)
  },
  async onDisable(context) {
    const webhookId = (await context.store.get('webhookId')) as string | null
    if (webhookId) {
      try { await streakRequest(context.auth as unknown as string, `/webhooks/${webhookId}`, 'DELETE') } catch { /* ignore */ }
    }
  },
  async run(context) {
    return [context.payload.body]
  },
})

export const streak = createPiece({
  displayName: 'Streak',
  description: 'CRM built into Gmail for managing pipelines and deals',
  logoUrl: 'https://weavz.io/integrations/streak.svg',
  authors: [],
  categories: [PieceCategory.SALES_AND_CRM],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your Streak API key',
    required: true,
  }),
  actions: [createBoxAction, listBoxesAction, getBoxAction, createPipelineAction, listPipelinesAction, customApiCallAction],
  triggers: [boxCreatedTrigger, boxUpdatedTrigger],
})
