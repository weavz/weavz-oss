import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type FathomAuth = {
  apiKey: string
}

type JsonObject = Record<string, unknown>

type FathomContext = {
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

const BASE_URL = 'https://api.fathom.ai/external/v1'

// Official Fathom API docs checked 2026-06-19:
// https://developers.fathom.ai/
// https://developers.fathom.ai/quickstart
// https://developers.fathom.ai/api-reference/openapi.yaml
// https://developers.fathom.ai/api-reference/meetings/list-meetings
// https://developers.fathom.ai/api-reference/meetings/list-meeting-types
// https://developers.fathom.ai/api-reference/recordings/get-summary
// https://developers.fathom.ai/api-reference/recordings/get-transcript
// https://developers.fathom.ai/api-reference/teams/list-teams
// https://developers.fathom.ai/api-reference/team-members/list-team-members
// https://developers.fathom.ai/webhooks
// https://developers.fathom.ai/api-reference/webhooks/create-a-webhook
// https://developers.fathom.ai/api-reference/webhook-payloads/new-meeting-content-ready
// API version anchor: OpenAPI 3.1.1, spec info.version 1.0.0, base path /external/v1.

const authMarkdown = `
## Fathom API setup

Create an API key from the API Access section of your Fathom User Settings and paste it here.

API keys are scoped to the user who creates them. They can access meetings recorded by that user or shared with that user/team, according to Fathom view permissions. This integration uses API-key auth and does not ask for OAuth client credentials.
`

export const fathomAuth = PieceAuth.CustomAuth({
  required: true,
  description: authMarkdown,
  props: {
    apiKey: PieceAuth.SecretText({
      displayName: 'API Key',
      description: 'Fathom API key. Sent as the X-Api-Key request header.',
      required: true,
    }),
  },
  validate: async ({ auth }) => {
    try {
      await fathomRequest(getAuth(auth), '/meetings')
      return { valid: true }
    } catch (error) {
      return {
        valid: false,
        error: `Failed to validate Fathom API key: ${error instanceof Error ? error.message : 'Unknown error'}`,
      }
    }
  },
})

function getAuth(auth: unknown): FathomAuth {
  if (typeof auth === 'string') return { apiKey: auth }
  const value = auth && typeof auth === 'object' && 'props' in auth
    ? (auth as { props?: FathomAuth }).props
    : auth as FathomAuth | undefined
  if (!value?.apiKey) throw new Error('Fathom API key is required.')
  return value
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

function addParam(params: URLSearchParams, key: string, value: unknown) {
  if (Array.isArray(value)) {
    for (const item of value) {
      if (hasValue(item)) params.append(key, String(item))
    }
    return
  }
  if (hasValue(value)) params.set(key, String(value))
}

function queryString(params: URLSearchParams): string {
  const query = params.toString()
  return query ? `?${query}` : ''
}

function appendQuery(path: string, queryParams?: JsonObject): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(queryParams ?? {})) addParam(params, key, value)
  return `${path}${queryString(params)}`
}

