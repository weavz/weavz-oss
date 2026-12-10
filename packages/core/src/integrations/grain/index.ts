import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type GrainAuth = {
  apiToken: string
  apiVersion?: string
}

type JsonObject = Record<string, unknown>

type GrainContext = {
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

const BASE_URL = 'https://api.grain.com/_/public-api/v2'
const DEFAULT_API_VERSION = '2025-10-31'

// Official Grain API docs checked 2026-06-21:
// https://developers.grain.com/
// API version: Public-Api-Version 2025-10-31. Base domain: https://api.grain.com.

const authDescription = `
## Grain API setup

Create a Personal Access Token or Workspace Access Token in Grain settings, then paste it here.

Personal tokens inherit the creating user's access. Workspace tokens can access all workspace data, so use a workspace-scoped connection only when that breadth is intentional.
`

export const grainAuth = PieceAuth.CustomAuth({
  required: true,
  description: authDescription,
  props: {
    apiToken: PieceAuth.SecretText({
      displayName: 'API Token',
      description: 'Grain Personal Access Token, Workspace Access Token, or OAuth bearer token.',
      required: true,
    }),
    apiVersion: Property.ShortText({
      displayName: 'Public API Version',
      description: 'Defaults to the current Grain public API version 2025-10-31.',
      required: false,
      defaultValue: DEFAULT_API_VERSION,
    }),
  },
  validate: async ({ auth }) => {
    try {
      await grainRequest(getAuth(auth), '/users', { method: 'POST' })
      return { valid: true }
    } catch (error) {
      return {
        valid: false,
        error: `Failed to validate Grain credentials: ${error instanceof Error ? error.message : 'Unknown error'}`,
      }
    }
  },
})

function getAuth(auth: unknown): GrainAuth {
  if (typeof auth === 'string') return { apiToken: auth, apiVersion: DEFAULT_API_VERSION }
  const value = auth && typeof auth === 'object' && 'props' in auth
    ? (auth as { props?: GrainAuth }).props
    : auth as GrainAuth | undefined
  if (!value?.apiToken) throw new Error('Grain API token is required.')
  return { ...value, apiVersion: value.apiVersion || DEFAULT_API_VERSION }
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function objectValue(value: unknown): JsonObject | undefined {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as JsonObject
  return undefined
}

function stringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.map((item) => String(item).trim()).filter(Boolean)
}

function recordingIncludeObject(props: JsonObject): JsonObject | undefined {
  const include = cleanObject({
    highlights: props.includeHighlights,
    participants: props.includeParticipants,
    ai_action_items: props.includeAiActionItems,
    ai_summary: props.includeAiSummary,
    private_notes: props.includePrivateNotes,
    calendar_event: props.includeCalendarEvent,
    hubspot: props.includeHubspot,
    ai_template_sections: props.includeAiTemplateSections
      ? cleanObject({
          format: props.aiTemplateSectionsFormat,
          allowed_sections: stringArray(props.aiTemplateAllowedSections),
        })
      : undefined,
  })
  return Object.keys(include).length ? include : undefined
}

function highlightIncludeObject(props: JsonObject): JsonObject | undefined {
  const include = cleanObject({
    transcript: props.includeTranscript,
    speakers: props.includeSpeakers,
  })
  return Object.keys(include).length ? include : undefined
}

function recordingFilter(props: JsonObject): JsonObject | undefined {
  const filter = cleanObject({
    before_datetime: props.beforeDatetime,
    after_datetime: props.afterDatetime,
    attendance: props.attendance,
    participant_scope: props.participantScope,
    title_search: props.titleSearch,
    source: props.source,
    media_type: props.mediaType,
    team: props.teamId,
    meeting_type: props.meetingTypeId,
  })
  return Object.keys(filter).length ? filter : undefined
}

function cleanObject(values: JsonObject): JsonObject {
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

function encodeSegment(value: string | number): string {
  return encodeURIComponent(String(value))
}

async function grainRequest(auth: GrainAuth, path: string, options: { method?: string; body?: JsonObject; acceptText?: boolean } = {}) {
  if (!path.startsWith('/')) throw new Error('Grain API path must start with /.')
  const response = await fetch(`${BASE_URL}${path}`, {
    method: options.method ?? 'GET',
    headers: {
      Accept: options.acceptText ? 'text/plain' : 'application/json',
      Authorization: `Bearer ${auth.apiToken}`,
      'Public-Api-Version': auth.apiVersion || DEFAULT_API_VERSION,
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(options.body ? { body: JSON.stringify(options.body) } : {}),
  })

  const text = await response.text()
  if (!response.ok) {
    let message = text || response.statusText
    try {
      const parsed = JSON.parse(text) as JsonObject
      message = String(parsed.message ?? parsed.error ?? message)
    } catch {}
    throw new Error(`Grain API error (${response.status}): ${message}`)
  }

  if (options.acceptText) return { text }
  if (!text) return { success: true }
  try {
    return JSON.parse(text) as JsonObject
  } catch {
    return { body: text }
  }
}

function listRecordingsBody(props: JsonObject): JsonObject {
  return cleanObject({
    filter: recordingFilter(props),
    include: recordingIncludeObject(props),
    cursor: props.cursor,
    limit: props.limit,
  })
}

function payloadBody(context: GrainContext): JsonObject {
  const payload = objectValue(context.payload)
  return objectValue(payload?.body) ?? payload ?? {}
}

function grainEventData(body: JsonObject): JsonObject {
  return objectValue(body.data) ?? body
}

function eventDedupeKey(body: JsonObject) {
  const data = grainEventData(body)
  const id = String(data.id ?? data.uuid ?? body.id ?? JSON.stringify(body).slice(0, 120))
  const marker = String(data.updated_at ?? data.inserted_at ?? data.start_datetime ?? body.type ?? '')
  return `grain:${String(body.type ?? 'event')}:${id}:${marker}`
}

const recordingFilterProps = {
  beforeDatetime: Property.ShortText({ displayName: 'Before Datetime', description: 'ISO 8601 timestamp for Grain before_datetime.', required: false }),
  afterDatetime: Property.ShortText({ displayName: 'After Datetime', description: 'ISO 8601 timestamp for Grain after_datetime.', required: false }),
  attendance: Property.StaticDropdown({
    displayName: 'Attendance',
    description: 'Personal API filter for hosted or attended recordings.',
    required: false,
    options: { options: [{ label: 'Hosted', value: 'hosted' }, { label: 'Attended', value: 'attended' }] },
  }),
  participantScope: Property.StaticDropdown({
    displayName: 'Participant Scope',
    required: false,
    options: { options: [{ label: 'Internal', value: 'internal' }, { label: 'External', value: 'external' }] },
  }),
  titleSearch: Property.ShortText({ displayName: 'Title Search', required: false }),
  teamId: Property.ShortText({ displayName: 'Team ID', required: false }),
  meetingTypeId: Property.ShortText({ displayName: 'Meeting Type ID', required: false }),
  source: Property.ShortText({ displayName: 'Source', description: 'Provider source such as zoom, meet, teams, webex, upload, or aircall.', required: false }),
  mediaType: Property.StaticDropdown({
    displayName: 'Media Type',
    required: false,
    options: { options: [{ label: 'Video', value: 'video' }, { label: 'Audio', value: 'audio' }, { label: 'Transcript', value: 'transcript' }] },
  }),
}

const includeProps = {
  includeHighlights: Property.Checkbox({ displayName: 'Include Highlights', required: false, defaultValue: false }),
  includeParticipants: Property.Checkbox({ displayName: 'Include Participants', required: false, defaultValue: false }),
  includeAiActionItems: Property.Checkbox({ displayName: 'Include AI Action Items', required: false, defaultValue: false }),
  includeAiSummary: Property.Checkbox({ displayName: 'Include AI Summary', required: false, defaultValue: false }),
  includePrivateNotes: Property.Checkbox({ displayName: 'Include Private Notes', description: 'Personal API only.', required: false, defaultValue: false }),
  includeCalendarEvent: Property.Checkbox({ displayName: 'Include Calendar Event', required: false, defaultValue: false }),
  includeHubspot: Property.Checkbox({ displayName: 'Include HubSpot Data', required: false, defaultValue: false }),
  includeAiTemplateSections: Property.Checkbox({ displayName: 'Include AI Template Sections', required: false, defaultValue: false }),
  aiTemplateSectionsFormat: Property.StaticDropdown({
    displayName: 'AI Template Sections Format',
    required: false,
    defaultValue: 'json',
    options: { options: [{ label: 'JSON', value: 'json' }, { label: 'Markdown', value: 'markdown' }, { label: 'Text', value: 'text' }] },
  }),
  aiTemplateAllowedSections: Property.Array({ displayName: 'AI Template Allowed Sections', required: false }),
}

const validateConnectionAction = createAction({
  name: 'validate_connection',
  displayName: 'Validate Connection',
  description: 'Validate the Grain token with a minimal authenticated request.',
  requireAuth: true,
  props: {},
  async run(context) {
    return grainRequest(getAuth(context.auth), '/users', { method: 'POST' })
  },
})

const listRecordingsAction = createAction({
  name: 'list_recordings',
  displayName: 'List Recordings',
  description: 'List Grain recordings with official filters, pagination, and explicit transcript/highlight includes.',
  requireAuth: true,
  props: {
    ...recordingFilterProps,
    ...includeProps,
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
  },
  async run(context) {
    return grainRequest(getAuth(context.auth), '/recordings', { method: 'POST', body: listRecordingsBody(context.propsValue as JsonObject) })
  },
})

const findRecordingsAction = createAction({
  name: 'find_recordings',
  displayName: 'Find Recordings',
  description: 'Find Grain recordings by title, date, participant scope, team, source, media type, or meeting type.',
  requireAuth: true,
  props: {
    ...recordingFilterProps,
    ...includeProps,
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 10 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const hasFilter = Object.values(recordingFilter(props) ?? {}).some(hasValue)
    if (!hasFilter) throw new Error('At least one recording filter is required.')
    return grainRequest(getAuth(context.auth), '/recordings', { method: 'POST', body: listRecordingsBody(props) })
  },
})

const getRecordingAction = createAction({
  name: 'get_recording',
  displayName: 'Get Recording',
  description: 'Get a single Grain recording by ID, optionally including sensitive transcript or highlight content.',
  requireAuth: true,
  props: {
    recordingId: Property.ShortText({ displayName: 'Recording ID', required: true }),
    ...includeProps,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return grainRequest(getAuth(context.auth), `/recordings/${encodeSegment(String(props.recordingId))}`, {
      method: 'POST',
      body: cleanObject({ include: recordingIncludeObject(props) }),
    })
  },
})

const getTranscriptAction = createAction({
  name: 'get_recording_transcript',
  displayName: 'Get Recording Transcript',
  description: 'Get a Grain recording transcript as JSON, text, VTT, or SRT. Transcript content is requested only when this action runs.',
  requireAuth: true,
  props: {
    recordingId: Property.ShortText({ displayName: 'Recording ID', required: true }),
    format: Property.StaticDropdown({
      displayName: 'Format',
      required: false,
      defaultValue: 'json',
      options: {
        options: [
          { label: 'JSON', value: 'json' },
          { label: 'Plain Text', value: 'txt' },
          { label: 'WebVTT', value: 'vtt' },
          { label: 'SubRip', value: 'srt' },
        ],
      },
    }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { recordingId: string; format?: string }
    const format = props.format || 'json'
    const suffix = format === 'json' ? '/transcript' : `/transcript.${format}`
    return grainRequest(getAuth(context.auth), `/recordings/${encodeSegment(props.recordingId)}${suffix}`, { acceptText: format !== 'json' })
  },
})

const updateRecordingTitleAction = createAction({
  name: 'update_recording_title',
  displayName: 'Update Recording Title',
  description: 'Update the title for a Grain recording.',
  requireAuth: true,
  props: {
    recordingId: Property.ShortText({ displayName: 'Recording ID', required: true }),
    title: Property.ShortText({ displayName: 'Title', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { recordingId: string; title: string }
    return grainRequest(getAuth(context.auth), `/recordings/${encodeSegment(props.recordingId)}`, { method: 'PATCH', body: { title: props.title } })
  },
})

const addRecordingTagAction = createAction({
  name: 'add_recording_tag',
  displayName: 'Add Recording Tag',
  description: 'Add one official Grain tag to a recording.',
  requireAuth: true,
  props: {
    recordingId: Property.ShortText({ displayName: 'Recording ID', required: true }),
    tag: Property.ShortText({ displayName: 'Tag', description: 'Letters and numbers separated by dashes.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { recordingId: string; tag: string }
    return grainRequest(getAuth(context.auth), `/recordings/${encodeSegment(props.recordingId)}/tags`, { method: 'PUT', body: { tag: props.tag } })
  },
})

const listUsersAction = createAction({
  name: 'list_users',
  displayName: 'List Users',
  description: 'List Grain users visible to the token.',
  requireAuth: true,
  props: {},
  async run(context) {
    return grainRequest(getAuth(context.auth), '/users', { method: 'POST' })
  },
})

const listTeamsAction = createAction({
  name: 'list_teams',
  displayName: 'List Teams',
  description: 'List Grain teams visible to the token.',
  requireAuth: true,
  props: {},
  async run(context) {
    return grainRequest(getAuth(context.auth), '/teams', { method: 'POST' })
  },
})

const listMeetingTypesAction = createAction({
  name: 'list_meeting_types',
  displayName: 'List Meeting Types',
  description: 'List Grain meeting types for use in recording filters.',
  requireAuth: true,
  props: {},
  async run(context) {
    return grainRequest(getAuth(context.auth), '/meeting_types', { method: 'POST' })
  },
})

const listHooksAction = createAction({
  name: 'list_hooks',
  displayName: 'List Hooks',
  description: 'List Grain hooks for the token.',
  requireAuth: true,
  props: {
    hookType: Property.ShortText({ displayName: 'Hook Type', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return grainRequest(getAuth(context.auth), '/hooks', { method: 'POST', body: cleanObject({ filter: cleanObject({ hook_type: props.hookType }) }) })
  },
})

const hookEventOptions = [
  { label: 'Recording Added', value: 'recording_added' },
  { label: 'Recording Updated', value: 'recording_updated' },
  { label: 'Recording Deleted', value: 'recording_deleted' },
  { label: 'Highlight Added', value: 'highlight_added' },
  { label: 'Highlight Updated', value: 'highlight_updated' },
  { label: 'Highlight Deleted', value: 'highlight_deleted' },
  { label: 'Story Added', value: 'story_added' },
  { label: 'Story Updated', value: 'story_updated' },
  { label: 'Story Deleted', value: 'story_deleted' },
  { label: 'Upload Status', value: 'upload_status' },
]

const grainHookTrigger = createTrigger({
  name: 'hook_event',
  displayName: 'Hook Event',
  description: 'Create a Grain hook and receive recording, highlight, story, or upload events. Grain does not document a webhook signature header for this API version.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {
    hookType: Property.StaticDropdown({
      displayName: 'Hook Type',
      required: true,
      defaultValue: 'recording_added',
      options: { options: hookEventOptions },
    }),
    includeTranscript: Property.Checkbox({ displayName: 'Include Transcript', description: 'For highlight added or updated hooks only.', required: false, defaultValue: false }),
    includeSpeakers: Property.Checkbox({ displayName: 'Include Speakers', description: 'For highlight added or updated hooks only.', required: false, defaultValue: false }),
    ...includeProps,
  },
  sampleData: {
    type: 'recording_added',
    user_id: 'eeee1111-ff22-gg33-hh44-iiii55555555',
    data: {
      id: 'pppp6666-qq77-rr88-ss99-tttt00000000',
      title: 'All Hands',
      source: 'zoom',
      url: 'https://grain.com/share/recording/pppp6666-qq77-rr88-ss99-tttt00000000',
      media_type: 'video',
      start_datetime: '2025-01-01T09:30:00Z',
    },
  },
  async onEnable(context) {
    const props = context.propsValue as JsonObject
    const body = cleanObject({
      hook_type: props.hookType,
      hook_url: context.webhookUrl,
      include: String(props.hookType ?? '').startsWith('highlight_')
        ? highlightIncludeObject(props)
        : recordingIncludeObject(props),
    })
    const response = await grainRequest(getAuth(context.auth), '/hooks/create', { method: 'POST', body })
    await context.store.put('hookId', String((response as JsonObject).id ?? ''))
  },
  async onDisable(context) {
    const hookId = await context.store.get('hookId') as string | undefined
    if (hookId) {
      try {
        await grainRequest(getAuth(context.auth), `/hooks/${encodeSegment(hookId)}`, { method: 'DELETE' })
      } catch {
        // The hook may have been deleted in Grain.
      }
    }
    await context.store.delete('hookId')
  },
  async run(context) {
    const body = payloadBody(context as unknown as GrainContext)
    return [{ ...body, _dedupe_key: eventDedupeKey(body) }]
  },
})

export const grain = createPiece({
  displayName: 'Grain',
  description: 'Meeting recording, transcript, highlight, and hook automation for Grain workspaces.',
  logoUrl: 'https://grain.com/favicon.ico',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY, PieceCategory.ARTIFICIAL_INTELLIGENCE],
  auth: grainAuth,
  actions: [
    validateConnectionAction,
    listRecordingsAction,
    findRecordingsAction,
    getRecordingAction,
    getTranscriptAction,
    updateRecordingTitleAction,
    addRecordingTagAction,
    listUsersAction,
    listTeamsAction,
    listMeetingTypesAction,
    listHooksAction,
  ],
  triggers: [grainHookTrigger],
})
