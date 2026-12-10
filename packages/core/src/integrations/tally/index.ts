import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

const BASE_URL = 'https://api.tally.so'

async function readResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return {}
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

async function tallyRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await readResponse(response)
  if (!response.ok) throw new Error(`Tally API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  return data
}

// --- Actions ---

const listFormsAction = createAction({
  name: 'list_forms',
  displayName: 'List Forms',
  description: 'List all forms in your Tally account',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 10 }),
  },
  async run(context) {
    const { page, limit } = context.propsValue as unknown as { page?: number; limit?: number }
    const params = new URLSearchParams()
    if (page) params.set('page', String(page))
    if (limit) params.set('limit', String(limit))
    const qs = params.toString()
    return tallyRequest(secretTextValue(context.auth, 'Tally API key'), `/forms${qs ? '?' + qs : ''}`)
  },
})

const getFormAction = createAction({
  name: 'get_form',
  displayName: 'Get Form',
  description: 'Get details of a specific form',
  requireAuth: true,
  props: {
    formId: Property.ShortText({ displayName: 'Form ID', required: true }),
  },
  async run(context) {
    const { formId } = context.propsValue as unknown as { formId: string }
    return tallyRequest(secretTextValue(context.auth, 'Tally API key'), `/forms/${formId}`)
  },
})

const listQuestionsAction = createAction({
  name: 'list_questions',
  displayName: 'List Questions',
  description: 'List all questions for a Tally form.',
  requireAuth: true,
  props: {
    formId: Property.ShortText({ displayName: 'Form ID', required: true }),
  },
  async run(context) {
    const { formId } = context.propsValue as unknown as { formId: string }
    return tallyRequest(secretTextValue(context.auth, 'Tally API key'), `/forms/${formId}/questions`)
  },
})

const getSubmissionsAction = createAction({
  name: 'get_submissions',
  displayName: 'Get Submissions',
  description: 'Get submissions for a specific form',
  requireAuth: true,
  props: {
    formId: Property.ShortText({ displayName: 'Form ID', required: true }),
    page: Property.Number({ displayName: 'Page', required: false }),
    limit: Property.Number({ displayName: 'Limit', description: 'Number of submissions per page. Tally allows up to 500.', required: false, defaultValue: 50 }),
    filter: Property.StaticDropdown({
      displayName: 'Filter',
      required: false,
      options: { options: [
        { label: 'All', value: 'all' },
        { label: 'Completed', value: 'completed' },
        { label: 'Partial', value: 'partial' },
      ] },
    }),
  },
  async run(context) {
    const { formId, page, limit, filter } = context.propsValue as unknown as {
      formId: string
      page?: number
      limit?: number
      filter?: string
    }
    const params = new URLSearchParams()
    if (page) params.set('page', String(page))
    if (limit) params.set('limit', String(limit))
    if (filter) params.set('filter', filter)
    const qs = params.toString()
    return tallyRequest(secretTextValue(context.auth, 'Tally API key'), `/forms/${formId}/submissions${qs ? '?' + qs : ''}`)
  },
})

const getSubmissionAction = createAction({
  name: 'get_submission',
  displayName: 'Get Submission',
  description: 'Get a specific Tally form submission with its responses and form questions.',
  requireAuth: true,
  props: {
    formId: Property.ShortText({ displayName: 'Form ID', required: true }),
    submissionId: Property.ShortText({ displayName: 'Submission ID', required: true }),
  },
  async run(context) {
    const { formId, submissionId } = context.propsValue as unknown as { formId: string; submissionId: string }
    return tallyRequest(secretTextValue(context.auth, 'Tally API key'), `/forms/${formId}/submissions/${submissionId}`)
  },
})

const listWebhooksAction = createAction({
  name: 'list_webhooks',
  displayName: 'List Webhooks',
  description: 'List Tally webhooks across accessible forms and workspaces.',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    limit: Property.Number({ displayName: 'Limit', description: 'Number of webhooks per page. Tally allows up to 100.', required: false, defaultValue: 25 }),
  },
  async run(context) {
    const { page, limit } = context.propsValue as unknown as { page?: number; limit?: number }
    const params = new URLSearchParams()
    if (page) params.set('page', String(page))
    if (limit) params.set('limit', String(limit))
    const qs = params.toString()
    return tallyRequest(secretTextValue(context.auth, 'Tally API key'), `/webhooks${qs ? '?' + qs : ''}`)
  },
})

// --- Triggers ---

const newSubmissionTrigger = createTrigger({
  name: 'new_submission',
  displayName: 'New Submission',
  description: 'Triggers when a new form submission is received',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {
    formId: Property.ShortText({ displayName: 'Form ID', required: true }),
  },
  sampleData: {
    eventType: 'FORM_RESPONSE',
    createdAt: '2024-01-01T00:00:00.000Z',
    data: {
      responseId: 'resp_123',
      formId: 'form_456',
      formName: 'Contact Form',
      fields: [
        { key: 'question_1', label: 'Name', type: 'INPUT_TEXT', value: 'John Doe' },
        { key: 'question_2', label: 'Email', type: 'INPUT_EMAIL', value: 'john@example.com' },
      ],
    },
  },
  async onEnable(context) {
    const { formId } = context.propsValue as unknown as { formId: string }
    const result = await tallyRequest(secretTextValue(context.auth, 'Tally API key'), '/webhooks', 'POST', {
      formId,
      url: context.webhookUrl,
      eventTypes: ['FORM_RESPONSE'],
      externalSubscriber: 'weavz',
    }) as { id?: string }
    await context.store.put('webhookId', result.id ?? null)
  },
  async onDisable(context) {
    const webhookId = (await context.store.get('webhookId')) as string | null
    if (webhookId) {
      try {
        await tallyRequest(secretTextValue(context.auth, 'Tally API key'), `/webhooks/${webhookId}`, 'DELETE')
      } catch {
        // Best-effort cleanup only.
      }
    }
  },
  async run(context) {
    return [context.payload.body]
  },
})

// --- Piece ---

export const tally = createPiece({
  displayName: 'Tally',
  description: 'Simple and powerful form builder for creating forms and surveys',
  logoUrl: 'https://weavz.io/integrations/tally.svg',
  authors: [],
  categories: [PieceCategory.FORMS_AND_SURVEYS],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your Tally API key from your account settings',
    required: true,
  }),
  actions: [
    listFormsAction,
    getFormAction,
    listQuestionsAction,
    getSubmissionsAction,
    getSubmissionAction,
    listWebhooksAction,
  ],
  triggers: [
    newSubmissionTrigger,
  ],
})
