import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://kajabi.com/api/v1'

async function kajabiRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
      'Accept': 'application/json',
    },
    ...(body && { body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Kajabi API error (${response.status}): ${error}`)
  }
  return response.json()
}

const listProductsAction = createAction({
  name: 'list_products',
  displayName: 'List Products',
  description: 'List all products (courses, communities, coaching programs)',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 25 }),
  },
  async run(context) {
    const { page, perPage } = context.propsValue as unknown as { page?: number; perPage?: number }
    const token = context.auth as unknown as string
    const params = new URLSearchParams()
    params.set('page', String(page ?? 1))
    params.set('per_page', String(perPage ?? 25))
    return kajabiRequest(token, `/products?${params}`)
  },
})

const listMembersAction = createAction({
  name: 'list_members',
  displayName: 'List Members',
  description: 'List all contacts/members in your Kajabi site',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 25 }),
    email: Property.ShortText({ displayName: 'Email Filter', description: 'Filter by email address', required: false }),
  },
  async run(context) {
    const { page, perPage, email } = context.propsValue as unknown as { page?: number; perPage?: number; email?: string }
    const token = context.auth as unknown as string
    const params = new URLSearchParams()
    params.set('page', String(page ?? 1))
    params.set('per_page', String(perPage ?? 25))
    if (email) params.set('filter[email]', email)
    return kajabiRequest(token, `/contacts?${params}`)
  },
})

const getMemberAction = createAction({
  name: 'get_member',
  displayName: 'Get Member',
  description: 'Get details of a specific contact/member by ID',
  requireAuth: true,
  props: {
    memberId: Property.ShortText({ displayName: 'Member ID', required: true }),
  },
  async run(context) {
    const { memberId } = context.propsValue as unknown as { memberId: string }
    const token = context.auth as unknown as string
    return kajabiRequest(token, `/contacts/${memberId}`)
  },
})

const listOffersAction = createAction({
  name: 'list_offers',
  displayName: 'List Offers',
  description: 'List all offers (pricing plans and checkout options)',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 25 }),
  },
  async run(context) {
    const { page, perPage } = context.propsValue as unknown as { page?: number; perPage?: number }
    const token = context.auth as unknown as string
    const params = new URLSearchParams()
    params.set('page', String(page ?? 1))
    params.set('per_page', String(perPage ?? 25))
    return kajabiRequest(token, `/offers?${params}`)
  },
})

const newMemberTrigger = createTrigger({
  name: 'new_member',
  displayName: 'New Member',
  description: 'Triggers when a new contact/member is added to your Kajabi site',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: {
    id: '12345',
    email: 'student@example.com',
    name: 'Jane Doe',
    created_at: '2025-01-15T10:30:00Z',
  },
  async onEnable(context) {
    const token = context.auth as unknown as string
    const result = await kajabiRequest(token, '/webhooks', 'POST', {
      url: context.webhookUrl,
      topic: 'contact.created',
    }) as { id: string }
    await context.store.put('webhookId', result.id)
  },
  async onDisable(context) {
    const token = context.auth as unknown as string
    const webhookId = await context.store.get<string>('webhookId')
    if (webhookId) {
      await kajabiRequest(token, `/webhooks/${webhookId}`, 'DELETE')
    }
    await context.store.delete('webhookId')
  },
  async run(context) {
    return [context.payload.body]
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Kajabi API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      options: {
        options: [
          { label: 'GET', value: 'GET' },
          { label: 'POST', value: 'POST' },
          { label: 'PUT', value: 'PUT' },
          { label: 'PATCH', value: 'PATCH' },
          { label: 'DELETE', value: 'DELETE' },
        ],
      },
    }),
    path: Property.ShortText({ displayName: 'Path', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    return kajabiRequest(context.auth as unknown as string, path, method, body ?? undefined)
  },
})

export const kajabi = createPiece({
  displayName: 'Kajabi',
  description: 'All-in-one platform for online courses, communities, coaching, and digital products',
  logoUrl: 'https://weavz.io/integrations/kajabi.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your Kajabi API key (found in Settings > Public API)',
    required: true,
  }),
  actions: [listProductsAction, listMembersAction, getMemberAction, listOffersAction, customApiCallAction],
  triggers: [newMemberTrigger],
})
