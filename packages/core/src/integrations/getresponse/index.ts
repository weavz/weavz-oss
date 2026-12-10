import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://api.getresponse.com/v3'

async function grRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'X-Auth-Token': `api-key ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await response.json()
  if (!response.ok) throw new Error(`GetResponse API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

// --- Actions ---

const createContactAction = createAction({
  name: 'create_contact',
  displayName: 'Create Contact',
  description: 'Create a new contact in GetResponse',
  requireAuth: true,
  props: {
    email: Property.ShortText({ displayName: 'Email', required: true }),
    name: Property.ShortText({ displayName: 'Name', required: false }),
    campaignId: Property.ShortText({ displayName: 'Campaign ID', description: 'ID of the campaign (list) to add contact to', required: true }),
  },
  async run(context) {
    const { email, name, campaignId } = context.propsValue as unknown as {
      email: string; name?: string; campaignId: string
    }
    return grRequest(context.auth as unknown as string, '/contacts', 'POST', {
      email,
      ...(name && { name }),
      campaign: { campaignId },
    })
  },
})

const listContactsAction = createAction({
  name: 'list_contacts',
  displayName: 'List Contacts',
  description: 'List contacts from your GetResponse account',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 25 }),
  },
  async run(context) {
    const { page, perPage } = context.propsValue as unknown as { page?: number; perPage?: number }
    return grRequest(context.auth as unknown as string, `/contacts?page=${page ?? 1}&perPage=${perPage ?? 25}`)
  },
})

const createCampaignAction = createAction({
  name: 'create_campaign',
  displayName: 'Create Campaign',
  description: 'Create a new campaign (contact list)',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Name', required: true }),
  },
  async run(context) {
    const { name } = context.propsValue as unknown as { name: string }
    return grRequest(context.auth as unknown as string, '/campaigns', 'POST', { name })
  },
})

const listCampaignsAction = createAction({
  name: 'list_campaigns',
  displayName: 'List Campaigns',
  description: 'List all campaigns in your GetResponse account',
  requireAuth: true,
  props: {},
  async run(context) {
    return grRequest(context.auth as unknown as string, '/campaigns')
  },
})

const sendNewsletterAction = createAction({
  name: 'send_newsletter',
  displayName: 'Send Newsletter',
  description: 'Send a newsletter to a campaign',
  requireAuth: true,
  props: {
    campaignId: Property.ShortText({ displayName: 'Campaign ID', required: true }),
    subject: Property.ShortText({ displayName: 'Subject', required: true }),
    content: Property.LongText({ displayName: 'HTML Content', required: true }),
    sendOn: Property.ShortText({ displayName: 'Send On', description: 'ISO 8601 date to schedule (leave empty to send immediately)', required: false }),
  },
  async run(context) {
    const { campaignId, subject, content, sendOn } = context.propsValue as unknown as {
      campaignId: string; subject: string; content: string; sendOn?: string
    }
    return grRequest(context.auth as unknown as string, '/newsletters', 'POST', {
      campaign: { campaignId },
      subject,
      content: { html: content },
      ...(sendOn && { sendOn }),
    })
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the GetResponse API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method', required: true,
      options: { options: [{ label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' }, { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' }, { label: 'DELETE', value: 'DELETE' }] },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'API path (e.g. /contacts)', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    return grRequest(context.auth as unknown as string, path, method, body ?? undefined)
  },
})

// --- Triggers ---

const contactAddedTrigger = createTrigger({
  name: 'contact_added',
  displayName: 'Contact Added',
  description: 'Triggers when a new contact subscribes',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: {
    event: 'subscribe',
    contact: { email: 'new@example.com', name: 'Jane Doe', campaign: { campaignId: 'abc123' } },
    timestamp: '2025-01-15T10:00:00.000Z',
  },
  async onEnable(context) {
    const res = await grRequest(context.auth as unknown as string, '/accounts/callbacks', 'POST', {
      url: context.webhookUrl,
      actions: { subscribe: true },
    })
    await context.store.put('callbackId', (res as { callbackId: string }).callbackId)
  },
  async onDisable(context) {
    const callbackId = (await context.store.get('callbackId')) as string | null
    if (callbackId) {
      try { await grRequest(context.auth as unknown as string, `/accounts/callbacks/${callbackId}`, 'DELETE') } catch {}
    }
  },
  async run(context) {
    return [context.payload.body]
  },
})

const emailOpenedTrigger = createTrigger({
  name: 'email_opened',
  displayName: 'Email Opened',
  description: 'Triggers when a contact opens an email',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: {
    event: 'open',
    contact: { email: 'reader@example.com', name: 'John Smith' },
    message: { subject: 'Weekly Newsletter' },
    timestamp: '2025-01-15T10:00:00.000Z',
  },
  async onEnable(context) {
    const res = await grRequest(context.auth as unknown as string, '/accounts/callbacks', 'POST', {
      url: context.webhookUrl,
      actions: { open: true },
    })
    await context.store.put('callbackId', (res as { callbackId: string }).callbackId)
  },
  async onDisable(context) {
    const callbackId = (await context.store.get('callbackId')) as string | null
    if (callbackId) {
      try { await grRequest(context.auth as unknown as string, `/accounts/callbacks/${callbackId}`, 'DELETE') } catch {}
    }
  },
  async run(context) {
    return [context.payload.body]
  },
})

export const getresponse = createPiece({
  displayName: 'GetResponse',
  description: 'Email marketing and automation platform',
  logoUrl: 'https://weavz.io/integrations/getresponse.svg',
  authors: [],
  categories: [PieceCategory.MARKETING],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your GetResponse API key',
    required: true,
  }),
  actions: [createContactAction, listContactsAction, createCampaignAction, listCampaignsAction, sendNewsletterAction, customApiCallAction],
  triggers: [contactAddedTrigger, emailOpenedTrigger],
})
