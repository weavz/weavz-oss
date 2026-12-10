import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://api.gamma.app/v1'

async function gammaRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await response.json()
  if (!response.ok) throw new Error(`Gamma API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

// --- Actions ---

const createPresentationAction = createAction({
  name: 'create_presentation',
  displayName: 'Create Presentation',
  description: 'Create a new AI-generated presentation',
  requireAuth: true,
  props: {
    title: Property.ShortText({ displayName: 'Title', required: true }),
    topic: Property.LongText({ displayName: 'Topic', description: 'Description of the presentation topic', required: true }),
    style: Property.StaticDropdown({
      displayName: 'Style', required: false,
      options: {
        options: [
          { label: 'Professional', value: 'professional' },
          { label: 'Creative', value: 'creative' },
          { label: 'Minimal', value: 'minimal' },
        ],
      },
    }),
  },
  async run(context) {
    const { title, topic, style } = context.propsValue as unknown as { title: string; topic: string; style?: string }
    const body: Record<string, unknown> = { title, topic }
    if (style) body.style = style
    return gammaRequest(context.auth as unknown as string, '/presentations', 'POST', body)
  },
})

const listPresentationsAction = createAction({
  name: 'list_presentations',
  displayName: 'List Presentations',
  description: 'List all presentations',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const { limit } = context.propsValue as unknown as { limit?: number }
    const params = limit ? `?limit=${limit}` : ''
    return gammaRequest(context.auth as unknown as string, `/presentations${params}`)
  },
})

const exportPresentationAction = createAction({
  name: 'export_presentation',
  displayName: 'Export Presentation',
  description: 'Export a presentation to a specific format',
  requireAuth: true,
  props: {
    presentationId: Property.ShortText({ displayName: 'Presentation ID', required: true }),
    format: Property.StaticDropdown({
      displayName: 'Format', required: true,
      options: {
        options: [
          { label: 'PDF', value: 'pdf' },
          { label: 'PowerPoint', value: 'pptx' },
        ],
      },
    }),
  },
  async run(context) {
    const { presentationId, format } = context.propsValue as unknown as { presentationId: string; format: string }
    return gammaRequest(context.auth as unknown as string, `/presentations/${presentationId}/export`, 'POST', { format })
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Gamma API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method', required: true,
      options: { options: [{ label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' }, { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' }, { label: 'DELETE', value: 'DELETE' }] },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'API path (e.g. /presentations)', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    return gammaRequest(context.auth as unknown as string, path, method, body ?? undefined)
  },
})

// --- Triggers ---

const presentationCreatedTrigger = createTrigger({
  name: 'presentation_created',
  displayName: 'Presentation Created',
  description: 'Triggers when a new presentation is created',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: {
    id: 'pres_123',
    title: 'Q4 Strategy',
    created_at: '2025-01-01T00:00:00.000Z',
    status: 'ready',
  },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable() {},
  async run(context) {
    const lastPoll = (await context.store.get('lastPoll')) as string | null
    const data = await gammaRequest(context.auth as unknown as string, '/presentations?sort=-created_at&limit=20') as Array<{
      id: string; created_at: string; [key: string]: unknown
    }>
    const presentations = Array.isArray(data) ? data : []
    const newPresentations = presentations.filter((p) => {
      if (lastPoll && new Date(p.created_at) <= new Date(lastPoll)) return false
      return true
    })
    await context.store.put('lastPoll', new Date().toISOString())
    return newPresentations
  },
})

export const gamma = createPiece({
  displayName: 'Gamma',
  description: 'AI-powered presentation and document creation',
  logoUrl: 'https://weavz.io/integrations/gamma.svg',
  authors: [],
  categories: [PieceCategory.CONTENT_AND_FILES],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your Gamma API key',
    required: true,
  }),
  actions: [createPresentationAction, listPresentationsAction, exportPresentationAction, customApiCallAction],
  triggers: [presentationCreatedTrigger],
})
