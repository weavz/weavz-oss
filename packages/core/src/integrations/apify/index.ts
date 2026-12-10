import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://api.apify.com/v2'

async function apifyRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await response.json()
  if (!response.ok) throw new Error(`Apify API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

// --- Actions ---

const runActorAction = createAction({
  name: 'run_actor',
  displayName: 'Run Actor',
  description: 'Start an actor run with optional input and configuration',
  requireAuth: true,
  props: {
    actorId: Property.ShortText({ displayName: 'Actor ID', description: 'The ID or name of the actor to run (e.g. apify/web-scraper)', required: true }),
    input: Property.Json({ displayName: 'Input', description: 'Input data for the actor run', required: false }),
    memory: Property.Number({ displayName: 'Memory (MB)', description: 'Memory allocation in megabytes', required: false, defaultValue: 256 }),
    timeout: Property.Number({ displayName: 'Timeout (seconds)', description: 'Maximum run time in seconds', required: false }),
  },
  async run(context) {
    const { actorId, input, memory, timeout } = context.propsValue as unknown as {
      actorId: string; input?: Record<string, unknown>; memory?: number; timeout?: number
    }
    const params = new URLSearchParams()
    if (memory) params.set('memory', String(memory))
    if (timeout) params.set('timeout', String(timeout))
    const query = params.toString() ? `?${params}` : ''
    return apifyRequest(context.auth as unknown as string, `/acts/${encodeURIComponent(actorId)}/runs${query}`, 'POST', input ?? undefined)
  },
})

const getDatasetAction = createAction({
  name: 'get_dataset',
  displayName: 'Get Dataset Items',
  description: 'Retrieve items from a dataset',
  requireAuth: true,
  props: {
    datasetId: Property.ShortText({ displayName: 'Dataset ID', description: 'The ID of the dataset', required: true }),
    limit: Property.Number({ displayName: 'Limit', description: 'Maximum number of items to return', required: false, defaultValue: 100 }),
    format: Property.StaticDropdown({
      displayName: 'Format', description: 'Output format', required: false,
      options: { options: [{ label: 'JSON', value: 'json' }, { label: 'CSV', value: 'csv' }, { label: 'XML', value: 'xml' }] },
    }),
  },
  async run(context) {
    const { datasetId, limit, format } = context.propsValue as unknown as {
      datasetId: string; limit?: number; format?: string
    }
    const params = new URLSearchParams()
    if (limit) params.set('limit', String(limit))
    if (format) params.set('format', format)
    const query = params.toString() ? `?${params}` : ''
    return apifyRequest(context.auth as unknown as string, `/datasets/${encodeURIComponent(datasetId)}/items${query}`)
  },
})

const listActorsAction = createAction({
  name: 'list_actors',
  displayName: 'List Actors',
  description: 'List your actors',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', description: 'Maximum number of actors to return', required: false, defaultValue: 25 }),
    offset: Property.Number({ displayName: 'Offset', description: 'Number of actors to skip', required: false }),
  },
  async run(context) {
    const { limit, offset } = context.propsValue as unknown as { limit?: number; offset?: number }
    const params = new URLSearchParams()
    if (limit) params.set('limit', String(limit))
    if (offset !== undefined) params.set('offset', String(offset))
    const query = params.toString() ? `?${params}` : ''
    return apifyRequest(context.auth as unknown as string, `/acts${query}`)
  },
})

const getRunAction = createAction({
  name: 'get_run',
  displayName: 'Get Run',
  description: 'Get details of a specific actor run',
  requireAuth: true,
  props: {
    actorId: Property.ShortText({ displayName: 'Actor ID', description: 'The ID or name of the actor', required: true }),
    runId: Property.ShortText({ displayName: 'Run ID', description: 'The ID of the run', required: true }),
  },
  async run(context) {
    const { actorId, runId } = context.propsValue as unknown as { actorId: string; runId: string }
    return apifyRequest(context.auth as unknown as string, `/acts/${encodeURIComponent(actorId)}/runs/${encodeURIComponent(runId)}`)
  },
})

const listRunsAction = createAction({
  name: 'list_runs',
  displayName: 'List Runs',
  description: 'List runs for a specific actor',
  requireAuth: true,
  props: {
    actorId: Property.ShortText({ displayName: 'Actor ID', description: 'The ID or name of the actor', required: true }),
    limit: Property.Number({ displayName: 'Limit', description: 'Maximum number of runs to return', required: false, defaultValue: 25 }),
  },
  async run(context) {
    const { actorId, limit } = context.propsValue as unknown as { actorId: string; limit?: number }
    const params = new URLSearchParams()
    if (limit) params.set('limit', String(limit))
    const query = params.toString() ? `?${params}` : ''
    return apifyRequest(context.auth as unknown as string, `/acts/${encodeURIComponent(actorId)}/runs${query}`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Apify API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method', required: true,
      options: { options: [{ label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' }, { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' }, { label: 'DELETE', value: 'DELETE' }] },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'API path (e.g. /acts)', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    return apifyRequest(context.auth as unknown as string, path, method, body ?? undefined)
  },
})

// --- Triggers ---

const runCompletedTrigger = createTrigger({
  name: 'run_completed',
  displayName: 'Run Completed',
  description: 'Triggers when an actor run completes successfully',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {
    actorId: Property.ShortText({ displayName: 'Actor ID', description: 'Filter to a specific actor (optional)', required: false }),
  },
  sampleData: {
    resource: { id: 'run123', actorId: 'act123', status: 'SUCCEEDED' },
  },
  async onEnable(context) {
    const { actorId } = context.propsValue as unknown as { actorId?: string }
    const body: Record<string, unknown> = {
      eventTypes: ['ACTOR.RUN.SUCCEEDED'],
      requestUrl: context.webhookUrl,
    }
    if (actorId) body.condition = { actorId }
    const res = await apifyRequest(context.auth as unknown as string, '/webhooks', 'POST', body)
    await context.store.put('webhookId', (res as { data?: { id: string }; id?: string }).data?.id ?? (res as { id: string }).id)
  },
  async onDisable(context) {
    const webhookId = (await context.store.get('webhookId')) as string | null
    if (webhookId) {
      try { await apifyRequest(context.auth as unknown as string, `/webhooks/${webhookId}`, 'DELETE') } catch {}
    }
  },
  async run(context) {
    return [context.payload.body]
  },
})

const runFailedTrigger = createTrigger({
  name: 'run_failed',
  displayName: 'Run Failed',
  description: 'Triggers when an actor run fails',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: {
    resource: { id: 'run123', status: 'FAILED' },
  },
  async onEnable(context) {
    const res = await apifyRequest(context.auth as unknown as string, '/webhooks', 'POST', {
      eventTypes: ['ACTOR.RUN.FAILED'],
      requestUrl: context.webhookUrl,
    })
    await context.store.put('webhookId', (res as { data?: { id: string }; id?: string }).data?.id ?? (res as { id: string }).id)
  },
  async onDisable(context) {
    const webhookId = (await context.store.get('webhookId')) as string | null
    if (webhookId) {
      try { await apifyRequest(context.auth as unknown as string, `/webhooks/${webhookId}`, 'DELETE') } catch {}
    }
  },
  async run(context) {
    return [context.payload.body]
  },
})

export const apify = createPiece({
  displayName: 'Apify',
  description: 'Web scraping and browser automation platform',
  logoUrl: 'https://weavz.io/integrations/apify.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.SecretText({
    displayName: 'API Token',
    description: 'Your Apify API token. Find it in your Apify account under Settings > Integrations.',
    required: true,
  }),
  actions: [runActorAction, getDatasetAction, listActorsAction, getRunAction, listRunsAction, customApiCallAction],
  triggers: [runCompletedTrigger, runFailedTrigger],
})
