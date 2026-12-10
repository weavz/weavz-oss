import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type ZoomRequestBody = Record<string, unknown> | unknown[]

type ZoomAuthShape = {
  access_token?: string
  accessToken?: string
  secret_text?: string
  props?: {
    access_token?: string
    accessToken?: string
    secret_text?: string
  }
}

type PollingStore = {
  get(key: string): Promise<unknown>
  put(key: string, value: unknown): Promise<void>
  delete(key: string): Promise<void>
}

const BASE_URL = 'https://api.zoom.us/v2'

const meetingWebhookEvents = [
  'meeting.created',
  'meeting.updated',
  'meeting.deleted',
  'meeting.started',
  'meeting.ended',
]

const recordingWebhookEvents = [
  'recording.completed',
  'recording.transcript_completed',
]

const webinarWebhookEvents = [
  'webinar.created',
  'webinar.updated',
  'webinar.deleted',
  'webinar.started',
  'webinar.ended',
  'webinar.registration_created',
  'webinar.registration_approved',
]

function zoomToken(auth: unknown): string {
  if (typeof auth === 'string') return auth
  const value = auth as ZoomAuthShape | undefined
  const token = value?.props?.access_token
    ?? value?.props?.accessToken
    ?? value?.props?.secret_text
    ?? value?.access_token
    ?? value?.accessToken
    ?? value?.secret_text
  if (!token) throw new Error('Zoom access token is missing.')
  return token
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function objectValue(value: unknown): Record<string, unknown> | undefined {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
  return undefined
}

function cleanBody(body: Record<string, unknown>): Record<string, unknown> {
  const cleaned: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(body)) {
    if (!hasValue(value)) continue
    if (Array.isArray(value) && value.length === 0) continue
    cleaned[key] = value
  }
  return cleaned
}

function appendQuery(path: string, queryParams?: Record<string, unknown>): string {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(queryParams ?? {})) {
    if (!hasValue(value)) continue
    if (Array.isArray(value)) {
      for (const item of value) {
        if (hasValue(item)) query.append(key, String(item))
      }
    } else {
      query.set(key, String(value))
    }
  }
  const qs = query.toString()
  if (!qs) return path
  return `${path}${path.includes('?') ? '&' : '?'}${qs}`
}

function encodeSegment(value: string): string {
  return encodeURIComponent(value)
}

