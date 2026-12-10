import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

async function formbricksRequest(
  auth: { apiKey: string; baseUrl: string },
  path: string,
  method = 'GET',
  body?: Record<string, unknown>,
) {
  const normalizedBase = auth.baseUrl.replace(/\/$/, '')
  const response = await fetch(`${normalizedBase}/api/v1${path}`, {
    method,
    headers: {
      'x-api-key': auth.apiKey,
      'Content-Type': 'application/json',
    },
    ...(body && { body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Formbricks API error (${response.status}): ${error}`)
  }
  if (response.status === 204) return {}
  return response.json()
}

const listSurveysAction = createAction({
  name: 'list_surveys',
  displayName: 'List Surveys',
  description: 'List all surveys in your Formbricks environment',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 20 }),
    skip: Property.Number({ displayName: 'Skip', description: 'Number of surveys to skip for pagination', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const { limit, skip } = context.propsValue as unknown as { limit?: number; skip?: number }
    const auth = context.auth as unknown as { apiKey: string; baseUrl: string }
    const params = new URLSearchParams({
      limit: String(limit ?? 20),
      skip: String(skip ?? 0),
    })
    return formbricksRequest(auth, `/management/surveys?${params}`)
  },
})

const getSurveyAction = createAction({
  name: 'get_survey',
  displayName: 'Get Survey',
  description: 'Get a specific survey by ID',
  requireAuth: true,
  props: {
    surveyId: Property.ShortText({ displayName: 'Survey ID', required: true }),
  },
  async run(context) {
    const { surveyId } = context.propsValue as unknown as { surveyId: string }
    const auth = context.auth as unknown as { apiKey: string; baseUrl: string }
    return formbricksRequest(auth, `/management/surveys/${surveyId}`)
  },
})

const getResponsesAction = createAction({
  name: 'get_responses',
  displayName: 'Get Responses',
  description: 'Get responses for a specific survey',
  requireAuth: true,
  props: {
    surveyId: Property.ShortText({ displayName: 'Survey ID', required: true }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
    skip: Property.Number({ displayName: 'Skip', description: 'Number of responses to skip for pagination', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const { surveyId, limit, skip } = context.propsValue as unknown as { surveyId: string; limit?: number; skip?: number }
    const auth = context.auth as unknown as { apiKey: string; baseUrl: string }
    const params = new URLSearchParams({
      limit: String(limit ?? 25),
      skip: String(skip ?? 0),
    })
    return formbricksRequest(auth, `/management/surveys/${surveyId}/responses?${params}`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Formbricks API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method', required: true,
      options: { options: [
        { label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' },
        { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' }, { label: 'DELETE', value: 'DELETE' },
      ] },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'API endpoint path (e.g., /management/surveys)', required: true }),
    body: Property.Json({ displayName: 'Body', description: 'Request body (for POST/PUT/PATCH)', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    const auth = context.auth as unknown as { apiKey: string; baseUrl: string }
    return formbricksRequest(auth, path, method, body ?? undefined)
  },
})

const responseCreatedTrigger = createTrigger({
  name: 'response_created',
  displayName: 'Response Created',
  description: 'Triggers when a new response is started for a survey',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {
    surveyId: Property.ShortText({
      displayName: 'Survey ID',
      description: 'The ID of the survey to watch (leave empty to watch all surveys)',
      required: false,
    }),
    webhookName: Property.ShortText({
      displayName: 'Webhook Name',
      description: 'A name to identify this webhook',
      required: false,
      defaultValue: 'Weavz Response Created',
    }),
  },
  sampleData: {
    webhookId: 'wh_abc123',
    event: 'responseCreated',
    data: {
      id: 'res_abc123',
      surveyId: 'srv_abc123',
      createdAt: '2024-01-01T00:00:00.000Z',
      updatedAt: '2024-01-01T00:00:00.000Z',
      finished: false,
      data: {},
    },
  },
  async onEnable(context) {
    const { surveyId, webhookName } = context.propsValue as unknown as { surveyId?: string; webhookName?: string }
    const auth = context.auth as unknown as { apiKey: string; baseUrl: string }
    const payload: Record<string, unknown> = {
      name: webhookName ?? 'Weavz Response Created',
      url: context.webhookUrl,
      source: 'management',
      triggers: ['responseCreated'],
    }
    if (surveyId) payload['surveyIds'] = [surveyId]
    const res = await formbricksRequest(auth, '/management/webhooks', 'POST', payload) as { data?: { id: string }; id?: string }
    const webhookId = res.data?.id ?? (res as { id?: string }).id
    await context.store.put('webhookId', webhookId ?? null)
  },
  async onDisable(context) {
    const auth = context.auth as unknown as { apiKey: string; baseUrl: string }
    const webhookId = (await context.store.get('webhookId')) as string | null
    if (webhookId) {
      try {
        await formbricksRequest(auth, `/management/webhooks/${webhookId}`, 'DELETE')
      } catch {
        // ignore errors on cleanup
      }
    }
  },
  async run(context) {
    return [context.payload.body]
  },
})

const responseFinishedTrigger = createTrigger({
  name: 'response_finished',
  displayName: 'Response Finished',
  description: 'Triggers when a response is fully completed for a survey',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {
    surveyId: Property.ShortText({
      displayName: 'Survey ID',
      description: 'The ID of the survey to watch (leave empty to watch all surveys)',
      required: false,
    }),
    webhookName: Property.ShortText({
      displayName: 'Webhook Name',
      description: 'A name to identify this webhook',
      required: false,
      defaultValue: 'Weavz Response Finished',
    }),
  },
  sampleData: {
    webhookId: 'wh_abc123',
    event: 'responseFinished',
    data: {
      id: 'res_abc123',
      surveyId: 'srv_abc123',
      createdAt: '2024-01-01T00:00:00.000Z',
      updatedAt: '2024-01-01T00:00:00.000Z',
      finished: true,
      data: {
        question1: 'Answer 1',
        question2: 'Answer 2',
      },
    },
  },
  async onEnable(context) {
    const { surveyId, webhookName } = context.propsValue as unknown as { surveyId?: string; webhookName?: string }
    const auth = context.auth as unknown as { apiKey: string; baseUrl: string }
    const payload: Record<string, unknown> = {
      name: webhookName ?? 'Weavz Response Finished',
      url: context.webhookUrl,
      source: 'management',
      triggers: ['responseFinished'],
    }
    if (surveyId) payload['surveyIds'] = [surveyId]
    const res = await formbricksRequest(auth, '/management/webhooks', 'POST', payload) as { data?: { id: string }; id?: string }
    const webhookId = res.data?.id ?? (res as { id?: string }).id
    await context.store.put('webhookId', webhookId ?? null)
  },
  async onDisable(context) {
    const auth = context.auth as unknown as { apiKey: string; baseUrl: string }
    const webhookId = (await context.store.get('webhookId')) as string | null
    if (webhookId) {
      try {
        await formbricksRequest(auth, `/management/webhooks/${webhookId}`, 'DELETE')
      } catch {
        // ignore errors on cleanup
      }
    }
  },
  async run(context) {
    return [context.payload.body]
  },
})

export const formbricks = createPiece({
  displayName: 'Formbricks',
  description: 'Open-source survey and form builder for product and customer research',
  logoUrl: 'https://weavz.io/integrations/formbricks.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'Your Formbricks API credentials',
    required: true,
    props: {
      apiKey: Property.ShortText({
        displayName: 'API Key',
        description: 'Your Formbricks API key (found in Settings > API Keys)',
        required: true,
      }),
      baseUrl: Property.ShortText({
        displayName: 'Base URL',
        description: 'Your Formbricks instance URL (e.g., https://app.formbricks.com)',
        required: true,
        defaultValue: 'https://app.formbricks.com',
      }),
    },
  }),
  actions: [listSurveysAction, getSurveyAction, getResponsesAction, customApiCallAction],
  triggers: [responseCreatedTrigger, responseFinishedTrigger],
})
