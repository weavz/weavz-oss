import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

async function rocketChatRequest(auth: { baseUrl: string; userId: string; authToken: string }, path: string, method = 'GET', body?: Record<string, unknown>) {
  const baseUrl = auth.baseUrl.replace(/\/$/, '')
  const response = await fetch(`${baseUrl}/api/v1${path}`, {
    method,
    headers: {
      'X-Auth-Token': auth.authToken,
      'X-User-Id': auth.userId,
      'Content-Type': 'application/json',
    },
    ...(body && { body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Rocket.Chat API error (${response.status}): ${error}`)
  }
  return response.json()
}

const sendMessageAction = createAction({
  name: 'send_message',
  displayName: 'Send Message',
  description: 'Send a message to a Rocket.Chat channel or direct message',
  requireAuth: true,
  props: {
    roomId: Property.ShortText({ displayName: 'Room ID', description: 'The channel or DM room ID', required: true }),
    text: Property.LongText({ displayName: 'Message Text', required: true }),
    alias: Property.ShortText({ displayName: 'Alias', description: 'Optional display name alias', required: false }),
    emoji: Property.ShortText({ displayName: 'Emoji', description: 'Optional emoji avatar (e.g., :robot:)', required: false }),
  },
  async run(context) {
    const { roomId, text, alias, emoji } = context.propsValue as unknown as {
      roomId: string; text: string; alias?: string; emoji?: string
    }
    const auth = context.auth as unknown as { baseUrl: string; userId: string; authToken: string }
    return rocketChatRequest(auth, '/chat.sendMessage', 'POST', {
      message: {
        rid: roomId,
        msg: text,
        ...(alias && { alias }),
        ...(emoji && { emoji }),
      },
    })
  },
})

const listChannelsAction = createAction({
  name: 'list_channels',
  displayName: 'List Channels',
  description: 'List all public channels in Rocket.Chat',
  requireAuth: true,
  props: {
    count: Property.Number({ displayName: 'Count', required: false, defaultValue: 50 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const { count, offset } = context.propsValue as unknown as { count?: number; offset?: number }
    const auth = context.auth as unknown as { baseUrl: string; userId: string; authToken: string }
    const params = new URLSearchParams({
      count: String(count ?? 50),
      offset: String(offset ?? 0),
    })
    return rocketChatRequest(auth, `/channels.list?${params}`)
  },
})

const getChannelAction = createAction({
  name: 'get_channel',
  displayName: 'Get Channel',
  description: 'Get information about a specific Rocket.Chat channel',
  requireAuth: true,
  props: {
    roomId: Property.ShortText({ displayName: 'Room ID', description: 'The channel ID', required: false }),
    roomName: Property.ShortText({ displayName: 'Room Name', description: 'The channel name (alternative to ID)', required: false }),
  },
  async run(context) {
    const { roomId, roomName } = context.propsValue as unknown as { roomId?: string; roomName?: string }
    const auth = context.auth as unknown as { baseUrl: string; userId: string; authToken: string }
    const params = new URLSearchParams()
    if (roomId) params.set('roomId', roomId)
    else if (roomName) params.set('roomName', roomName)
    return rocketChatRequest(auth, `/channels.info?${params}`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Rocket.Chat REST API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      options: {
        options: [
          { label: 'GET', value: 'GET' },
          { label: 'POST', value: 'POST' },
          { label: 'PUT', value: 'PUT' },
          { label: 'PATCH', value: 'PATCH' },
          { label: 'DELETE', value: 'DELETE' },
        ],
      },
    }),
    path: Property.ShortText({ displayName: 'Path', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    const auth = context.auth as unknown as { baseUrl: string; userId: string; authToken: string }
    return rocketChatRequest(auth, path, method, body ?? undefined)
  },
})

const newMessageTrigger = createTrigger({
  name: 'new_message',
  displayName: 'New Message',
  description: 'Triggers when a new message is posted in a Rocket.Chat channel (via incoming webhook)',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: {
    _id: 'msg_123',
    rid: 'room_123',
    msg: 'Hello from Rocket.Chat!',
    ts: { $date: 1700000000000 },
    u: { _id: 'user_123', username: 'john', name: 'John Doe' },
    channel_name: 'general',
  },
  async onEnable(context) {
    // Rocket.Chat outgoing webhooks are configured in Admin > Integrations
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    return [context.payload.body]
  },
})

export const rocketChat = createPiece({
  displayName: 'Rocket.Chat',
  description: 'Open-source team communication platform with channels, direct messages, and video calls',
  logoUrl: 'https://weavz.io/integrations/rocket-chat.svg',
  authors: [],
  categories: [PieceCategory.COMMUNICATION],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'Your Rocket.Chat credentials (X-Auth-Token and X-User-Id headers)',
    required: true,
    props: {
      baseUrl: Property.ShortText({ displayName: 'Base URL', description: 'Your Rocket.Chat instance URL (e.g., https://chat.example.com)', required: true }),
      userId: Property.ShortText({ displayName: 'User ID', description: 'Your Rocket.Chat User ID', required: true }),
      authToken: PieceAuth.SecretText({ displayName: 'Auth Token', description: 'Your Rocket.Chat personal access token', required: true }),
    },
  }),
  actions: [sendMessageAction, listChannelsAction, getChannelAction, customApiCallAction],
  triggers: [newMessageTrigger],
})
