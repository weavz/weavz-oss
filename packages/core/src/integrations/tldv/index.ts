import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type TldvConnection = {
  apiKey: string
  apiBaseUrl?: string
}

type RequestBody = Record<string, unknown> | unknown[]

const BASE_URL = 'https://pasta.tldv.io'

const authMarkdown = `
## tl;dv API Setup

Create a tl;dv API key in your account settings and paste it here.

tl;dv API and webhook access is plan-gated. Meeting export access also depends on the meeting organizer plan and ownership.
`

export const tldvAuth = PieceAuth.CustomAuth({
  required: true,
  description: authMarkdown,
  props: {
    apiKey: PieceAuth.SecretText({
      displayName: 'API Key',
      description: 'tl;dv API key. Sent as the x-api-key request header.',
      required: true,
    }),
    apiBaseUrl: Property.ShortText({
      displayName: 'API Base URL',
      description: 'Optional override. Defaults to https://pasta.tldv.io.',
      required: false,
    }),
  },
  validate: async ({ auth }) => {
    try {
      const connection = getAuth(auth)
      const response = await fetch(`${baseUrl(connection)}/v1alpha1/health`, {
        method: 'GET',
        headers: requestHeaders(connection),
      })
      if (response.ok) return { valid: true }
      return { valid: false, error: `tl;dv API returned HTTP ${response.status}: ${await response.text()}` }
    } catch (error) {
      return {
        valid: false,
        error: `Failed to validate tl;dv API key: ${error instanceof Error ? error.message : 'Unknown error'}`,
      }
    }
  },
})

function getAuth(auth: unknown): TldvConnection {
  if (typeof auth === 'string') return { apiKey: auth }
  const value = auth && typeof auth === 'object' && 'props' in auth
    ? (auth as { props?: TldvConnection }).props
    : auth as TldvConnection | undefined
  if (!value?.apiKey) throw new Error('tl;dv API key is required.')
  return value
}

function baseUrl(auth: TldvConnection): string {
  return (auth.apiBaseUrl || BASE_URL).replace(/\/+$/, '')
}

function requestHeaders(auth: TldvConnection, hasBody = false): Record<string, string> {
  return {
    'x-api-key': auth.apiKey,
    Accept: 'application/json',
    ...(hasBody ? { 'Content-Type': 'application/json' } : {}),
  }
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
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

async function tldvRequest(
  auth: TldvConnection,
  path: string,
  method = 'GET',
  body?: RequestBody,
  queryParams?: Record<string, unknown>,
  options?: { manualRedirect?: boolean },
) {
  if (!path.startsWith('/')) throw new Error('tl;dv API path must start with /')
  const hasBody = body !== undefined && method !== 'GET'
  const requestInit: RequestInit = {
    method,
    headers: requestHeaders(auth, hasBody),
    ...(hasBody ? { body: JSON.stringify(body) } : {}),
  }
  if (options?.manualRedirect) {
    (requestInit as { redirect?: string }).redirect = 'manual'
  }
  const response = await fetch(`${baseUrl(auth)}${appendQuery(path, queryParams)}`, requestInit)
  if (options?.manualRedirect && response.status >= 300 && response.status < 400) {
    return {
      downloadUrl: response.headers.get('location'),
      status: response.status,
      expiresInHours: 6,
    }
  }
  const text = await response.text()
  if (!response.ok) throw new Error(`tl;dv API error (${response.status}): ${text}`)
  if (!text) return { success: true }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

function meetingList(data: unknown): Record<string, unknown>[] {
  if (Array.isArray(data)) return data.filter((item): item is Record<string, unknown> => Boolean(objectValue(item)))
  const object = objectValue(data)
  const results = object?.results
  if (Array.isArray(results)) return results.filter((item): item is Record<string, unknown> => Boolean(objectValue(item)))
  return []
}

function meetingId(meeting: Record<string, unknown>, fallback: string): string {
  const value = meeting.id ?? meeting.meetingId
  return hasValue(value) ? String(value) : fallback
}

function meetingTimestamp(meeting: Record<string, unknown>): string {
  const value = meeting.happenedAt ?? meeting.createdAt ?? meeting.updatedAt
  if (typeof value === 'string') return value
  if (typeof value === 'number') return new Date(value).toISOString()
  return ''
}

function webhookBody(context: any): Record<string, unknown> {
  return objectValue(context.payload?.body) ?? objectValue(context.payload) ?? {}
}

function webhookDedupeKey(body: Record<string, unknown>): string {
  const event = body.event ?? 'tldv.webhook'
  const id = body.id ?? objectValue(body.data)?.id ?? objectValue(body.data)?.meetingId
  const executedAt = body.executedAt ?? body.timestamp
  return `${event}:${id ?? JSON.stringify(body).slice(0, 120)}:${executedAt ?? ''}`
}

function filterWebhook(body: Record<string, unknown>, props: { events?: string[]; meetingId?: string; organizerEmail?: string }) {
  if (props.events?.length && !props.events.includes(String(body.event ?? ''))) return false
  const data = objectValue(body.data)
  if (props.meetingId && String(data?.id ?? data?.meetingId ?? '') !== props.meetingId) return false
  const organizer = objectValue(data?.organizer)
  if (props.organizerEmail && String(organizer?.email ?? '') !== props.organizerEmail) return false
  return true
}

function eventArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined
  return value.map((item) => String(item)).filter(Boolean)
}

const healthCheckAction = createAction({
  name: 'health_check',
  displayName: 'Health Check',
  description: 'Check tl;dv API availability for the authenticated API key',
  requireAuth: true,
  props: {},
  async run(context) {
    return tldvRequest(getAuth(context.auth), '/v1alpha1/health')
  },
})

const importMeetingAction = createAction({
  name: 'import_meeting',
  displayName: 'Import Meeting',
  description: 'Import a meeting, recording, or media file using the raw JSON payload accepted by tl;dv',
  requireAuth: true,
  props: {
    payload: Property.Json({ displayName: 'Payload', description: 'Raw request body for POST /v1alpha1/meetings/import.', required: true }),
  },
  async run(context) {
    const { payload } = context.propsValue as unknown as { payload: RequestBody }
    return tldvRequest(getAuth(context.auth), '/v1alpha1/meetings/import', 'POST', payload)
  },
})

const listMeetingsAction = createAction({
  name: 'list_meetings',
  displayName: 'List Meetings',
  description: 'List meetings visible to the API key',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false }),
    meetingType: Property.StaticDropdown({
      displayName: 'Meeting Type',
      required: false,
      options: {
        options: [
          { label: 'Internal', value: 'internal' },
          { label: 'External', value: 'external' },
        ],
      },
    }),
    queryParams: Property.Json({ displayName: 'Additional Query Parameters', description: 'Additional tl;dv-supported query parameters.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { page?: number; pageSize?: number; meetingType?: string; queryParams?: Record<string, unknown> }
    return tldvRequest(getAuth(context.auth), '/v1alpha1/meetings', 'GET', undefined, {
      ...objectValue(props.queryParams),
      page: props.page,
      pageSize: props.pageSize,
      meetingType: props.meetingType,
    })
  },
})

