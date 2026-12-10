import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

const BASE_URL = 'https://api.kit.com/v4'

type RequestOptions = {
  method?: string
  body?: Record<string, unknown>
  query?: Record<string, unknown>
}

function appendQuery(url: URL, query?: Record<string, unknown>) {
  if (!query) return
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === '') continue
    url.searchParams.set(key, String(value))
  }
}

async function parseResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text.trim()) return { success: true, status: response.status }
  try {
    return JSON.parse(text)
  } catch {
    return { raw: text }
  }
}

async function kitRequest(auth: unknown, path: string, options: RequestOptions = {}): Promise<unknown> {
  const url = new URL(`${BASE_URL}${path}`)
  appendQuery(url, options.query)
  const response = await fetch(url, {
    method: options.method ?? 'GET',
    headers: {
      'X-Kit-Api-Key': secretTextValue(auth, 'Kit API key'),
      Accept: 'application/json',
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(options.body ? { body: JSON.stringify(options.body) } : {}),
  })
  const data = await parseResponse(response)
  if (!response.ok) {
    const detail = typeof data === 'object' && data !== null
      ? ((data as Record<string, unknown>).errors ?? (data as Record<string, unknown>).message)
      : data
    throw new Error(`Kit API error (${response.status}): ${JSON.stringify(detail ?? response.statusText)}`)
  }
  return data
}

function parseJsonObject(value: unknown, label: string): Record<string, unknown> | undefined {
  if (value === undefined || value === null || value === '') return undefined
  if (typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
  throw new Error(`${label} must be a JSON object.`)
}

const listSubscribersAction = createAction({
  name: 'list_subscribers',
  displayName: 'List Subscribers',
  description: 'List Kit subscribers using V4 cursor pagination.',
  requireAuth: true,
  props: {
    emailAddress: Property.ShortText({ displayName: 'Email Address', required: false }),
    after: Property.ShortText({ displayName: 'After Cursor', required: false }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { emailAddress?: string; after?: string; perPage?: number }
    return kitRequest(context.auth, '/subscribers', {
      query: {
        email_address: props.emailAddress,
        after: props.after,
        per_page: Math.min(Math.max(Number(props.perPage ?? 50), 1), 100),
      },
    })
  },
})

const createSubscriberAction = createAction({
  name: 'create_subscriber',
  displayName: 'Create Subscriber',
  description: 'Create or update a Kit subscriber by email address.',
  requireAuth: true,
  props: {
    emailAddress: Property.ShortText({ displayName: 'Email Address', required: true }),
    firstName: Property.ShortText({ displayName: 'First Name', required: false }),
    fields: Property.Json({ displayName: 'Custom Fields', description: 'Optional custom field key/value object.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { emailAddress: string; firstName?: string; fields?: Record<string, unknown> }
    return kitRequest(context.auth, '/subscribers', {
      method: 'POST',
      body: {
        email_address: props.emailAddress,
        first_name: props.firstName,
        fields: parseJsonObject(props.fields, 'Custom Fields'),
      },
    })
  },
})

const updateSubscriberAction = createAction({
  name: 'update_subscriber',
  displayName: 'Update Subscriber',
  description: 'Update a Kit subscriber by subscriber ID.',
  requireAuth: true,
  props: {
    subscriberId: Property.ShortText({ displayName: 'Subscriber ID', required: true }),
    emailAddress: Property.ShortText({ displayName: 'Email Address', required: false }),
    firstName: Property.ShortText({ displayName: 'First Name', required: false }),
    fields: Property.Json({ displayName: 'Custom Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      subscriberId: string; emailAddress?: string; firstName?: string; fields?: Record<string, unknown>
    }
    return kitRequest(context.auth, `/subscribers/${encodeURIComponent(props.subscriberId)}`, {
      method: 'PUT',
      body: {
        email_address: props.emailAddress,
        first_name: props.firstName,
        fields: parseJsonObject(props.fields, 'Custom Fields'),
      },
    })
  },
})

const unsubscribeSubscriberAction = createAction({
  name: 'unsubscribe_subscriber',
  displayName: 'Unsubscribe Subscriber',
  description: 'Unsubscribe a Kit subscriber by precise subscriber ID. Requires explicit confirmation.',
  requireAuth: true,
  props: {
    subscriberId: Property.ShortText({ displayName: 'Subscriber ID', required: true }),
    confirmUnsubscribe: Property.Checkbox({ displayName: 'Confirm Unsubscribe', required: true, defaultValue: false }),
  },
  async run(context) {
    const { subscriberId, confirmUnsubscribe } = context.propsValue as unknown as { subscriberId: string; confirmUnsubscribe?: boolean }
    if (confirmUnsubscribe !== true) throw new Error('Confirm Unsubscribe must be checked.')
    return kitRequest(context.auth, `/subscribers/${encodeURIComponent(subscriberId)}/unsubscribe`, {
      method: 'POST',
      body: {},
    })
  },
})

const listTagsAction = createAction({
  name: 'list_tags',
  displayName: 'List Tags',
  description: 'List Kit tags.',
  requireAuth: true,
  props: {
    after: Property.ShortText({ displayName: 'After Cursor', required: false }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { after?: string; perPage?: number }
    return kitRequest(context.auth, '/tags', {
      query: { after: props.after, per_page: Math.min(Math.max(Number(props.perPage ?? 50), 1), 100) },
    })
  },
})

const tagSubscriberAction = createAction({
  name: 'tag_subscriber',
  displayName: 'Tag Subscriber',
  description: 'Add an existing Kit subscriber to a tag.',
  requireAuth: true,
  props: {
    tagId: Property.ShortText({ displayName: 'Tag ID', required: true }),
    subscriberId: Property.ShortText({ displayName: 'Subscriber ID', required: true }),
  },
  async run(context) {
    const { tagId, subscriberId } = context.propsValue as unknown as { tagId: string; subscriberId: string }
    return kitRequest(context.auth, `/tags/${encodeURIComponent(tagId)}/subscribers/${encodeURIComponent(subscriberId)}`, {
      method: 'POST',
      body: {},
    })
  },
})

const listBroadcastsAction = createAction({
  name: 'list_broadcasts',
  displayName: 'List Broadcasts',
  description: 'List Kit broadcasts.',
  requireAuth: true,
  props: {
    after: Property.ShortText({ displayName: 'After Cursor', required: false }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { after?: string; perPage?: number }
    return kitRequest(context.auth, '/broadcasts', {
      query: { after: props.after, per_page: Math.min(Math.max(Number(props.perPage ?? 50), 1), 100) },
    })
  },
})

const createBroadcastAction = createAction({
  name: 'create_broadcast',
  displayName: 'Create Broadcast Draft',
  description: 'Create a Kit broadcast draft. Scheduling/sending is intentionally handled by Update Broadcast with explicit fields.',
  requireAuth: true,
  props: {
    subject: Property.ShortText({ displayName: 'Subject', required: true }),
    content: Property.LongText({ displayName: 'HTML Content', required: true }),
    description: Property.ShortText({ displayName: 'Description', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { subject: string; content: string; description?: string }
    return kitRequest(context.auth, '/broadcasts', {
      method: 'POST',
      body: {
        subject: props.subject,
        content: props.content,
        description: props.description,
        public: false,
      },
    })
  },
})

const updateBroadcastAction = createAction({
  name: 'update_broadcast',
  displayName: 'Update Broadcast',
  description: 'Update a Kit broadcast draft or schedule it by setting Public and Send At.',
  requireAuth: true,
  props: {
    broadcastId: Property.ShortText({ displayName: 'Broadcast ID', required: true }),
    subject: Property.ShortText({ displayName: 'Subject', required: false }),
    content: Property.LongText({ displayName: 'HTML Content', required: false }),
    public: Property.Checkbox({ displayName: 'Public / Schedule', required: false, defaultValue: false }),
    sendAt: Property.ShortText({ displayName: 'Send At', description: 'ISO-8601 timestamp required by Kit when scheduling.', required: false }),
    tagId: Property.ShortText({ displayName: 'Target Tag ID', required: false }),
    segmentId: Property.ShortText({ displayName: 'Target Segment ID', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      broadcastId: string; subject?: string; content?: string; public?: boolean; sendAt?: string; tagId?: string; segmentId?: string
    }
    const subscriberFilter = {
      ...(props.tagId ? { tag_ids: [props.tagId] } : {}),
      ...(props.segmentId ? { segment_ids: [props.segmentId] } : {}),
    }
    return kitRequest(context.auth, `/broadcasts/${encodeURIComponent(props.broadcastId)}`, {
      method: 'PUT',
      body: {
        subject: props.subject,
        content: props.content,
        public: props.public === true,
        send_at: props.sendAt,
        ...(Object.keys(subscriberFilter).length > 0 ? { subscriber_filter: subscriberFilter } : {}),
      },
    })
  },
})

const getBroadcastStatsAction = createAction({
  name: 'get_broadcast_stats',
  displayName: 'Get Broadcast Stats',
  description: 'Get Kit stats for a single broadcast.',
  requireAuth: true,
  props: {
    broadcastId: Property.ShortText({ displayName: 'Broadcast ID', required: true }),
  },
  async run(context) {
    const { broadcastId } = context.propsValue as unknown as { broadcastId: string }
    return kitRequest(context.auth, `/broadcasts/${encodeURIComponent(broadcastId)}/stats`)
  },
})

const deleteBroadcastAction = createAction({
  name: 'delete_broadcast',
  displayName: 'Delete Broadcast',
  description: 'Delete a Kit broadcast by precise ID. Requires explicit confirmation.',
  requireAuth: true,
  props: {
    broadcastId: Property.ShortText({ displayName: 'Broadcast ID', required: true }),
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }),
  },
  async run(context) {
    const { broadcastId, confirmDelete } = context.propsValue as unknown as { broadcastId: string; confirmDelete?: boolean }
    if (confirmDelete !== true) throw new Error('Confirm Delete must be checked.')
    return kitRequest(context.auth, `/broadcasts/${encodeURIComponent(broadcastId)}`, { method: 'DELETE' })
  },
})

const newSubscriberTrigger = createTrigger({
  name: 'new_subscriber',
  displayName: 'New Subscriber',
  description: 'Polls Kit subscribers and emits records created after the previous run.',
  type: TriggerStrategy.POLLING,
  props: {},
  sampleData: {},
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('lastPoll')
  },
  async run(context) {
    const lastPoll = (await context.store.get('lastPoll')) as string || new Date(0).toISOString()
    const now = new Date().toISOString()
    const data = await kitRequest(context.auth, '/subscribers', { query: { per_page: 100 } }) as Record<string, unknown>
    await context.store.put('lastPoll', now)
    const subscribers = Array.isArray(data.subscribers) ? data.subscribers : []
    return subscribers.filter((subscriber: any) => {
      const createdAt = subscriber.created_at || subscriber.createdAt
      return createdAt && new Date(createdAt) > new Date(lastPoll)
    })
  },
})

export const convertkit = createPiece({
  displayName: 'Kit',
  description: 'Creator email marketing for subscribers, tags, broadcasts, and broadcast stats. Formerly ConvertKit.',
  logoUrl: 'https://weavz.io/integrations/convertkit.svg',
  authors: [],
  categories: [PieceCategory.MARKETING, PieceCategory.COMMUNICATION],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Kit V4 API key for own-account automation.',
    required: true,
  }),
  actions: [
    listSubscribersAction,
    createSubscriberAction,
    updateSubscriberAction,
    unsubscribeSubscriberAction,
    listTagsAction,
    tagSubscriberAction,
    listBroadcastsAction,
    createBroadcastAction,
    updateBroadcastAction,
    getBroadcastStatsAction,
    deleteBroadcastAction,
  ],
  triggers: [newSubscriberTrigger],
})
