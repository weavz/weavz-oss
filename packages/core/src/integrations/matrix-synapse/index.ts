import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { normalizePublicHttpsServiceUrl } from '../url-safety'

type JsonObject = Record<string, unknown>

type MatrixSynapseAuth = {
  homeserverUrl: string
  accessToken: string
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

function authProps(auth: unknown): MatrixSynapseAuth {
  const value = auth as Partial<MatrixSynapseAuth>
  const accessToken = String(value.accessToken ?? '').trim()
  const rawUrl = String(value.homeserverUrl ?? '').trim()
  if (!rawUrl || !accessToken) throw new Error('Matrix homeserver URL and admin access token are required.')
  return { homeserverUrl: normalizePublicHttpsServiceUrl(rawUrl, 'Matrix homeserver URL'), accessToken }
}

async function matrixRequest(auth: unknown, path: string, options: { method?: string; query?: JsonObject; body?: JsonObject } = {}) {
  const credentials = authProps(auth)
  const url = new URL(`${credentials.homeserverUrl}${path}`)
  for (const [key, value] of Object.entries(options.query ?? {})) {
    if (hasValue(value)) url.searchParams.set(key, String(value))
  }
  const bodyText = options.body !== undefined ? JSON.stringify(options.body) : undefined
  const response = await fetch(url.toString(), {
    method: options.method || 'GET',
    headers: {
      Authorization: `Bearer ${credentials.accessToken}`,
      Accept: 'application/json',
      ...(bodyText ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(bodyText ? { body: bodyText } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : { success: true }
  if (!response.ok) throw new Error(`Matrix/Synapse API error (${response.status}): ${text || response.statusText}`)
  return data
}

const listUsersAction = createAction({
  name: 'list_users',
  displayName: 'List Users',
  description: 'List users through the Synapse admin API.',
  requireAuth: true,
  props: {
    from: Property.Number({ displayName: 'From Offset', required: false, defaultValue: 0 }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    name: Property.ShortText({ displayName: 'Name Filter', required: false }),
    guests: Property.Checkbox({ displayName: 'Include Guests', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return matrixRequest(context.auth, '/_synapse/admin/v2/users', {
      query: compact({ from: props.from ?? 0, limit: props.limit ?? 50, name: props.name, guests: props.guests ? 'true' : undefined }),
    })
  },
})

const getUserAction = createAction({
  name: 'get_user',
  displayName: 'Get User',
  description: 'Get one Matrix user through the Synapse admin API.',
  requireAuth: true,
  props: {
    userId: Property.ShortText({ displayName: 'Matrix User ID', description: 'For example @alice:example.com.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return matrixRequest(context.auth, `/_synapse/admin/v2/users/${encodeSegment(props.userId)}`)
  },
})

const upsertUserAction = createAction({
  name: 'upsert_user',
  displayName: 'Create Or Modify User',
  description: 'Create or modify a Matrix account through the Synapse admin API.',
  requireAuth: true,
  props: {
    userId: Property.ShortText({ displayName: 'Matrix User ID', required: true }),
    password: Property.ShortText({ displayName: 'Password', required: false }),
    displayname: Property.ShortText({ displayName: 'Display Name', required: false }),
    avatarUrl: Property.ShortText({ displayName: 'Avatar MXC URL', required: false }),
    admin: Property.Checkbox({ displayName: 'Server Admin', required: false, defaultValue: false }),
    deactivated: Property.Checkbox({ displayName: 'Deactivated', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return matrixRequest(context.auth, `/_synapse/admin/v2/users/${encodeSegment(props.userId)}`, {
      method: 'PUT',
      body: compact({ password: props.password, displayname: props.displayname, avatar_url: props.avatarUrl, admin: props.admin, deactivated: props.deactivated }),
    })
  },
})

const deactivateUserAction = createAction({
  name: 'deactivate_user',
  displayName: 'Deactivate User',
  description: 'Deactivate a Matrix user account through the Synapse admin API.',
  requireAuth: true,
  props: {
    userId: Property.ShortText({ displayName: 'Matrix User ID', required: true }),
    erase: Property.Checkbox({ displayName: 'Erase User Data', required: false, defaultValue: false }),
    confirm: Property.Checkbox({ displayName: 'Confirm Deactivation', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject & { confirm?: boolean }
    if (props.confirm !== true) throw new Error('Confirm deactivation before deactivating a user.')
    return matrixRequest(context.auth, `/_synapse/admin/v1/deactivate/${encodeSegment(props.userId)}`, { method: 'POST', body: { erase: props.erase === true } })
  },
})

const listRoomsAction = createAction({
  name: 'list_rooms',
  displayName: 'List Rooms',
  description: 'List rooms visible to the Synapse admin API.',
  requireAuth: true,
  props: {
    from: Property.Number({ displayName: 'From Offset', required: false, defaultValue: 0 }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    searchTerm: Property.ShortText({ displayName: 'Search Term', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return matrixRequest(context.auth, '/_synapse/admin/v1/rooms', { query: compact({ from: props.from ?? 0, limit: props.limit ?? 50, search_term: props.searchTerm }) })
  },
})

const createRoomAction = createAction({
  name: 'create_room',
  displayName: 'Create Room',
  description: 'Create a Matrix room with the Client-Server API.',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Name', required: false }),
    roomAliasName: Property.ShortText({ displayName: 'Room Alias Localpart', required: false }),
    topic: Property.LongText({ displayName: 'Topic', required: false }),
    visibility: Property.StaticDropdown({
      displayName: 'Visibility',
      required: false,
      options: { options: [{ label: 'Private', value: 'private' }, { label: 'Public', value: 'public' }] },
    }),
    preset: Property.StaticDropdown({
      displayName: 'Preset',
      required: false,
      options: {
        options: [
          { label: 'Private Chat', value: 'private_chat' },
          { label: 'Public Chat', value: 'public_chat' },
          { label: 'Trusted Private Chat', value: 'trusted_private_chat' },
        ],
      },
    }),
    invite: Property.Array({ displayName: 'Invite User IDs', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return matrixRequest(context.auth, '/_matrix/client/v3/createRoom', {
      method: 'POST',
      body: compact({ name: props.name, room_alias_name: props.roomAliasName, topic: props.topic, visibility: props.visibility, preset: props.preset, invite: toStringArray(props.invite) }),
    })
  },
})

const sendRoomMessageAction = createAction({
  name: 'send_room_message',
  displayName: 'Send Room Message',
  description: 'Send a text message to a Matrix room with the Client-Server API.',
  requireAuth: true,
  props: {
    roomId: Property.ShortText({ displayName: 'Room ID', required: true }),
    body: Property.LongText({ displayName: 'Message Body', required: true }),
    format: Property.StaticDropdown({
      displayName: 'Format',
      required: false,
      options: { options: [{ label: 'Plain Text', value: 'plain' }, { label: 'HTML', value: 'org.matrix.custom.html' }] },
    }),
    formattedBody: Property.LongText({ displayName: 'Formatted Body', required: false }),
    transactionId: Property.ShortText({ displayName: 'Transaction ID', description: 'Optional idempotency key. Defaults to timestamp.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const txnId = props.transactionId || `wvz-${Date.now()}`
    return matrixRequest(context.auth, `/_matrix/client/v3/rooms/${encodeSegment(props.roomId)}/send/m.room.message/${encodeSegment(txnId)}`, {
      method: 'PUT',
      body: compact({
        msgtype: 'm.text',
        body: props.body,
        format: props.format === 'org.matrix.custom.html' ? props.format : undefined,
        formatted_body: props.formattedBody,
      }),
    })
  },
})

const getRoomMessagesAction = createAction({
  name: 'get_room_messages',
  displayName: 'Get Room Messages',
  description: 'Paginate messages for a Matrix room with the Client-Server API.',
  requireAuth: true,
  props: {
    roomId: Property.ShortText({ displayName: 'Room ID', required: true }),
    from: Property.ShortText({ displayName: 'From Token', required: true }),
    dir: Property.StaticDropdown({
      displayName: 'Direction',
      required: true,
      defaultValue: 'b',
      options: { options: [{ label: 'Backwards', value: 'b' }, { label: 'Forwards', value: 'f' }] },
    }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return matrixRequest(context.auth, `/_matrix/client/v3/rooms/${encodeSegment(props.roomId)}/messages`, {
      query: compact({ from: props.from, dir: props.dir, limit: props.limit ?? 25 }),
    })
  },
})

const deleteRoomAction = createAction({
  name: 'delete_room',
  displayName: 'Delete Room',
  description: 'Delete a room through the Synapse admin API.',
  requireAuth: true,
  props: {
    roomId: Property.ShortText({ displayName: 'Room ID', required: true }),
    block: Property.Checkbox({ displayName: 'Block Future Joins', required: false, defaultValue: false }),
    purge: Property.Checkbox({ displayName: 'Purge Room', required: false, defaultValue: true }),
    message: Property.LongText({ displayName: 'Shutdown Message', required: false }),
    confirm: Property.Checkbox({ displayName: 'Confirm Room Delete', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject & { confirm?: boolean }
    if (props.confirm !== true) throw new Error('Confirm room deletion before deleting a room.')
    return matrixRequest(context.auth, `/_synapse/admin/v2/rooms/${encodeSegment(props.roomId)}`, {
      method: 'DELETE',
      body: compact({ block: props.block, purge: props.purge, message: props.message }),
    })
  },
})

export const matrixSynapse = createPiece({
  displayName: 'Matrix / Synapse Admin',
  description: 'Matrix Client-Server and Synapse admin APIs for users, rooms, messages, and moderation operations.',
  logoUrl: 'https://weavz.io/integrations/matrix-synapse.svg',
  authors: [],
  categories: [PieceCategory.COMMUNICATION],
  auth: PieceAuth.CustomAuth({
    displayName: 'Matrix Homeserver Admin Token',
    description: 'HTTPS homeserver URL and a Matrix/Synapse admin access token.',
    required: true,
    props: {
      homeserverUrl: Property.ShortText({ displayName: 'Homeserver URL', description: 'For example https://matrix.example.com', required: true }),
      accessToken: PieceAuth.SecretText({ displayName: 'Access Token', required: true }),
    },
  }),
  actions: [listUsersAction, getUserAction, upsertUserAction, deactivateUserAction, listRoomsAction, createRoomAction, sendRoomMessageAction, getRoomMessagesAction, deleteRoomAction],
  triggers: [],
})
