import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://api.rollbar.com/api/1'

async function rollbarRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'X-Rollbar-Access-Token': token,
      'Content-Type': 'application/json',
    },
    ...(body && { body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Rollbar API error (${response.status}): ${error}`)
  }
  return response.json()
}

const listItemsAction = createAction({
  name: 'list_items',
  displayName: 'List Items',
  description: 'List error items (groups) in the project',
  requireAuth: true,
  props: {
    status: Property.StaticDropdown({
      displayName: 'Status', required: false,
      options: { options: [
        { label: 'Active', value: 'active' },
        { label: 'Resolved', value: 'resolved' },
        { label: 'Muted', value: 'muted' },
      ] },
    }),
    level: Property.StaticDropdown({
      displayName: 'Level', required: false,
      options: { options: [
        { label: 'Critical', value: 'critical' },
        { label: 'Error', value: 'error' },
        { label: 'Warning', value: 'warning' },
        { label: 'Info', value: 'info' },
        { label: 'Debug', value: 'debug' },
      ] },
    }),
    environment: Property.ShortText({ displayName: 'Environment', description: 'Filter by environment (e.g., production)', required: false }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
  },
  async run(context) {
    const { status, level, environment, page } = context.propsValue as unknown as {
      status?: string; level?: string; environment?: string; page?: number
    }
    const params = new URLSearchParams()
    if (status) params.set('status', status)
    if (level) params.set('level', level)
    if (environment) params.set('environment', environment)
    if (page) params.set('page', String(page))
    const query = params.toString() ? `?${params}` : ''
    return rollbarRequest(context.auth as unknown as string, `/items/${query}`)
  },
})

const getItemAction = createAction({
  name: 'get_item',
  displayName: 'Get Item',
  description: 'Get details of a specific error item by counter',
  requireAuth: true,
  props: {
    counter: Property.Number({ displayName: 'Item Counter', description: 'The item counter number', required: true }),
  },
  async run(context) {
    const { counter } = context.propsValue as unknown as { counter: number }
    return rollbarRequest(context.auth as unknown as string, `/item/${counter}`)
  },
})

const listOccurrencesAction = createAction({
  name: 'list_occurrences',
  displayName: 'List Occurrences',
  description: 'List occurrences for a specific item',
  requireAuth: true,
  props: {
    itemCounter: Property.Number({ displayName: 'Item Counter', description: 'The item counter number', required: true }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
  },
  async run(context) {
    const { itemCounter, page } = context.propsValue as unknown as { itemCounter: number; page?: number }
    const params = new URLSearchParams()
    if (page) params.set('page', String(page))
    const query = params.toString() ? `?${params}` : ''
    return rollbarRequest(context.auth as unknown as string, `/item/${itemCounter}/instances/${query}`)
  },
})

const listProjectsAction = createAction({
  name: 'list_projects',
  displayName: 'List Projects',
  description: 'List all projects in the account',
  requireAuth: true,
  props: {},
  async run(context) {
    return rollbarRequest(context.auth as unknown as string, '/projects')
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Rollbar API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method', required: true,
      options: { options: [
        { label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' },
        { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' },
        { label: 'DELETE', value: 'DELETE' },
      ] },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'API path (e.g., /items/?status=active)', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    return rollbarRequest(context.auth as unknown as string, path, method, body ?? undefined)
  },
})

const newItemTrigger = createTrigger({
  name: 'new_item',
  displayName: 'New Item',
  description: 'Triggers when a new error item is created in Rollbar via webhook',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: {
    event_name: 'new_item',
    data: {
      item: {
        id: 123456,
        counter: 42,
        title: 'TypeError: Cannot read property of undefined',
        level: 'error',
        status: 'active',
        environment: 'production',
        last_occurrence_timestamp: 1700000000,
      },
    },
  },
  async onEnable(context) {
    // First enable webhooks, then create a rule for new_item
    await rollbarRequest(context.auth as unknown as string, '/notifications/webhook', 'PUT', {
      enabled: true,
      url: context.webhookUrl,
    })
    const result = await rollbarRequest(context.auth as unknown as string, '/notifications/webhook/rules', 'POST', {
      trigger: 'new_item',
      filters: [],
      config: { url: context.webhookUrl },
    }) as { result?: { id: number } }
    if (result?.result?.id) {
      await context.store.put('ruleId', String(result.result.id))
    }
  },
  async onDisable(context) {
    const ruleId = (await context.store.get('ruleId')) as string | null
    if (ruleId) {
      try {
        await rollbarRequest(context.auth as unknown as string, `/notifications/webhook/rules/${ruleId}`, 'DELETE')
      } catch {
        // Ignore cleanup errors
      }
    }
  },
  async run(context) {
    return [context.payload.body]
  },
})

export const rollbar = createPiece({
  displayName: 'Rollbar',
  description: 'Real-time error monitoring and debugging platform',
  logoUrl: 'https://weavz.io/integrations/rollbar.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.SecretText({
    displayName: 'Access Token',
    description: 'Your Rollbar project access token with read and write scopes (used as X-Rollbar-Access-Token header)',
    required: true,
  }),
  actions: [listItemsAction, getItemAction, listOccurrencesAction, listProjectsAction, customApiCallAction],
  triggers: [newItemTrigger],
})
