import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const CAMPAIGN_MONITOR_BASE_URL = 'https://api.createsend.com/api/v3.3'

type RequestOptions = {
  method?: string
  body?: Record<string, unknown>
  query?: Record<string, unknown>
}

function appendQuery(path: string, query?: Record<string, unknown>): string {
  if (!query) return path
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === '') continue
    params.set(key, String(value))
  }
  const text = params.toString()
  return text ? `${path}?${text}` : path
}

async function campaignMonitorRequest(apiKey: string, path: string, options: RequestOptions = {}): Promise<unknown> {
  const response = await fetch(`${CAMPAIGN_MONITOR_BASE_URL}${appendQuery(path, options.query)}`, {
    method: options.method ?? 'GET',
    headers: {
      Authorization: `Basic ${btoa(`${apiKey}:x`)}`,
      Accept: 'application/json',
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(options.body ? { body: JSON.stringify(options.body) } : {}),
  })
  const text = await response.text()
  let data: unknown = { success: response.ok, status: response.status }
  if (text.trim()) {
    try {
      data = JSON.parse(text)
    } catch {
      data = { raw: text }
    }
  }
  if (!response.ok) throw new Error(`Campaign Monitor API error (${response.status}): ${text || response.statusText}`)
  return data
}

function parseJsonArray(value: unknown, label: string): unknown[] | undefined {
  if (value === undefined || value === null || value === '') return undefined
  if (Array.isArray(value)) return value
  throw new Error(`${label} must be a JSON array.`)
}

const listClientsAction = createAction({
  name: 'list_clients',
  displayName: 'List Clients',
  description: 'List Campaign Monitor clients available to this account.',
  requireAuth: true,
  props: {},
  async run(context) {
    return campaignMonitorRequest(context.auth as unknown as string, '/clients.json')
  },
})

const listContactListsAction = createAction({
  name: 'list_contact_lists',
  displayName: 'List Contact Lists',
  description: 'List subscriber lists for a Campaign Monitor client.',
  requireAuth: true,
  props: {
    clientId: Property.ShortText({ displayName: 'Client ID', required: true }),
  },
  async run(context) {
    const { clientId } = context.propsValue as { clientId: string }
    return campaignMonitorRequest(context.auth as unknown as string, `/clients/${encodeURIComponent(clientId)}/lists.json`)
  },
})

const listSegmentsAction = createAction({
  name: 'list_segments',
  displayName: 'List Segments',
  description: 'List segments for a Campaign Monitor list.',
  requireAuth: true,
  props: {
    listId: Property.ShortText({ displayName: 'List ID', required: true }),
  },
  async run(context) {
    const { listId } = context.propsValue as { listId: string }
    return campaignMonitorRequest(context.auth as unknown as string, `/lists/${encodeURIComponent(listId)}/segments.json`)
  },
})

const addSubscriberAction = createAction({
  name: 'add_subscriber',
  displayName: 'Add Subscriber',
  description: 'Add a subscriber to a Campaign Monitor list with explicit consent state.',
  requireAuth: true,
  props: {
    listId: Property.ShortText({ displayName: 'List ID', required: true }),
    email: Property.ShortText({ displayName: 'Email', required: true }),
    name: Property.ShortText({ displayName: 'Name', required: false }),
    customFields: Property.Json({ displayName: 'Custom Fields', description: 'Optional array of { Key, Value } custom fields.', required: false }),
    resubscribe: Property.Checkbox({ displayName: 'Resubscribe', description: 'Allow resubscribing an unsubscribed email when consent has been reconfirmed.', required: false, defaultValue: false }),
    consentToTrack: Property.StaticDropdown({
      displayName: 'Consent To Track',
      required: false,
      options: { options: [{ label: 'Yes', value: 'Yes' }, { label: 'No', value: 'No' }, { label: 'Unchanged', value: 'Unchanged' }] },
    }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return campaignMonitorRequest(context.auth as unknown as string, `/subscribers/${encodeURIComponent(String(props.listId))}.json`, {
      method: 'POST',
      body: {
        EmailAddress: props.email,
        Name: props.name || undefined,
        CustomFields: parseJsonArray(props.customFields, 'Custom Fields'),
        Resubscribe: props.resubscribe === true,
        ConsentToTrack: props.consentToTrack || undefined,
      },
    })
  },
})

const updateSubscriberAction = createAction({
  name: 'update_subscriber',
  displayName: 'Update Subscriber',
  description: 'Update a Campaign Monitor subscriber by current email address.',
  requireAuth: true,
  props: {
    listId: Property.ShortText({ displayName: 'List ID', required: true }),
    currentEmail: Property.ShortText({ displayName: 'Current Email', required: true }),
    email: Property.ShortText({ displayName: 'New Email', required: false }),
    name: Property.ShortText({ displayName: 'Name', required: false }),
    customFields: Property.Json({ displayName: 'Custom Fields', description: 'Optional replacement array of { Key, Value } custom fields.', required: false }),
    resubscribe: Property.Checkbox({ displayName: 'Resubscribe', description: 'Allow resubscribing an unsubscribed email when consent has been reconfirmed.', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return campaignMonitorRequest(context.auth as unknown as string, `/subscribers/${encodeURIComponent(String(props.listId))}.json`, {
      method: 'PUT',
      query: { email: props.currentEmail },
      body: {
        EmailAddress: props.email || props.currentEmail,
        Name: props.name || undefined,
        CustomFields: parseJsonArray(props.customFields, 'Custom Fields'),
        Resubscribe: props.resubscribe === true,
      },
    })
  },
})

const getSubscriberAction = createAction({
  name: 'get_subscriber',
  displayName: 'Get Subscriber',
  description: 'Get one Campaign Monitor subscriber by list ID and email address.',
  requireAuth: true,
  props: {
    listId: Property.ShortText({ displayName: 'List ID', required: true }),
    email: Property.ShortText({ displayName: 'Email', required: true }),
  },
  async run(context) {
    const { listId, email } = context.propsValue as { listId: string; email: string }
    return campaignMonitorRequest(context.auth as unknown as string, `/subscribers/${encodeURIComponent(listId)}.json`, { query: { email } })
  },
})

const listSubscribersAction = createAction({
  name: 'list_subscribers',
  displayName: 'List Subscribers',
  description: 'List subscribers in a Campaign Monitor list by status and date range.',
  requireAuth: true,
  props: {
    listId: Property.ShortText({ displayName: 'List ID', required: true }),
    status: Property.StaticDropdown({
      displayName: 'Status',
      required: true,
      defaultValue: 'active',
      options: { options: [{ label: 'Active', value: 'active' }, { label: 'Unconfirmed', value: 'unconfirmed' }, { label: 'Unsubscribed', value: 'unsubscribed' }, { label: 'Bounced', value: 'bounced' }, { label: 'Deleted', value: 'deleted' }] },
    }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 100 }),
    date: Property.ShortText({ displayName: 'Date', description: 'YYYY-MM-DD lower bound used by Campaign Monitor subscriber list endpoints.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { listId: string; status: string; page?: number; pageSize?: number; date?: string }
    const path = `/lists/${encodeURIComponent(props.listId)}/${props.status}.json`
    return campaignMonitorRequest(context.auth as unknown as string, path, {
      query: {
        page: Math.max(Number(props.page ?? 1), 1),
        pagesize: Math.min(Math.max(Number(props.pageSize ?? 100), 1), 1000),
        date: props.date,
      },
    })
  },
})

const unsubscribeSubscriberAction = createAction({
  name: 'unsubscribe_subscriber',
  displayName: 'Unsubscribe Subscriber',
  description: 'Unsubscribe one Campaign Monitor subscriber by list ID and email address.',
  requireAuth: true,
  props: {
    listId: Property.ShortText({ displayName: 'List ID', required: true }),
    email: Property.ShortText({ displayName: 'Email', required: true }),
    confirmUnsubscribe: Property.Checkbox({ displayName: 'Confirm Unsubscribe', required: true, defaultValue: false }),
  },
  async run(context) {
    const { listId, email, confirmUnsubscribe } = context.propsValue as { listId: string; email: string; confirmUnsubscribe?: boolean }
    if (confirmUnsubscribe !== true) throw new Error('Confirm Unsubscribe must be checked before unsubscribing a subscriber.')
    return campaignMonitorRequest(context.auth as unknown as string, `/subscribers/${encodeURIComponent(listId)}/unsubscribe.json`, {
      method: 'POST',
      body: { EmailAddress: email },
    })
  },
})

const deleteSubscriberAction = createAction({
  name: 'delete_subscriber',
  displayName: 'Delete Subscriber',
  description: 'Delete one Campaign Monitor subscriber by list ID and email address.',
  requireAuth: true,
  props: {
    listId: Property.ShortText({ displayName: 'List ID', required: true }),
    email: Property.ShortText({ displayName: 'Email', required: true }),
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }),
  },
  async run(context) {
    const { listId, email, confirmDelete } = context.propsValue as { listId: string; email: string; confirmDelete?: boolean }
    if (confirmDelete !== true) throw new Error('Confirm Delete must be checked before deleting a subscriber.')
    return campaignMonitorRequest(context.auth as unknown as string, `/subscribers/${encodeURIComponent(listId)}.json`, {
      method: 'DELETE',
      query: { email },
    })
  },
})

const listCampaignsAction = createAction({
  name: 'list_campaigns',
  displayName: 'List Campaigns',
  description: 'List sent and scheduled campaigns for a Campaign Monitor client.',
  requireAuth: true,
  props: {
    clientId: Property.ShortText({ displayName: 'Client ID', required: true }),
  },
  async run(context) {
    const { clientId } = context.propsValue as { clientId: string }
    return campaignMonitorRequest(context.auth as unknown as string, `/clients/${encodeURIComponent(clientId)}/campaigns.json`)
  },
})

const getCampaignSummaryAction = createAction({
  name: 'get_campaign_summary',
  displayName: 'Get Campaign Summary',
  description: 'Get summary reporting for one Campaign Monitor campaign.',
  requireAuth: true,
  props: {
    campaignId: Property.ShortText({ displayName: 'Campaign ID', required: true }),
  },
  async run(context) {
    const { campaignId } = context.propsValue as { campaignId: string }
    return campaignMonitorRequest(context.auth as unknown as string, `/campaigns/${encodeURIComponent(campaignId)}/summary.json`)
  },
})

const suppressEmailAction = createAction({
  name: 'suppress_email',
  displayName: 'Suppress Email',
  description: 'Add one email address to a Campaign Monitor client suppression list.',
  requireAuth: true,
  props: {
    clientId: Property.ShortText({ displayName: 'Client ID', required: true }),
    email: Property.ShortText({ displayName: 'Email', required: true }),
    confirmSuppress: Property.Checkbox({ displayName: 'Confirm Suppress', required: true, defaultValue: false }),
  },
  async run(context) {
    const { clientId, email, confirmSuppress } = context.propsValue as { clientId: string; email: string; confirmSuppress?: boolean }
    if (confirmSuppress !== true) throw new Error('Confirm Suppress must be checked before suppressing an email.')
    return campaignMonitorRequest(context.auth as unknown as string, `/clients/${encodeURIComponent(clientId)}/suppress.json`, {
      method: 'POST',
      body: { EmailAddresses: [email] },
    })
  },
})

function createListWebhookTrigger(name: string, displayName: string, event: string, sampleData: Record<string, unknown>) {
  return createTrigger({
    name,
    displayName,
    description: `Triggers when Campaign Monitor sends a ${event} list webhook event.`,
    type: TriggerStrategy.WEBHOOK,
    requireAuth: true,
    props: {
      listId: Property.ShortText({ displayName: 'List ID', required: true }),
    },
    sampleData,
    async onEnable(context) {
      const { listId } = context.propsValue as { listId: string }
      const res = await campaignMonitorRequest(context.auth as unknown as string, `/lists/${encodeURIComponent(listId)}/webhooks.json`, {
        method: 'POST',
        body: {
          Events: [event],
          Url: context.webhookUrl,
          PayloadFormat: 'json',
        },
      }) as { WebhookID?: string; WebhookId?: string; webhookId?: string }
      const webhookId = res.WebhookID ?? res.WebhookId ?? res.webhookId
      if (webhookId) await context.store.put('webhookId', webhookId)
    },
    async onDisable(context) {
      const { listId } = context.propsValue as { listId: string }
      const webhookId = await context.store.get('webhookId')
      if (webhookId) {
        await campaignMonitorRequest(context.auth as unknown as string, `/lists/${encodeURIComponent(listId)}/webhooks/${encodeURIComponent(String(webhookId))}.json`, { method: 'DELETE' })
      }
    },
    async run(context) {
      return [context.payload.body]
    },
  })
}

const subscriberAddedTrigger = createListWebhookTrigger('subscriber_added', 'Subscriber Added', 'Subscribe', {
  Events: [{ Type: 'Subscribe', EmailAddress: 'customer@example.com', ListID: 'list-id' }],
})

const subscriberUnsubscribedTrigger = createListWebhookTrigger('subscriber_unsubscribed', 'Subscriber Unsubscribed', 'Deactivate', {
  Events: [{ Type: 'Deactivate', EmailAddress: 'customer@example.com', ListID: 'list-id' }],
})

export const campaignMonitor = createPiece({
  displayName: 'Campaign Monitor',
  description: 'Email marketing APIs for clients, lists, subscribers, segments, campaign reporting, suppression, and webhooks.',
  logoUrl: 'https://weavz.io/integrations/campaign-monitor.svg',
  authors: [],
  categories: [PieceCategory.MARKETING, PieceCategory.COMMUNICATION],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Campaign Monitor API key. OAuth is supported by Campaign Monitor but this embedded connector uses the account API key path.',
    required: true,
  }),
  actions: [
    listClientsAction,
    listContactListsAction,
    listSegmentsAction,
    addSubscriberAction,
    updateSubscriberAction,
    getSubscriberAction,
    listSubscribersAction,
    unsubscribeSubscriberAction,
    deleteSubscriberAction,
    listCampaignsAction,
    getCampaignSummaryAction,
    suppressEmailAction,
  ],
  triggers: [
    subscriberAddedTrigger,
    subscriberUnsubscribedTrigger,
  ],
})