function cleanBody(values: JsonObject): JsonObject {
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

async function fathomRequest(auth: FathomAuth, path: string, method = 'GET', body?: JsonObject, queryParams?: JsonObject): Promise<JsonObject> {
  const response = await fetch(`${BASE_URL}${appendQuery(path, queryParams)}`, {
    method,
    headers: {
      Accept: 'application/json',
      'X-Api-Key': auth.apiKey,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })

  const text = await response.text()
  let parsed: JsonObject = {}
  if (text) {
    try {
      parsed = JSON.parse(text) as JsonObject
    } catch {
      parsed = { body: text }
    }
  }

  if (!response.ok) {
    const message = String(parsed.message ?? parsed.error ?? (text || response.statusText))
    throw new Error(`Fathom API error (${response.status}): ${message}`)
  }

  return parsed
}

function meetingQuery(props: JsonObject): JsonObject {
  return cleanBody({
    'calendar_invitees_domains[]': stringArray(props.calendarInviteeDomains),
    calendar_invitees_domains_type: props.calendarInviteeDomainsType,
    created_after: props.createdAfter,
    created_before: props.createdBefore,
    cursor: props.cursor,
    include_action_items: props.includeActionItems,
    include_crm_matches: props.includeCrmMatches,
    include_highlights: props.includeHighlights,
    include_summary: props.includeSummary,
    include_transcript: props.includeTranscript,
    meeting_type: props.meetingType,
    'recorded_by[]': stringArray(props.recordedBy),
    'teams[]': stringArray(props.teams),
  })
}

function webhookBody(context: FathomContext): JsonObject {
  const payload = objectValue(context.payload)
  return objectValue(payload?.body) ?? payload ?? {}
}

function webhookRecordingId(body: JsonObject): string {
  return String(body.recording_id ?? body.recordingId ?? '')
}

function webhookRecordedByEmail(body: JsonObject): string {
  return String(objectValue(body.recorded_by)?.email ?? objectValue(body.recordedBy)?.email ?? '')
}

function webhookDedupeKey(body: JsonObject): string {
  const id = webhookRecordingId(body) || String(body.url ?? body.share_url ?? JSON.stringify(body).slice(0, 120))
  const marker = String(body.created_at ?? body.recording_end_time ?? body.recording_start_time ?? '')
  return `fathom:newMeeting:${id}:${marker}`
}

function filterWebhook(body: JsonObject, props: { recordingId?: string; recordedByEmail?: string; meetingType?: string }) {
  if (props.recordingId && webhookRecordingId(body) !== props.recordingId) return false
  if (props.recordedByEmail && webhookRecordedByEmail(body) !== props.recordedByEmail) return false
  if (props.meetingType && String(body.meeting_type ?? '') !== props.meetingType) return false
  return true
}

function includeAtLeastOneWebhookField(body: JsonObject) {
  return body.include_transcript === true
    || body.include_crm_matches === true
    || body.include_summary === true
    || body.include_action_items === true
}

const calendarDomainsTypeOptions = {
  options: [
    { label: 'All', value: 'all' },
    { label: 'Only Internal', value: 'only_internal' },
    { label: 'One Or More External', value: 'one_or_more_external' },
  ],
}

const meetingFilterProps = {
  calendarInviteeDomains: Property.Array({
    displayName: 'Calendar Invitee Domains',
    description: 'Exact company domains to match, for example acme.com.',
    required: false,
  }),
  calendarInviteeDomainsType: Property.StaticDropdown({
    displayName: 'Invitee Domain Type',
    required: false,
    defaultValue: 'all',
    options: calendarDomainsTypeOptions,
  }),
  createdAfter: Property.ShortText({ displayName: 'Created After', description: 'ISO 8601 timestamp.', required: false }),
  createdBefore: Property.ShortText({ displayName: 'Created Before', description: 'ISO 8601 timestamp.', required: false }),
  cursor: Property.ShortText({ displayName: 'Cursor', description: 'Pagination cursor from next_cursor.', required: false }),
  meetingType: Property.ShortText({ displayName: 'Meeting Type', description: 'Use List Meeting Types to discover valid names.', required: false }),
  recordedBy: Property.Array({
    displayName: 'Recorded By Emails',
    description: 'Emails of users who recorded meetings.',
    required: false,
  }),
  teams: Property.Array({
    displayName: 'Teams',
    description: 'Team names to filter by.',
    required: false,
  }),
  includeSummary: Property.Checkbox({ displayName: 'Include Summary', required: false, defaultValue: false }),
  includeTranscript: Property.Checkbox({ displayName: 'Include Transcript', required: false, defaultValue: false }),
  includeActionItems: Property.Checkbox({ displayName: 'Include Action Items', required: false, defaultValue: false }),
  includeCrmMatches: Property.Checkbox({ displayName: 'Include CRM Matches', required: false, defaultValue: false }),
  includeHighlights: Property.Checkbox({ displayName: 'Include Highlights', required: false, defaultValue: false }),
}

const webhookFilterProps = {
  recordingId: Property.ShortText({ displayName: 'Recording ID', required: false }),
  recordedByEmail: Property.ShortText({ displayName: 'Recorded By Email', required: false }),
  meetingType: Property.ShortText({ displayName: 'Meeting Type', required: false }),
}

const validateConnectionAction = createAction({
  name: 'validate_connection',
  displayName: 'Validate Connection',
  description: 'Validate the Fathom API key with a minimal authenticated request.',
  requireAuth: true,
  props: {},
  async run(context) {
    return fathomRequest(getAuth(context.auth), '/meetings')
  },
})

const listMeetingsAction = createAction({
  name: 'list_meetings',
  displayName: 'List Meetings',
  description: 'List Fathom meetings with official filters, cursor pagination, and optional transcript/summary/action item fields.',
  requireAuth: true,
  props: meetingFilterProps,
  async run(context) {
    return fathomRequest(getAuth(context.auth), '/meetings', 'GET', undefined, meetingQuery(context.propsValue as JsonObject))
  },
})

const findMeetingsAction = createAction({
  name: 'find_meetings',
  displayName: 'Find Meetings',
  description: 'Find Fathom meetings by date range, recorder, team, meeting type, or invitee domain.',
  requireAuth: true,
  props: {
    ...meetingFilterProps,
    includeSummary: Property.Checkbox({ displayName: 'Include Summary', required: false, defaultValue: true }),
    includeActionItems: Property.Checkbox({ displayName: 'Include Action Items', required: false, defaultValue: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const hasFilter = [
      props.createdAfter,
      props.createdBefore,
      props.meetingType,
      props.recordedBy,
      props.teams,
      props.calendarInviteeDomains,
    ].some((value) => Array.isArray(value) ? value.length > 0 : hasValue(value))
    if (!hasFilter) throw new Error('At least one filter is required to find meetings.')
    return fathomRequest(getAuth(context.auth), '/meetings', 'GET', undefined, meetingQuery(props))
  },
})

const getRecordingSummaryAction = createAction({
  name: 'get_recording_summary',
  displayName: 'Get Recording Summary',
  description: 'Get the Fathom AI summary for a recording directly as JSON.',
  requireAuth: true,
  props: {
    recordingId: Property.Number({ displayName: 'Recording ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { recordingId: number }
    return fathomRequest(getAuth(context.auth), `/recordings/${encodeSegment(props.recordingId)}/summary`)
  },
})

const getRecordingTranscriptAction = createAction({
  name: 'get_recording_transcript',
  displayName: 'Get Recording Transcript',
  description: 'Get the speaker-attributed transcript for a Fathom recording directly as JSON.',
  requireAuth: true,
  props: {
    recordingId: Property.Number({ displayName: 'Recording ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { recordingId: number }
    return fathomRequest(getAuth(context.auth), `/recordings/${encodeSegment(props.recordingId)}/transcript`)
  },
})

const listMeetingTypesAction = createAction({
  name: 'list_meeting_types',
  displayName: 'List Meeting Types',
  description: 'List Fathom meeting type names and statuses for use with meeting filters.',
  requireAuth: true,
  props: {
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { cursor?: string }
    return fathomRequest(getAuth(context.auth), '/meeting_types', 'GET', undefined, { cursor: props.cursor })
  },
})

const listTeamsAction = createAction({
  name: 'list_teams',
  displayName: 'List Teams',
  description: 'List Fathom teams visible to the API key.',
  requireAuth: true,
  props: {
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { cursor?: string }
    return fathomRequest(getAuth(context.auth), '/teams', 'GET', undefined, { cursor: props.cursor })
  },
})

const listTeamMembersAction = createAction({
  name: 'list_team_members',
  displayName: 'List Team Members',
  description: 'List Fathom team members, optionally filtered by team name.',
  requireAuth: true,
  props: {
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
    team: Property.ShortText({ displayName: 'Team', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { cursor?: string; team?: string }
    return fathomRequest(getAuth(context.auth), '/team_members', 'GET', undefined, { cursor: props.cursor, team: props.team })
  },
})

const webhookEventReceivedTrigger = createTrigger({
  name: 'webhook_event_received',
  displayName: 'Webhook Event Received',
  description: 'Receive Fathom new-meeting-content webhook payloads from a manually configured Fathom webhook.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: webhookFilterProps,
  sampleData: {
    recording_id: 123456789,
    title: 'Quarterly Business Review',
    meeting_title: 'QBR 2025 Q1',
    meeting_type: 'Quarterly Business Review',
    url: 'https://fathom.video/xyz123',
    share_url: 'https://fathom.video/share/xyz123',
    created_at: '2025-03-01T17:01:30Z',
    default_summary: { template_name: 'general', markdown_formatted: '## Summary\nWe reviewed Q1 OKRs.' },
    action_items: [{ description: 'Email revised proposal to client', completed: false }],
  },
  async onEnable(context) {
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    const props = context.propsValue as unknown as { recordingId?: string; recordedByEmail?: string; meetingType?: string }
    const body = webhookBody(context as unknown as FathomContext)
    if (!filterWebhook(body, props)) return []
    return [{ ...body, _dedupe_key: webhookDedupeKey(body) }]
  },
})

const newMeetingContentReadyTrigger = createTrigger({
  name: 'new_meeting_content_ready',
  displayName: 'New Meeting Content Ready',
  description: 'Automatically create a Fathom webhook and trigger when new meeting content is ready. Signature verification requires raw request bodies and is not performed by this trigger runtime.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {
    triggeredFor: Property.StaticMultiSelectDropdown({
      displayName: 'Trigger For',
      description: 'Which Fathom recordings should trigger the webhook.',
      required: true,
      options: {
        options: [
          { label: 'My Recordings', value: 'my_recordings' },
          { label: 'Shared External Recordings', value: 'shared_external_recordings' },
          { label: 'My Shared With Team Recordings', value: 'my_shared_with_team_recordings' },
          { label: 'Shared Team Recordings', value: 'shared_team_recordings' },
        ],
      },
    }),
    includeSummary: Property.Checkbox({ displayName: 'Include Summary', required: false, defaultValue: true }),
    includeTranscript: Property.Checkbox({ displayName: 'Include Transcript', required: false, defaultValue: true }),
    includeActionItems: Property.Checkbox({ displayName: 'Include Action Items', required: false, defaultValue: true }),
    includeCrmMatches: Property.Checkbox({ displayName: 'Include CRM Matches', required: false, defaultValue: false }),
    ...webhookFilterProps,
  },
  sampleData: webhookEventReceivedTrigger.sampleData,
  async onEnable(context) {
    const props = context.propsValue as unknown as {
      triggeredFor?: string[]
      includeSummary?: boolean
      includeTranscript?: boolean
      includeActionItems?: boolean
      includeCrmMatches?: boolean
    }
    const triggeredFor = stringArray(props.triggeredFor)
    if (!triggeredFor.length) throw new Error('At least one Fathom trigger scope must be selected.')
    const body = {
      destination_url: context.webhookUrl,
      triggered_for: triggeredFor,
      include_action_items: props.includeActionItems !== false,
      include_crm_matches: props.includeCrmMatches === true,
      include_summary: props.includeSummary !== false,
      include_transcript: props.includeTranscript !== false,
    }
    if (!includeAtLeastOneWebhookField(body)) throw new Error('At least one Fathom webhook content field must be included.')
    const response = await fathomRequest(getAuth(context.auth), '/webhooks', 'POST', body)
    await context.store.put('webhookId', String(response.id ?? ''))
  },
  async onDisable(context) {
    const webhookId = await context.store.get('webhookId') as string | undefined
    if (webhookId) {
      try {
        await fathomRequest(getAuth(context.auth), `/webhooks/${encodeSegment(webhookId)}`, 'DELETE')
      } catch {
        // Fathom webhook may already have been removed from settings.
      }
    }
    await context.store.delete('webhookId')
  },
  async run(context) {
    const props = context.propsValue as unknown as { recordingId?: string; recordedByEmail?: string; meetingType?: string }
    const body = webhookBody(context as unknown as FathomContext)
    if (!filterWebhook(body, props)) return []
    return [{ ...body, _dedupe_key: webhookDedupeKey(body) }]
  },
})

export const fathom = createPiece({
  displayName: 'Fathom',
  description: 'AI meeting assistant for recordings, summaries, transcripts, teams, and meeting webhooks.',
  logoUrl: 'https://cdn.prod.website-files.com/6899da9beccbdbe92be49b5d/68e7961f4ff1cd5e326512f7_logo-wordmark-new.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY, PieceCategory.ARTIFICIAL_INTELLIGENCE],
  auth: fathomAuth,
  actions: [
    validateConnectionAction,
    listMeetingsAction,
    findMeetingsAction,
    getRecordingSummaryAction,
    getRecordingTranscriptAction,
    listMeetingTypesAction,
    listTeamsAction,
    listTeamMembersAction,
  ],
  triggers: [
    webhookEventReceivedTrigger,
    newMeetingContentReadyTrigger,
  ],
})