const getMeetingAction = createAction({
  name: 'get_meeting',
  displayName: 'Get Meeting',
  description: 'Get a meeting by ID',
  requireAuth: true,
  props: {
    meetingId: Property.ShortText({ displayName: 'Meeting ID', required: true }),
  },
  async run(context) {
    const { meetingId } = context.propsValue as unknown as { meetingId: string }
    return tldvRequest(getAuth(context.auth), `/v1alpha1/meetings/${encodeSegment(meetingId)}`)
  },
})

const getRecordingDownloadUrlAction = createAction({
  name: 'get_recording_download_url',
  displayName: 'Get Recording Download URL',
  description: 'Get the signed recording download URL returned by tl;dv redirect',
  requireAuth: true,
  props: {
    meetingId: Property.ShortText({ displayName: 'Meeting ID', required: true }),
  },
  async run(context) {
    const { meetingId } = context.propsValue as unknown as { meetingId: string }
    return tldvRequest(getAuth(context.auth), `/v1alpha1/meetings/${encodeSegment(meetingId)}/download`, 'GET', undefined, undefined, { manualRedirect: true })
  },
})

const getTranscriptAction = createAction({
  name: 'get_transcript',
  displayName: 'Get Transcript',
  description: 'Get the structured transcript for a meeting',
  requireAuth: true,
  props: {
    meetingId: Property.ShortText({ displayName: 'Meeting ID', required: true }),
  },
  async run(context) {
    const { meetingId } = context.propsValue as unknown as { meetingId: string }
    return tldvRequest(getAuth(context.auth), `/v1alpha1/meetings/${encodeSegment(meetingId)}/transcript`)
  },
})

const getNotesAction = createAction({
  name: 'get_notes',
  displayName: 'Get Notes',
  description: 'Get structured and markdown notes for a meeting',
  requireAuth: true,
  props: {
    meetingId: Property.ShortText({ displayName: 'Meeting ID', required: true }),
  },
  async run(context) {
    const { meetingId } = context.propsValue as unknown as { meetingId: string }
    return tldvRequest(getAuth(context.auth), `/v1alpha1/meetings/${encodeSegment(meetingId)}/notes`)
  },
})

