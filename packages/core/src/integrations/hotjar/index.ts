import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const BASE_URL = 'https://api.hotjar.com/v1'

async function hotjarRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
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
    throw new Error(`Hotjar API error (${response.status}): ${error}`)
  }
  return response.json()
}

const listSurveysAction = createAction({
  name: 'list_surveys',
  displayName: 'List Surveys',
  description: 'List all surveys for a Hotjar site',
  requireAuth: true,
  props: {
    siteId: Property.ShortText({ displayName: 'Site ID', required: true }),
  },
  async run(context) {
    const { siteId } = context.propsValue as unknown as { siteId: string }
    return hotjarRequest(context.auth as unknown as string, `/sites/${siteId}/surveys`)
  },
})

const getSurveyResponsesAction = createAction({
  name: 'get_survey_responses',
  displayName: 'Get Survey Responses',
  description: 'Get responses for a specific Hotjar survey',
  requireAuth: true,
  props: {
    siteId: Property.ShortText({ displayName: 'Site ID', required: true }),
    surveyId: Property.ShortText({ displayName: 'Survey ID', required: true }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    withQuestions: Property.Checkbox({ displayName: 'Include Questions', description: 'Include question details in the response', required: false }),
  },
  async run(context) {
    const { siteId, surveyId, limit, withQuestions } = context.propsValue as unknown as {
      siteId: string; surveyId: string; limit?: number; withQuestions?: boolean
    }
    const params = new URLSearchParams()
    if (limit) params.set('limit', String(limit))
    if (withQuestions) params.set('with_questions', 'true')
    return hotjarRequest(context.auth as unknown as string, `/sites/${siteId}/surveys/${surveyId}/responses?${params}`)
  },
})

const listSitesAction = createAction({
  name: 'list_sites',
  displayName: 'List Sites',
  description: 'List all sites in your Hotjar account',
  requireAuth: true,
  props: {},
  async run(context) {
    return hotjarRequest(context.auth as unknown as string, '/sites')
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Hotjar API',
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
    return hotjarRequest(context.auth as unknown as string, path, method, body ?? undefined)
  },
})

export const hotjar = createPiece({
  displayName: 'Hotjar',
  description: 'Behavior analytics and user feedback platform with heatmaps and surveys',
  logoUrl: 'https://weavz.io/integrations/hotjar.svg',
  authors: [],
  categories: [PieceCategory.BUSINESS_INTELLIGENCE],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your Hotjar API key',
    required: true,
  }),
  actions: [listSurveysAction, getSurveyResponsesAction, listSitesAction, customApiCallAction],
  triggers: [],
})
