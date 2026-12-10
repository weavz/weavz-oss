import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type FirefliesAuth = {
  apiKey: string
}

type JsonObject = Record<string, unknown>

type FirefliesContext = {
  auth?: unknown
  propsValue: JsonObject
  payload?: unknown
  webhookUrl?: string
  store?: {
    get(key: string): Promise<unknown>
    put(key: string, value: unknown): Promise<void>
    delete(key: string): Promise<void>
  }
}

const GRAPHQL_ENDPOINT = 'https://api.fireflies.ai/graphql'
const NEW_TRANSCRIPT_STORE_KEY = 'firefliesTranscriptSeenState'
const MAX_SEEN_TRANSCRIPTS = 500

// Official Fireflies docs checked 2026-06-19:
// https://docs.fireflies.ai/fundamentals/authorization
// https://docs.fireflies.ai/graphql-api/query/users
// https://docs.fireflies.ai/graphql-api/query/transcripts
// https://docs.fireflies.ai/graphql-api/query/transcript
// https://docs.fireflies.ai/graphql-api/query/active-meetings
// https://docs.fireflies.ai/graphql-api/webhooks-v2
// https://docs.fireflies.ai/fundamentals/limits
// https://docs.fireflies.ai/additional-info/deprecated
// Fireflies exposes a schema-first public GraphQL API with no URL version. Query actions below are built against the current docs pages above.

const authMarkdown = `
## Fireflies.ai API setup

Create a Fireflies.ai API key from the Fireflies API integration settings and paste it here.

This phase 1 integration uses the official GraphQL API for read/query actions and manually configured webhooks only.
`

export const firefliesAuth = PieceAuth.CustomAuth({
  required: true,
  description: authMarkdown,
  props: {
    apiKey: PieceAuth.SecretText({
      displayName: 'API Key',
      description: 'Fireflies.ai API key. Sent as Authorization: Bearer <apiKey>.',
      required: true,
    }),
  },
  validate: async ({ auth }) => {
    try {
      await validateFirefliesConnection(getAuth(auth))
      return { valid: true }
    } catch (error) {
      return {
        valid: false,
        error: `Failed to validate Fireflies.ai API key: ${error instanceof Error ? error.message : 'Unknown error'}`,
      }
    }
  },
})

function getAuth(auth: unknown): FirefliesAuth {
  if (typeof auth === 'string') return { apiKey: auth }
  const value = auth && typeof auth === 'object' && 'props' in auth
    ? (auth as { props?: FirefliesAuth }).props
    : auth as FirefliesAuth | undefined
  if (!value?.apiKey) throw new Error('Fireflies.ai API key is required.')
  return value
}

function objectValue(value: unknown): JsonObject | undefined {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as JsonObject
  return undefined
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function cleanVariables(values: JsonObject): JsonObject {
  const cleaned: JsonObject = {}
  for (const [key, value] of Object.entries(values)) {
    if (!hasValue(value)) continue
    if (Array.isArray(value)) {
      const items = value.filter(hasValue)
      if (items.length) cleaned[key] = items
      continue
    }
    cleaned[key] = value
  }
  return cleaned
}

function capLimit(value: unknown, defaultValue: number): number {
  if (!hasValue(value)) return defaultValue
  const number = Number(value)
  if (!Number.isFinite(number)) return defaultValue
  return Math.max(1, Math.min(50, Math.trunc(number)))
}

function integerValue(value: unknown): number | undefined {
  if (!hasValue(value)) return undefined
  const number = Number(value)
  if (!Number.isFinite(number)) return undefined
  return Math.max(0, Math.trunc(number))
}

function stringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined
  const values = value.map((item) => String(item).trim()).filter(Boolean)
  return values.length ? values : undefined
}

function transcriptScope(value: unknown): string | undefined {
  if (!hasValue(value)) return undefined
  const normalized = String(value).trim().toLowerCase()
  if (normalized === 'title') return 'TITLE'
  if (normalized === 'sentences') return 'SENTENCES'
  if (normalized === 'all') return 'ALL'
  return undefined
}