const getHighlightsAction = createAction({
  name: 'get_highlights',
  displayName: 'Get Highlights',
  description: 'Get deprecated tl;dv highlights for a meeting. Prefer Get Notes when possible.',
  requireAuth: true,
  props: {
    meetingId: Property.ShortText({ displayName: 'Meeting ID', required: true }),
  },
  async run(context) {
    const { meetingId } = context.propsValue as unknown as { meetingId: string }
    return tldvRequest(getAuth(context.auth), `/v1alpha1/meetings/${encodeSegment(meetingId)}/highlights`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Call any tl;dv API endpoint with the connected API key',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'GET',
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
    path: Property.ShortText({ displayName: 'Path', description: 'API path starting with /, for example /v1alpha1/meetings.', required: true }),
    queryParams: Property.Json({ displayName: 'Query Parameters', required: false }),
    body: Property.Json({ displayName: 'JSON Body', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { method: string; path: string; queryParams?: Record<string, unknown>; body?: RequestBody }
    return tldvRequest(getAuth(context.auth), props.path, props.method || 'GET', props.body, objectValue(props.queryParams))
  },
})

async function pollMeetings(context: any) {
  const props = context.propsValue as { page?: number; pageSize?: number; meetingType?: string; queryParams?: Record<string, unknown> }
  const data = await tldvRequest(getAuth(context.auth), '/v1alpha1/meetings', 'GET', undefined, {
    ...objectValue(props.queryParams),
    page: props.page,
    pageSize: props.pageSize || 30,
    meetingType: props.meetingType,
  })
  const meetings = meetingList(data)
  const previous = objectValue(await context.store.get('meetingState')) ?? {}
  const nextState: Record<string, string> = { ...previous as Record<string, string> }
  const changed: Record<string, unknown>[] = []
  for (const [index, meeting] of meetings.entries()) {
    const id = meetingId(meeting, String(index))
    const timestamp = meetingTimestamp(meeting)
    nextState[id] = timestamp
    if (!hasValue(previous[id])) {
      changed.push({
        ...meeting,
        _change_type: 'created',
        _dedupe_key: `meeting:${id}:${timestamp || 'unknown'}`,
      })
    }
  }
  await context.store.put('meetingState', nextState)
  if (!Object.keys(previous).length) return []
  return changed
}

async function pollTranscripts(context: any) {
  const props = context.propsValue as { page?: number; pageSize?: number; meetingType?: string; queryParams?: Record<string, unknown> }
  const data = await tldvRequest(getAuth(context.auth), '/v1alpha1/meetings', 'GET', undefined, {
    ...objectValue(props.queryParams),
    page: props.page,
    pageSize: props.pageSize || 20,
    meetingType: props.meetingType,
  })
  const meetings = meetingList(data)
  const previous = objectValue(await context.store.get('transcriptState')) ?? {}
  const nextState: Record<string, string> = { ...previous as Record<string, string> }
  const ready: Record<string, unknown>[] = []
  for (const [index, meeting] of meetings.entries()) {
    const id = meetingId(meeting, String(index))
    if (hasValue(previous[id])) continue
    try {
      const transcript = await tldvRequest(getAuth(context.auth), `/v1alpha1/meetings/${encodeSegment(id)}/transcript`)
      const transcriptObject = objectValue(transcript)
      const transcriptId = String(transcriptObject?.id ?? id)
      nextState[id] = transcriptId
      ready.push({
        meeting,
        transcript,
        _dedupe_key: `transcript:${id}:${transcriptId}`,
      })
    } catch {
      // Transcript endpoint returns not-found/forbidden while the transcript is unavailable or not exportable.
    }
  }
  await context.store.put('transcriptState', nextState)
  if (!Object.keys(previous).length) return []
  return ready
}

const newMeetingTrigger = createTrigger({
  name: 'new_meeting',
  displayName: 'New Meeting',
  description: 'Poll for meetings that appear after the initial baseline',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 30 }),
    meetingType: Property.StaticDropdown({
      displayName: 'Meeting Type',
      required: false,
      options: {
        options: [
          { label: 'Internal', value: 'internal' },
          { label: 'External', value: 'external' },
        ],
      },
    }),
    queryParams: Property.Json({ displayName: 'Additional Query Parameters', required: false }),
  },
  sampleData: {
    id: 'meeting-123',
    name: 'Team Standup Meeting',
    happenedAt: '2024-01-15T10:00:00Z',
    _change_type: 'created',
    _dedupe_key: 'meeting:meeting-123:2024-01-15T10:00:00Z',
  },
  async onEnable(context) {
    await context.store.put('meetingState', {})
  },
  async onDisable(context) {
    await context.store.delete('meetingState')
  },
  async run(context) {
    return pollMeetings(context)
  },
})

