import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

const DRIP_BASE_URL = 'https://api.getdrip.com'

type DripAuth = {
  apiKey: string
  accountId: string
}

type RequestOptions = {
  method?: string
  body?: Record<string, unknown>
  query?: Record<string, unknown>
}

function getAuth(auth: unknown): DripAuth {
  const props = customAuthProps<DripAuth>(auth, 'Drip authentication')
  if (!props.apiKey || !props.accountId) throw new Error('Drip API key and account ID are required.')
  return props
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

async function dripRequest(auth: DripAuth, path: string, options: RequestOptions = {}): Promise<unknown> {
  const response = await fetch(`${DRIP_BASE_URL}${appendQuery(path, options.query)}`, {
    method: options.method ?? 'GET',
    headers: {
      Authorization: `Basic ${btoa(`${auth.apiKey}:`)}`,
      Accept: 'application/json',
      'User-Agent': 'Weavz (https://weavz.io)',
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
  if (!response.ok) throw new Error(`Drip API error (${response.status}): ${text || response.statusText}`)
  return data
}

function accountPath(auth: DripAuth, path: string): string {
  return `/v2/${encodeURIComponent(auth.accountId)}${path}`
}

function parseJsonObject(value: unknown, label: string): Record<string, unknown> | undefined {
  if (value === undefined || value === null || value === '') return undefined
  if (typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
  throw new Error(`${label} must be a JSON object.`)
}

function parseStringArray(value: unknown, label: string): string[] | undefined {
  if (value === undefined || value === null || value === '') return undefined
  if (Array.isArray(value)) return value.map(String).filter(Boolean)
  if (typeof value === 'string') return value.split(',').map(part => part.trim()).filter(Boolean)
  throw new Error(`${label} must be a JSON array or comma-separated string.`)
}

const listSubscribersAction = createAction({
  name: 'list_subscribers',
  displayName: 'List Subscribers',
  description: 'List Drip subscribers with cursor pagination.',
  requireAuth: true,
  props: {
    status: Property.StaticDropdown({
      displayName: 'Status',
      required: false,
      options: { options: [{ label: 'Active', value: 'active' }, { label: 'Unsubscribed', value: 'unsubscribed' }, { label: 'Removed', value: 'removed' }] },
    }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 100 }),
  },
  async run(context) {
    const auth = getAuth(context.auth)
    const props = context.propsValue as { status?: string; page?: number; perPage?: number }
    return dripRequest(auth, accountPath(auth, '/subscribers'), {
      query: {
        status: props.status,
        page: Math.max(Number(props.page ?? 1), 1),
        per_page: Math.min(Math.max(Number(props.perPage ?? 100), 1), 1000),
      },
    })
  },
})

const getSubscriberAction = createAction({
  name: 'get_subscriber',
  displayName: 'Get Subscriber',
  description: 'Get one Drip subscriber by subscriber ID or email.',
  requireAuth: true,
  props: {
    idOrEmail: Property.ShortText({ displayName: 'Subscriber ID or Email', required: true }),
  },
  async run(context) {
    const auth = getAuth(context.auth)
    const { idOrEmail } = context.propsValue as { idOrEmail: string }
    return dripRequest(auth, accountPath(auth, `/subscribers/${encodeURIComponent(idOrEmail)}`))
  },
})

const createOrUpdateSubscriberAction = createAction({
  name: 'create_or_update_subscriber',
  displayName: 'Create or Update Subscriber',
  description: 'Create or update a Drip subscriber profile. Include tags and custom fields only when consent and data source are clear.',
  requireAuth: true,
  props: {
    email: Property.ShortText({ displayName: 'Email', required: true }),
    userId: Property.ShortText({ displayName: 'User ID', required: false }),
    phone: Property.ShortText({ displayName: 'Phone', required: false }),
    firstName: Property.ShortText({ displayName: 'First Name', required: false }),
    lastName: Property.ShortText({ displayName: 'Last Name', required: false }),
    tags: Property.LongText({ displayName: 'Tags', description: 'Comma-separated tags.', required: false }),
    customFields: Property.Json({ displayName: 'Custom Fields', required: false }),
    timeZone: Property.ShortText({ displayName: 'Time Zone', required: false }),
    prospect: Property.Checkbox({ displayName: 'Prospect', required: false, defaultValue: false }),
  },
  async run(context) {
    const auth = getAuth(context.auth)
    const props = context.propsValue as Record<string, unknown>
    return dripRequest(auth, accountPath(auth, '/subscribers'), {
      method: 'POST',
      body: {
        subscribers: [{
          email: props.email,
          user_id: props.userId || undefined,
          phone: props.phone || undefined,
          first_name: props.firstName || undefined,
          last_name: props.lastName || undefined,
          tags: parseStringArray(props.tags, 'Tags'),
          custom_fields: parseJsonObject(props.customFields, 'Custom Fields'),
          time_zone: props.timeZone || undefined,
          prospect: props.prospect === true,
        }],
      },
    })
  },
})

const trackEventAction = createAction({
  name: 'track_event',
  displayName: 'Track Event',
  description: 'Record a Drip subscriber event for segmentation and workflows.',
  requireAuth: true,
  props: {
    email: Property.ShortText({ displayName: 'Email', required: true }),
    action: Property.ShortText({ displayName: 'Action', description: 'Event action name, for example Viewed product.', required: true }),
    occurredAt: Property.ShortText({ displayName: 'Occurred At', description: 'ISO-8601 timestamp.', required: false }),
    properties: Property.Json({ displayName: 'Properties', required: false }),
  },
  async run(context) {
    const auth = getAuth(context.auth)
    const props = context.propsValue as Record<string, unknown>
    return dripRequest(auth, accountPath(auth, '/events'), {
      method: 'POST',
      body: {
        events: [{
          email: props.email,
          action: props.action,
          occurred_at: props.occurredAt || undefined,
          properties: parseJsonObject(props.properties, 'Properties') ?? {},
        }],
      },
    })
  },
})

const applyTagAction = createAction({
  name: 'apply_tag',
  displayName: 'Apply Tag',
  description: 'Apply a Drip tag to one subscriber by email.',
  requireAuth: true,
  props: {
    email: Property.ShortText({ displayName: 'Email', required: true }),
    tag: Property.ShortText({ displayName: 'Tag', required: true }),
  },
  async run(context) {
    const auth = getAuth(context.auth)
    const { email, tag } = context.propsValue as { email: string; tag: string }
    return dripRequest(auth, accountPath(auth, '/tags'), {
      method: 'POST',
      body: { tags: [{ email, tag }] },
    })
  },
})

const listTagsAction = createAction({
  name: 'list_tags',
  displayName: 'List Tags',
  description: 'List tags used in a Drip account.',
  requireAuth: true,
  props: {},
  async run(context) {
    const auth = getAuth(context.auth)
    return dripRequest(auth, accountPath(auth, '/tags'))
  },
})

const listCampaignsAction = createAction({
  name: 'list_campaigns',
  displayName: 'List Campaigns',
  description: 'List Drip email series campaigns.',
  requireAuth: true,
  props: {},
  async run(context) {
    const auth = getAuth(context.auth)
    return dripRequest(auth, accountPath(auth, '/campaigns'))
  },
})

const unsubscribeAllAction = createAction({
  name: 'unsubscribe_all',
  displayName: 'Unsubscribe From All Mailings',
  description: 'Unsubscribe a Drip subscriber from all mailings by exact subscriber ID or email.',
  requireAuth: true,
  props: {
    idOrEmail: Property.ShortText({ displayName: 'Subscriber ID or Email', required: true }),
    confirmUnsubscribe: Property.Checkbox({ displayName: 'Confirm Unsubscribe', required: true, defaultValue: false }),
  },
  async run(context) {
    const auth = getAuth(context.auth)
    const { idOrEmail, confirmUnsubscribe } = context.propsValue as { idOrEmail: string; confirmUnsubscribe?: boolean }
    if (confirmUnsubscribe !== true) throw new Error('Confirm Unsubscribe must be checked before unsubscribing a subscriber.')
    return dripRequest(auth, accountPath(auth, `/subscribers/${encodeURIComponent(idOrEmail)}/unsubscribe_all`), { method: 'POST' })
  },
})

const deleteSubscriberAction = createAction({
  name: 'delete_subscriber',
  displayName: 'Delete Subscriber',
  description: 'Delete a Drip subscriber by exact subscriber ID or email.',
  requireAuth: true,
  props: {
    idOrEmail: Property.ShortText({ displayName: 'Subscriber ID or Email', required: true }),
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }),
  },
  async run(context) {
    const auth = getAuth(context.auth)
    const { idOrEmail, confirmDelete } = context.propsValue as { idOrEmail: string; confirmDelete?: boolean }
    if (confirmDelete !== true) throw new Error('Confirm Delete must be checked before deleting a subscriber.')
    return dripRequest(auth, accountPath(auth, `/subscribers/${encodeURIComponent(idOrEmail)}`), { method: 'DELETE' })
  },
})

function dripWebhookTrigger(name: string, displayName: string, events: string[], sampleData: Record<string, unknown>) {
  return createTrigger({
    name,
    displayName,
    description: `Triggers from Drip webhook notifications for ${events.join(', ')}.`,
    type: TriggerStrategy.WEBHOOK,
    requireAuth: true,
    props: {},
    sampleData,
    async onEnable(context) {
      const auth = getAuth(context.auth)
      const res = await dripRequest(auth, accountPath(auth, '/webhooks'), {
        method: 'POST',
        body: {
          webhooks: [{
            post_url: context.webhookUrl,
            events,
          }],
        },
      }) as { webhooks?: Array<{ id?: string }> }
      const webhookId = res.webhooks?.[0]?.id
      if (webhookId) await context.store.put('webhookId', webhookId)
    },
    async onDisable(context) {
      const auth = getAuth(context.auth)
      const webhookId = await context.store.get('webhookId')
      if (webhookId) {
        await dripRequest(auth, accountPath(auth, `/webhooks/${encodeURIComponent(String(webhookId))}`), { method: 'DELETE' })
      }
    },
    async run(context) {
      return [context.payload.body]
    },
  })
}

const subscriberCreatedTrigger = dripWebhookTrigger('subscriber_created', 'Subscriber Created', ['subscriber.created'], {
  event: 'subscriber.created',
  data: { subscriber: { email: 'customer@example.com', status: 'active' } },
  occurred_at: '2026-06-21T10:31:58Z',
})

const subscriberUpdatedTrigger = dripWebhookTrigger('subscriber_updated', 'Subscriber Updated', ['subscriber.updated'], {
  event: 'subscriber.updated',
  data: { subscriber: { email: 'customer@example.com', status: 'active' } },
  occurred_at: '2026-06-21T10:31:58Z',
})

const subscriberUnsubscribedTrigger = dripWebhookTrigger('subscriber_unsubscribed', 'Subscriber Unsubscribed', ['subscriber.unsubscribed'], {
  event: 'subscriber.unsubscribed',
  data: { subscriber: { email: 'customer@example.com', status: 'unsubscribed' } },
  occurred_at: '2026-06-21T10:31:58Z',
})

export const drip = createPiece({
  displayName: 'Drip',
  description: 'Ecommerce marketing automation for subscribers, events, tags, campaigns, and webhook notifications.',
  logoUrl: 'https://weavz.io/integrations/drip.svg',
  authors: [],
  categories: [PieceCategory.MARKETING, PieceCategory.COMMERCE],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'Drip API key and account ID from your Drip account.',
    required: true,
    props: {
      apiKey: PieceAuth.SecretText({ displayName: 'API Key', required: true }),
      accountId: Property.ShortText({ displayName: 'Account ID', required: true }),
    },
  }),
  actions: [
    listSubscribersAction,
    getSubscriberAction,
    createOrUpdateSubscriberAction,
    trackEventAction,
    applyTagAction,
    listTagsAction,
    listCampaignsAction,
    unsubscribeAllAction,
    deleteSubscriberAction,
  ],
  triggers: [
    subscriberCreatedTrigger,
    subscriberUpdatedTrigger,
    subscriberUnsubscribedTrigger,
  ],
})
