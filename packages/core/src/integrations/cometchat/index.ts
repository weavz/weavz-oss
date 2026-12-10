import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type JsonObject = Record<string, unknown>

type CometChatAuth = {
  appId: string
  region: string
  apiKey: string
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

function authProps(auth: unknown): CometChatAuth {
  const value = auth as Partial<CometChatAuth>
  const appId = String(value.appId ?? '').trim()
  const region = String(value.region ?? '').trim()
  const apiKey = String(value.apiKey ?? '').trim()
  if (!appId || !region || !apiKey) throw new Error('CometChat app ID, region, and API key are required.')
  return { appId, region, apiKey }
}

async function cometchatRequest(auth: unknown, path: string, options: { method?: string; query?: JsonObject; body?: JsonObject; onBehalfOf?: string } = {}) {
  const credentials = authProps(auth)
  const url = new URL(`https://${credentials.appId}.api-${credentials.region}.cometchat.io/v3${path}`)
  for (const [key, value] of Object.entries(options.query ?? {})) {
    if (hasValue(value)) url.searchParams.set(key, String(value))
  }
  const bodyText = options.body !== undefined ? JSON.stringify(options.body) : undefined
  const response = await fetch(url.toString(), {
    method: options.method || 'GET',
    headers: {
      Accept: 'application/json',
      apikey: credentials.apiKey,
      ...(options.onBehalfOf ? { onBehalfOf: options.onBehalfOf } : {}),
      ...(bodyText ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(bodyText ? { body: bodyText } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : { success: true }
  if (!response.ok) throw new Error(`CometChat API error (${response.status}): ${text || response.statusText}`)
  return data
}

const listUsersAction = createAction({
  name: 'list_users',
  displayName: 'List Users',
  description: 'List CometChat users with optional search filters.',
  requireAuth: true,
  props: {
    searchKey: Property.ShortText({ displayName: 'Search Key', required: false }),
    status: Property.StaticDropdown({
      displayName: 'Status',
      required: false,
      options: { options: [{ label: 'Available', value: 'available' }, { label: 'Offline', value: 'offline' }] },
    }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 50 }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return cometchatRequest(context.auth, '/users', { query: compact({ searchKey: props.searchKey, status: props.status, perPage: props.perPage ?? 50, page: props.page ?? 1 }) })
  },
})

const createUserAction = createAction({
  name: 'create_user',
  displayName: 'Create User',
  description: 'Create a CometChat user.',
  requireAuth: true,
  props: {
    uid: Property.ShortText({ displayName: 'UID', required: true }),
    name: Property.ShortText({ displayName: 'Name', required: true }),
    avatar: Property.ShortText({ displayName: 'Avatar URL', required: false }),
    role: Property.ShortText({ displayName: 'Role', required: false }),
    metadata: Property.Json({ displayName: 'Metadata', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return cometchatRequest(context.auth, '/users', {
      method: 'POST',
      body: compact({ uid: props.uid, name: props.name, avatar: props.avatar, role: props.role, metadata: props.metadata }),
    })
  },
})

const updateUserAction = createAction({
  name: 'update_user',
  displayName: 'Update User',
  description: 'Update a CometChat user profile.',
  requireAuth: true,
  props: {
    uid: Property.ShortText({ displayName: 'UID', required: true }),
    name: Property.ShortText({ displayName: 'Name', required: false }),
    avatar: Property.ShortText({ displayName: 'Avatar URL', required: false }),
    role: Property.ShortText({ displayName: 'Role', required: false }),
    metadata: Property.Json({ displayName: 'Metadata', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return cometchatRequest(context.auth, `/users/${encodeSegment(props.uid)}`, {
      method: 'PUT',
      body: compact({ name: props.name, avatar: props.avatar, role: props.role, metadata: props.metadata }),
    })
  },
})

const deleteUserAction = createAction({
  name: 'delete_user',
  displayName: 'Delete User',
  description: 'Deactivate or permanently delete a CometChat user.',
  requireAuth: true,
  props: {
    uid: Property.ShortText({ displayName: 'UID', required: true }),
    permanent: Property.Checkbox({ displayName: 'Permanent Delete', required: false, defaultValue: false }),
    confirm: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject & { confirm?: boolean }
    if (props.confirm !== true) throw new Error('Confirm deletion before deleting a user.')
    return cometchatRequest(context.auth, `/users/${encodeSegment(props.uid)}`, { method: 'DELETE', body: { permanent: props.permanent === true } })
  },
})

const createGroupAction = createAction({
  name: 'create_group',
  displayName: 'Create Group',
  description: 'Create a CometChat public, private, or password-protected group.',
  requireAuth: true,
  props: {
    guid: Property.ShortText({ displayName: 'GUID', required: true }),
    name: Property.ShortText({ displayName: 'Name', required: true }),
    type: Property.StaticDropdown({
      displayName: 'Group Type',
      required: true,
      defaultValue: 'public',
      options: { options: [{ label: 'Public', value: 'public' }, { label: 'Private', value: 'private' }, { label: 'Password', value: 'password' }] },
    }),
    password: Property.ShortText({ displayName: 'Password', required: false }),
    icon: Property.ShortText({ displayName: 'Icon URL', required: false }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    tags: Property.Array({ displayName: 'Tags', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return cometchatRequest(context.auth, '/groups', {
      method: 'POST',
      body: compact({ guid: props.guid, name: props.name, type: props.type, password: props.password, icon: props.icon, description: props.description, tags: toStringArray(props.tags) }),
    })
  },
})

const listGroupsAction = createAction({
  name: 'list_groups',
  displayName: 'List Groups',
  description: 'List CometChat groups.',
  requireAuth: true,
  props: {
    searchKey: Property.ShortText({ displayName: 'Search Key', required: false }),
    type: Property.StaticDropdown({
      displayName: 'Group Type',
      required: false,
      options: { options: [{ label: 'Public', value: 'public' }, { label: 'Private', value: 'private' }, { label: 'Password', value: 'password' }] },
    }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 50 }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return cometchatRequest(context.auth, '/groups', { query: compact({ searchKey: props.searchKey, type: props.type, perPage: props.perPage ?? 50, page: props.page ?? 1 }) })
  },
})

const sendMessageAction = createAction({
  name: 'send_message',
  displayName: 'Send Message',
  description: 'Send a CometChat text message to a user or group on behalf of a sender.',
  requireAuth: true,
  props: {
    onBehalfOf: Property.ShortText({ displayName: 'Sender UID', required: true }),
    receiver: Property.ShortText({ displayName: 'Receiver UID Or GUID', required: true }),
    receiverType: Property.StaticDropdown({
      displayName: 'Receiver Type',
      required: true,
      defaultValue: 'group',
      options: { options: [{ label: 'User', value: 'user' }, { label: 'Group', value: 'group' }] },
    }),
    text: Property.LongText({ displayName: 'Text', required: true }),
    metadata: Property.Json({ displayName: 'Metadata', required: false }),
    tags: Property.Array({ displayName: 'Tags', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return cometchatRequest(context.auth, '/messages', {
      method: 'POST',
      onBehalfOf: String(props.onBehalfOf ?? ''),
      body: compact({
        receiver: props.receiver,
        receiverType: props.receiverType,
        category: 'message',
        type: 'text',
        data: compact({ text: props.text, metadata: props.metadata }),
        tags: toStringArray(props.tags),
      }),
    })
  },
})

const deleteMessageAction = createAction({
  name: 'delete_message',
  displayName: 'Delete Message',
  description: 'Soft-delete or permanently delete a CometChat message.',
  requireAuth: true,
  props: {
    messageId: Property.ShortText({ displayName: 'Message ID', required: true }),
    permanent: Property.Checkbox({ displayName: 'Permanent Delete', required: false, defaultValue: false }),
    confirm: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject & { confirm?: boolean }
    if (props.confirm !== true) throw new Error('Confirm deletion before deleting a message.')
    return cometchatRequest(context.auth, `/messages/${encodeSegment(props.messageId)}`, { method: 'DELETE', body: { permanent: props.permanent === true } })
  },
})

const banGroupUserAction = createAction({
  name: 'ban_group_user',
  displayName: 'Ban Group User',
  description: 'Ban a CometChat user from a group.',
  requireAuth: true,
  props: {
    guid: Property.ShortText({ displayName: 'Group GUID', required: true }),
    uid: Property.ShortText({ displayName: 'User UID', required: true }),
    confirm: Property.Checkbox({ displayName: 'Confirm Ban', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { guid: string; uid: string; confirm?: boolean }
    if (props.confirm !== true) throw new Error('Confirm ban before banning a user.')
    return cometchatRequest(context.auth, `/groups/${encodeSegment(props.guid)}/bannedusers/${encodeSegment(props.uid)}`, { method: 'POST', body: {} })
  },
})

const listFlaggedMessagesAction = createAction({
  name: 'list_flagged_messages',
  displayName: 'List Flagged Messages',
  description: 'List messages flagged for CometChat moderation review.',
  requireAuth: true,
  props: {
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 50 }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return cometchatRequest(context.auth, '/moderation/flagged-messages', { query: compact({ perPage: props.perPage ?? 50, page: props.page ?? 1 }) })
  },
})

const webhookEventReceivedTrigger = createTrigger({
  name: 'webhook_event_received',
  displayName: 'Webhook Event Received',
  description: 'Receive CometChat webhook payloads. Configure this URL in CometChat; this trigger does not verify webhook signatures.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {
    trigger: Property.ShortText({ displayName: 'Trigger Filter', description: 'Optional CometChat trigger/event name.', required: false }),
  },
  sampleData: { trigger: 'message_sent', data: { receiver: 'group-guid', text: 'hello' } },
  async onEnable(context) { await context.store.put('cometchatWebhookUrl', context.webhookUrl) },
  async onDisable(context) { await context.store.delete('cometchatWebhookUrl') },
  async run(context) {
    const props = context.propsValue as { trigger?: string }
    const body = ((context.payload as { body?: unknown }).body ?? context.payload) as JsonObject
    const trigger = String(body.trigger ?? body.event ?? body.type ?? '')
    if (props.trigger && trigger !== props.trigger) return []
    return [body]
  },
})

export const cometchat = createPiece({
  displayName: 'CometChat',
  description: 'CometChat REST APIs for users, groups, messages, moderation, and webhooks.',
  logoUrl: 'https://weavz.io/integrations/cometchat.svg',
  authors: [],
  categories: [PieceCategory.COMMUNICATION],
  auth: PieceAuth.CustomAuth({
    displayName: 'CometChat REST API Key',
    description: 'App ID, region, and Rest API key from the CometChat Dashboard.',
    required: true,
    props: {
      appId: Property.ShortText({ displayName: 'App ID', required: true }),
      region: Property.ShortText({ displayName: 'Region', description: 'For example us, eu, or in.', required: true }),
      apiKey: PieceAuth.SecretText({ displayName: 'Rest API Key', required: true }),
    },
  }),
  actions: [listUsersAction, createUserAction, updateUserAction, deleteUserAction, createGroupAction, listGroupsAction, sendMessageAction, deleteMessageAction, banGroupUserAction, listFlaggedMessagesAction],
  triggers: [webhookEventReceivedTrigger],
})
