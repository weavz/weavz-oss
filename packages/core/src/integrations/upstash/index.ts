import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type UpstashAuth = {
  apiKey: string
  url: string
}

async function upstashCommand(url: string, token: string, command: unknown[]) {
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(command),
  })
  const data = await response.json()
  if (!response.ok) throw new Error(`Upstash error: ${JSON.stringify(data)}`)
  return data
}

// --- Actions ---

const setKeyAction = createAction({
  name: 'set_key',
  displayName: 'Set Key',
  description: 'Set a key-value pair in Redis',
  requireAuth: true,
  props: {
    key: Property.ShortText({ displayName: 'Key', required: true }),
    value: Property.LongText({ displayName: 'Value', required: true }),
    ttl: Property.Number({ displayName: 'TTL (seconds)', description: 'Time to live in seconds', required: false }),
  },
  async run(context) {
    const { key, value, ttl } = context.propsValue as unknown as { key: string; value: string; ttl?: number }
    const auth = context.auth as unknown as UpstashAuth
    const command: unknown[] = ['SET', key, value]
    if (ttl) {
      command.push('EX', ttl)
    }
    return upstashCommand(auth.url, auth.apiKey, command)
  },
})

const getKeyAction = createAction({
  name: 'get_key',
  displayName: 'Get Key',
  description: 'Get the value of a key from Redis',
  requireAuth: true,
  props: {
    key: Property.ShortText({ displayName: 'Key', required: true }),
  },
  async run(context) {
    const { key } = context.propsValue as unknown as { key: string }
    const auth = context.auth as unknown as UpstashAuth
    return upstashCommand(auth.url, auth.apiKey, ['GET', key])
  },
})

const deleteKeyAction = createAction({
  name: 'delete_key',
  displayName: 'Delete Key',
  description: 'Delete a key from Redis',
  requireAuth: true,
  props: {
    key: Property.ShortText({ displayName: 'Key', required: true }),
  },
  async run(context) {
    const { key } = context.propsValue as unknown as { key: string }
    const auth = context.auth as unknown as UpstashAuth
    return upstashCommand(auth.url, auth.apiKey, ['DEL', key])
  },
})

const listKeysAction = createAction({
  name: 'list_keys',
  displayName: 'List Keys',
  description: 'List keys matching a pattern',
  requireAuth: true,
  props: {
    pattern: Property.ShortText({ displayName: 'Pattern', description: 'Key pattern (e.g. user:*)', required: false, defaultValue: '*' }),
  },
  async run(context) {
    const { pattern } = context.propsValue as unknown as { pattern?: string }
    const auth = context.auth as unknown as UpstashAuth
    return upstashCommand(auth.url, auth.apiKey, ['KEYS', pattern ?? '*'])
  },
})

const publishMessageAction = createAction({
  name: 'publish_message',
  displayName: 'Publish Message',
  description: 'Publish a message to a Redis channel',
  requireAuth: true,
  props: {
    channel: Property.ShortText({ displayName: 'Channel', required: true }),
    message: Property.LongText({ displayName: 'Message', required: true }),
  },
  async run(context) {
    const { channel, message } = context.propsValue as unknown as { channel: string; message: string }
    const auth = context.auth as unknown as UpstashAuth
    return upstashCommand(auth.url, auth.apiKey, ['PUBLISH', channel, message])
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Execute a custom Redis command via Upstash REST API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method', required: true,
      options: { options: [{ label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' }, { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' }, { label: 'DELETE', value: 'DELETE' }] },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'Path appended to REST URL (leave empty for root)', required: false }),
    body: Property.Json({ displayName: 'Body', description: 'Redis command array (e.g. ["GET", "mykey"])', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path?: string; body?: unknown }
    const auth = context.auth as unknown as UpstashAuth
    const url = path ? `${auth.url}${path}` : auth.url
    const response = await fetch(url, {
      method,
      headers: {
        'Authorization': `Bearer ${auth.apiKey}`,
        'Content-Type': 'application/json',
      },
      ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
    })
    const data = await response.json()
    if (!response.ok) throw new Error(`Upstash error: ${JSON.stringify(data)}`)
    return data
  },
})

// --- Triggers ---

const messageReceivedTrigger = createTrigger({
  name: 'message_received',
  displayName: 'Message Received',
  description: 'Triggers when new messages are found in a monitored key pattern (polling-based)',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    key: Property.ShortText({ displayName: 'Key', description: 'Redis key to monitor for changes', required: true }),
  },
  sampleData: {
    key: 'queue:new',
    value: 'message content',
  },
  async onEnable(context) {
    const auth = context.auth as unknown as UpstashAuth
    const { key } = context.propsValue as unknown as { key: string }
    const current = await upstashCommand(auth.url, auth.apiKey, ['GET', key])
    await context.store.put('lastValue', JSON.stringify(current))
  },
  async onDisable() {},
  async run(context) {
    const auth = context.auth as unknown as UpstashAuth
    const { key } = context.propsValue as unknown as { key: string }
    const current = await upstashCommand(auth.url, auth.apiKey, ['GET', key])
    const lastValue = (await context.store.get('lastValue')) as string | null
    const currentStr = JSON.stringify(current)
    if (lastValue !== currentStr && current != null) {
      await context.store.put('lastValue', currentStr)
      return [{ key, value: (current as { result?: unknown }).result ?? current }]
    }
    return []
  },
})

export const upstash = createPiece({
  displayName: 'Upstash',
  description: 'Serverless Redis and Kafka for modern applications',
  logoUrl: 'https://weavz.io/integrations/upstash.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.CustomAuth({
    displayName: 'Upstash Authentication',
    description: 'Your Upstash Redis REST credentials',
    required: true,
    props: {
      apiKey: Property.ShortText({ displayName: 'REST Token', required: true }),
      url: Property.ShortText({ displayName: 'REST URL', description: 'Redis REST URL from Upstash console', required: true }),
    },
  }),
  actions: [setKeyAction, getKeyAction, deleteKeyAction, listKeysAction, publishMessageAction, customApiCallAction],
  triggers: [messageReceivedTrigger],
})
