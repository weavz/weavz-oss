import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://api.reply.io/v3'

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function appendQuery(path: string, query: JsonObject = {}): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (hasValue(value)) params.set(key, String(value))
  }
  const qs = params.toString()
  return qs ? `${path}?${qs}` : path
}

function cleanObject(input: JsonObject): JsonObject {
  const output: JsonObject = {}
  for (const [key, value] of Object.entries(input)) {
    if (hasValue(value)) output[key] = value
  }
  return output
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

async function replyRequest(token: string, path: string, method = 'GET', body?: unknown) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    ...(body !== undefined && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await readResponse(response)
  if (!response.ok) {
    throw new Error(`Reply.io API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  }
  return data
}

function token(context: { auth: unknown }): string {
  return secretTextValue(context.auth, 'Reply.io API key')
}

const whoamiAction = createAction({
  name: 'whoami',
  displayName: 'Who Am I',
  description: 'Verify the Reply.io API key and return the authenticated user account.',
  requireAuth: true,
  props: {},
  async run(context) {
    return replyRequest(token(context), '/whoami')
  },
})

const listContactsAction = createAction({
  name: 'list_contacts',
  displayName: 'List Contacts',
  description: 'List Reply.io contacts with optional email or LinkedIn filters.',
  requireAuth: true,
  props: {
    top: Property.Number({ displayName: 'Limit', description: 'Maximum contacts to return. Reply.io allows up to 1000.', required: false, defaultValue: 25 }),
    skip: Property.Number({ displayName: 'Skip', required: false, defaultValue: 0 }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
    linkedIn: Property.ShortText({ displayName: 'LinkedIn URL', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { top?: number; skip?: number; email?: string; linkedIn?: string }
    return replyRequest(token(context), appendQuery('/contacts', props))
  },
})

const getContactAction = createAction({
  name: 'get_contact',
  displayName: 'Get Contact',
  description: 'Get a Reply.io contact by numeric contact ID.',
  requireAuth: true,
  props: {
    contactId: Property.Number({ displayName: 'Contact ID', required: true }),
  },
  async run(context) {
    const { contactId } = context.propsValue as unknown as { contactId: number }
    return replyRequest(token(context), `/contacts/${encodeURIComponent(String(contactId))}`)
  },
})

const createContactAction = createAction({
  name: 'create_contact',
  displayName: 'Create Contact',
  description: 'Create a Reply.io contact. Provide at least an email or LinkedIn URL.',
  requireAuth: true,
  props: {
    email: Property.ShortText({ displayName: 'Email', required: false }),
    linkedInUrl: Property.ShortText({ displayName: 'LinkedIn URL', required: false }),
    firstName: Property.ShortText({ displayName: 'First Name', required: false }),
    lastName: Property.ShortText({ displayName: 'Last Name', required: false }),
    phone: Property.ShortText({ displayName: 'Phone', required: false }),
    title: Property.ShortText({ displayName: 'Title', required: false }),
    company: Property.ShortText({ displayName: 'Company', required: false }),
    city: Property.ShortText({ displayName: 'City', required: false }),
    state: Property.ShortText({ displayName: 'State', required: false }),
    country: Property.ShortText({ displayName: 'Country', required: false }),
    customFields: Property.Json({ displayName: 'Custom Fields', description: 'Optional Reply.io custom fields object.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as JsonObject & { email?: string; linkedInUrl?: string; customFields?: JsonObject }
    if (!props.email && !props.linkedInUrl) throw new Error('Provide email or linkedInUrl to create a Reply.io contact.')
    return replyRequest(token(context), '/contacts', 'POST', cleanObject(props))
  },
})

const updateContactAction = createAction({
  name: 'update_contact',
  displayName: 'Update Contact',
  description: 'Partially update a Reply.io contact by numeric contact ID.',
  requireAuth: true,
  props: {
    contactId: Property.Number({ displayName: 'Contact ID', required: true }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
    linkedInUrl: Property.ShortText({ displayName: 'LinkedIn URL', required: false }),
    firstName: Property.ShortText({ displayName: 'First Name', required: false }),
    lastName: Property.ShortText({ displayName: 'Last Name', required: false }),
    phone: Property.ShortText({ displayName: 'Phone', required: false }),
    title: Property.ShortText({ displayName: 'Title', required: false }),
    company: Property.ShortText({ displayName: 'Company', required: false }),
    customFields: Property.Json({ displayName: 'Custom Fields', required: false }),
  },
  async run(context) {
    const { contactId, ...rest } = context.propsValue as unknown as JsonObject & { contactId: number }
    return replyRequest(token(context), `/contacts/${encodeURIComponent(String(contactId))}`, 'PATCH', cleanObject(rest))
  },
})

const deleteContactAction = createAction({
  name: 'delete_contact',
  displayName: 'Delete Contact',
  description: 'Delete a Reply.io contact by numeric contact ID.',
  requireAuth: true,
  props: {
    contactId: Property.Number({ displayName: 'Contact ID', required: true }),
  },
  async run(context) {
    const { contactId } = context.propsValue as unknown as { contactId: number }
    return replyRequest(token(context), `/contacts/${encodeURIComponent(String(contactId))}`, 'DELETE')
  },
})

const listSequencesAction = createAction({
  name: 'list_sequences',
  displayName: 'List Sequences',
  description: 'List Reply.io sequences with optional status, owner, folder, and pagination filters.',
  requireAuth: true,
  props: {
    top: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
    skip: Property.Number({ displayName: 'Skip', required: false, defaultValue: 0 }),
    status: Property.StaticDropdown({
      displayName: 'Status',
      required: false,
      options: { options: [
        { label: 'Active', value: 'active' },
        { label: 'Paused', value: 'paused' },
        { label: 'New', value: 'new' },
      ] },
    }),
    ownerUserId: Property.Number({ displayName: 'Owner User ID', required: false }),
    folderId: Property.Number({ displayName: 'Folder ID', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as JsonObject
    return replyRequest(token(context), appendQuery('/sequences', props))
  },
})

const createWebhookSubscriptionAction = createAction({
  name: 'create_webhook_subscription',
  displayName: 'Create Webhook Subscription',
  description: 'Create a Reply.io webhook subscription for an event type and destination URL.',
  requireAuth: true,
  props: {
    eventType: Property.ShortText({ displayName: 'Event Type', description: 'Use a value returned by Reply.io GET /v3/webhooks/events, for example email_replied.', required: true }),
    url: Property.ShortText({ displayName: 'Payload URL', required: true }),
    scope: Property.StaticDropdown({
      displayName: 'Scope',
      required: false,
      options: { options: [
        { label: 'Personal', value: 'personal' },
        { label: 'Team', value: 'team' },
      ] },
    }),
    enabled: Property.Checkbox({ displayName: 'Enabled', required: false, defaultValue: true }),
    payloadConfig: Property.Json({ displayName: 'Payload Config', description: 'Optional Reply.io payloadConfig object.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as JsonObject
    return replyRequest(token(context), '/webhooks', 'POST', cleanObject(props))
  },
})

const webhookEventTrigger = createTrigger({
  name: 'webhook_event_received',
  displayName: 'Webhook Event Received',
  description: 'Receive Reply.io webhook events. Configure the shown webhook URL in Reply.io or create a subscription with the action.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {
    eventType: Property.ShortText({ displayName: 'Event Type', description: 'Optional Reply.io event type filter, for example email_replied.', required: false }),
  },
  sampleData: {
    eventType: 'email_replied',
    contactId: 12345,
    sequenceId: 67890,
  },
  async onEnable(context) {
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    const props = context.propsValue as unknown as { eventType?: string }
    const body = context.payload.body as JsonObject
    if (props.eventType && body.eventType !== props.eventType) return []
    return [body]
  },
})

const emailRepliedTrigger = createTrigger({
  name: 'email_replied',
  displayName: 'Email Replied',
  description: 'Receive Reply.io email_replied webhook events.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {},
  sampleData: {
    eventType: 'email_replied',
    contactId: 12345,
    sequenceId: 67890,
  },
  async onEnable(context) {
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    const body = context.payload.body as JsonObject
    return body.eventType === 'email_replied' ? [body] : []
  },
})

export const replyIo = createPiece({
  displayName: 'Reply.io',
  description: 'Sales engagement automation for contacts, sequences, schedules, and Reply.io webhooks.',
  logoUrl: 'https://weavz.io/integrations/reply-io.svg',
  authors: [],
  categories: [PieceCategory.SALES_AND_CRM],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Reply.io API key from Settings > API Key.',
    required: true,
  }),
  actions: [
    whoamiAction,
    listContactsAction,
    getContactAction,
    createContactAction,
    updateContactAction,
    deleteContactAction,
    listSequencesAction,
    createWebhookSubscriptionAction,
  ],
  triggers: [webhookEventTrigger, emailRepliedTrigger],
})
