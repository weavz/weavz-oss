import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type JsonObject = Record<string, unknown>

type DocuSealAuth = {
  apiKey?: string
  region?: string
  baseUrl?: string
  props?: {
    apiKey?: string
    region?: string
    baseUrl?: string
  }
}

function getAuth(auth: unknown): { apiKey: string; baseUrl: string } {
  const value = (auth ?? {}) as DocuSealAuth
  const props = value.props ?? value
  const apiKey = props.apiKey?.trim()
  const region = props.region || 'us'
  const baseUrl = (props.baseUrl?.trim() || (region === 'eu' ? 'https://api.docuseal.eu' : 'https://api.docuseal.com')).replace(/\/+$/, '')
  if (!apiKey) throw new Error('DocuSeal API key is required.')
  return { apiKey, baseUrl }
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function compactObject(input: JsonObject): JsonObject {
  return Object.fromEntries(Object.entries(input).filter(([, value]) => {
    if (!hasValue(value)) return false
    if (Array.isArray(value) && value.length === 0) return false
    return true
  }))
}

function appendQuery(path: string, queryParams?: JsonObject): string {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(queryParams ?? {})) {
    if (!hasValue(value)) continue
    query.set(key, String(value))
  }
  const qs = query.toString()
  return qs ? `${path}${path.includes('?') ? '&' : '?'}${qs}` : path
}

async function docusealRequest(auth: unknown, path: string, init: RequestInit = {}, queryParams?: JsonObject): Promise<unknown> {
  if (!path.startsWith('/')) throw new Error('DocuSeal API path must start with /.')
  const { apiKey, baseUrl } = getAuth(auth)
  const response = await fetch(`${baseUrl}${appendQuery(path, queryParams)}`, {
    ...init,
    headers: {
      'X-Auth-Token': apiKey,
      Accept: 'application/json',
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init.headers ?? {}),
    },
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`DocuSeal API error (${response.status}): ${text || response.statusText}`)
  if (!text) return { success: true }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

const listSubmissionsAction = createAction({
  name: 'list_submissions',
  displayName: 'List Submissions',
  description: 'List DocuSeal signature request submissions.',
  requireAuth: true,
  props: {
    templateId: Property.Number({ displayName: 'Template ID', required: false }),
    status: Property.StaticDropdown({
      displayName: 'Status',
      required: false,
      options: { options: [
        { label: 'Pending', value: 'pending' },
        { label: 'Completed', value: 'completed' },
        { label: 'Declined', value: 'declined' },
        { label: 'Expired', value: 'expired' },
      ] },
    }),
    query: Property.ShortText({ displayName: 'Search Query', description: 'Submitter name, email, or phone partial match.', required: false }),
    archived: Property.Checkbox({ displayName: 'Archived Only', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 10 }),
    after: Property.Number({ displayName: 'After ID', required: false }),
  },
  async run(context) {
    const { templateId, status, query, archived, limit, after } = context.propsValue as {
      templateId?: number
      status?: string
      query?: string
      archived?: boolean
      limit?: number
      after?: number
    }
    return docusealRequest(context.auth, '/submissions', {}, {
      template_id: templateId,
      status,
      q: query,
      archived,
      limit: limit ?? 10,
      after,
    })
  },
})

const getSubmissionAction = createAction({
  name: 'get_submission',
  displayName: 'Get Submission',
  description: 'Get one DocuSeal submission by ID.',
  requireAuth: true,
  props: {
    submissionId: Property.Number({ displayName: 'Submission ID', required: true }),
  },
  async run(context) {
    const { submissionId } = context.propsValue as { submissionId: number }
    return docusealRequest(context.auth, `/submissions/${encodeURIComponent(String(submissionId))}`)
  },
})

const createSubmissionAction = createAction({
  name: 'create_submission',
  displayName: 'Create Submission',
  description: 'Create a signature request submission from a DocuSeal template.',
  requireAuth: true,
  props: {
    templateId: Property.Number({ displayName: 'Template ID', required: true }),
    submitters: Property.Json({ displayName: 'Submitters', description: 'Submitters array accepted by the DocuSeal API.', required: true }),
    sendEmail: Property.Checkbox({ displayName: 'Send Email', required: false, defaultValue: true }),
    sendSms: Property.Checkbox({ displayName: 'Send SMS', required: false, defaultValue: false }),
    message: Property.Json({ displayName: 'Message', description: 'Optional subject/body message object.', required: false }),
    expireAt: Property.ShortText({ displayName: 'Expire At', description: 'Optional ISO timestamp.', required: false }),
  },
  async run(context) {
    const { templateId, submitters, sendEmail, sendSms, message, expireAt } = context.propsValue as JsonObject
    return docusealRequest(context.auth, '/submissions', {
      method: 'POST',
      body: JSON.stringify(compactObject({
        template_id: templateId,
        submitters,
        send_email: sendEmail,
        send_sms: sendSms,
        message,
        expire_at: expireAt,
      })),
    })
  },
})

const getSubmissionDocumentsAction = createAction({
  name: 'get_submission_documents',
  displayName: 'Get Submission Documents',
  description: 'Get signed document URLs for a DocuSeal submission.',
  requireAuth: true,
  props: {
    submissionId: Property.Number({ displayName: 'Submission ID', required: true }),
  },
  async run(context) {
    const { submissionId } = context.propsValue as { submissionId: number }
    return docusealRequest(context.auth, `/submissions/${encodeURIComponent(String(submissionId))}/documents`)
  },
})

const archiveSubmissionAction = createAction({
  name: 'archive_submission',
  displayName: 'Archive Submission',
  description: 'Archive a DocuSeal submission by ID.',
  requireAuth: true,
  props: {
    submissionId: Property.Number({ displayName: 'Submission ID', required: true }),
  },
  async run(context) {
    const { submissionId } = context.propsValue as { submissionId: number }
    return docusealRequest(context.auth, `/submissions/${encodeURIComponent(String(submissionId))}`, { method: 'DELETE' })
  },
})

const listTemplatesAction = createAction({
  name: 'list_templates',
  displayName: 'List Templates',
  description: 'List DocuSeal templates.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 10 }),
    after: Property.Number({ displayName: 'After ID', required: false }),
    archived: Property.Checkbox({ displayName: 'Archived Only', required: false }),
  },
  async run(context) {
    const { limit, after, archived } = context.propsValue as { limit?: number; after?: number; archived?: boolean }
    return docusealRequest(context.auth, '/templates', {}, { limit: limit ?? 10, after, archived })
  },
})