async function zoomRequest(
  accessToken: string,
  path: string,
  method = 'GET',
  body?: ZoomRequestBody,
  queryParams?: Record<string, unknown>,
) {
  if (!path.startsWith('/')) throw new Error('Zoom API path must start with /')
  const hasBody = body !== undefined && method !== 'GET'
  const response = await fetch(`${BASE_URL}${appendQuery(path, queryParams)}`, {
    method,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: 'application/json',
      ...(hasBody ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(hasBody ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`Zoom API error (${response.status}): ${text}`)
  if (!text) return { success: true }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

function userIdPath(userId?: string): string {
  return encodeSegment(userId || 'me')
}

function settingsValue(value: unknown): Record<string, unknown> {
  return objectValue(value) ?? {}
}

function headerValue(headers: Record<string, unknown> | undefined, name: string): string | undefined {
  const lower = name.toLowerCase()
  for (const [key, value] of Object.entries(headers ?? {})) {
    if (key.toLowerCase() === lower && hasValue(value)) return String(value)
  }
  return undefined
}

function webhookBody(context: any): Record<string, unknown> {
  return objectValue(context.payload?.body) ?? objectValue(context.payload) ?? {}
}

function rawWebhookBody(context: any, body: Record<string, unknown>): string {
  const raw = context.payload?.rawBody ?? context.payload?.raw
  if (typeof raw === 'string') return raw
  return JSON.stringify(body)
}

async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message))
  return [...new Uint8Array(signature)].map(byte => byte.toString(16).padStart(2, '0')).join('')
}

async function verifyZoomSignature(
  secretToken: string | undefined,
  headers: Record<string, unknown> | undefined,
  rawBody: string,
): Promise<boolean | undefined> {
  if (!secretToken) return undefined
  const timestamp = headerValue(headers, 'x-zm-request-timestamp')
  const provided = headerValue(headers, 'x-zm-signature')
  if (!timestamp || !provided) return false
  const expected = `v0=${await hmacSha256Hex(secretToken, `v0:${timestamp}:${rawBody}`)}`
  return provided === expected
}

async function zoomUrlValidationResponse(body: Record<string, unknown>, secretToken?: string) {
  const plainToken = objectValue(body.payload)?.plainToken
  if (typeof plainToken !== 'string') return undefined
  if (!secretToken) throw new Error('Zoom webhook secret token is required to answer endpoint.url_validation challenges.')
  return {
    plainToken,
    encryptedToken: await hmacSha256Hex(secretToken, plainToken),
    _verification: true,
    _dedupe_key: `zoom:challenge:${plainToken}`,
  }
}

function webhookObject(body: Record<string, unknown>): Record<string, unknown> {
  return objectValue(objectValue(body.payload)?.object) ?? {}
}

function webhookDedupeKey(body: Record<string, unknown>): string {
  const object = webhookObject(body)
  const event = String(body.event ?? 'zoom.webhook')
  const id = body.event_ts ?? object.uuid ?? object.id ?? object.topic
  return `${event}:${id ?? JSON.stringify(body).slice(0, 120)}`
}

function matchesWebhookFilters(body: Record<string, unknown>, props: {
  events?: string[]
  meetingId?: string
  webinarId?: string
  userId?: string
  accountId?: string
}) {
  const event = String(body.event ?? '')
  if (props.events?.length && !props.events.includes(event)) return false
  const object = webhookObject(body)
  const payload = objectValue(body.payload)
  if (props.meetingId && String(object.id ?? object.uuid ?? '') !== props.meetingId) return false
  if (props.webinarId && String(object.id ?? object.uuid ?? '') !== props.webinarId) return false
  if (props.userId && String(object.host_id ?? object.user_id ?? payload?.user_id ?? '') !== props.userId) return false
  if (props.accountId && String(payload?.account_id ?? object.account_id ?? '') !== props.accountId) return false
  return true
}

async function filteredWebhookEvents(context: any, defaultEvents?: string[]) {
  const props = context.propsValue as {
    events?: string[]
    meetingId?: string
    webinarId?: string
    userId?: string
    accountId?: string
    secretToken?: string
    requireValidSignature?: boolean
  }
  const body = webhookBody(context)
  const verification = await zoomUrlValidationResponse(body, props.secretToken)
  if (verification) return [verification]

  const rawBody = rawWebhookBody(context, body)
  const headers = objectValue(context.payload?.headers)
  const signatureVerified = await verifyZoomSignature(props.secretToken, headers, rawBody)
  if (props.requireValidSignature && signatureVerified !== true) return []

  const filters = {
    ...props,
    events: props.events?.length ? props.events : defaultEvents,
  }
  if (!matchesWebhookFilters(body, filters)) return []
  return [{
    ...body,
    _dedupe_key: webhookDedupeKey(body),
    _signature_header_present: Boolean(headerValue(headers, 'x-zm-signature')),
    ...(signatureVerified !== undefined ? { _signature_verified: signatureVerified } : {}),
  }]
}

function meetingRecords(data: unknown): Record<string, unknown>[] {
  const meetings = objectValue(data)?.meetings
  return Array.isArray(meetings) ? meetings.filter((item): item is Record<string, unknown> => Boolean(objectValue(item))) : []
}

function meetingStateValue(meeting: Record<string, unknown>): string {
  const value = meeting.updated_at ?? meeting.updatedAt ?? meeting.start_time ?? meeting.created_at ?? meeting.id ?? meeting.uuid
  return String(value ?? JSON.stringify(meeting))
}

function recordingFiles(data: unknown): Record<string, unknown>[] {
  const root = objectValue(data)
  if (!root) return []
  const meetings = Array.isArray(root.meetings) ? root.meetings : [root]
  const files: Record<string, unknown>[] = []
  for (const meeting of meetings) {
    const meetingObject = objectValue(meeting)
    if (!meetingObject) continue
    const recording_files = Array.isArray(meetingObject.recording_files) ? meetingObject.recording_files : []
    for (const file of recording_files) {
      const fileObject = objectValue(file)
      if (!fileObject) continue
      files.push({
        ...fileObject,
        meeting_id: fileObject.meeting_id ?? meetingObject.id ?? meetingObject.uuid,
        meeting_uuid: meetingObject.uuid,
        meeting_topic: meetingObject.topic,
        meeting_start_time: meetingObject.start_time,
      })
    }
  }
  return files
}

function recordingStateValue(file: Record<string, unknown>): string {
  const value = file.status ?? file.recording_end ?? file.recording_start ?? file.file_size ?? file.download_url
  return String(value ?? JSON.stringify(file))
}

async function pollingChanges(
  store: PollingStore,
  storeKey: string,
  records: Record<string, unknown>[],
  idValue: (record: Record<string, unknown>, fallback: string) => string,
  stateValue: (record: Record<string, unknown>) => string,
  dedupePrefix: string,
) {
  const previous = objectValue(await store.get(storeKey)) ?? {}
  const nextState: Record<string, string> = { ...(previous as Record<string, string>) }
  const changed: Record<string, unknown>[] = []
  records.forEach((record, index) => {
    const id = idValue(record, String(index))
    const version = stateValue(record)
    const prior = previous[id]
    nextState[id] = version
    if (!hasValue(prior) || prior !== version) {
      changed.push({
        ...record,
        _change_type: hasValue(prior) ? 'updated' : 'created',
        _dedupe_key: `${dedupePrefix}:${id}:${version}`,
      })
    }
  })
  await store.put(storeKey, nextState)
  if (!Object.keys(previous).length) return []
  return changed
}

const createMeetingAction = createAction({
  name: 'zoom_create_meeting',
  displayName: 'Create Zoom Meeting',
  description: 'Create a Zoom meeting for the authenticated user or a specified user',
  requireAuth: true,
  props: {
    userId: Property.ShortText({ displayName: 'User ID', description: 'Defaults to me.', required: false }),
    topic: Property.ShortText({ displayName: 'Topic', required: true }),
    start_time: Property.ShortText({ displayName: 'Start Time', description: 'ISO date-time such as 2026-06-08T10:00:00Z.', required: false }),
    duration: Property.Number({ displayName: 'Duration (minutes)', required: false, defaultValue: 30 }),
    timezone: Property.ShortText({ displayName: 'Timezone', required: false, defaultValue: 'UTC' }),
    agenda: Property.LongText({ displayName: 'Agenda', required: false }),
    password: Property.ShortText({ displayName: 'Password', required: false }),
    type: Property.StaticDropdown({
      displayName: 'Meeting Type',
      required: false,
      defaultValue: '2',
      options: {
        options: [
          { label: 'Instant', value: '1' },
          { label: 'Scheduled', value: '2' },
          { label: 'Recurring (no fixed time)', value: '3' },
          { label: 'Recurring (fixed time)', value: '8' },
        ],
      },
    }),
    auto_recording: Property.StaticDropdown({
      displayName: 'Auto Recording',
      required: false,
      options: { options: [{ label: 'Local', value: 'local' }, { label: 'Cloud', value: 'cloud' }, { label: 'None', value: 'none' }] },
    }),
    settings: Property.Json({ displayName: 'Additional Settings', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      userId?: string
      topic: string
      start_time?: string
      duration?: number
      timezone?: string
      agenda?: string
      password?: string
      type?: string
      auto_recording?: string
      settings?: Record<string, unknown>
    }
    const body = cleanBody({
      topic: props.topic,
      type: props.type ? Number(props.type) : 2,
      start_time: props.start_time,
      duration: props.duration ?? 30,
      timezone: props.timezone || 'UTC',
      agenda: props.agenda,
      password: props.password,
      settings: cleanBody({
        host_video: true,
        participant_video: false,
        join_before_host: false,
        mute_upon_entry: false,
        ...settingsValue(props.settings),
        auto_recording: props.auto_recording,
      }),
    })
    return zoomRequest(zoomToken(context.auth), `/users/${userIdPath(props.userId)}/meetings`, 'POST', body)
  },
})

const updateMeetingAction = createAction({
  name: 'update_meeting',
  displayName: 'Update Meeting',
  description: 'Update a Zoom meeting using the documented meeting payload fields',
  requireAuth: true,
  props: {
    meeting_id: Property.ShortText({ displayName: 'Meeting ID', required: true }),
    payload: Property.Json({ displayName: 'Payload', required: true }),
    occurrence_id: Property.ShortText({ displayName: 'Occurrence ID', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { meeting_id: string; payload: Record<string, unknown>; occurrence_id?: string }
    return zoomRequest(zoomToken(context.auth), `/meetings/${encodeSegment(props.meeting_id)}`, 'PATCH', props.payload, {
      occurrence_id: props.occurrence_id,
    })
  },
})

const createMeetingRegistrantAction = createAction({
  name: 'zoom_create_meeting_registrant',
  displayName: 'Create Meeting Registrant',
  description: "Create and submit a user's registration to a meeting",
  requireAuth: true,
  props: {
    meeting_id: Property.ShortText({ displayName: 'Meeting ID', required: true }),
    email: Property.ShortText({ displayName: 'Email', required: true }),
    first_name: Property.ShortText({ displayName: 'First Name', required: true }),
    last_name: Property.ShortText({ displayName: 'Last Name', required: false }),
    auto_approve: Property.Checkbox({ displayName: 'Auto Approve', required: false }),
    payload: Property.Json({ displayName: 'Additional Registrant Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      meeting_id: string
      email: string
      first_name: string
      last_name?: string
      auto_approve?: boolean
      payload?: Record<string, unknown>
    }
    return zoomRequest(zoomToken(context.auth), `/meetings/${encodeSegment(props.meeting_id)}/registrants`, 'POST', cleanBody({
      ...settingsValue(props.payload),
      email: props.email,
      first_name: props.first_name,
      last_name: props.last_name,
      auto_approve: props.auto_approve,
    }))
  },
})

const listMeetingRegistrantsAction = createAction({
  name: 'list_meeting_registrants',
  displayName: 'List Meeting Registrants',
  description: 'List registrants for a Zoom meeting',
  requireAuth: true,
  props: {
    meeting_id: Property.ShortText({ displayName: 'Meeting ID', required: true }),
    occurrence_id: Property.ShortText({ displayName: 'Occurrence ID', required: false }),
    status: Property.StaticDropdown({
      displayName: 'Status',
      required: false,
      options: { options: [{ label: 'Pending', value: 'pending' }, { label: 'Approved', value: 'approved' }, { label: 'Denied', value: 'denied' }] },
    }),
    page_size: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 30 }),
    next_page_token: Property.ShortText({ displayName: 'Next Page Token', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { meeting_id: string; occurrence_id?: string; status?: string; page_size?: number; next_page_token?: string }
    return zoomRequest(zoomToken(context.auth), `/meetings/${encodeSegment(props.meeting_id)}/registrants`, 'GET', undefined, {
      occurrence_id: props.occurrence_id,
      status: props.status,
      page_size: props.page_size ?? 30,
      next_page_token: props.next_page_token,
    })
  },
})

const updateMeetingRegistrantStatusAction = createAction({
  name: 'update_meeting_registrant_status',
  displayName: 'Update Meeting Registrant Status',
  description: 'Approve or deny one or more meeting registrants',
  requireAuth: true,
  props: {
    meeting_id: Property.ShortText({ displayName: 'Meeting ID', required: true }),
    action: Property.StaticDropdown({
      displayName: 'Action',
      required: true,
      options: { options: [{ label: 'Approve', value: 'approve' }, { label: 'Deny', value: 'deny' }] },
    }),
    registrants: Property.Json({ displayName: 'Registrants', description: 'Array of registrant objects with id and/or email fields.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { meeting_id: string; action: string; registrants: unknown[] }
    return zoomRequest(zoomToken(context.auth), `/meetings/${encodeSegment(props.meeting_id)}/registrants/status`, 'PUT', {
      action: props.action,
      registrants: Array.isArray(props.registrants) ? props.registrants : [],
    })
  },
})

const getMeetingAction = createAction({
  name: 'get_meeting',
  displayName: 'Get Meeting',
  description: 'Get details of a Zoom meeting',
  requireAuth: true,
  props: {
    meeting_id: Property.ShortText({ displayName: 'Meeting ID', required: true }),
    occurrence_id: Property.ShortText({ displayName: 'Occurrence ID', required: false }),
    show_previous_occurrences: Property.Checkbox({ displayName: 'Show Previous Occurrences', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { meeting_id: string; occurrence_id?: string; show_previous_occurrences?: boolean }
    return zoomRequest(zoomToken(context.auth), `/meetings/${encodeSegment(props.meeting_id)}`, 'GET', undefined, {
      occurrence_id: props.occurrence_id,
      show_previous_occurrences: props.show_previous_occurrences,
    })
  },
})

const getMeetingInvitationAction = createAction({
  name: 'get_meeting_invitation',
  displayName: 'Get Meeting Invitation',
  description: 'Get the join invitation for a Zoom meeting',
  requireAuth: true,
  props: {
    meeting_id: Property.ShortText({ displayName: 'Meeting ID', required: true }),
  },
  async run(context) {
    const { meeting_id } = context.propsValue as unknown as { meeting_id: string }
    return zoomRequest(zoomToken(context.auth), `/meetings/${encodeSegment(meeting_id)}/invitation`)
  },
})

const listMeetingsAction = createAction({
  name: 'list_meetings',
  displayName: 'List Meetings',
  description: 'List meetings for the authenticated user or a specified user',
  requireAuth: true,
  props: {
    userId: Property.ShortText({ displayName: 'User ID', description: 'Defaults to me.', required: false }),
    type: Property.StaticDropdown({
      displayName: 'Meeting Type',
      required: false,
      defaultValue: 'scheduled',
      options: {
        options: [
          { label: 'Scheduled', value: 'scheduled' },
          { label: 'Live', value: 'live' },
          { label: 'Upcoming', value: 'upcoming' },
          { label: 'Upcoming Meetings & Webinars', value: 'upcoming_meetings' },
          { label: 'Previous Meetings', value: 'previous_meetings' },
        ],
      },
    }),
    page_size: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 30 }),
    next_page_token: Property.ShortText({ displayName: 'Next Page Token', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { userId?: string; type?: string; page_size?: number; next_page_token?: string }
    return zoomRequest(zoomToken(context.auth), `/users/${userIdPath(props.userId)}/meetings`, 'GET', undefined, {
      type: props.type || 'scheduled',
      page_size: props.page_size ?? 30,
      next_page_token: props.next_page_token,
    })
  },
})

const deleteMeetingAction = createAction({
  name: 'delete_meeting',
  displayName: 'Delete Meeting',
  description: 'Delete a Zoom meeting',
  requireAuth: true,
  props: {
    meeting_id: Property.ShortText({ displayName: 'Meeting ID', required: true }),
    occurrence_id: Property.ShortText({ displayName: 'Occurrence ID', required: false }),
    schedule_for_reminder: Property.Checkbox({ displayName: 'Send Cancellation Email', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { meeting_id: string; occurrence_id?: string; schedule_for_reminder?: boolean }
    return zoomRequest(zoomToken(context.auth), `/meetings/${encodeSegment(props.meeting_id)}`, 'DELETE', undefined, {
      occurrence_id: props.occurrence_id,
      schedule_for_reminder: props.schedule_for_reminder,
    })
  },
})

const listUsersAction = createAction({
  name: 'list_users',
  displayName: 'List Users',
  description: 'List users in the Zoom account',
  requireAuth: true,
  props: {
    status: Property.StaticDropdown({
      displayName: 'Status',
      required: false,
      options: { options: [{ label: 'Active', value: 'active' }, { label: 'Inactive', value: 'inactive' }, { label: 'Pending', value: 'pending' }] },
    }),
    page_size: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 30 }),
    next_page_token: Property.ShortText({ displayName: 'Next Page Token', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { status?: string; page_size?: number; next_page_token?: string }
    return zoomRequest(zoomToken(context.auth), '/users', 'GET', undefined, {
      status: props.status,
      page_size: props.page_size ?? 30,
      next_page_token: props.next_page_token,
    })
  },
})

const getUserAction = createAction({
  name: 'get_user',
  displayName: 'Get User',
  description: 'Get a Zoom user by ID, email, or me',
  requireAuth: true,
  props: {
    userId: Property.ShortText({ displayName: 'User ID or Email', required: false }),
  },
  async run(context) {
    const { userId } = context.propsValue as unknown as { userId?: string }
    return zoomRequest(zoomToken(context.auth), `/users/${userIdPath(userId)}`)
  },
})

const listWebinarsAction = createAction({
  name: 'list_webinars',
  displayName: 'List Webinars',
  description: 'List webinars for a Zoom user',
  requireAuth: true,
  props: {
    userId: Property.ShortText({ displayName: 'User ID', description: 'Defaults to me.', required: false }),
    page_size: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 30 }),
    next_page_token: Property.ShortText({ displayName: 'Next Page Token', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { userId?: string; page_size?: number; next_page_token?: string }
    return zoomRequest(zoomToken(context.auth), `/users/${userIdPath(props.userId)}/webinars`, 'GET', undefined, {
      page_size: props.page_size ?? 30,
      next_page_token: props.next_page_token,
    })
  },
})

const createWebinarAction = createAction({
  name: 'create_webinar',
  displayName: 'Create Webinar',
  description: 'Create a Zoom webinar for a user',
  requireAuth: true,
  props: {
    userId: Property.ShortText({ displayName: 'User ID', description: 'Defaults to me.', required: false }),
    payload: Property.Json({ displayName: 'Webinar Payload', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { userId?: string; payload: Record<string, unknown> }
    return zoomRequest(zoomToken(context.auth), `/users/${userIdPath(props.userId)}/webinars`, 'POST', props.payload)
  },
})

const getWebinarAction = createAction({
  name: 'get_webinar',
  displayName: 'Get Webinar',
  description: 'Get a Zoom webinar by ID',
  requireAuth: true,
  props: {
    webinarId: Property.ShortText({ displayName: 'Webinar ID', required: true }),
  },
  async run(context) {
    const { webinarId } = context.propsValue as unknown as { webinarId: string }
    return zoomRequest(zoomToken(context.auth), `/webinars/${encodeSegment(webinarId)}`)
  },
})

const updateWebinarAction = createAction({
  name: 'update_webinar',
  displayName: 'Update Webinar',
  description: 'Update a Zoom webinar using the documented webinar payload fields',
  requireAuth: true,
  props: {
    webinarId: Property.ShortText({ displayName: 'Webinar ID', required: true }),
    payload: Property.Json({ displayName: 'Payload', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { webinarId: string; payload: Record<string, unknown> }
    return zoomRequest(zoomToken(context.auth), `/webinars/${encodeSegment(props.webinarId)}`, 'PATCH', props.payload)
  },
})

const deleteWebinarAction = createAction({
  name: 'delete_webinar',
  displayName: 'Delete Webinar',
  description: 'Delete a Zoom webinar',
  requireAuth: true,
  props: {
    webinarId: Property.ShortText({ displayName: 'Webinar ID', required: true }),
    occurrence_id: Property.ShortText({ displayName: 'Occurrence ID', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { webinarId: string; occurrence_id?: string }
    return zoomRequest(zoomToken(context.auth), `/webinars/${encodeSegment(props.webinarId)}`, 'DELETE', undefined, {
      occurrence_id: props.occurrence_id,
    })
  },
})

const createWebinarRegistrantAction = createAction({
  name: 'create_webinar_registrant',
  displayName: 'Create Webinar Registrant',
  description: 'Register a user for a Zoom webinar',
  requireAuth: true,
  props: {
    webinarId: Property.ShortText({ displayName: 'Webinar ID', required: true }),
    payload: Property.Json({ displayName: 'Registrant Payload', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { webinarId: string; payload: Record<string, unknown> }
    return zoomRequest(zoomToken(context.auth), `/webinars/${encodeSegment(props.webinarId)}/registrants`, 'POST', props.payload)
  },
})

const listWebinarRegistrantsAction = createAction({
  name: 'list_webinar_registrants',
  displayName: 'List Webinar Registrants',
  description: 'List registrants for a Zoom webinar',
  requireAuth: true,
  props: {
    webinarId: Property.ShortText({ displayName: 'Webinar ID', required: true }),
    occurrence_id: Property.ShortText({ displayName: 'Occurrence ID', required: false }),
    status: Property.StaticDropdown({
      displayName: 'Status',
      required: false,
      options: { options: [{ label: 'Pending', value: 'pending' }, { label: 'Approved', value: 'approved' }, { label: 'Denied', value: 'denied' }] },
    }),
    page_size: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 30 }),
    next_page_token: Property.ShortText({ displayName: 'Next Page Token', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { webinarId: string; occurrence_id?: string; status?: string; page_size?: number; next_page_token?: string }
    return zoomRequest(zoomToken(context.auth), `/webinars/${encodeSegment(props.webinarId)}/registrants`, 'GET', undefined, {
      occurrence_id: props.occurrence_id,
      status: props.status,
      page_size: props.page_size ?? 30,
      next_page_token: props.next_page_token,
    })
  },
})

const listUserRecordingsAction = createAction({
  name: 'list_user_recordings',
  displayName: 'List User Recordings',
  description: 'List cloud recordings for a Zoom user over a date range',
  requireAuth: true,
  props: {
    userId: Property.ShortText({ displayName: 'User ID', description: 'Defaults to me.', required: false }),
    from: Property.ShortText({ displayName: 'From Date', description: 'YYYY-MM-DD.', required: false }),
    to: Property.ShortText({ displayName: 'To Date', description: 'YYYY-MM-DD.', required: false }),
    trash: Property.Checkbox({ displayName: 'Include Trash', required: false }),
    page_size: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 30 }),
    next_page_token: Property.ShortText({ displayName: 'Next Page Token', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { userId?: string; from?: string; to?: string; trash?: boolean; page_size?: number; next_page_token?: string }
    return zoomRequest(zoomToken(context.auth), `/users/${userIdPath(props.userId)}/recordings`, 'GET', undefined, {
      from: props.from,
      to: props.to,
      trash: props.trash,
      page_size: props.page_size ?? 30,
      next_page_token: props.next_page_token,
    })
  },
})

const getMeetingRecordingsAction = createAction({
  name: 'get_meeting_recordings',
  displayName: 'Get Meeting Recordings',
  description: "Return all cloud recording files for a meeting. Zoom notes meeting UUIDs that start with / or contain // must be double encoded before use.",
  requireAuth: true,
  props: {
    meeting_id: Property.ShortText({ displayName: 'Meeting ID or UUID', required: true }),
  },
  async run(context) {
    const { meeting_id } = context.propsValue as unknown as { meeting_id: string }
    return zoomRequest(zoomToken(context.auth), `/meetings/${encodeSegment(meeting_id)}/recordings`)
  },
})

const getRecordingSettingsAction = createAction({
  name: 'get_recording_settings',
  displayName: 'Get Recording Settings',
  description: "Retrieve settings applied to a meeting's cloud recording",
  requireAuth: true,
  props: {
    meeting_id: Property.ShortText({ displayName: 'Meeting ID', required: true }),
  },
  async run(context) {
    const { meeting_id } = context.propsValue as unknown as { meeting_id: string }
    return zoomRequest(zoomToken(context.auth), `/meetings/${encodeSegment(meeting_id)}/recordings/settings`)
  },
})

const listEventSubscriptionsAction = createAction({
  name: 'list_event_subscriptions',
  displayName: 'List Event Subscriptions',
  description: 'List Zoom Marketplace app event subscriptions created in the Marketplace UI or API',
  requireAuth: true,
  props: {
    subscription_scope: Property.StaticDropdown({
      displayName: 'Subscription Scope',
      required: false,
      options: { options: [{ label: 'User', value: 'user' }, { label: 'Account', value: 'account' }, { label: 'Team', value: 'team' }] },
    }),
    user_id: Property.ShortText({ displayName: 'User ID', required: false }),
    account_id: Property.ShortText({ displayName: 'Account ID', required: false }),
    page_size: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 30 }),
    next_page_token: Property.ShortText({ displayName: 'Next Page Token', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { subscription_scope?: string; user_id?: string; account_id?: string; page_size?: number; next_page_token?: string }
    return zoomRequest(zoomToken(context.auth), '/marketplace/app/event_subscription', 'GET', undefined, {
      subscription_scope: props.subscription_scope,
      user_id: props.user_id,
      account_id: props.account_id,
      page_size: props.page_size ?? 30,
      next_page_token: props.next_page_token,
    })
  },
})

const createEventSubscriptionAction = createAction({
  name: 'create_event_subscription',
  displayName: 'Create Event Subscription',
  description: 'Create a Zoom Marketplace event subscription using the official event subscription API',
  requireAuth: true,
  props: {
    event_subscription_name: Property.ShortText({ displayName: 'Subscription Name', required: true }),
    event_webhook_url: Property.ShortText({ displayName: 'Webhook URL', required: true }),
    events: Property.Array({ displayName: 'Events', required: true }),
    subscription_scope: Property.StaticDropdown({
      displayName: 'Subscription Scope',
      required: true,
      options: { options: [{ label: 'User', value: 'user' }, { label: 'Account', value: 'account' }, { label: 'Team', value: 'team' }] },
    }),
    account_id: Property.ShortText({ displayName: 'Account ID', required: false }),
    user_ids: Property.Array({ displayName: 'User IDs', required: false }),
    team_ids: Property.Array({ displayName: 'Team IDs', required: false }),
    authentication: Property.Json({ displayName: 'Authentication Configuration', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      event_subscription_name: string
      event_webhook_url: string
      events: string[]
      subscription_scope: string
      account_id?: string
      user_ids?: string[]
      team_ids?: string[]
      authentication?: Record<string, unknown>
    }
    return zoomRequest(zoomToken(context.auth), '/marketplace/app/event_subscription', 'POST', cleanBody({
      event_subscription_name: props.event_subscription_name,
      event_webhook_url: props.event_webhook_url,
      events: props.events,
      subscription_scope: props.subscription_scope,
      account_id: props.account_id,
      user_ids: props.user_ids,
      team_ids: props.team_ids,
      ...settingsValue(props.authentication),
    }))
  },
})

const subscribeEventSubscriptionAction = createAction({
  name: 'subscribe_event_subscription',
  displayName: 'Subscribe Event Subscription',
  description: 'Subscribe users, account, or teams to an existing Zoom event subscription',
  requireAuth: true,
  props: {
    eventSubscriptionId: Property.ShortText({ displayName: 'Event Subscription ID', required: true }),
    account_id: Property.ShortText({ displayName: 'Account ID', required: false }),
    user_ids: Property.Array({ displayName: 'User IDs', required: false }),
    team_ids: Property.Array({ displayName: 'Team IDs', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { eventSubscriptionId: string; account_id?: string; user_ids?: string[]; team_ids?: string[] }
    return zoomRequest(zoomToken(context.auth), `/marketplace/app/event_subscription/${encodeSegment(props.eventSubscriptionId)}`, 'PATCH', cleanBody({
      account_id: props.account_id,
      user_ids: props.user_ids,
      team_ids: props.team_ids,
    }))
  },
})

const deleteEventSubscriptionAction = createAction({
  name: 'delete_event_subscription',
  displayName: 'Delete Event Subscription',
  description: 'Delete a Zoom event subscription created through the event subscription API',
  requireAuth: true,
  props: {
    eventSubscriptionId: Property.ShortText({ displayName: 'Event Subscription ID', required: true }),
  },
  async run(context) {
    const { eventSubscriptionId } = context.propsValue as unknown as { eventSubscriptionId: string }
    return zoomRequest(zoomToken(context.auth), `/marketplace/app/event_subscription/${encodeSegment(eventSubscriptionId)}`, 'DELETE')
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Zoom API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'GET',
      options: { options: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map(value => ({ label: value, value })) },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'API path such as /users/me. Must start with /.', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
    queryParams: Property.Json({ displayName: 'Query Parameters', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { method: string; path: string; body?: ZoomRequestBody; queryParams?: Record<string, unknown> }
    return zoomRequest(zoomToken(context.auth), props.path, props.method, props.body, objectValue(props.queryParams))
  },
})

const webhookEventReceivedTrigger = createTrigger({
  name: 'webhook_event_received',
  displayName: 'Webhook Event Received',
  description: 'Receive and optionally verify any Zoom webhook event',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {
    events: Property.Array({ displayName: 'Events', description: 'Optional exact Zoom event names to allow.', required: false }),
    meetingId: Property.ShortText({ displayName: 'Meeting ID or UUID', required: false }),
    webinarId: Property.ShortText({ displayName: 'Webinar ID or UUID', required: false }),
    userId: Property.ShortText({ displayName: 'User ID', required: false }),
    accountId: Property.ShortText({ displayName: 'Account ID', required: false }),
    secretToken: Property.ShortText({ displayName: 'Webhook Secret Token', required: false }),
    requireValidSignature: Property.Checkbox({ displayName: 'Require Valid Signature', required: false }),
  },
  sampleData: { event: 'recording.completed', event_ts: 1780916082, payload: { object: { id: 123456789 } } },
  async onEnable(context) {
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    return filteredWebhookEvents(context)
  },
})

function specificWebhookTrigger(name: string, displayName: string, description: string, defaultEvents: string[]) {
  return createTrigger({
    name,
    displayName,
    description,
    type: TriggerStrategy.WEBHOOK,
    requireAuth: false,
    props: {
      meetingId: Property.ShortText({ displayName: 'Meeting ID or UUID', required: false }),
      webinarId: Property.ShortText({ displayName: 'Webinar ID or UUID', required: false }),
      userId: Property.ShortText({ displayName: 'User ID', required: false }),
      accountId: Property.ShortText({ displayName: 'Account ID', required: false }),
      secretToken: Property.ShortText({ displayName: 'Webhook Secret Token', required: false }),
      requireValidSignature: Property.Checkbox({ displayName: 'Require Valid Signature', required: false }),
    },
    sampleData: { event: defaultEvents[0], event_ts: 1780916082, payload: { object: { id: 123456789 } } },
    async onEnable(context) {
      await context.store.put('webhookUrl', context.webhookUrl)
    },
    async onDisable(context) {
      await context.store.delete('webhookUrl')
    },
    async run(context) {
      return filteredWebhookEvents(context, defaultEvents)
    },
  })
}

const newMeetingPollingTrigger = createTrigger({
  name: 'new_or_updated_meeting',
  displayName: 'New or Updated Meeting',
  description: 'Poll scheduled Zoom meetings and emit created or changed meetings after the initial baseline',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    userId: Property.ShortText({ displayName: 'User ID', description: 'Defaults to me.', required: false }),
    type: Property.StaticDropdown({
      displayName: 'Meeting Type',
      required: false,
      defaultValue: 'upcoming',
      options: { options: [{ label: 'Scheduled', value: 'scheduled' }, { label: 'Upcoming', value: 'upcoming' }, { label: 'Previous Meetings', value: 'previous_meetings' }] },
    }),
    page_size: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 30 }),
  },
  sampleData: { id: 123456789, topic: 'Team Sync', start_time: '2026-06-08T10:00:00Z' },
  async onEnable(context) {
    await context.store.put('meetingState', {})
  },
  async onDisable(context) {
    await context.store.delete('meetingState')
  },
  async run(context) {
    const ctx = context as unknown as { auth: unknown; propsValue: { userId?: string; type?: string; page_size?: number }; store: PollingStore }
    const data = await zoomRequest(zoomToken(ctx.auth), `/users/${userIdPath(ctx.propsValue.userId)}/meetings`, 'GET', undefined, {
      type: ctx.propsValue.type || 'upcoming',
      page_size: ctx.propsValue.page_size ?? 30,
    })
    return pollingChanges(
      ctx.store,
      'meetingState',
      meetingRecords(data),
      (meeting, fallback) => String(meeting.uuid ?? meeting.id ?? fallback),
      meetingStateValue,
      'zoom:meeting',
    )
  },
})

const newRecordingPollingTrigger = createTrigger({
  name: 'new_or_updated_recording',
  displayName: 'New or Updated Recording',
  description: 'Poll Zoom cloud recordings and emit created or changed recording files after the initial baseline',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    userId: Property.ShortText({ displayName: 'User ID', description: 'Defaults to me.', required: false }),
    from: Property.ShortText({ displayName: 'From Date', description: 'YYYY-MM-DD.', required: false }),
    to: Property.ShortText({ displayName: 'To Date', description: 'YYYY-MM-DD.', required: false }),
    page_size: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 30 }),
  },
  sampleData: { id: 'rec_123', meeting_id: 123456789, recording_type: 'audio_transcript', status: 'completed' },
  async onEnable(context) {
    await context.store.put('recordingState', {})
  },
  async onDisable(context) {
    await context.store.delete('recordingState')
  },
  async run(context) {
    const ctx = context as unknown as { auth: unknown; propsValue: { userId?: string; from?: string; to?: string; page_size?: number }; store: PollingStore }
    const data = await zoomRequest(zoomToken(ctx.auth), `/users/${userIdPath(ctx.propsValue.userId)}/recordings`, 'GET', undefined, {
      from: ctx.propsValue.from,
      to: ctx.propsValue.to,
      page_size: ctx.propsValue.page_size ?? 30,
    })
    return pollingChanges(
      ctx.store,
      'recordingState',
      recordingFiles(data),
      (file, fallback) => String(file.id ?? `${file.meeting_id ?? 'meeting'}:${file.recording_type ?? fallback}`),
      recordingStateValue,
      'zoom:recording',
    )
  },
})

export const zoom = createPiece({
  displayName: 'Zoom',
  description: 'Video conferencing, webinars, recordings, transcripts, and Zoom webhook events',
  logoUrl: 'https://cdn.activepieces.com/pieces/zoom.png',
  authors: [],
  categories: [PieceCategory.COMMUNICATION],
  auth: PieceAuth.OAuth2({
    displayName: 'Authentication',
    description: 'Connect your Zoom account',
    required: true,
    authUrl: 'https://zoom.us/oauth/authorize',
    tokenUrl: 'https://zoom.us/oauth/token',
    scope: [
      'meeting:write:meeting',
      'meeting:update:meeting',
      'meeting:delete:meeting',
      'meeting:write:registrant',
      'meeting:update:registrant_status',
      'meeting:read:meeting',
      'meeting:read:list_meetings',
      'meeting:read:list_registrants',
      'webinar:write:webinar',
      'webinar:update:webinar',
      'webinar:delete:webinar',
      'webinar:write:registrant',
      'webinar:read:webinar',
      'webinar:read:list_webinars',
      'webinar:read:list_registrants',
      'cloud_recording:read:list_user_recordings',
      'cloud_recording:read:list_recording_files',
      'cloud_recording:read:recording_settings',
      'user:read:user',
      'user:read:list_users',
      'marketplace:read:list_event_subscriptions',
      'marketplace:write:event_subscription',
      'marketplace:update:event_subscription',
      'marketplace:delete:event_subscription',
    ],
  }),
  actions: [
    createMeetingAction,
    updateMeetingAction,
    createMeetingRegistrantAction,
    listMeetingRegistrantsAction,
    updateMeetingRegistrantStatusAction,
    getMeetingAction,
    getMeetingInvitationAction,
    listMeetingsAction,
    deleteMeetingAction,
    listUsersAction,
    getUserAction,
    listWebinarsAction,
    createWebinarAction,
    getWebinarAction,
    updateWebinarAction,
    deleteWebinarAction,
    createWebinarRegistrantAction,
    listWebinarRegistrantsAction,
    listUserRecordingsAction,
    getMeetingRecordingsAction,
    getRecordingSettingsAction,
    listEventSubscriptionsAction,
    createEventSubscriptionAction,
    subscribeEventSubscriptionAction,
    deleteEventSubscriptionAction,
    customApiCallAction,
  ],
  triggers: [
    webhookEventReceivedTrigger,
    specificWebhookTrigger('meeting_event_received', 'Meeting Event Received', 'Receive Zoom meeting webhook events', meetingWebhookEvents),
    specificWebhookTrigger('recording_event_received', 'Recording Event Received', 'Receive Zoom recording webhook events such as recording.completed and recording.transcript_completed', recordingWebhookEvents),
    specificWebhookTrigger('webinar_event_received', 'Webinar Event Received', 'Receive Zoom webinar webhook events', webinarWebhookEvents),
    newMeetingPollingTrigger,
    newRecordingPollingTrigger,
  ],
})
