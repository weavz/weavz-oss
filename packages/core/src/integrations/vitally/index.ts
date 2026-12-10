import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://rest.vitally.io/resources'

async function vitallyRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Basic ${btoa(token + ':')}`,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await response.json()
  if (!response.ok) throw new Error(`Vitally API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

// --- Actions ---

const createAccountAction = createAction({
  name: 'create_account',
  displayName: 'Create Account',
  description: 'Create a new account in Vitally',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Account Name', required: true }),
    traits: Property.Json({ displayName: 'Traits', description: 'Custom traits object (optional)', required: false }),
  },
  async run(context) {
    const { name, traits } = context.propsValue as unknown as { name: string; traits?: Record<string, unknown> }
    return vitallyRequest(context.auth as unknown as string, '/accounts', 'POST', {
      name,
      ...(traits && { traits }),
    })
  },
})

const listAccountsAction = createAction({
  name: 'list_accounts',
  displayName: 'List Accounts',
  description: 'List accounts in Vitally',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
  },
  async run(context) {
    const { limit } = context.propsValue as unknown as { limit?: number }
    const params = new URLSearchParams()
    if (limit) params.set('limit', String(limit))
    const query = params.toString() ? `?${params}` : ''
    return vitallyRequest(context.auth as unknown as string, `/accounts${query}`)
  },
})

const getAccountAction = createAction({
  name: 'get_account',
  displayName: 'Get Account',
  description: 'Get a specific account by ID',
  requireAuth: true,
  props: {
    accountId: Property.ShortText({ displayName: 'Account ID', required: true }),
  },
  async run(context) {
    const { accountId } = context.propsValue as unknown as { accountId: string }
    return vitallyRequest(context.auth as unknown as string, `/accounts/${accountId}`)
  },
})

const createNoteAction = createAction({
  name: 'create_note',
  displayName: 'Create Note',
  description: 'Create a note for an account in Vitally',
  requireAuth: true,
  props: {
    accountId: Property.ShortText({ displayName: 'Account ID', required: true }),
    subject: Property.ShortText({ displayName: 'Subject', required: true }),
    note: Property.LongText({ displayName: 'Note', required: true }),
  },
  async run(context) {
    const { accountId, subject, note } = context.propsValue as unknown as {
      accountId: string; subject: string; note: string
    }
    return vitallyRequest(context.auth as unknown as string, '/notes', 'POST', {
      accountId,
      subject,
      note,
    })
  },
})

const createTaskAction = createAction({
  name: 'create_task',
  displayName: 'Create Task',
  description: 'Create a task for an account in Vitally',
  requireAuth: true,
  props: {
    accountId: Property.ShortText({ displayName: 'Account ID', required: true }),
    description: Property.ShortText({ displayName: 'Description', required: true }),
    dueDate: Property.ShortText({ displayName: 'Due Date', description: 'ISO date string (e.g. 2025-12-31)', required: false }),
  },
  async run(context) {
    const { accountId, description, dueDate } = context.propsValue as unknown as {
      accountId: string; description: string; dueDate?: string
    }
    return vitallyRequest(context.auth as unknown as string, '/tasks', 'POST', {
      accountId,
      description,
      ...(dueDate && { dueDate }),
    })
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Vitally API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method', required: true,
      options: { options: [{ label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' }, { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' }, { label: 'DELETE', value: 'DELETE' }] },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'API path (e.g. /accounts)', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    return vitallyRequest(context.auth as unknown as string, path, method, body ?? undefined)
  },
})

// --- Triggers ---

const accountCreatedTrigger = createTrigger({
  name: 'account_created',
  displayName: 'Account Created',
  description: 'Triggers when a new account is created in Vitally',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: {
    event: 'account.created',
    data: { id: 'acct_123', name: 'Acme Corp', createdAt: '2025-01-15T10:00:00Z' },
  },
  async onEnable(context) {
    const res = await vitallyRequest(context.auth as unknown as string, '/webhooks', 'POST', {
      url: context.webhookUrl,
      event: 'account.created',
    })
    await context.store.put('webhookId', (res as { id: string }).id)
  },
  async onDisable(context) {
    const webhookId = (await context.store.get('webhookId')) as string | null
    if (webhookId) {
      try { await vitallyRequest(context.auth as unknown as string, `/webhooks/${webhookId}`, 'DELETE') } catch { /* ignore */ }
    }
  },
  async run(context) {
    return [context.payload.body]
  },
})

const healthChangedTrigger = createTrigger({
  name: 'health_changed',
  displayName: 'Health Score Changed',
  description: 'Triggers when an account health score changes in Vitally',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: {
    event: 'account.health_score_changed',
    data: { id: 'acct_123', name: 'Acme Corp', healthScore: 75, previousHealthScore: 90 },
  },
  async onEnable(context) {
    const res = await vitallyRequest(context.auth as unknown as string, '/webhooks', 'POST', {
      url: context.webhookUrl,
      event: 'account.health_score_changed',
    })
    await context.store.put('webhookId', (res as { id: string }).id)
  },
  async onDisable(context) {
    const webhookId = (await context.store.get('webhookId')) as string | null
    if (webhookId) {
      try { await vitallyRequest(context.auth as unknown as string, `/webhooks/${webhookId}`, 'DELETE') } catch { /* ignore */ }
    }
  },
  async run(context) {
    return [context.payload.body]
  },
})

export const vitally = createPiece({
  displayName: 'Vitally',
  description: 'Customer success platform for tracking account health and engagement',
  logoUrl: 'https://weavz.io/integrations/vitally.svg',
  authors: [],
  categories: [PieceCategory.SALES_AND_CRM],
  auth: PieceAuth.SecretText({
    displayName: 'API Token',
    description: 'Your Vitally API token',
    required: true,
  }),
  actions: [createAccountAction, listAccountsAction, getAccountAction, createNoteAction, createTaskAction, customApiCallAction],
  triggers: [accountCreatedTrigger, healthChangedTrigger],
})
