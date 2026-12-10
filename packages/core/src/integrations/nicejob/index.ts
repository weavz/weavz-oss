import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://api.nicejob.com/v2'

async function nicejobRequest(token: string, path: string, options: {
  method?: string
  query?: Record<string, string | number | boolean | undefined>
  body?: Record<string, unknown>
} = {}) {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(options.query ?? {})) {
    if (value !== undefined) params.set(key, String(value))
  }
  const response = await fetch(`${BASE_URL}${path}${params.size ? `?${params}` : ''}`, {
    method: options.method ?? 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    ...(options.body ? { body: JSON.stringify(options.body) } : {}),
  })
  if (!response.ok) {
    throw new Error(`NiceJob API error (${response.status}): ${await response.text()}`)
  }
  const text = await response.text()
  return text ? JSON.parse(text) : {}
}

const personIdProp = Property.ShortText({ displayName: 'Person ID', required: true })
const reviewIdProp = Property.ShortText({ displayName: 'Review ID', required: true })

const listReviews = createAction({
  name: 'list_reviews',
  displayName: 'List Reviews',
  description: 'Retrieve a paginated list of NiceJob review entities.',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 20 }),
  },
  async run(context) {
    const p = context.propsValue as unknown as { page?: number; limit?: number }
    return nicejobRequest(context.auth as unknown as string, '/reviews', { query: { page: p.page ?? 1, limit: p.limit ?? 20 } })
  },
})

const getReview = createAction({
  name: 'get_review',
  displayName: 'Get Review',
  description: 'Retrieve one NiceJob review by ID.',
  requireAuth: true,
  props: { reviewId: reviewIdProp },
  async run(context) {
    const p = context.propsValue as unknown as { reviewId: string }
    return nicejobRequest(context.auth as unknown as string, `/reviews/${encodeURIComponent(p.reviewId)}`)
  },
})

const listPeople = createAction({
  name: 'list_people',
  displayName: 'List People',
  description: 'Retrieve a paginated list of customer people in NiceJob.',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 20 }),
  },
  async run(context) {
    const p = context.propsValue as unknown as { page?: number; limit?: number }
    return nicejobRequest(context.auth as unknown as string, '/people', { query: { page: p.page ?? 1, limit: p.limit ?? 20 } })
  },
})

const createPerson = createAction({
  name: 'create_person',
  displayName: 'Create Person',
  description: 'Create a NiceJob person/customer.',
  requireAuth: true,
  props: {
    firstName: Property.ShortText({ displayName: 'First Name', required: false }),
    lastName: Property.ShortText({ displayName: 'Last Name', required: false }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
    phone: Property.ShortText({ displayName: 'Phone', required: false }),
    company: Property.ShortText({ displayName: 'Company', required: false }),
    tags: Property.Json({ displayName: 'Tags', description: 'Array of tags.', required: false }),
    metadata: Property.Json({ displayName: 'Metadata', required: false }),
  },
  async run(context) {
    const p = context.propsValue as unknown as { firstName?: string; lastName?: string; email?: string; phone?: string; company?: string; tags?: unknown; metadata?: unknown }
    return nicejobRequest(context.auth as unknown as string, '/people', {
      method: 'POST',
      body: { first_name: p.firstName, last_name: p.lastName, email: p.email, phone: p.phone, company: p.company, tags: p.tags, metadata: p.metadata },
    })
  },
})

const updatePerson = createAction({
  name: 'update_person',
  displayName: 'Update Person',
  description: 'Update a NiceJob person. Provided values overwrite existing values on the entity.',
  requireAuth: true,
  props: {
    personId: personIdProp,
    firstName: Property.ShortText({ displayName: 'First Name', required: false }),
    lastName: Property.ShortText({ displayName: 'Last Name', required: false }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
    phone: Property.ShortText({ displayName: 'Phone', required: false }),
    company: Property.ShortText({ displayName: 'Company', required: false }),
    tags: Property.Json({ displayName: 'Tags', required: false }),
    metadata: Property.Json({ displayName: 'Metadata', required: false }),
  },
  async run(context) {
    const { personId, firstName, lastName, ...rest } = context.propsValue as unknown as { personId: string; firstName?: string; lastName?: string; [key: string]: unknown }
    return nicejobRequest(context.auth as unknown as string, `/people/${encodeURIComponent(personId)}`, {
      method: 'POST',
      body: { ...rest, first_name: firstName, last_name: lastName },
    })
  },
})

const listCampaigns = createAction({
  name: 'list_campaigns',
  displayName: 'List Campaigns',
  description: 'List NiceJob campaigns. The API currently exposes the Get Reviews campaign.',
  requireAuth: true,
  props: {},
  async run(context) {
    return nicejobRequest(context.auth as unknown as string, '/campaigns')
  },
})

const enrollPersonInCampaign = createAction({
  name: 'enroll_person_in_campaign',
  displayName: 'Enroll Person in Campaign',
  description: 'Directly enroll a person into a NiceJob campaign, typically the Get Reviews campaign.',
  requireAuth: true,
  props: {
    campaignId: Property.ShortText({ displayName: 'Campaign ID', required: true }),
    personId: personIdProp,
    employeeIds: Property.Json({ displayName: 'Employee IDs', description: 'Optional array of employee IDs associated with the request.', required: false }),
    immediate: Property.Checkbox({ displayName: 'Send Immediately', required: false, defaultValue: true }),
  },
  async run(context) {
    const p = context.propsValue as unknown as { campaignId: string; personId: string; employeeIds?: unknown; immediate?: boolean }
    return nicejobRequest(context.auth as unknown as string, '/campaign_enrollments', {
      method: 'POST',
      body: { campaign_id: p.campaignId, person_id: p.personId, employee_ids: p.employeeIds, immediate: p.immediate ?? true },
    })
  },
})

const newReview = createTrigger({
  name: 'new_review',
  displayName: 'New Review',
  description: 'Polls NiceJob reviews and emits reviews created or updated since the previous poll.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: { id: 'review_123', rating: 5, comment: 'Great service', created_at: '2026-06-22T12:00:00Z' },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('lastPoll')
  },
  async run(context) {
    const lastPoll = (await context.store.get<string>('lastPoll')) ?? new Date(0).toISOString()
    const now = new Date().toISOString()
    const result = await nicejobRequest(context.auth as unknown as string, '/reviews', { query: { limit: 100 } }) as { data?: Array<Record<string, unknown>>; reviews?: Array<Record<string, unknown>> }
    await context.store.put('lastPoll', now)
    const reviews = result.data ?? result.reviews ?? []
    return reviews.filter(review => String(review.updated_at ?? review.created_at ?? '') > lastPoll)
  },
})

export const nicejob = createPiece({
  displayName: 'NiceJob',
  description: 'Manage NiceJob reviews, customers, and Get Reviews campaign enrollments.',
  logoUrl: 'https://weavz.io/integrations/nicejob.svg',
  authors: [],
  categories: [PieceCategory.MARKETING, PieceCategory.COMMERCE],
  auth: PieceAuth.OAuth2({
    displayName: 'NiceJob OAuth2',
    description: 'Connect a NiceJob company with OAuth2.',
    required: true,
    props: {},
    authUrl: 'https://api.nicejob.com/oauth/authorize',
    tokenUrl: 'https://api.nicejob.com/oauth/token',
    scope: ['reviews', 'people', 'campaigns', 'enrollments'],
  } as any),
  actions: [listReviews, getReview, listPeople, createPerson, updatePerson, listCampaigns, enrollPersonInCampaign],
  triggers: [newReview],
})
