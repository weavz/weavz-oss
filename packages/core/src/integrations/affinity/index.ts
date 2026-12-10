import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://api.affinity.co'

async function affinityRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Basic ${btoa(':' + token)}`,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await response.json()
  if (!response.ok) throw new Error(`Affinity API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

// --- Actions ---

const createPersonAction = createAction({
  name: 'create_person',
  displayName: 'Create Person',
  description: 'Create a new person in Affinity',
  requireAuth: true,
  props: {
    first_name: Property.ShortText({ displayName: 'First Name', required: true }),
    last_name: Property.ShortText({ displayName: 'Last Name', required: true }),
    emails: Property.Json({ displayName: 'Emails', description: 'Array of email addresses (e.g. ["demo@example.invalid"])', required: false }),
  },
  async run(context) {
    const { first_name, last_name, emails } = context.propsValue as unknown as {
      first_name: string; last_name: string; emails?: string[]
    }
    return affinityRequest(context.auth as unknown as string, '/persons', 'POST', {
      first_name,
      last_name,
      ...(emails && { emails }),
    })
  },
})

const listPersonsAction = createAction({
  name: 'list_persons',
  displayName: 'List Persons',
  description: 'List persons in Affinity',
  requireAuth: true,
  props: {
    term: Property.ShortText({ displayName: 'Search Term', required: false }),
    page_size: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 25 }),
  },
  async run(context) {
    const { term, page_size } = context.propsValue as unknown as { term?: string; page_size?: number }
    const params = new URLSearchParams()
    if (term) params.set('term', term)
    if (page_size) params.set('page_size', String(page_size))
    const query = params.toString() ? `?${params}` : ''
    return affinityRequest(context.auth as unknown as string, `/persons${query}`)
  },
})

const getPersonAction = createAction({
  name: 'get_person',
  displayName: 'Get Person',
  description: 'Get a specific person by ID',
  requireAuth: true,
  props: {
    personId: Property.ShortText({ displayName: 'Person ID', required: true }),
  },
  async run(context) {
    const { personId } = context.propsValue as unknown as { personId: string }
    return affinityRequest(context.auth as unknown as string, `/persons/${personId}`)
  },
})

const createOrganizationAction = createAction({
  name: 'create_organization',
  displayName: 'Create Organization',
  description: 'Create a new organization in Affinity',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Name', required: true }),
    domain: Property.ShortText({ displayName: 'Domain', required: false }),
  },
  async run(context) {
    const { name, domain } = context.propsValue as unknown as { name: string; domain?: string }
    return affinityRequest(context.auth as unknown as string, '/organizations', 'POST', {
      name,
      ...(domain && { domain }),
    })
  },
})

const listOrganizationsAction = createAction({
  name: 'list_organizations',
  displayName: 'List Organizations',
  description: 'List organizations in Affinity',
  requireAuth: true,
  props: {},
  async run(context) {
    return affinityRequest(context.auth as unknown as string, '/organizations')
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Affinity API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method', required: true,
      options: { options: [{ label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' }, { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' }, { label: 'DELETE', value: 'DELETE' }] },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'API path (e.g. /persons)', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    return affinityRequest(context.auth as unknown as string, path, method, body ?? undefined)
  },
})

// --- Triggers ---

const personCreatedTrigger = createTrigger({
  name: 'person_created',
  displayName: 'Person Created',
  description: 'Triggers when a new person is created in Affinity',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: {},
  async onEnable(context) {
    const res = await affinityRequest(context.auth as unknown as string, '/webhooks', 'POST', {
      url: context.webhookUrl,
      subscriptions: [{ event: 'person.created' }],
    })
    await context.store.put('webhookId', (res as { id: number }).id)
  },
  async onDisable(context) {
    const webhookId = (await context.store.get('webhookId')) as number | null
    if (webhookId) {
      try { await affinityRequest(context.auth as unknown as string, `/webhooks/${webhookId}`, 'DELETE') } catch { /* ignore */ }
    }
  },
  async run(context) {
    return [context.payload.body]
  },
})

const noteAddedTrigger = createTrigger({
  name: 'note_added',
  displayName: 'Note Added',
  description: 'Triggers when a new note is created in Affinity',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: {
    type: 'note.created',
    body: { id: 456, content: 'Follow up with client', created_at: '2025-01-15T10:00:00Z' },
  },
  async onEnable(context) {
    const res = await affinityRequest(context.auth as unknown as string, '/webhooks', 'POST', {
      url: context.webhookUrl,
      subscriptions: [{ event: 'note.created' }],
    })
    await context.store.put('webhookId', (res as { id: number }).id)
  },
  async onDisable(context) {
    const webhookId = (await context.store.get('webhookId')) as number | null
    if (webhookId) {
      try { await affinityRequest(context.auth as unknown as string, `/webhooks/${webhookId}`, 'DELETE') } catch { /* ignore */ }
    }
  },
  async run(context) {
    return [context.payload.body]
  },
})

export const affinity = createPiece({
  displayName: 'Affinity',
  description: 'Relationship intelligence CRM for deal flow and networking',
  logoUrl: 'https://weavz.io/integrations/affinity.svg',
  authors: [],
  categories: [PieceCategory.SALES_AND_CRM],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your Affinity API key',
    required: true,
  }),
  actions: [createPersonAction, listPersonsAction, getPersonAction, createOrganizationAction, listOrganizationsAction, customApiCallAction],
  triggers: [personCreatedTrigger, noteAddedTrigger],
})
