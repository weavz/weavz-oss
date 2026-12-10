import { createPiece, PieceAuth, createAction, createTrigger, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const BASE_URL = 'https://graph.microsoft.com/v1.0'

async function graphRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>): Promise<any> {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  if (method === 'DELETE' && response.status === 204) return { success: true }
  const data = await response.json()
  if (!response.ok) throw new Error(`Microsoft Graph API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

// --- Actions ---

const listTeamsAction = createAction({
  name: 'list_teams',
  displayName: 'List Teams',
  description: 'List all teams the user has joined',
  requireAuth: true,
  props: {},
  async run(context) {
    return graphRequest((context.auth as any).access_token, '/me/joinedTeams')
  },
})

const listChannelsAction = createAction({
  name: 'list_channels',
  displayName: 'List Channels',
  description: 'List channels in a team',
  requireAuth: true,
  props: {
    teamId: Property.ShortText({ displayName: 'Team ID', required: true }),
  },
  async run(context) {
    const { teamId } = context.propsValue as any
    return graphRequest((context.auth as any).access_token, `/teams/${teamId}/channels`)
  },
})

const sendChannelMessageAction = createAction({
  name: 'send_channel_message',
  displayName: 'Send Channel Message',
  description: 'Send a message to a Teams channel',
  requireAuth: true,
  props: {
    teamId: Property.ShortText({ displayName: 'Team ID', required: true }),
    channelId: Property.ShortText({ displayName: 'Channel ID', required: true }),
    message: Property.LongText({ displayName: 'Message', required: true }),
    contentType: Property.StaticDropdown({
      displayName: 'Content Type', required: false, defaultValue: 'text',
      options: { options: [
        { label: 'Plain Text', value: 'text' },
        { label: 'HTML', value: 'html' },
      ]},
    }),
  },
  async run(context) {
    const { teamId, channelId, message, contentType } = context.propsValue as any
    return graphRequest((context.auth as any).access_token, `/teams/${teamId}/channels/${channelId}/messages`, 'POST', {
      body: { contentType: contentType || 'text', content: message },
    })
  },
})

const createChannelAction = createAction({
  name: 'create_channel',
  displayName: 'Create Channel',
  description: 'Create a new channel in a team',
  requireAuth: true,
  props: {
    teamId: Property.ShortText({ displayName: 'Team ID', required: true }),
    displayName: Property.ShortText({ displayName: 'Channel Name', required: true }),
    description: Property.ShortText({ displayName: 'Description', required: false }),
    membershipType: Property.StaticDropdown({
      displayName: 'Membership Type', required: false, defaultValue: 'standard',
      options: { options: [
        { label: 'Standard', value: 'standard' },
        { label: 'Private', value: 'private' },
        { label: 'Shared', value: 'shared' },
      ]},
    }),
  },
  async run(context) {
    const { teamId, displayName, description, membershipType } = context.propsValue as any
    const body: Record<string, unknown> = { displayName, membershipType: membershipType || 'standard' }
    if (description) body.description = description
    return graphRequest((context.auth as any).access_token, `/teams/${teamId}/channels`, 'POST', body)
  },
})

const listMembersAction = createAction({
  name: 'list_members',
  displayName: 'List Members',
  description: 'List members of a team',
  requireAuth: true,
  props: {
    teamId: Property.ShortText({ displayName: 'Team ID', required: true }),
  },
  async run(context) {
    const { teamId } = context.propsValue as any
    return graphRequest((context.auth as any).access_token, `/teams/${teamId}/members`)
  },
})

const sendChatMessageAction = createAction({
  name: 'send_chat_message',
  displayName: 'Send Chat Message',
  description: 'Send a message to a 1:1 or group chat',
  requireAuth: true,
  props: {
    chatId: Property.ShortText({ displayName: 'Chat ID', required: true }),
    message: Property.LongText({ displayName: 'Message', required: true }),
    contentType: Property.StaticDropdown({
      displayName: 'Content Type', required: false, defaultValue: 'text',
      options: { options: [
        { label: 'Plain Text', value: 'text' },
        { label: 'HTML', value: 'html' },
      ]},
    }),
  },
  async run(context) {
    const { chatId, message, contentType } = context.propsValue as any
    return graphRequest((context.auth as any).access_token, `/chats/${chatId}/messages`, 'POST', {
      body: { contentType: contentType || 'text', content: message },
    })
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Microsoft Graph API',
  requireAuth: true,
  props: {
    url: Property.ShortText({ displayName: 'URL', required: true }),
    method: Property.StaticDropdown({
      displayName: 'Method', required: true, defaultValue: 'GET',
      options: { options: [
        { label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' },
        { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' },
        { label: 'DELETE', value: 'DELETE' },
      ]},
    }),
    headers: Property.Object({ displayName: 'Headers', required: false }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { url, method, headers, body } = context.propsValue as any
    const token = (context.auth as any).access_token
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

// --- Triggers ---

const newMessageTrigger = createTrigger({
  name: 'new_message',
  displayName: 'New Channel Message',
  description: 'Triggers when a new message is posted in a Teams channel',
  props: {
    teamId: Property.ShortText({ displayName: 'Team ID', required: true }),
    channelId: Property.ShortText({ displayName: 'Channel ID', required: true }),
  },
  type: TriggerStrategy.POLLING,
  sampleData: { id: '1234', body: { content: 'Hello team!' }, from: { user: { displayName: 'John Doe' } }, createdDateTime: '2024-01-01T00:00:00Z' },
  async onEnable(context) {
    await context.store.put('lastPoll', JSON.stringify({ lastCheck: new Date().toISOString() }))
  },
  async onDisable() {},
  async run(context) {
    const token = (context.auth as any).access_token
    const { teamId, channelId } = context.propsValue as any
    const stored = await context.store.get('lastPoll')
    const { lastCheck } = stored ? JSON.parse(stored as string) : { lastCheck: new Date(0).toISOString() }
    const result = await graphRequest(token, `/teams/${teamId}/channels/${channelId}/messages?$orderby=createdDateTime desc&$top=50`)
    const messages = (result.value || []).filter((m: any) => new Date(m.createdDateTime) > new Date(lastCheck))
    await context.store.put('lastPoll', JSON.stringify({ lastCheck: new Date().toISOString() }))
    return messages.map((m: Record<string, unknown>) => ({ ...m, _triggerEvent: 'new_message' }))
  },
})

const newChannelTrigger = createTrigger({
  name: 'new_channel',
  displayName: 'New Channel',
  description: 'Triggers when a new channel is created in a team',
  props: {
    teamId: Property.ShortText({ displayName: 'Team ID', required: true }),
  },
  type: TriggerStrategy.POLLING,
  sampleData: { id: 'channel-id', displayName: 'New Channel', createdDateTime: '2024-01-01T00:00:00Z' },
  async onEnable(context) {
    const token = (context.auth as any).access_token
    const { teamId } = context.propsValue as any
    const result = await graphRequest(token, `/teams/${teamId}/channels`)
    const ids = (result.value || []).map((c: any) => c.id)
    await context.store.put('lastPoll', JSON.stringify({ knownIds: ids }))
  },
  async onDisable() {},
  async run(context) {
    const token = (context.auth as any).access_token
    const { teamId } = context.propsValue as any
    const stored = await context.store.get('lastPoll')
    const { knownIds } = stored ? JSON.parse(stored as string) : { knownIds: [] }
    const result = await graphRequest(token, `/teams/${teamId}/channels`)
    const channels = result.value || []
    const currentIds = channels.map((c: any) => c.id)
    const newChannels = channels.filter((c: any) => !knownIds.includes(c.id))
    await context.store.put('lastPoll', JSON.stringify({ knownIds: currentIds }))
    return newChannels.map((c: Record<string, unknown>) => ({ ...c, _triggerEvent: 'new_channel' }))
  },
})

// --- Piece ---

export const microsoftTeams = createPiece({
  displayName: 'Microsoft Teams',
  description: 'Team collaboration and communication platform',
  logoUrl: 'https://weavz.io/integrations/microsoft-teams.svg',
  authors: [],
  categories: [PieceCategory.COMMUNICATION],
  auth: PieceAuth.OAuth2({
    displayName: 'Microsoft Teams OAuth2',
    required: true,
    authUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize',
    tokenUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/token',
    scope: ['Team.ReadBasic.All', 'Channel.ReadBasic.All', 'Channel.Create', 'ChannelMessage.Send', 'ChannelMessage.Read.All', 'Chat.ReadWrite', 'TeamMember.Read.All', 'User.Read'],
  }),
  actions: [
    listTeamsAction, listChannelsAction, sendChannelMessageAction,
    createChannelAction, listMembersAction, sendChatMessageAction,
    customApiCallAction,
  ],
  triggers: [newMessageTrigger, newChannelTrigger],
})