function meetingStates(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined
  const states = value
    .map((item) => String(item).trim().toLowerCase())
    .filter((item) => item === 'active' || item === 'paused')
  return states.length ? states : undefined
}

async function firefliesGraphql(auth: FirefliesAuth, query: string, variables?: JsonObject): Promise<JsonObject> {
  const response = await fetch(GRAPHQL_ENDPOINT, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      Authorization: `Bearer ${auth.apiKey}`,
    },
    body: JSON.stringify({
      query,
      variables: cleanVariables(variables ?? {}),
    }),
  })

  const text = await response.text()
  let body: JsonObject = {}
  if (text) {
    try {
      body = JSON.parse(text) as JsonObject
    } catch {
      body = { body: text }
    }
  }

  if (!response.ok) throw new Error(`Fireflies.ai API error (${response.status}): ${text}`)

  const errors = Array.isArray(body.errors) ? body.errors : []
  if (errors.length) {
    const messages = errors
      .map((error) => objectValue(error)?.message)
      .filter(hasValue)
      .join('; ')
    throw new Error(`Fireflies.ai GraphQL error: ${messages || JSON.stringify(errors)}`)
  }

  return objectValue(body.data) ?? body
}

async function validateFirefliesConnection(auth: FirefliesAuth): Promise<JsonObject> {
  return firefliesGraphql(auth, `
    query FirefliesValidateConnection {
      user {
        user_id
        email
        name
        integrations
      }
    }
  `)
}

const userFields = `
  user_id
  email
  name
  num_transcripts
  recent_meeting
  minutes_consumed
  is_admin
  integrations
`

const listTranscriptFields = `
  id
  title
  organizer_email
  date
  dateString
  transcript_url
  duration
  meeting_info {
    fred_joined
    silent_meeting
    summary_status
  }
  user {
${userFields.split('\n').filter(Boolean).map((line) => `    ${line}`).join('\n')}
  }
  is_live
  channels {
    id
  }
`

function transcriptDetailFields(props: JsonObject): string {
  const fields = [
    'id',
    'dateString',
    'privacy',
    'title',
    'organizer_email',
    'calendar_id',
    'date',
    'transcript_url',
    'duration',
    'cal_id',
    'calendar_type',
    'summary { keywords action_items outline shorthand_bullet overview bullet_gist gist short_summary short_overview meeting_type topics_discussed transcript_chapters }',
    'meeting_info { fred_joined silent_meeting summary_status }',
    'is_live',
    'channels { id }',
    `user {
${userFields.split('\n').filter(Boolean).map((line) => `      ${line}`).join('\n')}
    }`,
  ]

  if (props.includeSpeakers) fields.push('speakers { id name }')
  if (props.includeSentences) fields.push('sentences { index speaker_name speaker_id text start_time end_time }')
  if (props.includeParticipants) fields.push('participants fireflies_users')
  if (props.includeMeetingAttendees) {
    fields.push('meeting_attendees { displayName email phoneNumber name location }')
    fields.push('meeting_attendance { name join_time leave_time }')
  }
  if (props.includeAnalytics) {
    fields.push('analytics { sentiments { negative_pct neutral_pct positive_pct } categories { questions date_times metrics tasks } speakers { speaker_id name duration word_count longest_monologue monologues_count filler_words questions duration_pct words_per_minute } }')
  }
  if (props.includeMediaUrls) fields.push('audio_url video_url')

  return fields.join('\n    ')
}

function transcriptVariables(props: JsonObject, defaultLimit: number): JsonObject {
  const keyword = hasValue(props.keyword) ? String(props.keyword) : undefined
  return cleanVariables({
    keyword,
    scope: keyword ? transcriptScope(props.scope) : undefined,
    fromDate: props.fromDate,
    toDate: props.toDate,
    limit: capLimit(props.limit, defaultLimit),
    skip: integerValue(props.skip),
    userId: props.userId,
    mine: props.mine === true ? true : undefined,
    organizers: stringArray(props.organizers),
    participants: stringArray(props.participants),
    channelId: props.channelId,
  })
}

