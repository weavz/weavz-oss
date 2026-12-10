import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type JsonObject = Record<string, unknown>

type SendbirdAuth = {
  applicationId: string
  apiToken: string
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function compact(input: JsonObject): JsonObject {
  return Object.fromEntries(Object.entries(input).filter(([, value]) => hasValue(value)))
}

function encodeSegment(value: unknown): string {
  return encodeURIComponent(String(value ?? ''))
}

function toStringArray(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((entry) => String(entry ?? '').trim()).filter(Boolean)
  if (typeof value === 'string') return value.split(',').map((entry) => entry.trim()).filter(Boolean)
  return []
}

function authProps(auth: unknown): SendbirdAuth {
  const value = auth as Partial<SendbirdAuth>
  const applicationId = String(value.applicationId ?? '').trim()
  const apiToken = String(value.apiToken ?? '').trim()
  if (!applicationId || !apiToken) throw new Error('Sendbird application ID and API token are required.')
  return { applicationId, apiToken }
}

function channelPath(type: unknown, channelUrl: unknown): string {
  const root = type === 'open' ? 'open_channels' : 'group_channels'
  return `/${root}/${encodeSegment(channelUrl)}`
}

async function sendbirdRequest(auth: unknown, path: string, options: { method?: string; query?: JsonObject; body?: JsonObject } = {}) {
  const credentials = authProps(auth)
  const url = new URL(`https://api-${credentials.applicationId}.sendbird.com/v3${path}`)
  for (const [key, value] of Object.entries(options.query ?? {})) {
    if (hasValue(value)) url.searchParams.set(key, String(value))
  }
  const bodyText = options.body !== undefined ? JSON.stringify(options.body) : undefined
  const response = await fetch(url.toString(), {
    method: options.method || 'GET',
    headers: {
      Accept: 'application/json',
      'Api-Token': credentials.apiToken,
      ...(bodyText ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(bodyText ? { body: bodyText } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : { success: true }
  if (!response.ok) throw new Error(`Sendbird API error (${response.status}): ${text || response.statusText}`)
  return data
}

const listUsersAction = createAction({
  name: 'list_users',
  displayName: 'List Users',
  description: 'List users in a Sendbird application.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    token: Property.ShortText({ displayName: 'Next Token', required: false }),
    activeMode: Property.ShortText({ displayName: 'Active Mode', description: 'Optional Sendbird active_mode filter.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return sendbirdRequest(context.auth, '/users', { query: compact({ limit: props.limit ?? 50, token: props.token, active_mode: props.activeMode }) })
  },
})

const upsertUserAction = createAction({
  name: 'upsert_user',
  displayName: 'Upsert User',
  description: 'Create or update a Sendbird user.',
  requireAuth: true,
  props: {
    userId: Property.ShortText({ displayName: 'User ID', required: true }),
    nickname: Property.ShortText({ displayName: 'Nickname', required: false }),
    profileUrl: Property.ShortText({ displayName: 'Profile URL', required: false }),
    issueAccessToken: Property.Checkbox({ displayName: 'Issue Access Token', required: false, defaultValue: false }),
    metadata: Property.Json({ displayName: 'Metadata', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return sendbirdRequest(context.auth, `/users/${encodeSegment(props.userId)}`, {
      method: 'PUT',
      body: compact({ nickname: props.nickname, profile_url: props.profileUrl, issue_access_token: props.issueAccessToken, metadata: props.metadata }),
    })
  },
})

const deleteUserAction = createAction({
  name: 'delete_user',
  displayName: 'Delete User',
  description: 'Delete a Sendbird user. Sendbird keeps the user messages unless GDPR deletion is requested separately.',
  requireAuth: true,
  props: {
    userId: Property.ShortText({ displayName: 'User ID', required: true }),
    confirm: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { userId: string; confirm?: boolean }
    if (props.confirm !== true) throw new Error('Confirm deletion before deleting a user.')
    return sendbirdRequest(context.auth, `/users/${encodeSegment(props.userId)}`, { method: 'DELETE' })
  },
})

const createGroupChannelAction = createAction({
  name: 'create_group_channel',
  displayName: 'Create Group Channel',
  description: 'Create a Sendbird group channel with members.',
  requireAuth: true,
  props: {
    userIds: Property.Array({ displayName: 'User IDs', required: true }),
    name: Property.ShortText({ displayName: 'Name', required: false }),
    channelUrl: Property.ShortText({ displayName: 'Channel URL', required: false }),
    isDistinct: Property.Checkbox({ displayName: 'Distinct Channel', required: false, defaultValue: false }),
    operatorIds: Property.Array({ displayName: 'Operator IDs', required: false }),
    customType: Property.ShortText({ displayName: 'Custom Type', required: false }),
    data: Property.LongText({ displayName: 'Data', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const userIds = toStringArray(props.userIds)
    if (userIds.length === 0) throw new Error('At least one user ID is required.')
    return sendbirdRequest(context.auth, '/group_channels', {
      method: 'POST',
      body: compact({
        user_ids: userIds,
        name: props.name,
        channel_url: props.channelUrl,
        is_distinct: props.isDistinct,
        operator_ids: toStringArray(props.operatorIds),
        custom_type: props.customType,
        data: props.data,
      }),
    })
  },
})

const listGroupChannelsAction = createAction({
  name: 'list_group_channels',
  displayName: 'List Group Channels',
  description: 'List Sendbird group channels.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    token: Property.ShortText({ displayName: 'Next Token', required: false }),
    membersIncludeIn: Property.ShortText({ displayName: 'Members Include In', description: 'Comma-separated user IDs.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return sendbirdRequest(context.auth, '/group_channels', { query: compact({ limit: props.limit ?? 50, token: props.token, members_include_in: props.membersIncludeIn }) })
  },
})

const sendMessageAction = createAction({
  name: 'send_message',
  displayName: 'Send Message',
  description: 'Send a user message to a Sendbird group or open channel.',
  requireAuth: true,
  props: {
    channelType: Property.StaticDropdown({
      displayName: 'Channel Type',
      required: true,
      defaultValue: 'group',
      options: { options: [{ label: 'Group Channel', value: 'group' }, { label: 'Open Channel', value: 'open' }] },
    }),
    channelUrl: Property.ShortText({ displayName: 'Channel URL', required: true }),
    userId: Property.ShortText({ displayName: 'Sender User ID', required: true }),
    message: Property.LongText({ displayName: 'Message', required: true }),
    customType: Property.ShortText({ displayName: 'Custom Type', required: false }),
    data: Property.LongText({ displayName: 'Data', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return sendbirdRequest(context.auth, `${channelPath(props.channelType, props.channelUrl)}/messages`, {
      method: 'POST',
      body: compact({ message_type: 'MESG', user_id: props.userId, message: props.message, custom_type: props.customType, data: props.data }),
    })
  },
})

const deleteMessageAction = createAction({
  name: 'delete_message',
  displayName: 'Delete Message',
  description: 'Delete a message from a Sendbird group or open channel.',
  requireAuth: true,
  props: {
    channelType: Property.StaticDropdown({
      displayName: 'Channel Type',
      required: true,
      defaultValue: 'group',
      options: { options: [{ label: 'Group Channel', value: 'group' }, { label: 'Open Channel', value: 'open' }] },
    }),
    channelUrl: Property.ShortText({ displayName: 'Channel URL', required: true }),
    messageId: Property.ShortText({ displayName: 'Message ID', required: true }),
    confirm: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject & { confirm?: boolean }
    if (props.confirm !== true) throw new Error('Confirm deletion before deleting a message.')
    return sendbirdRequest(context.auth, `${channelPath(props.channelType, props.channelUrl)}/messages/${encodeSegment(props.messageId)}`, { method: 'DELETE' })
  },
})

const banUserAction = createAction({
  name: 'ban_user',
  displayName: 'Ban User',
  description: 'Ban a user from a Sendbird group or open channel.',
  requireAuth: true,
  props: {
    channelType: Property.StaticDropdown({
      displayName: 'Channel Type',
      required: true,
      defaultValue: 'group',
      options: { options: [{ label: 'Group Channel', value: 'group' }, { label: 'Open Channel', value: 'open' }] },
    }),
    channelUrl: Property.ShortText({ displayName: 'Channel URL', required: true }),
    userId: Property.ShortText({ displayName: 'User ID', required: true }),
    seconds: Property.Number({ displayName: 'Ban Duration Seconds', description: 'Leave empty for provider default/permanent behavior.', required: false }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    confirm: Property.Checkbox({ displayName: 'Confirm Ban', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject & { confirm?: boolean }
    if (props.confirm !== true) throw new Error('Confirm ban before banning a user.')
    return sendbirdRequest(context.auth, `${channelPath(props.channelType, props.channelUrl)}/ban`, {
      method: 'POST',
      body: compact({ user_id: props.userId, seconds: props.seconds, description: props.description }),
    })
  },
})

const webhookEventReceivedTrigger = createTrigger({
  name: 'webhook_event_received',
  displayName: 'Webhook Event Received',
  description: 'Receive Sendbird Platform API webhook events. Configure this URL in Sendbird; this trigger does not verify webhook signatures.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {
    category: Property.ShortText({ displayName: 'Category Filter', description: 'For example group_channel:message_send.', required: false }),
  },
  sampleData: { category: 'group_channel:message_send', channel: { channel_url: 'room' }, sender: { user_id: 'user' } },
  async onEnable(context) { await context.store.put('sendbirdWebhookUrl', context.webhookUrl) },
  async onDisable(context) { await context.store.delete('sendbirdWebhookUrl') },
  async run(context) {
    const props = context.propsValue as { category?: string }
    const body = ((context.payload as { body?: unknown }).body ?? context.payload) as JsonObject
    if (props.category && body.category !== props.category) return []
    return [body]
  },
})

export const sendbird = createPiece({
  displayName: 'Sendbird',
  description: 'Sendbird Chat Platform API v3 for users, group channels, messages, moderation, and webhooks.',
  logoUrl: 'https://weavz.io/integrations/sendbird.svg',
  authors: [],
  categories: [PieceCategory.COMMUNICATION],
  auth: PieceAuth.CustomAuth({
    displayName: 'Sendbird Application Credentials',
    description: 'Application ID and API token from the Sendbird Dashboard.',
    required: true,
    props: {
      applicationId: Property.ShortText({ displayName: 'Application ID', required: true }),
      apiToken: PieceAuth.SecretText({ displayName: 'API Token', required: true }),
    },
  }),
  actions: [listUsersAction, upsertUserAction, deleteUserAction, createGroupChannelAction, listGroupChannelsAction, sendMessageAction, deleteMessageAction, banUserAction],
  triggers: [webhookEventReceivedTrigger],
})
