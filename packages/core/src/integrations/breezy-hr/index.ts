import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://api.breezy.hr/v3'

async function breezyRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await response.json()
  if (!response.ok) throw new Error(`Breezy HR API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

// --- Actions ---

const listCandidatesAction = createAction({
  name: 'list_candidates',
  displayName: 'List Candidates',
  description: 'List candidates for a position in Breezy HR',
  requireAuth: true,
  props: {
    companyId: Property.ShortText({ displayName: 'Company ID', required: true }),
    positionId: Property.ShortText({ displayName: 'Position ID', required: true }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
  },
  async run(context) {
    const { companyId, positionId, limit } = context.propsValue as unknown as {
      companyId: string; positionId: string; limit?: number
    }
    const params = new URLSearchParams()
    if (limit) params.set('limit', String(limit))
    const query = params.toString() ? `?${params}` : ''
    return breezyRequest(context.auth as unknown as string, `/company/${companyId}/positions/${positionId}/candidates${query}`)
  },
})

const getCandidateAction = createAction({
  name: 'get_candidate',
  displayName: 'Get Candidate',
  description: 'Get a specific candidate by ID',
  requireAuth: true,
  props: {
    companyId: Property.ShortText({ displayName: 'Company ID', required: true }),
    positionId: Property.ShortText({ displayName: 'Position ID', required: true }),
    candidateId: Property.ShortText({ displayName: 'Candidate ID', required: true }),
  },
  async run(context) {
    const { companyId, positionId, candidateId } = context.propsValue as unknown as {
      companyId: string; positionId: string; candidateId: string
    }
    return breezyRequest(context.auth as unknown as string, `/company/${companyId}/positions/${positionId}/candidates/${candidateId}`)
  },
})

const createPositionAction = createAction({
  name: 'create_position',
  displayName: 'Create Position',
  description: 'Create a new job position in Breezy HR',
  requireAuth: true,
  props: {
    companyId: Property.ShortText({ displayName: 'Company ID', required: true }),
    name: Property.ShortText({ displayName: 'Position Name', required: true }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    department: Property.ShortText({ displayName: 'Department', required: false }),
  },
  async run(context) {
    const { companyId, name, description, department } = context.propsValue as unknown as {
      companyId: string; name: string; description?: string; department?: string
    }
    return breezyRequest(context.auth as unknown as string, `/company/${companyId}/positions`, 'POST', {
      name,
      ...(description && { description }),
      ...(department && { department }),
    })
  },
})

const listPositionsAction = createAction({
  name: 'list_positions',
  displayName: 'List Positions',
  description: 'List job positions in Breezy HR',
  requireAuth: true,
  props: {
    companyId: Property.ShortText({ displayName: 'Company ID', required: true }),
    state: Property.StaticDropdown({
      displayName: 'State', required: false,
      options: { options: [{ label: 'Draft', value: 'draft' }, { label: 'Published', value: 'published' }, { label: 'Closed', value: 'closed' }] },
    }),
  },
  async run(context) {
    const { companyId, state } = context.propsValue as unknown as { companyId: string; state?: string }
    const params = new URLSearchParams()
    if (state) params.set('state', state)
    const query = params.toString() ? `?${params}` : ''
    return breezyRequest(context.auth as unknown as string, `/company/${companyId}/positions${query}`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Breezy HR API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method', required: true,
      options: { options: [{ label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' }, { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' }, { label: 'DELETE', value: 'DELETE' }] },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'API path (e.g. /company/{id}/positions)', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    return breezyRequest(context.auth as unknown as string, path, method, body ?? undefined)
  },
})

// --- Triggers ---

const candidateAppliedTrigger = createTrigger({
  name: 'candidate_applied',
  displayName: 'Candidate Applied',
  description: 'Triggers when a new candidate applies in Breezy HR',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {
    companyId: Property.ShortText({ displayName: 'Company ID', required: true }),
  },
  sampleData: {
    event: 'candidate.new',
    candidate: { id: 'cand_123', name: 'John Doe', email: 'john@example.com' },
    position: { id: 'pos_456', name: 'Software Engineer' },
  },
  async onEnable(context) {
    const { companyId } = context.propsValue as unknown as { companyId: string }
    const res = await breezyRequest(context.auth as unknown as string, `/company/${companyId}/webhooks`, 'POST', {
      url: context.webhookUrl,
      event: 'candidate.new',
    })
    await context.store.put('webhookId', (res as { id: string }).id)
    await context.store.put('companyId', companyId)
  },
  async onDisable(context) {
    const webhookId = (await context.store.get('webhookId')) as string | null
    const companyId = (await context.store.get('companyId')) as string | null
    if (webhookId && companyId) {
      try { await breezyRequest(context.auth as unknown as string, `/company/${companyId}/webhooks/${webhookId}`, 'DELETE') } catch { /* ignore */ }
    }
  },
  async run(context) {
    return [context.payload.body]
  },
})

const candidateMovedTrigger = createTrigger({
  name: 'candidate_moved',
  displayName: 'Candidate Stage Changed',
  description: 'Triggers when a candidate moves to a different stage in Breezy HR',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {
    companyId: Property.ShortText({ displayName: 'Company ID', required: true }),
  },
  sampleData: {
    event: 'candidate.stage_changed',
    candidate: { id: 'cand_123', name: 'John Doe' },
    previousStage: 'Applied',
    newStage: 'Phone Screen',
  },
  async onEnable(context) {
    const { companyId } = context.propsValue as unknown as { companyId: string }
    const res = await breezyRequest(context.auth as unknown as string, `/company/${companyId}/webhooks`, 'POST', {
      url: context.webhookUrl,
      event: 'candidate.stage_changed',
    })
    await context.store.put('webhookId', (res as { id: string }).id)
    await context.store.put('companyId', companyId)
  },
  async onDisable(context) {
    const webhookId = (await context.store.get('webhookId')) as string | null
    const companyId = (await context.store.get('companyId')) as string | null
    if (webhookId && companyId) {
      try { await breezyRequest(context.auth as unknown as string, `/company/${companyId}/webhooks/${webhookId}`, 'DELETE') } catch { /* ignore */ }
    }
  },
  async run(context) {
    return [context.payload.body]
  },
})

export const breezyHr = createPiece({
  displayName: 'Breezy HR',
  description: 'Modern recruiting software for managing your hiring pipeline',
  logoUrl: 'https://weavz.io/integrations/breezy-hr.svg',
  authors: [],
  categories: [PieceCategory.HUMAN_RESOURCES],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your Breezy HR API key',
    required: true,
  }),
  actions: [listCandidatesAction, getCandidateAction, createPositionAction, listPositionsAction, customApiCallAction],
  triggers: [candidateAppliedTrigger, candidateMovedTrigger],
})