function transcriptsQuery(fields: string): string {
  return `
    query FirefliesTranscripts(
      $keyword: String
      $scope: TranscriptsQueryScope
      $fromDate: DateTime
      $toDate: DateTime
      $limit: Int
      $skip: Int
      $userId: String
      $mine: Boolean
      $organizers: [String]
      $participants: [String]
      $channelId: String
    ) {
      transcripts(
        keyword: $keyword
        scope: $scope
        fromDate: $fromDate
        toDate: $toDate
        limit: $limit
        skip: $skip
        user_id: $userId
        mine: $mine
        organizers: $organizers
        participants: $participants
        channel_id: $channelId
      ) {
${fields.split('\n').filter(Boolean).map((line) => `        ${line}`).join('\n')}
      }
    }
  `
}

function transcriptList(data: unknown): JsonObject[] {
  const transcripts = objectValue(data)?.transcripts
  return Array.isArray(transcripts) ? transcripts.filter((item): item is JsonObject => Boolean(objectValue(item))) : []
}

function transcriptId(transcript: JsonObject, fallback: string): string {
  const value = transcript.id ?? transcript.transcript_id
  return hasValue(value) ? String(value) : fallback
}

function transcriptMarker(transcript: JsonObject): string {
  const value = transcript.dateString ?? transcript.date ?? transcript.title
  return hasValue(value) ? String(value) : JSON.stringify(transcript)
}

function pruneSeenState(state: Record<string, string>): Record<string, string> {
  const entries = Object.entries(state)
  if (entries.length <= MAX_SEEN_TRANSCRIPTS) return state
  return Object.fromEntries(entries.slice(entries.length - MAX_SEEN_TRANSCRIPTS))
}

async function pollNewTranscripts(context: FirefliesContext): Promise<JsonObject[]> {
  if (!context.store) throw new Error('Polling store is unavailable.')

  const data = await firefliesGraphql(
    getAuth(context.auth),
    transcriptsQuery(listTranscriptFields),
    transcriptVariables(context.propsValue, 20),
  )
  const transcripts = transcriptList(data)
  const previous = objectValue(await context.store.get(NEW_TRANSCRIPT_STORE_KEY)) as Record<string, string> | undefined
  const previousState = previous ?? {}
  const next: Record<string, string> = { ...previousState }
  const events: JsonObject[] = []

  for (const [index, transcript] of transcripts.entries()) {
    const id = transcriptId(transcript, String(index))
    const marker = transcriptMarker(transcript)
    if (!hasValue(previousState[id])) {
      events.push({
        ...transcript,
        _dedupe_key: `fireflies-transcript:${id}:${marker}`,
      })
    }
    next[id] = marker
  }

  await context.store.put(NEW_TRANSCRIPT_STORE_KEY, pruneSeenState(next))
  return Object.keys(previousState).length === 0 ? [] : events
}

function webhookBody(context: FirefliesContext): JsonObject {
  const payload = objectValue(context.payload)
  return objectValue(payload?.body) ?? payload ?? {}
}

function webhookEvent(body: JsonObject): string {
  return String(body.event ?? body.eventType ?? '')
}

function webhookMeetingId(body: JsonObject): string {
  const data = objectValue(body.data)
  return String(body.meeting_id ?? body.meetingId ?? data?.meeting_id ?? data?.meetingId ?? '')
}

function webhookClientReferenceId(body: JsonObject): string {
  const data = objectValue(body.data)
  return String(body.client_reference_id ?? body.clientReferenceId ?? data?.client_reference_id ?? data?.clientReferenceId ?? '')
}

function webhookDedupeKey(body: JsonObject): string {
  const event = webhookEvent(body) || 'fireflies.webhook'
  const meetingId = webhookMeetingId(body) || JSON.stringify(body).slice(0, 120)
  const marker = body.timestamp ?? body.client_reference_id ?? body.clientReferenceId ?? webhookClientReferenceId(body)
  return `${event}:${meetingId}:${hasValue(marker) ? String(marker) : ''}`
}

function eventArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined
  const values = value.map((item) => String(item)).filter(Boolean)
  return values.length ? values : undefined
}

