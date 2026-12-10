import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://webexapis.com/v1'

type JsonObject = Record<string, unknown>
type PollingStore = {
  get<T = unknown>(key: string): Promise<T | null>
  put<T = unknown>(key: string, value: T): Promise<void>
  delete(key: string): Promise<void>
}

function accessToken(auth: unknown) {
  return (auth as { access_token: string }).access_token
}

function objectValue(value: unknown): JsonObject | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as JsonObject : undefined
}

function toQuery(params: Record<string, string | number | boolean | undefined>) {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') query.set(key, String(value))
  }
  const text = query.toString()
  return text ? `?${text}` : ''
}

async function webexRequest(accessTokenValue: string, path: string, method = 'GET', body?: JsonObject) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${accessTokenValue}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Webex API error (${response.status}): ${error}`)
  }
  if (response.status === 204) return {}
  return response.json()
}

function items(data: unknown) {
  const value = objectValue(data)?.items
  return Array.isArray(value) ? value.filter((item): item is JsonObject => Boolean(objectValue(item))) : []
}

async function pollChanges(
  store: PollingStore,
  storeKey: string,
  records: JsonObject[],
  idValue: (record: JsonObject, fallback: string) => string,
  stateValue: (record: JsonObject) => string,
  dedupePrefix: string,
) {
  const previous = objectValue(await store.get(storeKey)) ?? {}
  const next: Record<string, string> = {}
  const events: JsonObject[] = []
  records.forEach((record, index) => {
    const id = idValue(record, String(index))
    const version = stateValue(record)
    next[id] = version
    if (previous[id] && previous[id] !== version) {
      events.push({ ...record, _change_type: 'updated', _dedupe_key: `${dedupePrefix}:${id}:${version}` })
    } else if (!previous[id]) {
      events.push({ ...record, _change_type: 'created', _dedupe_key: `${dedupePrefix}:${id}:${version}` })
    }
  })
  await store.put(storeKey, { ...previous, ...next })
  return Object.keys(previous).length === 0 ? [] : events
}

const listRoomsAction = createAction({
  name: 'list_rooms',
  displayName: 'List Rooms',
  description: 'List rooms (spaces) the authenticated user belongs to.',
  requireAuth: true,
  props: {
    max: Property.Number({ displayName: 'Max Results', required: false, defaultValue: 50 }),
    type: Property.StaticDropdown({
      displayName: 'Room Type',
      required: false,
      options: { options: [{ label: 'Direct', value: 'direct' }, { label: 'Group', value: 'group' }] },
    }),
    sortBy: Property.StaticDropdown({
      displayName: 'Sort By',
      required: false,
      options: { options: [{ label: 'ID', value: 'id' }, { label: 'Last Activity', value: 'lastactivity' }, { label: 'Created', value: 'created' }] },
    }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { max?: number; type?: string; sortBy?: string }
    return webexRequest(accessToken(context.auth), `/rooms${toQuery({ max: props.max ?? 50, type: props.type, sortBy: props.sortBy })}`)
  },
})

const createRoomAction = createAction({
  name: 'create_room',
  displayName: 'Create Room',
  description: 'Create a Webex group room (space).',
  requireAuth: true,
  props: {
    title: Property.ShortText({ displayName: 'Title', required: true }),
    teamId: Property.ShortText({ displayName: 'Team ID', description: 'Optional team to create the room under.', required: false }),
  },
  async run(context) {
    const { title, teamId } = context.propsValue as unknown as { title: string; teamId?: string }
    return webexRequest(accessToken(context.auth), '/rooms', 'POST', { title, ...(teamId && { teamId }) })
  },
})

const listMembershipsAction = createAction({
  name: 'list_memberships',
  displayName: 'List Room Memberships',
  description: 'List memberships for a room or person.',
  requireAuth: true,
  props: {
    roomId: Property.ShortText({ displayName: 'Room ID', required: false }),
    personId: Property.ShortText({ displayName: 'Person ID', required: false }),
    personEmail: Property.ShortText({ displayName: 'Person Email', required: false }),
    max: Property.Number({ displayName: 'Max Results', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { roomId?: string; personId?: string; personEmail?: string; max?: number }
    return webexRequest(accessToken(context.auth), `/memberships${toQuery({
      roomId: props.roomId,
      personId: props.personId,
      personEmail: props.personEmail,
      max: props.max ?? 50,
    })}`)
  },
})

const createMessageAction = createAction({
  name: 'create_message',
  displayName: 'Create Message',
  description: 'Send a message to a room, person ID, or email address.',
  requireAuth: true,
  props: {
    roomId: Property.ShortText({ displayName: 'Room ID', required: false }),
    toPersonId: Property.ShortText({ displayName: 'To Person ID', required: false }),
    toPersonEmail: Property.ShortText({ displayName: 'To Person Email', required: false }),
    text: Property.LongText({ displayName: 'Text', description: 'Plain text message.', required: false }),
    markdown: Property.LongText({ displayName: 'Markdown', description: 'Markdown-formatted message.', required: false }),
    fileUrl: Property.ShortText({ displayName: 'File URL', description: 'Optional publicly reachable file URL to attach.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      roomId?: string
      toPersonId?: string
      toPersonEmail?: string
      text?: string
      markdown?: string
      fileUrl?: string
    }
    if (!props.roomId && !props.toPersonId && !props.toPersonEmail) throw new Error('Provide Room ID, To Person ID, or To Person Email.')
    if (!props.text && !props.markdown && !props.fileUrl) throw new Error('Provide text, markdown, or a file URL.')
    return webexRequest(accessToken(context.auth), '/messages', 'POST', {
      ...(props.roomId && { roomId: props.roomId }),
      ...(props.toPersonId && { toPersonId: props.toPersonId }),
      ...(props.toPersonEmail && { toPersonEmail: props.toPersonEmail }),
      ...(props.text && { text: props.text }),
      ...(props.markdown && { markdown: props.markdown }),
      ...(props.fileUrl && { files: [props.fileUrl] }),
    })
  },
})

const getMessageAction = createAction({
  name: 'get_message',
  displayName: 'Get Message',
  description: 'Get one Webex message by ID.',
  requireAuth: true,
  props: {
    messageId: Property.ShortText({ displayName: 'Message ID', required: true }),
  },
  async run(context) {
    const { messageId } = context.propsValue as unknown as { messageId: string }
    return webexRequest(accessToken(context.auth), `/messages/${encodeURIComponent(messageId)}`)
  },
})

const deleteMessageAction = createAction({
  name: 'delete_message',
  displayName: 'Delete Message',
  description: 'Delete a Webex message by exact message ID. Requires explicit confirmation.',
  requireAuth: true,
  props: {
    messageId: Property.ShortText({ displayName: 'Message ID', required: true }),
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', description: 'Must be checked to delete the message.', required: true, defaultValue: false }),
  },
  async run(context) {
    const { messageId, confirmDelete } = context.propsValue as unknown as { messageId: string; confirmDelete?: boolean }
    if (confirmDelete !== true) throw new Error('Confirm Delete must be checked before deleting a Webex message.')
    return webexRequest(accessToken(context.auth), `/messages/${encodeURIComponent(messageId)}`, 'DELETE')
  },
})

const listPeopleAction = createAction({
  name: 'list_people',
  displayName: 'List People',
  description: 'List people in the organization.',
  requireAuth: true,
  props: {
    displayName: Property.ShortText({ displayName: 'Display Name', description: 'Filter by display name.', required: false }),
    email: Property.ShortText({ displayName: 'Email', description: 'Filter by email address.', required: false }),
    max: Property.Number({ displayName: 'Max Results', required: false, defaultValue: 100 }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { displayName?: string; email?: string; max?: number }
    return webexRequest(accessToken(context.auth), `/people${toQuery({ max: props.max ?? 100, displayName: props.displayName, email: props.email })}`)
  },
})

const getPersonAction = createAction({
  name: 'get_person',
  displayName: 'Get Person',
  description: 'Get details for a specific person by ID, or use "me" for the authenticated user.',
  requireAuth: true,
  props: {
    personId: Property.ShortText({ displayName: 'Person ID', required: true }),
  },
  async run(context) {
    const { personId } = context.propsValue as unknown as { personId: string }
    return webexRequest(accessToken(context.auth), `/people/${encodeURIComponent(personId)}`)
  },
})

const listMessagesAction = createAction({
  name: 'list_messages',
  displayName: 'List Messages',
  description: 'List messages in a room (space).',
  requireAuth: true,
  props: {
    roomId: Property.ShortText({ displayName: 'Room ID', required: true }),
    mentionedPeople: Property.ShortText({ displayName: 'Mentioned People', description: 'Optional person ID or "me".', required: false }),
    before: Property.ShortText({ displayName: 'Before', description: 'ISO date-time upper bound.', required: false }),
    beforeMessage: Property.ShortText({ displayName: 'Before Message ID', required: false }),
    max: Property.Number({ displayName: 'Max Results', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { roomId: string; mentionedPeople?: string; before?: string; beforeMessage?: string; max?: number }
    return webexRequest(accessToken(context.auth), `/messages${toQuery({
      roomId: props.roomId,
      mentionedPeople: props.mentionedPeople,
      before: props.before,
      beforeMessage: props.beforeMessage,
      max: props.max ?? 50,
    })}`)
  },
})

const listMeetingsAction = createAction({
  name: 'list_meetings',
  displayName: 'List Meetings',
  description: 'List scheduled Webex meetings for the authenticated user.',
  requireAuth: true,
  props: {
    from: Property.ShortText({ displayName: 'From', description: 'ISO date-time lower bound.', required: false }),
    to: Property.ShortText({ displayName: 'To', description: 'ISO date-time upper bound.', required: false }),
    max: Property.Number({ displayName: 'Max Results', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { from?: string; to?: string; max?: number }
    return webexRequest(accessToken(context.auth), `/meetings${toQuery({ from: props.from, to: props.to, max: props.max ?? 50 })}`)
  },
})

const createMeetingAction = createAction({
  name: 'create_meeting',
  displayName: 'Create Meeting',
  description: 'Schedule a Webex meeting with required title, start, and end times.',
  requireAuth: true,
  props: {
    title: Property.ShortText({ displayName: 'Title', required: true }),
    start: Property.ShortText({ displayName: 'Start Time', description: 'ISO date-time such as 2026-06-21T15:00:00Z.', required: true }),
    end: Property.ShortText({ displayName: 'End Time', description: 'ISO date-time.', required: true }),
    invitees: Property.Json({ displayName: 'Invitees', description: 'Optional array of Webex invitee objects.', required: false }),
    agenda: Property.LongText({ displayName: 'Agenda', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { title: string; start: string; end: string; invitees?: unknown; agenda?: string }
    return webexRequest(accessToken(context.auth), '/meetings', 'POST', {
      title: props.title,
      start: props.start,
      end: props.end,
      ...(Array.isArray(props.invitees) && { invitees: props.invitees }),
      ...(props.agenda && { agenda: props.agenda }),
    })
  },
})

const newRoomMessageTrigger = createTrigger({
  name: 'new_room_message',
  displayName: 'New Room Message',
  description: 'Poll a Webex room and emit messages created after the initial baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    roomId: Property.ShortText({ displayName: 'Room ID', required: true }),
    max: Property.Number({ displayName: 'Max Results', required: false, defaultValue: 50 }),
  },
  sampleData: { id: 'message-id', roomId: 'room-id', text: 'Hello', created: '2026-06-21T12:00:00.000Z' },
  async onEnable(context) {
    await context.store.put('webexMessageState', {})
  },
  async onDisable(context) {
    await context.store.delete('webexMessageState')
  },
  async run(context) {
    const { roomId, max } = context.propsValue as unknown as { roomId: string; max?: number }
    const data = await webexRequest(accessToken(context.auth), `/messages${toQuery({ roomId, max: max ?? 50 })}`)
    return pollChanges(
      context.store as PollingStore,
      'webexMessageState',
      items(data),
      (message, fallback) => String(message.id ?? fallback),
      message => String(message.updated ?? message.created ?? ''),
      'webex:message',
    )
  },
})

export const webex = createPiece({
  displayName: 'Webex',
  description: 'Cisco Webex collaboration platform for messaging, meetings, rooms, and people.',
  logoUrl: 'https://weavz.io/integrations/webex.svg',
  authors: [],
  categories: [PieceCategory.COMMUNICATION],
  auth: PieceAuth.OAuth2({
    displayName: 'Authentication',
    description: 'Connect your Webex account.',
    required: true,
    authUrl: 'https://webexapis.com/v1/authorize',
    tokenUrl: 'https://webexapis.com/v1/access_token',
    scope: [
      'spark:rooms_read',
      'spark:rooms_write',
      'spark:messages_write',
      'spark:messages_read',
      'spark:people_read',
      'spark:memberships_read',
      'meeting:schedules_read',
      'meeting:schedules_write',
    ],
  }),
  actions: [
    listRoomsAction,
    createRoomAction,
    listMembershipsAction,
    createMessageAction,
    getMessageAction,
    deleteMessageAction,
    listPeopleAction,
    getPersonAction,
    listMessagesAction,
    listMeetingsAction,
    createMeetingAction,
  ],
  triggers: [newRoomMessageTrigger],
})
