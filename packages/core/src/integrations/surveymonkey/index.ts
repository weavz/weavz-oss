import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://api.surveymonkey.com/v3'

async function surveyMonkeyRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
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
    throw new Error(`SurveyMonkey API error (${response.status}): ${error}`)
  }
  if (response.status === 204) return {}
  return response.json()
}

const listSurveysAction = createAction({
  name: 'list_surveys',
  displayName: 'List Surveys',
  description: 'List all surveys in your SurveyMonkey account',
  requireAuth: true,
  props: {
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 20 }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
  },
  async run(context) {
    const { perPage, page } = context.propsValue as unknown as { perPage?: number; page?: number }
    const params = new URLSearchParams({
      per_page: String(perPage ?? 20),
      page: String(page ?? 1),
    })
    return surveyMonkeyRequest(context.auth as unknown as string, `/surveys?${params}`)
  },
})

const getSurveyAction = createAction({
  name: 'get_survey',
  displayName: 'Get Survey',
  description: 'Get details of a specific survey',
  requireAuth: true,
  props: {
    surveyId: Property.ShortText({ displayName: 'Survey ID', required: true }),
  },
  async run(context) {
    const { surveyId } = context.propsValue as unknown as { surveyId: string }
    return surveyMonkeyRequest(context.auth as unknown as string, `/surveys/${surveyId}/details`)
  },
})

const getResponsesAction = createAction({
  name: 'get_responses',
  displayName: 'Get Responses',
  description: 'Get responses for a survey (bulk)',
  requireAuth: true,
  props: {
    surveyId: Property.ShortText({ displayName: 'Survey ID', required: true }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 20 }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    startCreatedAt: Property.ShortText({ displayName: 'Start Created At', description: 'Filter responses created after this date-time (ISO 8601)', required: false }),
    endCreatedAt: Property.ShortText({ displayName: 'End Created At', description: 'Filter responses created before this date-time (ISO 8601)', required: false }),
  },
  async run(context) {
    const { surveyId, perPage, page, startCreatedAt, endCreatedAt } = context.propsValue as unknown as {
      surveyId: string; perPage?: number; page?: number; startCreatedAt?: string; endCreatedAt?: string
    }
    const params = new URLSearchParams({
      per_page: String(perPage ?? 20),
      page: String(page ?? 1),
    })
    if (startCreatedAt) params.set('start_created_at', startCreatedAt)
    if (endCreatedAt) params.set('end_created_at', endCreatedAt)
    return surveyMonkeyRequest(context.auth as unknown as string, `/surveys/${surveyId}/responses/bulk?${params}`)
  },
})

const getResponseDetailsAction = createAction({
  name: 'get_response_details',
  displayName: 'Get Response Details',
  description: 'Get details of a specific survey response',
  requireAuth: true,
  props: {
    surveyId: Property.ShortText({ displayName: 'Survey ID', required: true }),
    responseId: Property.ShortText({ displayName: 'Response ID', required: true }),
  },
  async run(context) {
    const { surveyId, responseId } = context.propsValue as unknown as { surveyId: string; responseId: string }
    return surveyMonkeyRequest(context.auth as unknown as string, `/surveys/${surveyId}/responses/${responseId}/details`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the SurveyMonkey API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method', required: true,
      options: { options: [
        { label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' },
        { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' }, { label: 'DELETE', value: 'DELETE' },
      ] },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'API endpoint path (e.g., /surveys)', required: true }),
    body: Property.Json({ displayName: 'Body', description: 'Request body (for POST/PUT/PATCH)', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    return surveyMonkeyRequest(context.auth as unknown as string, path, method, body ?? undefined)
  },
})

const newResponseTrigger = createTrigger({
  name: 'new_response',
  displayName: 'New Response',
  description: 'Triggers when a new response is completed for a survey',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {
    surveyId: Property.ShortText({ displayName: 'Survey ID', description: 'The ID of the survey to watch', required: true }),
    name: Property.ShortText({ displayName: 'Webhook Name', description: 'A name to identify this webhook', required: false, defaultValue: 'Weavz Webhook' }),
  },
  sampleData: {
    name: 'Webhook',
    filter_type: 'survey',
    filter_id: '123456',
    event_type: 'response_completed',
    object_type: 'response',
    object_id: '789012',
    resources: {
      respondent_id: '789012',
      survey_id: '123456',
      user_id: '345678',
      account_id: '901234',
    },
  },
  async onEnable(context) {
    const { surveyId, name } = context.propsValue as unknown as { surveyId: string; name?: string }
    const token = context.auth as unknown as string
    const res = await surveyMonkeyRequest(token, '/webhooks', 'POST', {
      name: name ?? 'Weavz Webhook',
      event_type: 'response_completed',
      object_type: 'survey',
      object_ids: [surveyId],
      subscription_url: context.webhookUrl,
    }) as { id: string }
    await context.store.put('webhookId', res.id)
  },
  async onDisable(context) {
    const token = context.auth as unknown as string
    const webhookId = (await context.store.get('webhookId')) as string | null
    if (webhookId) {
      try {
        await surveyMonkeyRequest(token, `/webhooks/${webhookId}`, 'DELETE')
      } catch {
        // ignore errors on cleanup
      }
    }
  },
  async run(context) {
    return [context.payload.body]
  },
})

export const surveymonkey = createPiece({
  displayName: 'SurveyMonkey',
  description: 'Create surveys, collect responses, and analyze results',
  logoUrl: 'https://weavz.io/integrations/surveymonkey.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.SecretText({
    displayName: 'Access Token',
    description: 'Your SurveyMonkey access token',
    required: true,
  }),
  actions: [listSurveysAction, getSurveyAction, getResponsesAction, getResponseDetailsAction, customApiCallAction],
  triggers: [newResponseTrigger],
})