function filterWebhook(body: JsonObject, props: { events?: string[]; meetingId?: string; clientReferenceId?: string }): boolean {
  if (props.events?.length && !props.events.includes(webhookEvent(body))) return false
  if (props.meetingId && webhookMeetingId(body) !== props.meetingId) return false
  if (props.clientReferenceId && webhookClientReferenceId(body) !== props.clientReferenceId) return false
  return true
}

// Fireflies V2 signatures are HMAC-SHA256 over the raw request body. This manual webhook runtime exposes the parsed payload, not a guaranteed raw body, so exact verification is intentionally deferred.
function webhookTrigger(name: string, displayName: string, description: string, events?: string[]) {
  return createTrigger({
    name,
    displayName,
    description,
    type: TriggerStrategy.WEBHOOK,
    requireAuth: false,
    props: {
      meetingId: Property.ShortText({ displayName: 'Meeting ID', required: false }),
      clientReferenceId: Property.ShortText({ displayName: 'Client Reference ID', required: false }),
    },
    sampleData: {
      event: events?.[0] ?? 'meeting.transcribed',
      timestamp: 1710876543210,
      meeting_id: 'ASxwZxCstx',
      client_reference_id: 'be582c46-4ac9-4565-9ba6-6ab4264496a8',
    },
    async onEnable(context) {
      await context.store.put('webhookUrl', context.webhookUrl)
    },
    async onDisable(context) {
      await context.store.delete('webhookUrl')
    },
    async run(context) {
      const props = context.propsValue as unknown as { meetingId?: string; clientReferenceId?: string }
      const body = webhookBody(context as unknown as FirefliesContext)
      if (!filterWebhook(body, { events, meetingId: props.meetingId, clientReferenceId: props.clientReferenceId })) return []
      return [{ ...body, _dedupe_key: webhookDedupeKey(body) }]
    },
  })
}

const transcriptFilterProps = {
  keyword: Property.ShortText({ displayName: 'Keyword', description: 'Search meeting title and/or spoken words. Maximum 255 characters.', required: false }),
  scope: Property.StaticDropdown({
    displayName: 'Keyword Scope',
    description: 'Used only when Keyword is provided. Fireflies defaults to title.',
    required: false,
    defaultValue: 'title',
    options: {
      options: [
        { label: 'title', value: 'title' },
        { label: 'sentences', value: 'sentences' },
        { label: 'all', value: 'all' },
      ],
    },
  }),
  fromDate: Property.ShortText({ displayName: 'From Date', description: 'ISO 8601 date-time.', required: false }),
  toDate: Property.ShortText({ displayName: 'To Date', description: 'ISO 8601 date-time.', required: false }),
  limit: Property.Number({ displayName: 'Limit', description: 'Maximum 50.', required: false, defaultValue: 10 }),
  skip: Property.Number({ displayName: 'Skip', required: false }),
  userId: Property.ShortText({ displayName: 'User ID', required: false }),
  mine: Property.Checkbox({ displayName: 'Only My Organized Meetings', required: false }),
  organizers: Property.Array({ displayName: 'Organizer Emails', description: 'Emails to match against organizers.', required: false }),
  participants: Property.Array({ displayName: 'Participant Emails', description: 'Emails to match against attendees.', required: false }),
  channelId: Property.ShortText({ displayName: 'Channel ID', required: false }),
}

const validateConnectionAction = createAction({
  name: 'validate_connection',
  displayName: 'Validate Connection',
  description: 'Validate the Fireflies.ai API key with a minimal authenticated GraphQL query',
  requireAuth: true,
  props: {},
  async run(context) {
    return validateFirefliesConnection(getAuth(context.auth))
  },
})

const listUsersAction = createAction({
  name: 'list_users',
  displayName: 'List Users',
  description: 'List users visible to the authenticated Fireflies.ai API key',
  requireAuth: true,
  props: {},
  async run(context) {
    return firefliesGraphql(getAuth(context.auth), `
      query FirefliesUsers {
        users {
${userFields.split('\n').filter(Boolean).map((line) => `          ${line}`).join('\n')}
        }
      }
    `)
  },
})

