import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://api.clay.com/v1'

async function clayRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await response.json()
  if (!response.ok) throw new Error(`Clay API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

// --- Actions ---

const createTableAction = createAction({
  name: 'create_table',
  displayName: 'Create Table',
  description: 'Create a new enrichment table',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Table Name', required: true }),
    columns: Property.Json({
      displayName: 'Columns',
      description: 'JSON array of column definitions',
      required: true,
    }),
  },
  async run(context) {
    const { name, columns } = context.propsValue as unknown as { name: string; columns: unknown }
    return clayRequest(context.auth as unknown as string, '/tables', 'POST', { name, columns })
  },
})

const runTableAction = createAction({
  name: 'run_table',
  displayName: 'Run Table',
  description: 'Trigger enrichment on a table',
  requireAuth: true,
  props: {
    tableId: Property.ShortText({ displayName: 'Table ID', required: true }),
  },
  async run(context) {
    const { tableId } = context.propsValue as unknown as { tableId: string }
    return clayRequest(context.auth as unknown as string, `/tables/${tableId}/run`, 'POST')
  },
})

const addRowsAction = createAction({
  name: 'add_rows',
  displayName: 'Add Rows',
  description: 'Add rows to a table',
  requireAuth: true,
  props: {
    tableId: Property.ShortText({ displayName: 'Table ID', required: true }),
    rows: Property.Json({
      displayName: 'Rows',
      description: 'JSON array of row data objects',
      required: true,
    }),
  },
  async run(context) {
    const { tableId, rows } = context.propsValue as unknown as { tableId: string; rows: unknown }
    return clayRequest(context.auth as unknown as string, `/tables/${tableId}/rows`, 'POST', { rows })
  },
})

const getResultsAction = createAction({
  name: 'get_results',
  displayName: 'Get Results',
  description: 'Get enrichment results from a table',
  requireAuth: true,
  props: {
    tableId: Property.ShortText({ displayName: 'Table ID', required: true }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
  },
  async run(context) {
    const { tableId, limit } = context.propsValue as unknown as { tableId: string; limit?: number }
    const params = limit ? `?limit=${limit}` : ''
    return clayRequest(context.auth as unknown as string, `/tables/${tableId}/rows${params}`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Clay API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method', required: true,
      options: { options: [{ label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' }, { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' }, { label: 'DELETE', value: 'DELETE' }] },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'API path (e.g. /tables)', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    return clayRequest(context.auth as unknown as string, path, method, body ?? undefined)
  },
})

// --- Triggers ---

const enrichmentCompletedTrigger = createTrigger({
  name: 'enrichment_completed',
  displayName: 'Enrichment Completed',
  description: 'Triggers when a table enrichment run completes',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: {
    event: 'enrichment.completed',
    table_id: 'tbl_123',
    rows_enriched: 50,
    completed_at: '2025-01-01T00:00:00.000Z',
  },
  async onEnable(context) {
    const res = await clayRequest(context.auth as unknown as string, '/webhooks', 'POST', {
      event: 'enrichment.completed',
      url: context.webhookUrl,
    })
    await context.store.put('webhookId', (res as { id: string }).id)
  },
  async onDisable(context) {
    const webhookId = (await context.store.get('webhookId')) as string | null
    if (webhookId) {
      try { await clayRequest(context.auth as unknown as string, `/webhooks/${webhookId}`, 'DELETE') } catch {}
    }
  },
  async run(context) {
    return [context.payload.body]
  },
})

export const clay = createPiece({
  displayName: 'Clay',
  description: 'Data enrichment and prospecting platform',
  logoUrl: 'https://weavz.io/integrations/clay.svg',
  authors: [],
  categories: [PieceCategory.SALES_AND_CRM],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your Clay API key',
    required: true,
  }),
  actions: [createTableAction, runTableAction, addRowsAction, getResultsAction, customApiCallAction],
  triggers: [enrichmentCompletedTrigger],
})
