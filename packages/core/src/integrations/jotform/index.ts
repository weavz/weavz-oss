import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

function getBaseUrl(region: string): string {
  const regionMap: Record<string, string> = {
    'api.jotform.com': 'https://api.jotform.com',
    'eu-api.jotform.com': 'https://eu-api.jotform.com',
    'hipaa-api.jotform.com': 'https://hipaa-api.jotform.com',
  }
  return regionMap[region] ?? 'https://api.jotform.com'
}

async function jotformRequest(
  auth: { apiKey: string; region: string },
  path: string,
  method = 'GET',
  body?: Record<string, unknown>,
) {
  const baseUrl = getBaseUrl(auth.region)
  const separator = path.includes('?') ? '&' : '?'
  const url = `${baseUrl}${path}${separator}apiKey=${encodeURIComponent(auth.apiKey)}`
  const response = await fetch(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    ...(body && { body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`JotForm API error (${response.status}): ${error}`)
  }
  return response.json()
}

async function jotformFormRequest(
  auth: { apiKey: string; region: string },
  path: string,
  body: URLSearchParams,
) {
  const baseUrl = getBaseUrl(auth.region)
  const url = `${baseUrl}${path}?apiKey=${encodeURIComponent(auth.apiKey)}`
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`JotForm API error (${response.status}): ${error}`)
  }
  return response.json()
}

const listFormsAction = createAction({
  name: 'list_forms',
  displayName: 'List Forms',
  description: 'List all forms in your JotForm account',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 20 }),
    offset: Property.Number({ displayName: 'Offset', description: 'Number of forms to skip for pagination', required: false, defaultValue: 0 }),
    orderBy: Property.StaticDropdown({
      displayName: 'Order By',
      required: false,
      options: { options: [
        { label: 'Created At', value: 'created_at' },
        { label: 'Updated At', value: 'updated_at' },
        { label: 'Title', value: 'title' },
      ] },
    }),
  },
  async run(context) {
    const { limit, offset, orderBy } = context.propsValue as unknown as { limit?: number; offset?: number; orderBy?: string }
    const auth = customAuthProps<{ apiKey: string; region: string }>(context.auth, 'JotForm authentication')
    const params = new URLSearchParams({
      limit: String(limit ?? 20),
      offset: String(offset ?? 0),
    })
    if (orderBy) params.set('orderby', orderBy)
    return jotformRequest(auth, `/user/forms?${params}`)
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
    const auth = customAuthProps<{ apiKey: string; region: string }>(context.auth, 'JotForm authentication')
    return jotformRequest(auth, `/form/${formId}`)
  },
})

const getFormQuestionsAction = createAction({
  name: 'get_form_questions',
  displayName: 'Get Form Questions',
  description: 'Get all questions and field metadata for a JotForm form.',
  requireAuth: true,
  props: {
    formId: Property.ShortText({ displayName: 'Form ID', required: true }),
  },
  async run(context) {
    const { formId } = context.propsValue as unknown as { formId: string }
    const auth = customAuthProps<{ apiKey: string; region: string }>(context.auth, 'JotForm authentication')
    return jotformRequest(auth, `/form/${formId}/questions`)
  },
})

const getSubmissionsAction = createAction({
  name: 'get_submissions',
  displayName: 'Get Submissions',
  description: 'Get submissions for a specific form',
  requireAuth: true,
  props: {
    formId: Property.ShortText({ displayName: 'Form ID', required: true }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 20 }),
    offset: Property.Number({ displayName: 'Offset', description: 'Number of submissions to skip', required: false, defaultValue: 0 }),
    orderBy: Property.StaticDropdown({
      displayName: 'Order By',
      required: false,
      options: { options: [
        { label: 'Created At (newest)', value: 'created_at' },
        { label: 'Updated At', value: 'updated_at' },
      ] },
    }),
  },
  async run(context) {
    const { formId, limit, offset, orderBy } = context.propsValue as unknown as {
      formId: string; limit?: number; offset?: number; orderBy?: string
    }
    const auth = customAuthProps<{ apiKey: string; region: string }>(context.auth, 'JotForm authentication')
    const params = new URLSearchParams({
      limit: String(limit ?? 20),
      offset: String(offset ?? 0),
    })
    if (orderBy) params.set('orderby', orderBy)
    return jotformRequest(auth, `/form/${formId}/submissions?${params}`)
  },
})

