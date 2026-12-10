import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthPropsWithLegacySecret } from '../auth-helpers'

type FilloutAuth = {
  apiKey: string
  baseUrl?: string
}

type JsonObject = Record<string, unknown>

const DEFAULT_BASE_URL = 'https://api.fillout.com/v1/api'

function filloutBaseUrl(auth: FilloutAuth): string {
  const baseUrl = (auth.baseUrl || DEFAULT_BASE_URL).replace(/\/$/, '')
  return baseUrl.endsWith('/v1/api') ? baseUrl : `${baseUrl}/v1/api`
}

function encodeSegment(value: string): string {
  return encodeURIComponent(value)
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function appendQuery(path: string, query: JsonObject = {}): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (!hasValue(value)) continue
    params.set(key, String(value))
  }
  const qs = params.toString()
  return qs ? `${path}?${qs}` : path
}

async function readResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return {}
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

async function filloutRequest(auth: FilloutAuth, path: string, method = 'GET', body?: unknown) {
  const response = await fetch(`${filloutBaseUrl(auth)}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${auth.apiKey}`,
      'Content-Type': 'application/json',
    },
    ...(body !== undefined && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await readResponse(response)
  if (!response.ok) {
    throw new Error(`Fillout API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  }
  return data
}

function getAuth(context: { auth: unknown }): FilloutAuth {
  return customAuthPropsWithLegacySecret<FilloutAuth>(
    context.auth,
    apiKey => ({ apiKey }),
    'Fillout authentication',
  )
}

const listFormsAction = createAction({
  name: 'list_forms',
  displayName: 'List Forms',
  description: 'List forms available to the authenticated Fillout account.',
  requireAuth: true,
  props: {},
  async run(context) {
    return filloutRequest(getAuth(context), '/forms')
  },
})

const getFormAction = createAction({
  name: 'get_form',
  displayName: 'Get Form',
  description: 'Get Fillout form metadata, including questions, URL parameters, scheduling fields, payment fields, and quiz configuration.',
  requireAuth: true,
  props: {
    formId: Property.ShortText({ displayName: 'Form ID', required: true }),
  },
  async run(context) {
    const { formId } = context.propsValue as unknown as { formId: string }
    return filloutRequest(getAuth(context), `/forms/${encodeSegment(formId)}`)
  },
})

const listSubmissionsAction = createAction({
  name: 'list_submissions',
  displayName: 'List Submissions',
  description: 'List submissions for a Fillout form.',
  requireAuth: true,
  props: {
    formId: Property.ShortText({ displayName: 'Form ID', required: true }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 20 }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    afterDate: Property.ShortText({
      displayName: 'After Date',
      description: 'Only include submissions after this ISO 8601 timestamp.',
      required: false,
    }),
    beforeDate: Property.ShortText({
      displayName: 'Before Date',
      description: 'Only include submissions before this ISO 8601 timestamp.',
      required: false,
    }),
  },
  async run(context) {
    const { formId, limit, page, afterDate, beforeDate } = context.propsValue as unknown as {
      formId: string
      limit?: number
      page?: number
      afterDate?: string
      beforeDate?: string
    }
    const path = appendQuery(`/forms/${encodeSegment(formId)}/submissions`, {
      limit: limit ?? 20,
      page: page ?? 1,
      afterDate,
      beforeDate,
    })
    return filloutRequest(getAuth(context), path)
  },
})

const getSubmissionAction = createAction({
  name: 'get_submission',
  displayName: 'Get Submission',
  description: 'Get one Fillout form submission by ID.',
  requireAuth: true,
  props: {
    formId: Property.ShortText({ displayName: 'Form ID', required: true }),
    submissionId: Property.ShortText({ displayName: 'Submission ID', required: true }),
  },
  async run(context) {
    const { formId, submissionId } = context.propsValue as unknown as { formId: string; submissionId: string }
    return filloutRequest(getAuth(context), `/forms/${encodeSegment(formId)}/submissions/${encodeSegment(submissionId)}`)
  },
})

const createSubmissionsAction = createAction({
  name: 'create_submissions',
  displayName: 'Create Submissions',
  description: 'Import up to 10 submissions into a Fillout form. Imported submissions do not trigger Fillout notifications, workflows, or integrations.',
  requireAuth: true,
  props: {
    formId: Property.ShortText({ displayName: 'Form ID', required: true }),
    submissions: Property.Json({
      displayName: 'Submissions',
      description: 'Array of submission objects accepted by the Fillout Create Submissions API. Maximum 10.',
      required: true,
    }),
  },
  async run(context) {
    const { formId, submissions } = context.propsValue as unknown as { formId: string; submissions: unknown[] }
    if (!Array.isArray(submissions)) throw new Error('Submissions must be a JSON array.')
    if (submissions.length > 10) throw new Error('Fillout allows creating at most 10 submissions per request.')
    return filloutRequest(getAuth(context), `/forms/${encodeSegment(formId)}/submissions`, 'POST', { submissions })
  },
})

const newSubmissionTrigger = createTrigger({
  name: 'new_submission',
  displayName: 'New Submission',
  description: 'Triggers when Fillout sends a new submission webhook for a form.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {
    formId: Property.ShortText({ displayName: 'Form ID', required: true }),
  },
  sampleData: {
    submissionId: 'sub_123',
    submissionTime: '2025-01-01T00:00:00Z',
    questions: [
      { id: 'name', name: 'Name', type: 'Short Answer', value: 'Jane Doe' },
      { id: 'email', name: 'Email', type: 'Email', value: 'jane@example.com' },
    ],
  },
  async onEnable(context) {
    const { formId } = context.propsValue as unknown as { formId: string }
    const result = await filloutRequest(getAuth(context), '/webhook/create', 'POST', {
      formId,
      url: context.webhookUrl,
    }) as { id?: string | number }
    await context.store.put('webhookId', result.id != null ? String(result.id) : null)
  },
  async onDisable(context) {
    const webhookId = (await context.store.get('webhookId')) as string | null
    if (webhookId) {
      try {
        await filloutRequest(getAuth(context), '/webhook/delete', 'POST', { webhookId })
      } catch {
        // Best-effort cleanup only.
      }
    }
  },
  async run(context) {
    return [context.payload.body]
  },
})

export const filloutForms = createPiece({
  displayName: 'Fillout',
  description: 'Build forms, collect submissions, and receive lead-capture events from Fillout.',
  logoUrl: 'https://weavz.io/integrations/fillout-forms.svg',
  authors: [],
  categories: [PieceCategory.FORMS_AND_SURVEYS],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'Your Fillout API key and optional regional API base URL.',
    required: true,
    props: {
      apiKey: Property.ShortText({
        displayName: 'API Key',
        description: 'Your Fillout API key from Developer settings.',
        required: true,
      }),
      baseUrl: Property.ShortText({
        displayName: 'API Base URL',
        description: 'Use the URL shown in Fillout Developer settings for EU or self-hosted accounts.',
        required: false,
        defaultValue: DEFAULT_BASE_URL,
      }),
    },
  }),
  actions: [listFormsAction, getFormAction, listSubmissionsAction, getSubmissionAction, createSubmissionsAction],
  triggers: [newSubmissionTrigger],
})
