import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://api.churnzero.net/v1'

async function churnzeroRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await response.json()
  if (!response.ok) throw new Error(`ChurnZero API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

// --- Actions ---

const createAccountAction = createAction({
  name: 'create_account',
  displayName: 'Create Account',
  description: 'Create a new account in ChurnZero',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Account Name', required: true }),
    externalId: Property.ShortText({ displayName: 'External ID', required: true }),
    accountOwner: Property.ShortText({ displayName: 'Account Owner', required: false }),
  },
  async run(context) {
    const { name, externalId, accountOwner } = context.propsValue as unknown as {
      name: string; externalId: string; accountOwner?: string
    }
    return churnzeroRequest(context.auth as unknown as string, '/accounts', 'POST', {
      name,
      externalId,
      ...(accountOwner && { accountOwner }),
    })
  },
})

const listAccountsAction = createAction({
  name: 'list_accounts',
  displayName: 'List Accounts',
  description: 'List accounts in ChurnZero',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
  },
  async run(context) {
    const { limit, page } = context.propsValue as unknown as { limit?: number; page?: number }
    const params = new URLSearchParams()
    if (limit) params.set('limit', String(limit))
    if (page) params.set('page', String(page))
    const query = params.toString() ? `?${params}` : ''
    return churnzeroRequest(context.auth as unknown as string, `/accounts${query}`)
  },
})

const trackEventAction = createAction({
  name: 'track_event',
  displayName: 'Track Event',
  description: 'Track a custom event for an account in ChurnZero',
  requireAuth: true,
  props: {
    accountExternalId: Property.ShortText({ displayName: 'Account External ID', required: true }),
    eventName: Property.ShortText({ displayName: 'Event Name', required: true }),
    quantity: Property.Number({ displayName: 'Quantity', required: false }),
    customFields: Property.Json({ displayName: 'Custom Fields', required: false }),
  },
  async run(context) {
    const { accountExternalId, eventName, quantity, customFields } = context.propsValue as unknown as {
      accountExternalId: string; eventName: string; quantity?: number; customFields?: Record<string, unknown>
    }
    return churnzeroRequest(context.auth as unknown as string, '/events', 'POST', {
      accountExternalId,
      eventName,
      ...(quantity !== undefined && { quantity }),
      ...(customFields && { customFields }),
    })
  },
})

const createTaskAction = createAction({
  name: 'create_task',
  displayName: 'Create Task',
  description: 'Create a task for an account in ChurnZero',
  requireAuth: true,
  props: {
    accountId: Property.ShortText({ displayName: 'Account ID', required: true }),
    subject: Property.ShortText({ displayName: 'Subject', required: true }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    dueDate: Property.ShortText({ displayName: 'Due Date', description: 'ISO date string (e.g. 2025-12-31)', required: false }),
  },
  async run(context) {
    const { accountId, subject, description, dueDate } = context.propsValue as unknown as {
      accountId: string; subject: string; description?: string; dueDate?: string
    }
    return churnzeroRequest(context.auth as unknown as string, '/tasks', 'POST', {
      accountId,
      subject,
      ...(description && { description }),
      ...(dueDate && { dueDate }),
    })
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the ChurnZero API',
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
    return churnzeroRequest(context.auth as unknown as string, path, method, body ?? undefined)
  },
})

// --- Triggers ---

const accountCreatedTrigger = createTrigger({
  name: 'account_created',
  displayName: 'Account Created',
  description: 'Triggers when a new account is created in ChurnZero',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: {
    id: 'acct_123',
    name: 'Acme Corp',
    externalId: 'ext_001',
    createdDate: '2025-01-15T10:00:00Z',
  },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('lastPoll')
  },
  async run(context) {
    const lastPoll = (await context.store.get<string>('lastPoll')) ?? new Date(0).toISOString()
    const now = new Date().toISOString()
    const result = await churnzeroRequest(
      context.auth as unknown as string,
      '/accounts?sort=-createdDate&limit=100',
    ) as { data?: Array<{ createdDate: string; [key: string]: unknown }> }
    const accounts = (result.data ?? []).filter(a => a.createdDate > lastPoll)
    await context.store.put('lastPoll', now)
    return accounts
  },
})

const churnRiskTrigger = createTrigger({
  name: 'churn_risk',
  displayName: 'Churn Risk Detected',
  description: 'Triggers when accounts have a high churn score (above 70)',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: {
    id: 'acct_456',
    name: 'Risk Corp',
    churnScore: 85,
    lastActivity: '2025-01-10T08:00:00Z',
  },
  async onEnable(context) {
    await context.store.put('knownRiskIds', JSON.stringify([]))
  },
  async onDisable(context) {
    await context.store.delete('knownRiskIds')
  },
  async run(context) {
    const knownRiskIds = JSON.parse(
      (await context.store.get<string>('knownRiskIds')) ?? '[]',
    ) as string[]
    const result = await churnzeroRequest(
      context.auth as unknown as string,
      '/accounts?churnScore[gt]=70&limit=100',
    ) as { data?: Array<{ id: string; [key: string]: unknown }> }
    const accounts = result.data ?? []
    const newRisks = accounts.filter(a => !knownRiskIds.includes(a.id))
    const allIds = [...new Set([...knownRiskIds, ...accounts.map(a => a.id)])]
    await context.store.put('knownRiskIds', JSON.stringify(allIds))
    return newRisks
  },
})

export const churnzero = createPiece({
  displayName: 'ChurnZero',
  description: 'Customer success platform for reducing churn and driving growth',
  logoUrl: 'https://weavz.io/integrations/churnzero.svg',
  authors: [],
  categories: [PieceCategory.SALES_AND_CRM],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your ChurnZero API key',
    required: true,
  }),
  actions: [createAccountAction, listAccountsAction, trackEventAction, createTaskAction, customApiCallAction],
  triggers: [accountCreatedTrigger, churnRiskTrigger],
})
