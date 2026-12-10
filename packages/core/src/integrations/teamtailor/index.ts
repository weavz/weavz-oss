import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://api.teamtailor.com/v1'

async function teamtailorRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Token token=${token}`,
      'X-Api-Version': '20210218',
      'Content-Type': 'application/vnd.api+json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await response.json()
  if (!response.ok) throw new Error(`Teamtailor API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

// --- Actions ---

const listCandidatesAction = createAction({
  name: 'list_candidates',
  displayName: 'List Candidates',
  description: 'List candidates in Teamtailor',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
  },
  async run(context) {
    const { limit } = context.propsValue as unknown as { limit?: number }
    const params = new URLSearchParams()
    if (limit) params.set('page[size]', String(limit))
    const query = params.toString() ? `?${params}` : ''
    return teamtailorRequest(context.auth as unknown as string, `/candidates${query}`)
  },
})

const getCandidateAction = createAction({
  name: 'get_candidate',
  displayName: 'Get Candidate',
  description: 'Get a specific candidate by ID',
  requireAuth: true,
  props: {
    candidateId: Property.ShortText({ displayName: 'Candidate ID', required: true }),
  },
  async run(context) {
    const { candidateId } = context.propsValue as unknown as { candidateId: string }
    return teamtailorRequest(context.auth as unknown as string, `/candidates/${candidateId}`)
  },
})

const listJobsAction = createAction({
  name: 'list_jobs',
  displayName: 'List Jobs',
  description: 'List jobs in Teamtailor',
  requireAuth: true,
  props: {
    status: Property.StaticDropdown({
      displayName: 'Status', required: false,
      options: { options: [{ label: 'Published', value: 'published' }, { label: 'Draft', value: 'draft' }, { label: 'Archived', value: 'archived' }] },
    }),
  },
  async run(context) {
    const { status } = context.propsValue as unknown as { status?: string }
    const params = new URLSearchParams()
    if (status) params.set('filter[status]', status)
    const query = params.toString() ? `?${params}` : ''
    return teamtailorRequest(context.auth as unknown as string, `/jobs${query}`)
  },
})

const createNoteAction = createAction({
  name: 'create_note',
  displayName: 'Create Note',
  description: 'Create a note for a candidate in Teamtailor',
  requireAuth: true,
  props: {
    candidateId: Property.ShortText({ displayName: 'Candidate ID', required: true }),
    body: Property.LongText({ displayName: 'Note Body', required: true }),
  },
  async run(context) {
    const { candidateId, body } = context.propsValue as unknown as { candidateId: string; body: string }
    return teamtailorRequest(context.auth as unknown as string, '/notes', 'POST', {
      data: {
        type: 'notes',
        attributes: { body },
        relationships: {
          candidate: { data: { type: 'candidates', id: candidateId } },
        },
      },
    })
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Teamtailor API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method', required: true,
      options: { options: [{ label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' }, { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' }, { label: 'DELETE', value: 'DELETE' }] },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'API path (e.g. /candidates)', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    return teamtailorRequest(context.auth as unknown as string, path, method, body ?? undefined)
  },
})

// --- Triggers ---

const candidateCreatedTrigger = createTrigger({
  name: 'candidate_created',
  displayName: 'Candidate Created',
  description: 'Triggers when a new candidate is created in Teamtailor',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: {},
  async onEnable(context) {
    const res = await teamtailorRequest(context.auth as unknown as string, '/webhook-subscriptions', 'POST', {
      data: {
        type: 'webhook-subscriptions',
        attributes: {
          url: context.webhookUrl,
          event_type: 'candidate.created',
        },
      },
    })
    await context.store.put('webhookId', (res as { data: { id: string } }).data.id)
  },
  async onDisable(context) {
    const webhookId = (await context.store.get('webhookId')) as string | null
    if (webhookId) {
      try { await teamtailorRequest(context.auth as unknown as string, `/webhook-subscriptions/${webhookId}`, 'DELETE') } catch { /* ignore */ }
    }
  },
  async run(context) {
    return [context.payload.body]
  },
})

const jobPublishedTrigger = createTrigger({
  name: 'job_published',
  displayName: 'Job Published',
  description: 'Triggers when a job is published in Teamtailor',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: {
    data: {
      id: '67890',
      type: 'jobs',
      attributes: {
        title: 'Software Engineer',
        status: 'published',
        published_at: '2025-01-15T10:00:00Z',
      },
    },
  },
  async onEnable(context) {
    const res = await teamtailorRequest(context.auth as unknown as string, '/webhook-subscriptions', 'POST', {
      data: {
        type: 'webhook-subscriptions',
        attributes: {
          url: context.webhookUrl,
          event_type: 'job.published',
        },
      },
    })
    await context.store.put('webhookId', (res as { data: { id: string } }).data.id)
  },
  async onDisable(context) {
    const webhookId = (await context.store.get('webhookId')) as string | null
    if (webhookId) {
      try { await teamtailorRequest(context.auth as unknown as string, `/webhook-subscriptions/${webhookId}`, 'DELETE') } catch { /* ignore */ }
    }
  },
  async run(context) {
    return [context.payload.body]
  },
})

export const teamtailor = createPiece({
  displayName: 'Teamtailor',
  description: 'Employer branding and recruiting platform for modern hiring',
  logoUrl: 'https://weavz.io/integrations/teamtailor.svg',
  authors: [],
  categories: [PieceCategory.HUMAN_RESOURCES],
  auth: PieceAuth.SecretText({
    displayName: 'API Token',
    description: 'Your Teamtailor API token',
    required: true,
  }),
  actions: [listCandidatesAction, getCandidateAction, listJobsAction, createNoteAction, customApiCallAction],
  triggers: [candidateCreatedTrigger, jobPublishedTrigger],
})