const transcriptReadyPollingTrigger = createTrigger({
  name: 'transcript_ready_polling',
  displayName: 'Transcript Ready (Polling)',
  description: 'Poll meetings and emit when a transcript becomes available',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 20 }),
    meetingType: Property.StaticDropdown({
      displayName: 'Meeting Type',
      required: false,
      options: {
        options: [
          { label: 'Internal', value: 'internal' },
          { label: 'External', value: 'external' },
        ],
      },
    }),
    queryParams: Property.Json({ displayName: 'Additional Query Parameters', required: false }),
  },
  sampleData: {
    meeting: { id: 'meeting-123', name: 'Team Standup Meeting' },
    transcript: { id: 'transcript-123', meetingId: 'meeting-123', data: [] },
    _dedupe_key: 'transcript:meeting-123:transcript-123',
  },
  async onEnable(context) {
    await context.store.put('transcriptState', {})
  },
  async onDisable(context) {
    await context.store.delete('transcriptState')
  },
  async run(context) {
    return pollTranscripts(context)
  },
})

const webhookEventReceivedTrigger = createTrigger({
  name: 'webhook_event_received',
  displayName: 'Webhook Event Received',
  description: 'Receive manually configured tl;dv webhook events',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {
    events: Property.Array({ displayName: 'Events', description: 'Filter event names such as MeetingReady or TranscriptReady.', required: false }),
    meetingId: Property.ShortText({ displayName: 'Meeting ID', required: false }),
    organizerEmail: Property.ShortText({ displayName: 'Organizer Email', required: false }),
  },
  sampleData: {
    id: 'webhook-123',
    event: 'MeetingReady',
    executedAt: '2025-06-16T09:23:00Z',
    data: {
      id: 'meeting-123',
      name: 'Team Sync',
      happenedAt: '2025-06-15T14:00:00Z',
    },
  },
  async onEnable(context) {
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    const props = context.propsValue as unknown as { events?: unknown[]; meetingId?: string; organizerEmail?: string }
    const body = webhookBody(context)
    if (!filterWebhook(body, { events: eventArray(props.events), meetingId: props.meetingId, organizerEmail: props.organizerEmail })) return []
    return [{ ...body, _dedupe_key: webhookDedupeKey(body) }]
  },
})

const meetingReadyTrigger = createTrigger({
  name: 'meeting_ready',
  displayName: 'Meeting Ready',
  description: 'Receive tl;dv MeetingReady webhook events',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {
    meetingId: Property.ShortText({ displayName: 'Meeting ID', required: false }),
    organizerEmail: Property.ShortText({ displayName: 'Organizer Email', required: false }),
  },
  sampleData: {
    id: 'webhook-123',
    event: 'MeetingReady',
    executedAt: '2025-06-16T09:23:00Z',
    data: { id: 'meeting-123', name: 'Team Sync' },
  },
  async onEnable(context) {
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    const props = context.propsValue as unknown as { meetingId?: string; organizerEmail?: string }
    const body = webhookBody(context)
    if (!filterWebhook(body, { events: ['MeetingReady'], meetingId: props.meetingId, organizerEmail: props.organizerEmail })) return []
    return [{ ...body, _dedupe_key: webhookDedupeKey(body) }]
  },
})

const transcriptReadyTrigger = createTrigger({
  name: 'transcript_ready',
  displayName: 'Transcript Ready',
  description: 'Receive tl;dv TranscriptReady webhook events',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {
    meetingId: Property.ShortText({ displayName: 'Meeting ID', required: false }),
  },
  sampleData: {
    id: 'webhook-456',
    event: 'TranscriptReady',
    executedAt: '2025-09-26T14:33:03.605Z',
    data: { id: 'transcript-123', meetingId: 'meeting-123', data: [] },
  },
  async onEnable(context) {
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    const props = context.propsValue as unknown as { meetingId?: string }
    const body = webhookBody(context)
    if (!filterWebhook(body, { events: ['TranscriptReady'], meetingId: props.meetingId })) return []
    return [{ ...body, _dedupe_key: webhookDedupeKey(body) }]
  },
})

export const tldv = createPiece({
  displayName: 'tl;dv',
  description: 'Import and retrieve tl;dv meetings, recordings, transcripts, notes, and webhook events',
  logoUrl: 'https://cdn.activepieces.com/pieces/tldv.png',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY, PieceCategory.COMMUNICATION],
  auth: tldvAuth,
  actions: [
    healthCheckAction,
    importMeetingAction,
    listMeetingsAction,
    getMeetingAction,
    getRecordingDownloadUrlAction,
    getTranscriptAction,
    getNotesAction,
    getHighlightsAction,
    customApiCallAction,
  ],
  triggers: [
    newMeetingTrigger,
    transcriptReadyPollingTrigger,
    webhookEventReceivedTrigger,
    meetingReadyTrigger,
    transcriptReadyTrigger,
  ],
})