const createSubmissionAction = createAction({
  name: 'create_submission',
  displayName: 'Create Submission',
  description: 'Create a new submission for a form',
  requireAuth: true,
  props: {
    formId: Property.ShortText({ displayName: 'Form ID', required: true }),
    submissionData: Property.Object({
      displayName: 'Submission Data',
      description: 'Form field answers keyed by JotForm question ID or input name. Values are sent as submission[field]=value.',
      required: true,
    }),
  },
  async run(context) {
    const { formId, submissionData } = context.propsValue as unknown as {
      formId: string; submissionData: Record<string, unknown>
    }
    const auth = customAuthProps<{ apiKey: string; region: string }>(context.auth, 'JotForm authentication')
    const formData = new URLSearchParams()
    for (const [key, value] of Object.entries(submissionData)) {
      formData.set(`submission[${key}]`, typeof value === 'object' ? JSON.stringify(value) : String(value))
    }
    return jotformFormRequest(auth, `/form/${formId}/submissions`, formData)
  },
})

const newSubmissionTrigger = createTrigger({
  name: 'new_submission',
  displayName: 'New Submission',
  description: 'Triggers when a new submission is received for a form',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {
    formId: Property.ShortText({ displayName: 'Form ID', description: 'The ID of the form to watch', required: true }),
  },
  sampleData: {
    formID: '123456789',
    submissionID: '987654321',
    webhookURL: 'https://example.com/webhook',
    ip: '127.0.0.1',
    formTitle: 'Sample Form',
    pretty: 'name: John, email: john@example.com',
    rawRequest: 'q1_name=John&q2_email=john@example.com',
  },
  async onEnable(context) {
    const { formId } = context.propsValue as unknown as { formId: string }
    const auth = customAuthProps<{ apiKey: string; region: string }>(context.auth, 'JotForm authentication')
    // JotForm uses POST form-encoded data for webhook registration
    const baseUrl = getBaseUrl(auth.region)
    const url = `${baseUrl}/form/${formId}/webhooks?apiKey=${encodeURIComponent(auth.apiKey)}`
    const formData = new URLSearchParams({ webhookURL: context.webhookUrl })
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: formData.toString(),
    })
    if (!response.ok) {
      const error = await response.text()
      throw new Error(`JotForm webhook registration error (${response.status}): ${error}`)
    }
    const result = await response.json() as { content?: Record<string, string> }
    // JotForm returns the webhook URL as the key in the content object
    const webhookUrl = Object.keys(result.content ?? {}).find(k => k.includes(context.webhookUrl) || result.content?.[k] === context.webhookUrl)
    await context.store.put('formId', formId)
    await context.store.put('webhookUrl', context.webhookUrl)
    await context.store.put('webhookKey', webhookUrl ?? context.webhookUrl)
  },
  async onDisable(context) {
    const auth = customAuthProps<{ apiKey: string; region: string }>(context.auth, 'JotForm authentication')
    const formId = (await context.store.get('formId')) as string | null
    const webhookKey = (await context.store.get('webhookKey')) as string | null
    if (formId && webhookKey) {
      try {
        await jotformRequest(auth, `/form/${formId}/webhooks/${encodeURIComponent(webhookKey)}`, 'DELETE')
      } catch {
        // ignore errors on cleanup
      }
    }
  },
  async run(context) {
    return [context.payload.body]
  },
})

export const jotform = createPiece({
  displayName: 'JotForm',
  description: 'Build powerful online forms and collect submissions',
  logoUrl: 'https://weavz.io/integrations/jotform.svg',
  authors: [],
  categories: [PieceCategory.FORMS_AND_SURVEYS],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'Your JotForm API credentials',
    required: true,
    props: {
      apiKey: Property.ShortText({
        displayName: 'API Key',
        description: 'Your JotForm API key (found in Account > API)',
        required: true,
      }),
      region: Property.StaticDropdown({
        displayName: 'Region',
        description: 'Select your JotForm server region',
        required: true,
        options: { options: [
          { label: 'US (Default)', value: 'api.jotform.com' },
          { label: 'EU', value: 'eu-api.jotform.com' },
          { label: 'HIPAA', value: 'hipaa-api.jotform.com' },
        ] },
      }),
    },
  }),
  actions: [listFormsAction, getFormAction, getFormQuestionsAction, getSubmissionsAction, createSubmissionAction],
  triggers: [newSubmissionTrigger],
})