const listTranscriptsAction = createAction({
  name: 'list_transcripts',
  displayName: 'List Transcripts',
  description: 'List Fireflies.ai transcripts with current non-deprecated filters and privacy-first fields',
  requireAuth: true,
  props: transcriptFilterProps,
  async run(context) {
    return firefliesGraphql(
      getAuth(context.auth),
      transcriptsQuery(listTranscriptFields),
      transcriptVariables(context.propsValue as JsonObject, 10),
    )
  },
})

const searchTranscriptsAction = createAction({
  name: 'search_transcripts',
  displayName: 'Search Transcripts',
  description: 'Search Fireflies.ai transcripts by keyword using official keyword and scope filters',
  requireAuth: true,
  props: {
    ...transcriptFilterProps,
    keyword: Property.ShortText({ displayName: 'Keyword', description: 'Search meeting title and/or spoken words. Maximum 255 characters.', required: true }),
  },
  async run(context) {
    return firefliesGraphql(
      getAuth(context.auth),
      transcriptsQuery(listTranscriptFields),
      transcriptVariables(context.propsValue as JsonObject, 10),
    )
  },
})

const getTranscriptAction = createAction({
  name: 'get_transcript',
  displayName: 'Get Transcript',
  description: 'Get one Fireflies.ai transcript by ID with optional detail fields disabled by default',
  requireAuth: true,
  props: {
    transcriptId: Property.ShortText({ displayName: 'Transcript ID', required: true }),
    includeSentences: Property.Checkbox({ displayName: 'Include Sentences', required: false, defaultValue: false }),
    includeSpeakers: Property.Checkbox({ displayName: 'Include Speakers', required: false, defaultValue: false }),
    includeParticipants: Property.Checkbox({ displayName: 'Include Participants', required: false, defaultValue: false }),
    includeMeetingAttendees: Property.Checkbox({ displayName: 'Include Meeting Attendees', required: false, defaultValue: false }),
    includeAnalytics: Property.Checkbox({ displayName: 'Include Analytics', description: 'Requires a Fireflies.ai plan that can query analytics.', required: false, defaultValue: false }),
    includeMediaUrls: Property.Checkbox({ displayName: 'Include Media URLs', description: 'Requests audio_url and video_url. These may require a paid Fireflies.ai plan.', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as JsonObject & { transcriptId: string }
    return firefliesGraphql(getAuth(context.auth), `
      query FirefliesTranscript($transcriptId: String!) {
        transcript(id: $transcriptId) {
          ${transcriptDetailFields(props)}
        }
      }
    `, { transcriptId: props.transcriptId })
  },
})

const getActiveMeetingsAction = createAction({
  name: 'get_active_meetings',
  displayName: 'Get Active Meetings',
  description: 'Query Fireflies.ai active or paused meetings. Regular users can only query their own active meetings; admins can query team users.',
  requireAuth: true,
  props: {
    email: Property.ShortText({
      displayName: 'User Email',
      description: 'Omit to query active meetings for the authenticated user. Admin permissions are required to query another team user.',
      required: false,
    }),
    states: Property.StaticMultiSelectDropdown({
      displayName: 'States',
      description: 'Omit to return both active and paused meetings.',
      required: false,
      options: {
        options: [
          { label: 'active', value: 'active' },
          { label: 'paused', value: 'paused' },
        ],
      },
    }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { email?: string; states?: string[] }
    return firefliesGraphql(getAuth(context.auth), `
      query FirefliesActiveMeetings($email: String, $states: [MeetingState!]) {
        active_meetings(input: { email: $email, states: $states }) {
          id
          title
          organizer_email
          meeting_link
          start_time
          end_time
          privacy
          state
        }
      }
    `, cleanVariables({
      email: props.email,
      states: meetingStates(props.states),
    }))
  },
})

const webhookEventReceivedTrigger = createTrigger({
  name: 'webhook_event_received',
  displayName: 'Webhook Event Received',
  description: 'Receive manually configured Fireflies.ai V2 or legacy V1 webhook events',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {
    events: Property.StaticMultiSelectDropdown({
      displayName: 'Events',
      required: false,
      options: {
        options: [
          { label: 'meeting.transcribed', value: 'meeting.transcribed' },
          { label: 'meeting.summarized', value: 'meeting.summarized' },
          { label: 'meeting.bot_joined', value: 'meeting.bot_joined' },
          { label: 'Transcription completed', value: 'Transcription completed' },
        ],
      },
    }),
    meetingId: Property.ShortText({ displayName: 'Meeting ID', required: false }),
    clientReferenceId: Property.ShortText({ displayName: 'Client Reference ID', required: false }),
  },
  sampleData: {
    event: 'meeting.transcribed',
    timestamp: 1710876543210,
    meeting_id: 'ASxwZxCstx',
    client_reference_id: 'be582c46-4ac9-4565-9ba6-6ab4264496a8',
  },
  async onEnable(context) {
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    const props = context.propsValue as unknown as { events?: unknown[]; meetingId?: string; clientReferenceId?: string }
    const body = webhookBody(context as unknown as FirefliesContext)
    if (!filterWebhook(body, { events: eventArray(props.events), meetingId: props.meetingId, clientReferenceId: props.clientReferenceId })) return []
    return [{ ...body, _dedupe_key: webhookDedupeKey(body) }]
  },
})

const meetingTranscribedTrigger = webhookTrigger(
  'meeting_transcribed',
  'Meeting Transcribed',
  'Receive Fireflies.ai meeting.transcribed events and legacy V1 Transcription completed events',
  ['meeting.transcribed', 'Transcription completed'],
)

const meetingSummarizedTrigger = webhookTrigger(
  'meeting_summarized',
  'Meeting Summarized',
  'Receive Fireflies.ai meeting.summarized webhook events',
  ['meeting.summarized'],
)

const botJoinedMeetingTrigger = webhookTrigger(
  'bot_joined_meeting',
  'Bot Joined Meeting',
  'Receive Fireflies.ai meeting.bot_joined webhook events',
  ['meeting.bot_joined'],
)

const newTranscriptTrigger = createTrigger({
  name: 'new_transcript',
  displayName: 'New Transcript',
  description: 'Poll Fireflies.ai transcripts and emit new transcript IDs after the initial baseline',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    keyword: transcriptFilterProps.keyword,
    scope: transcriptFilterProps.scope,
    fromDate: transcriptFilterProps.fromDate,
    toDate: transcriptFilterProps.toDate,
    limit: Property.Number({ displayName: 'Limit', description: 'Maximum 50. One transcripts query is made per poll.', required: false, defaultValue: 20 }),
    userId: transcriptFilterProps.userId,
    mine: transcriptFilterProps.mine,
    organizers: transcriptFilterProps.organizers,
    participants: transcriptFilterProps.participants,
    channelId: transcriptFilterProps.channelId,
  },
  sampleData: {
    id: 'transcript-id',
    title: 'Weekly sync',
    organizer_email: 'user@example.com',
    dateString: '2026-06-19T10:00:00.000Z',
    _dedupe_key: 'fireflies-transcript:transcript-id:2026-06-19T10:00:00.000Z',
  },
  async onEnable(context) {
    await context.store.put(NEW_TRANSCRIPT_STORE_KEY, {})
  },
  async onDisable(context) {
    await context.store.delete(NEW_TRANSCRIPT_STORE_KEY)
  },
  async run(context) {
    return pollNewTranscripts(context as unknown as FirefliesContext)
  },
})

export const fireflies = createPiece({
  displayName: 'Fireflies.ai',
  description: 'Read Fireflies.ai users, transcripts, active meetings, and webhook events from the official GraphQL API',
  logoUrl: 'https://fireflies.ai/logo.png',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY, PieceCategory.COMMUNICATION],
  auth: firefliesAuth,
  actions: [
    validateConnectionAction,
    listUsersAction,
    listTranscriptsAction,
    searchTranscriptsAction,
    getTranscriptAction,
    getActiveMeetingsAction,
  ],
  triggers: [
    webhookEventReceivedTrigger,
    meetingTranscribedTrigger,
    meetingSummarizedTrigger,
    botJoinedMeetingTrigger,
    newTranscriptTrigger,
  ],
})