const getTemplateAction = createAction({
  name: 'get_template',
  displayName: 'Get Template',
  description: 'Get one DocuSeal template by ID.',
  requireAuth: true,
  props: {
    templateId: Property.Number({ displayName: 'Template ID', required: true }),
  },
  async run(context) {
    const { templateId } = context.propsValue as { templateId: number }
    return docusealRequest(context.auth, `/templates/${encodeURIComponent(String(templateId))}`)
  },
})

const archiveTemplateAction = createAction({
  name: 'archive_template',
  displayName: 'Archive Template',
  description: 'Archive a DocuSeal template by ID.',
  requireAuth: true,
  props: {
    templateId: Property.Number({ displayName: 'Template ID', required: true }),
  },
  async run(context) {
    const { templateId } = context.propsValue as { templateId: number }
    return docusealRequest(context.auth, `/templates/${encodeURIComponent(String(templateId))}`, { method: 'DELETE' })
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a bounded custom call to the DocuSeal API.',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      options: { options: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map((value) => ({ label: value, value })) },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'API path starting with /.', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as { method: string; path: string; body?: JsonObject }
    return docusealRequest(context.auth, path, {
      method,
      ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
    })
  },
})

const submissionEventTrigger = createTrigger({
  name: 'submission_event',
  displayName: 'Submission Event',
  description: 'Receive DocuSeal submission webhook events after configuring this Weavz webhook URL in DocuSeal.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {},
  sampleData: {
    event_type: 'submission.completed',
    submission: { id: 1, status: 'completed' },
    created_at: '2026-06-21T00:00:00.000Z',
  },
  async onEnable() {},
  async onDisable() {},
  async run(context) {
    return [context.payload.body]
  },
})

export const docuseal = createPiece({
  displayName: 'DocuSeal',
  description: 'Document signing API for submissions, templates, embedding, and webhooks',
  logoUrl: 'https://weavz.io/integrations/docuseal.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.CustomAuth({
    displayName: 'DocuSeal API Key',
    required: true,
    props: {
      apiKey: PieceAuth.SecretText({
        displayName: 'API Key',
        description: 'DocuSeal API key sent as X-Auth-Token.',
        required: true,
      }),
      region: Property.StaticDropdown({
        displayName: 'Region',
        required: false,
        defaultValue: 'us',
        options: { options: [
          { label: 'US', value: 'us' },
          { label: 'EU', value: 'eu' },
          { label: 'Custom / self-hosted', value: 'custom' },
        ] },
      }),
      baseUrl: Property.ShortText({
        displayName: 'Custom Base URL',
        description: 'Optional for self-hosted DocuSeal. Defaults to the selected hosted region.',
        required: false,
      }),
    },
  }),
  actions: [listSubmissionsAction, getSubmissionAction, createSubmissionAction, getSubmissionDocumentsAction, archiveSubmissionAction, listTemplatesAction, getTemplateAction, archiveTemplateAction, customApiCallAction],
  triggers: [submissionEventTrigger],
})
