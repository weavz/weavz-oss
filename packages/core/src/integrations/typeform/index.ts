import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://api.typeform.com'

async function typeformRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body && { body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Typeform API error (${response.status}): ${error}`)
  }
  // DELETE responses have no body
  if (response.status === 204 || response.headers.get('content-length') === '0') {
    return {}
  }
  return response.json()
}

const listFormsAction = createAction({
  name: 'list_forms',
  displayName: 'List Forms',
  description: 'List all typeforms in your account',
  requireAuth: true,
  props: {
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 10 }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    search: Property.ShortText({ displayName: 'Search', description: 'Search forms by title', required: false }),
  },
  async run(context) {
    const { pageSize, page, search } = context.propsValue as unknown as { pageSize?: number; page?: number; search?: string }
    const params = new URLSearchParams({
      page_size: String(pageSize ?? 10),
      page: String(page ?? 1),
    })
    if (search) params.set('search', search)
    return typeformRequest(context.auth as unknown as string, `/forms?${params}`)
  },
})

const getFormAction = createAction({
  name: 'get_form',
  displayName: 'Get Form',
  description: 'Get a specific typeform by ID',
  requireAuth: true,
  props: {
    formId: Property.ShortText({ displayName: 'Form ID', required: true }),
  },
  async run(context) {
    const { formId } = context.propsValue as unknown as { formId: string }
    return typeformRequest(context.auth as unknown as string, `/forms/${formId}`)
  },
})

const getResponsesAction = createAction({
  name: 'get_responses',
  displayName: 'Get Responses',
  description: 'Get responses for a typeform',
  requireAuth: true,
  props: {
    formId: Property.ShortText({ displayName: 'Form ID', required: true }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 25 }),
    since: Property.ShortText({ displayName: 'Since', description: 'Retrieve responses submitted since this date-time (ISO 8601)', required: false }),
    until: Property.ShortText({ displayName: 'Until', description: 'Retrieve responses submitted until this date-time (ISO 8601)', required: false }),
    sort: Property.StaticDropdown({
      displayName: 'Sort',
      required: false,
      options: { options: [
        { label: 'Newest first', value: 'submitted_at,desc' },
        { label: 'Oldest first', value: 'submitted_at,asc' },
      ] },
    }),
  },
  async run(context) {
    const { formId, pageSize, since, until, sort } = context.propsValue as unknown as {
      formId: string; pageSize?: number; since?: string; until?: string; sort?: string
    }
    const params = new URLSearchParams({ page_size: String(pageSize ?? 25) })
    if (since) params.set('since', since)
    if (until) params.set('until', until)
    if (sort) params.set('sort', sort)
    return typeformRequest(context.auth as unknown as string, `/forms/${formId}/responses?${params}`)
  },
})

const getResponseAction = createAction({
  name: 'get_response',
  displayName: 'Get Response',
  description: 'Get a specific response by response token',
  requireAuth: true,
  props: {
    formId: Property.ShortText({ displayName: 'Form ID', required: true }),
    responseToken: Property.ShortText({ displayName: 'Response Token', required: true }),
  },
  async run(context) {
    const { formId, responseToken } = context.propsValue as unknown as { formId: string; responseToken: string }
    return typeformRequest(context.auth as unknown as string, `/forms/${formId}/responses?included_response_ids=${responseToken}`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Typeform API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method', required: true,
      options: { options: [
        { label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' },
        { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' }, { label: 'DELETE', value: 'DELETE' },
      ] },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'API endpoint path (e.g., /forms)', required: true }),
    body: Property.Json({ displayName: 'Body', description: 'Request body (for POST/PUT/PATCH)', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    return typeformRequest(context.auth as unknown as string, path, method, body ?? undefined)
  },
})

const newSubmissionTrigger = createTrigger({
  name: 'new_submission',
  displayName: 'New Submission',
  description: 'Triggers when a new response is submitted to a typeform',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {
    formId: Property.ShortText({ displayName: 'Form ID', description: 'The ID of the typeform to watch', required: true }),
  },
  sampleData: {},
  async onEnable(context) {
    const { formId } = context.propsValue as unknown as { formId: string }
    const token = context.auth as unknown as string
    // Use a deterministic tag derived from the webhook URL to avoid duplicates
    const tag = 'weavz-' + btoa(context.webhookUrl).slice(0, 20).replace(/[^a-zA-Z0-9]/g, '_')
    await typeformRequest(token, `/forms/${formId}/webhooks/${tag}`, 'PUT', {
      url: context.webhookUrl,
      enabled: true,
    })
    await context.store.put('webhookTag', tag)
    await context.store.put('formId', formId)
  },
  async onDisable(context) {
    const token = context.auth as unknown as string
    const tag = (await context.store.get('webhookTag')) as string | null
    const formId = (await context.store.get('formId')) as string | null
    if (tag && formId) {
      try {
        await typeformRequest(token, `/forms/${formId}/webhooks/${tag}`, 'DELETE')
      } catch {
        // ignore errors on cleanup
      }
    }
  },
  async run(context) {
    return [context.payload.body]
  },
})

export const typeform = createPiece({
  displayName: 'Typeform',
  description: 'Build beautiful forms, surveys, quizzes, and collect responses',
  logoUrl: 'https://weavz.io/integrations/typeform.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.SecretText({
    displayName: 'Personal Access Token',
    description: 'Your Typeform personal access token',
    required: true,
  }),
  actions: [listFormsAction, getFormAction, getResponsesAction, getResponseAction, customApiCallAction],
  triggers: [newSubmissionTrigger],
})
