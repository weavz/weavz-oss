import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://api.planningcenteronline.com'

async function planningCenterRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await response.json() as any
  if (!response.ok) throw new Error(`Planning Center API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

// --- Actions ---

const listPeopleAction = createAction({
  name: 'list_people',
  displayName: 'List People',
  description: 'List people from Planning Center',
  requireAuth: true,
  props: {
    per_page: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 25 }),
    status: Property.StaticDropdown({
      displayName: 'Status', required: false,
      options: { options: [
        { label: 'Active', value: 'active' },
        { label: 'Inactive', value: 'inactive' },
      ]},
    }),
  },
  async run(context) {
    const { per_page, status } = context.propsValue as unknown as { per_page?: number; status?: string }
    const token = (context.auth as any).access_token
    const params = new URLSearchParams()
    params.set('per_page', String(per_page ?? 25))
    if (status) params.set('where[status]', status)
    return planningCenterRequest(token, `/people/v2/people?${params}`)
  },
})

const getPersonAction = createAction({
  name: 'get_person',
  displayName: 'Get Person',
  description: 'Get a person by ID from Planning Center',
  requireAuth: true,
  props: {
    personId: Property.ShortText({ displayName: 'Person ID', required: true }),
  },
  async run(context) {
    const { personId } = context.propsValue as unknown as { personId: string }
    const token = (context.auth as any).access_token
    return planningCenterRequest(token, `/people/v2/people/${personId}`)
  },
})

const listEventsAction = createAction({
  name: 'list_events',
  displayName: 'List Events',
  description: 'List calendar events from Planning Center',
  requireAuth: true,
  props: {
    filter: Property.StaticDropdown({
      displayName: 'Filter', required: false,
      options: { options: [
        { label: 'Future', value: 'future' },
        { label: 'Past', value: 'past' },
      ]},
    }),
  },
  async run(context) {
    const { filter } = context.propsValue as unknown as { filter?: string }
    const token = (context.auth as any).access_token
    const query = filter ? `?filter=${filter}` : ''
    return planningCenterRequest(token, `/calendar/v2/events${query}`)
  },
})

const getDonationsAction = createAction({
  name: 'get_donations',
  displayName: 'Get Donations',
  description: 'List donations from Planning Center Giving',
  requireAuth: true,
  props: {
    per_page: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 25 }),
  },
  async run(context) {
    const { per_page } = context.propsValue as unknown as { per_page?: number }
    const token = (context.auth as any).access_token
    return planningCenterRequest(token, `/giving/v2/donations?per_page=${per_page ?? 25}`)
  },
})

const listGroupsAction = createAction({
  name: 'list_groups',
  displayName: 'List Groups',
  description: 'List groups from Planning Center',
  requireAuth: true,
  props: {
    per_page: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 25 }),
  },
  async run(context) {
    const { per_page } = context.propsValue as unknown as { per_page?: number }
    const token = (context.auth as any).access_token
    return planningCenterRequest(token, `/groups/v2/groups?per_page=${per_page ?? 25}`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Planning Center API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method', required: true, defaultValue: 'GET',
      options: { options: [
        { label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' },
        { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' },
        { label: 'DELETE', value: 'DELETE' },
      ]},
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'API path (e.g. /people/v2/people)', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    const token = (context.auth as any).access_token
    return planningCenterRequest(token, path, method, body ?? undefined)
  },
})

// --- Triggers ---

const donationReceivedTrigger = createTrigger({
  name: 'donation_received',
  displayName: 'Donation Received',
  description: 'Triggers when a new donation is received in Planning Center Giving',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: { id: '123', amount_cents: 5000 },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable() {},
  async run(context) {
    const lastPoll = (await context.store.get('lastPoll') as string) || new Date(0).toISOString()
    const token = (context.auth as any).access_token
    const result = await planningCenterRequest(token, '/giving/v2/donations?order=-completed_at')
    await context.store.put('lastPoll', new Date().toISOString())
    const items = result.data || []
    return items.filter((r: any) => {
      const date = r.attributes?.completed_at || r.completed_at
      return date && new Date(date) > new Date(lastPoll)
    })
  },
})

const personCreatedTrigger = createTrigger({
  name: 'person_created',
  displayName: 'Person Created',
  description: 'Triggers when a new person is created in Planning Center',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: {},
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable() {},
  async run(context) {
    const lastPoll = (await context.store.get('lastPoll') as string) || new Date(0).toISOString()
    const token = (context.auth as any).access_token
    const result = await planningCenterRequest(token, '/people/v2/people?order=-created_at')
    await context.store.put('lastPoll', new Date().toISOString())
    const items = result.data || []
    return items.filter((r: any) => {
      const date = r.attributes?.created_at || r.created_at
      return date && new Date(date) > new Date(lastPoll)
    })
  },
})

// --- Piece ---

export const planningCenter = createPiece({
  displayName: 'Planning Center',
  description: 'Church management software for services, people, giving, and groups',
  logoUrl: 'https://weavz.io/integrations/planning-center.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.OAuth2({
    displayName: 'Authentication',
    description: 'Connect your Planning Center account',
    required: true,
    authUrl: 'https://api.planningcenteronline.com/oauth/authorize',
    tokenUrl: 'https://api.planningcenteronline.com/oauth/token',
    scope: ['people', 'giving', 'calendar', 'groups'],
  }),
  actions: [listPeopleAction, getPersonAction, listEventsAction, getDonationsAction, listGroupsAction, customApiCallAction],
  triggers: [donationReceivedTrigger, personCreatedTrigger],
})
