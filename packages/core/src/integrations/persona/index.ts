import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

type JsonObject = Record<string, unknown>
const BASE_URL = 'https://api.withpersona.com/api/v1'

async function personaRequest(apiKey: string, path: string, method = 'GET', body?: unknown, idempotencyKey?: string): Promise<unknown> {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
    },
    ...(body !== undefined && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : { success: true }
  if (!response.ok) throw new Error(`Persona API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

function apiKey(context: { auth: unknown }): string {
  return secretTextValue(context.auth, 'Persona API key')
}

function confirm(value: unknown, label: string): void {
  if (value !== true) throw new Error(`${label} must be checked.`)
}

const createInquiry = createAction({
  name: 'create_inquiry',
  displayName: 'Create Inquiry',
  description: 'Create a Persona inquiry with optional prefilled fields and metadata.',
  requireAuth: true,
  props: {
    inquiryTemplateId: Property.ShortText({ displayName: 'Inquiry Template ID', required: true }),
    referenceId: Property.ShortText({ displayName: 'Reference ID', required: false }),
    accountId: Property.ShortText({ displayName: 'Account ID', required: false }),
    fields: Property.Json({ displayName: 'Fields', description: 'Persona fields object. Provide only fields needed for this verification.', required: false }),
    meta: Property.Json({ displayName: 'Meta', required: false }),
    idempotencyKey: Property.ShortText({ displayName: 'Idempotency Key', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { inquiryTemplateId: string; referenceId?: string; accountId?: string; fields?: JsonObject; meta?: JsonObject; idempotencyKey?: string }
    return personaRequest(apiKey(context), '/inquiries', 'POST', {
      data: {
        attributes: {
          'inquiry-template-id': props.inquiryTemplateId,
          ...(props.referenceId ? { 'reference-id': props.referenceId } : {}),
          ...(props.accountId ? { 'account-id': props.accountId } : {}),
          ...(props.fields ? { fields: props.fields } : {}),
        },
      },
      ...(props.meta ? { meta: props.meta } : {}),
    }, props.idempotencyKey)
  },
})

const listInquiries = createAction({
  name: 'list_inquiries',
  displayName: 'List Inquiries',
  description: 'List inquiries with narrow filters. Results are reverse chronological.',
  requireAuth: true,
  props: {
    status: Property.ShortText({ displayName: 'Status', required: false }),
    referenceId: Property.ShortText({ displayName: 'Reference ID', required: false }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 25 }),
    pageAfter: Property.ShortText({ displayName: 'Page After', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { status?: string; referenceId?: string; pageSize?: number; pageAfter?: string }
    const params = new URLSearchParams()
    if (props.status) params.set('filter[status]', props.status)
    if (props.referenceId) params.set('filter[reference-id]', props.referenceId)
    if (props.pageSize) params.set('page[size]', String(Math.min(Math.max(props.pageSize, 1), 100)))
    if (props.pageAfter) params.set('page[after]', props.pageAfter)
    return personaRequest(apiKey(context), `/inquiries?${params}`)
  },
})

const getInquiry = createAction({
  name: 'get_inquiry',
  displayName: 'Get Inquiry',
  description: 'Retrieve a Persona inquiry by ID.',
  requireAuth: true,
  props: { inquiryId: Property.ShortText({ displayName: 'Inquiry ID', required: true }) },
  async run(context) {
    return personaRequest(apiKey(context), `/inquiries/${encodeURIComponent((context.propsValue as { inquiryId: string }).inquiryId)}`)
  },
})

const searchInquiries = createAction({
  name: 'search_inquiries',
  displayName: 'Search Inquiries',
  description: 'Search inquiries with Persona search query JSON. Do not use for immediate read-after-write flows.',
  requireAuth: true,
  props: { query: Property.Json({ displayName: 'Search Query', required: true }) },
  async run(context) {
    const props = context.propsValue as { query: JsonObject }
    return personaRequest(apiKey(context), '/inquiries/search', 'POST', props.query)
  },
})

const resumeInquiry = createAction({
  name: 'resume_inquiry',
  displayName: 'Resume Inquiry',
  description: 'Create or reuse a Persona session token for an inquiry.',
  requireAuth: true,
  props: { inquiryId: Property.ShortText({ displayName: 'Inquiry ID', required: true }) },
  async run(context) {
    return personaRequest(apiKey(context), `/inquiries/${encodeURIComponent((context.propsValue as { inquiryId: string }).inquiryId)}/resume`, 'POST', {})
  },
})

const generateOneTimeLink = createAction({
  name: 'generate_one_time_link',
  displayName: 'Generate One-Time Link',
  description: 'Generate a one-time hosted-flow link for a Persona inquiry.',
  requireAuth: true,
  props: { inquiryId: Property.ShortText({ displayName: 'Inquiry ID', required: true }) },
  async run(context) {
    return personaRequest(apiKey(context), `/inquiries/${encodeURIComponent((context.propsValue as { inquiryId: string }).inquiryId)}/generate-one-time-link`, 'POST', {})
  },
})

const decisionInquiry = createAction({
  name: 'decision_inquiry',
  displayName: 'Decision Inquiry',
  description: 'Approve, decline, mark for review, or expire an inquiry using Persona lifecycle endpoints.',
  requireAuth: true,
  props: {
    inquiryId: Property.ShortText({ displayName: 'Inquiry ID', required: true }),
    decision: Property.StaticDropdown({
      displayName: 'Decision',
      required: true,
      options: { options: [
        { label: 'Approve', value: 'approve' },
        { label: 'Decline', value: 'decline' },
        { label: 'Mark for Review', value: 'mark-for-review' },
        { label: 'Expire', value: 'expire' },
      ] },
    }),
    meta: Property.Json({ displayName: 'Meta', required: false }),
    confirmDecision: Property.Checkbox({ displayName: 'Confirm Decision', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { inquiryId: string; decision: string; meta?: JsonObject; confirmDecision?: boolean }
    confirm(props.confirmDecision, 'Confirm Decision')
    return personaRequest(apiKey(context), `/inquiries/${encodeURIComponent(props.inquiryId)}/${props.decision}`, 'POST', props.meta ? { meta: props.meta } : {})
  },
})

const redactInquiry = createAction({
  name: 'redact_inquiry',
  displayName: 'Redact Inquiry',
  description: 'Permanently redact PII for an inquiry and its related resources. This cannot be undone.',
  requireAuth: true,
  props: {
    inquiryId: Property.ShortText({ displayName: 'Inquiry ID', required: true }),
    confirmRedaction: Property.Checkbox({ displayName: 'Confirm Redaction', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { inquiryId: string; confirmRedaction?: boolean }
    confirm(props.confirmRedaction, 'Confirm Redaction')
    return personaRequest(apiKey(context), `/inquiries/${encodeURIComponent(props.inquiryId)}`, 'DELETE')
  },
})

const createWebhook = createAction({
  name: 'create_webhook',
  displayName: 'Create Webhook',
  description: 'Create a Persona webhook subscription.',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Name', required: false }),
    url: Property.ShortText({ displayName: 'Webhook URL', required: true }),
    enabledEvents: Property.Json({ displayName: 'Enabled Events', description: 'Array of Persona event names.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { name?: string; url: string; enabledEvents: unknown }
    return personaRequest(apiKey(context), '/webhooks', 'POST', {
      data: {
        attributes: {
          ...(props.name ? { name: props.name } : {}),
          url: props.url,
          'enabled-events': props.enabledEvents,
        },
      },
    })
  },
})

const deleteWebhook = createAction({
  name: 'delete_webhook',
  displayName: 'Delete Webhook',
  description: 'Delete a Persona webhook subscription by ID.',
  requireAuth: true,
  props: {
    webhookId: Property.ShortText({ displayName: 'Webhook ID', required: true }),
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { webhookId: string; confirmDelete?: boolean }
    confirm(props.confirmDelete, 'Confirm Delete')
    return personaRequest(apiKey(context), `/webhooks/${encodeURIComponent(props.webhookId)}`, 'DELETE')
  },
})

const webhookEvent = createTrigger({
  name: 'webhook_event',
  displayName: 'Webhook Event',
  description: 'Receive Persona webhook events after configuring a Persona webhook subscription.',
  type: TriggerStrategy.WEBHOOK,
  props: {},
  sampleData: { data: { type: 'event', attributes: { name: 'inquiry.completed' } } },
  async onEnable() {},
  async onDisable() {},
  async run(context) {
    return [(context.payload as { body?: unknown })?.body ?? context.payload]
  },
})

export const persona = createPiece({
  displayName: 'Persona',
  description: 'Identity verification, inquiries, lifecycle decisioning, and webhooks.',
  logoUrl: 'https://weavz.io/integrations/persona.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Persona API key used as a bearer token.',
    required: true,
  }),
  actions: [createInquiry, listInquiries, getInquiry, searchInquiries, resumeInquiry, generateOneTimeLink, decisionInquiry, redactInquiry, createWebhook, deleteWebhook],
  triggers: [webhookEvent],
})
