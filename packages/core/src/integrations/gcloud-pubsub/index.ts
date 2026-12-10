import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const PUBSUB_BASE = 'https://pubsub.googleapis.com/v1'

function getToken(context: { auth: unknown }): string {
  return (context.auth as { access_token: string }).access_token
}

async function pubsubRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${PUBSUB_BASE}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await response.json()
  if (!response.ok) throw new Error(`Google Cloud Pub/Sub API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

const publishMessageAction = createAction({
  name: 'publish_message',
  displayName: 'Publish Message',
  description: 'Publish a message to a Pub/Sub topic',
  requireAuth: true,
  props: {
    project: Property.ShortText({ displayName: 'Project ID', description: 'Google Cloud project ID', required: true }),
    topic: Property.ShortText({ displayName: 'Topic Name', description: 'Name of the topic (without projects/*/topics/ prefix)', required: true }),
    message: Property.LongText({ displayName: 'Message', description: 'Message data (will be Base64-encoded automatically)', required: true }),
    attributes: Property.Object({ displayName: 'Attributes', description: 'Key-value attributes to attach to the message', required: false }),
    orderingKey: Property.ShortText({ displayName: 'Ordering Key', description: 'Key for message ordering', required: false }),
  },
  async run(context) {
    const token = getToken(context)
    const { project, topic, message, attributes, orderingKey } = context.propsValue as unknown as {
      project: string; topic: string; message: string; attributes?: Record<string, string>; orderingKey?: string
    }
    const encoded = btoa(message)
    const msg: Record<string, unknown> = { data: encoded }
    if (attributes && Object.keys(attributes).length > 0) msg.attributes = attributes
    if (orderingKey) msg.orderingKey = orderingKey
    return pubsubRequest(token, `/projects/${project}/topics/${topic}:publish`, 'POST', {
      messages: [msg],
    })
  },
})

const pullMessagesAction = createAction({
  name: 'pull_messages',
  displayName: 'Pull Messages',
  description: 'Pull messages from a Pub/Sub subscription',
  requireAuth: true,
  props: {
    project: Property.ShortText({ displayName: 'Project ID', required: true }),
    subscription: Property.ShortText({ displayName: 'Subscription Name', description: 'Name of the subscription (without projects/*/subscriptions/ prefix)', required: true }),
    maxMessages: Property.Number({ displayName: 'Max Messages', description: 'Maximum number of messages to pull', required: false, defaultValue: 10 }),
  },
  async run(context) {
    const token = getToken(context)
    const { project, subscription, maxMessages } = context.propsValue as unknown as {
      project: string; subscription: string; maxMessages?: number
    }
    const result = await pubsubRequest(
      token,
      `/projects/${project}/subscriptions/${subscription}:pull`,
      'POST',
      { maxMessages: maxMessages || 10 },
    ) as { receivedMessages?: { ackId: string; message: { data?: string; attributes?: Record<string, string>; messageId: string; publishTime: string } }[] }

    if (!result.receivedMessages) return { messages: [] }
    return {
      messages: result.receivedMessages.map((rm) => ({
        ackId: rm.ackId,
        messageId: rm.message.messageId,
        data: rm.message.data ? atob(rm.message.data) : null,
        dataRaw: rm.message.data,
        attributes: rm.message.attributes,
        publishTime: rm.message.publishTime,
      })),
    }
  },
})

const acknowledgeMessagesAction = createAction({
  name: 'acknowledge_messages',
  displayName: 'Acknowledge Messages',
  description: 'Acknowledge received messages so they are not redelivered',
  requireAuth: true,
  props: {
    project: Property.ShortText({ displayName: 'Project ID', required: true }),
    subscription: Property.ShortText({ displayName: 'Subscription Name', required: true }),
    ackIds: Property.LongText({ displayName: 'Ack IDs', description: 'Comma-separated list of ack IDs, or JSON array of ack ID strings', required: true }),
  },
  async run(context) {
    const token = getToken(context)
    const { project, subscription, ackIds } = context.propsValue as unknown as {
      project: string; subscription: string; ackIds: string
    }
    let ids: string[]
    try {
      ids = JSON.parse(ackIds) as string[]
    } catch {
      ids = ackIds.split(',').map((id) => id.trim()).filter(Boolean)
    }
    return pubsubRequest(
      token,
      `/projects/${project}/subscriptions/${subscription}:acknowledge`,
      'POST',
      { ackIds: ids },
    )
  },
})

const listTopicsAction = createAction({
  name: 'list_topics',
  displayName: 'List Topics',
  description: 'List all topics in a Google Cloud project',
  requireAuth: true,
  props: {
    project: Property.ShortText({ displayName: 'Project ID', required: true }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 50 }),
    pageToken: Property.ShortText({ displayName: 'Page Token', required: false }),
  },
  async run(context) {
    const token = getToken(context)
    const { project, pageSize, pageToken } = context.propsValue as unknown as {
      project: string; pageSize?: number; pageToken?: string
    }
    const params = new URLSearchParams()
    if (pageSize) params.set('pageSize', String(pageSize))
    if (pageToken) params.set('pageToken', pageToken)
    const query = params.toString()
    return pubsubRequest(token, `/projects/${project}/topics${query ? `?${query}` : ''}`)
  },
})

const createTopicAction = createAction({
  name: 'create_topic',
  displayName: 'Create Topic',
  description: 'Create a new Pub/Sub topic',
  requireAuth: true,
  props: {
    project: Property.ShortText({ displayName: 'Project ID', required: true }),
    topic: Property.ShortText({ displayName: 'Topic Name', required: true }),
    labels: Property.Object({ displayName: 'Labels', description: 'Key-value labels for the topic', required: false }),
  },
  async run(context) {
    const token = getToken(context)
    const { project, topic, labels } = context.propsValue as unknown as {
      project: string; topic: string; labels?: Record<string, string>
    }
    const body: Record<string, unknown> = {}
    if (labels && Object.keys(labels).length > 0) body.labels = labels
    return pubsubRequest(token, `/projects/${project}/topics/${topic}`, 'PUT', body)
  },
})

const deleteTopicAction = createAction({
  name: 'delete_topic',
  displayName: 'Delete Topic',
  description: 'Delete a Pub/Sub topic',
  requireAuth: true,
  props: {
    project: Property.ShortText({ displayName: 'Project ID', required: true }),
    topic: Property.ShortText({ displayName: 'Topic Name', required: true }),
  },
  async run(context) {
    const token = getToken(context)
    const { project, topic } = context.propsValue as unknown as { project: string; topic: string }
    await pubsubRequest(token, `/projects/${project}/topics/${topic}`, 'DELETE')
    return { success: true, deletedTopic: `projects/${project}/topics/${topic}` }
  },
})

const listSubscriptionsAction = createAction({
  name: 'list_subscriptions',
  displayName: 'List Subscriptions',
  description: 'List all subscriptions in a Google Cloud project',
  requireAuth: true,
  props: {
    project: Property.ShortText({ displayName: 'Project ID', required: true }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 50 }),
    pageToken: Property.ShortText({ displayName: 'Page Token', required: false }),
  },
  async run(context) {
    const token = getToken(context)
    const { project, pageSize, pageToken } = context.propsValue as unknown as {
      project: string; pageSize?: number; pageToken?: string
    }
    const params = new URLSearchParams()
    if (pageSize) params.set('pageSize', String(pageSize))
    if (pageToken) params.set('pageToken', pageToken)
    const query = params.toString()
    return pubsubRequest(token, `/projects/${project}/subscriptions${query ? `?${query}` : ''}`)
  },
})

const createSubscriptionAction = createAction({
  name: 'create_subscription',
  displayName: 'Create Subscription',
  description: 'Create a new Pub/Sub subscription',
  requireAuth: true,
  props: {
    project: Property.ShortText({ displayName: 'Project ID', required: true }),
    subscription: Property.ShortText({ displayName: 'Subscription Name', required: true }),
    topic: Property.ShortText({ displayName: 'Topic Name', description: 'Topic to subscribe to (without projects/*/topics/ prefix)', required: true }),
    ackDeadlineSeconds: Property.Number({ displayName: 'Ack Deadline (seconds)', description: 'Time to acknowledge before redelivery (10-600)', required: false, defaultValue: 10 }),
    messageRetentionDuration: Property.ShortText({ displayName: 'Message Retention Duration', description: 'How long to retain unacknowledged messages (e.g., 604800s for 7 days)', required: false }),
  },
  async run(context) {
    const token = getToken(context)
    const { project, subscription, topic, ackDeadlineSeconds, messageRetentionDuration } = context.propsValue as unknown as {
      project: string; subscription: string; topic: string; ackDeadlineSeconds?: number; messageRetentionDuration?: string
    }
    const body: Record<string, unknown> = {
      topic: `projects/${project}/topics/${topic}`,
    }
    if (ackDeadlineSeconds) body.ackDeadlineSeconds = ackDeadlineSeconds
    if (messageRetentionDuration) body.messageRetentionDuration = messageRetentionDuration
    return pubsubRequest(token, `/projects/${project}/subscriptions/${subscription}`, 'PUT', body)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Google Cloud Pub/Sub API',
  requireAuth: true,
  props: {
    url: Property.ShortText({ displayName: 'URL', description: 'Full API URL (e.g., https://pubsub.googleapis.com/v1/projects/my-project/topics)', required: true }),
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'GET',
      options: { options: [
        { label: 'GET', value: 'GET' },
        { label: 'POST', value: 'POST' },
        { label: 'PUT', value: 'PUT' },
        { label: 'PATCH', value: 'PATCH' },
        { label: 'DELETE', value: 'DELETE' },
      ] },
    }),
    headers: Property.Object({ displayName: 'Headers', required: false }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { url, method, headers, body } = context.propsValue as any
    const token = getToken(context)
    const response = await fetch(url, {
      method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...headers },
      ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
    })
    const data = await response.json()
    if (!response.ok) throw new Error(`API error (${response.status}): ${JSON.stringify(data)}`)
    return data
  },
})

export const gcloudPubsub = createPiece({
  displayName: 'Google Cloud Pub/Sub',
  description: 'Cloud messaging service — publish and subscribe to messages, manage topics and subscriptions',
  logoUrl: 'https://weavz.io/integrations/gcloud-pubsub.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.OAuth2({
    displayName: 'Google Cloud Account',
    required: true,
    authUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: 'https://oauth2.googleapis.com/token',
    scope: ['https://www.googleapis.com/auth/pubsub'],
    prompt: 'consent',
    extra: { access_type: 'offline' },
  }),
  actions: [
    publishMessageAction,
    pullMessagesAction,
    acknowledgeMessagesAction,
    listTopicsAction,
    createTopicAction,
    deleteTopicAction,
    listSubscriptionsAction,
    createSubscriptionAction,
    customApiCallAction,
  ],
  triggers: [],
})
