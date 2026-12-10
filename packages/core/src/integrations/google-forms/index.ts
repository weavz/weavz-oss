import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const FORMS_BASE_URL = 'https://forms.googleapis.com/v1'
const DRIVE_BASE_URL = 'https://www.googleapis.com/drive/v3'

async function formsRequest(accessToken: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${FORMS_BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    ...(body && { body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Google Forms API error (${response.status}): ${error}`)
  }
  return response.json()
}

async function driveRequest(accessToken: string, path: string) {
  const response = await fetch(`${DRIVE_BASE_URL}${path}`, {
    headers: {
      'Authorization': `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Google Drive API error (${response.status}): ${error}`)
  }
  return response.json()
}

const listFormsAction = createAction({
  name: 'list_forms',
  displayName: 'List Forms',
  description: 'List all Google Forms in your Drive',
  requireAuth: true,
  props: {
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 20 }),
    pageToken: Property.ShortText({ displayName: 'Page Token', description: 'Token for pagination', required: false }),
  },
  async run(context) {
    const { pageSize, pageToken } = context.propsValue as unknown as { pageSize?: number; pageToken?: string }
    const accessToken = (context.auth as unknown as { access_token: string }).access_token
    const params = new URLSearchParams({
      q: "mimeType='application/vnd.google-apps.form'",
      fields: 'nextPageToken,files(id,name,createdTime,modifiedTime)',
      pageSize: String(pageSize ?? 20),
    })
    if (pageToken) params.set('pageToken', pageToken)
    return driveRequest(accessToken, `/files?${params}`)
  },
})

const getFormAction = createAction({
  name: 'get_form',
  displayName: 'Get Form',
  description: 'Get a Google Form by ID',
  requireAuth: true,
  props: {
    formId: Property.ShortText({ displayName: 'Form ID', description: 'The ID of the form', required: true }),
  },
  async run(context) {
    const { formId } = context.propsValue as unknown as { formId: string }
    const accessToken = (context.auth as unknown as { access_token: string }).access_token
    return formsRequest(accessToken, `/forms/${formId}`)
  },
})

const getResponsesAction = createAction({
  name: 'get_responses',
  displayName: 'Get Responses',
  description: 'Get all responses for a Google Form',
  requireAuth: true,
  props: {
    formId: Property.ShortText({ displayName: 'Form ID', required: true }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 10 }),
    pageToken: Property.ShortText({ displayName: 'Page Token', description: 'Token for pagination', required: false }),
  },
  async run(context) {
    const { formId, pageSize, pageToken } = context.propsValue as unknown as { formId: string; pageSize?: number; pageToken?: string }
    const accessToken = (context.auth as unknown as { access_token: string }).access_token
    const params = new URLSearchParams({ pageSize: String(pageSize ?? 10) })
    if (pageToken) params.set('pageToken', pageToken)
    return formsRequest(accessToken, `/forms/${formId}/responses?${params}`)
  },
})

const getResponseAction = createAction({
  name: 'get_response',
  displayName: 'Get Response',
  description: 'Get a specific response from a Google Form',
  requireAuth: true,
  props: {
    formId: Property.ShortText({ displayName: 'Form ID', required: true }),
    responseId: Property.ShortText({ displayName: 'Response ID', required: true }),
  },
  async run(context) {
    const { formId, responseId } = context.propsValue as unknown as { formId: string; responseId: string }
    const accessToken = (context.auth as unknown as { access_token: string }).access_token
    return formsRequest(accessToken, `/forms/${formId}/responses/${responseId}`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Google Forms API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method', required: true,
      options: { options: [
        { label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' },
        { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' }, { label: 'DELETE', value: 'DELETE' },
      ] },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'API endpoint path (e.g., /forms/{formId}/responses)', required: true }),
    body: Property.Json({ displayName: 'Body', description: 'Request body (for POST/PUT/PATCH)', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    const accessToken = (context.auth as unknown as { access_token: string }).access_token
    return formsRequest(accessToken, path, method, body ?? undefined)
  },
})

const newResponseTrigger = createTrigger({
  name: 'new_response',
  displayName: 'New Response',
  description: 'Triggers when a new response is submitted to a Google Form',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    formId: Property.ShortText({ displayName: 'Form ID', description: 'The ID of the Google Form to watch', required: true }),
  },
  sampleData: {
    responseId: 'ACYDBNhvtmNvRJMqABCDEFGH',
    createTime: '2024-01-01T00:00:00Z',
    lastSubmittedTime: '2024-01-01T00:00:00Z',
    answers: {},
  },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable(_context) {
    // no cleanup needed for polling
  },
  async run(context) {
    const { formId } = context.propsValue as unknown as { formId: string }
    const accessToken = (context.auth as unknown as { access_token: string }).access_token
    const lastPoll = (await context.store.get('lastPoll')) as string | null
    const params = new URLSearchParams({ pageSize: '100' })
    if (lastPoll) params.set('filter', `timestamp >= ${lastPoll}`)
    const result = await formsRequest(accessToken, `/forms/${formId}/responses?${params}`) as { responses?: unknown[] }
    await context.store.put('lastPoll', new Date().toISOString())
    return Array.isArray(result.responses) ? result.responses : []
  },
})

export const googleForms = createPiece({
  displayName: 'Google Forms',
  description: 'Create and manage forms and collect responses with Google Forms',
  logoUrl: 'https://weavz.io/integrations/google-forms.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.OAuth2({
    displayName: 'Authentication',
    description: 'Connect your Google account',
    required: true,
    authUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: 'https://oauth2.googleapis.com/token',
    scope: [
      'https://www.googleapis.com/auth/forms.responses.readonly',
      'https://www.googleapis.com/auth/drive.readonly',
    ],
    prompt: 'consent',
    extra: { access_type: 'offline' },
  }),
  actions: [listFormsAction, getFormAction, getResponsesAction, getResponseAction, customApiCallAction],
  triggers: [newResponseTrigger],
})
