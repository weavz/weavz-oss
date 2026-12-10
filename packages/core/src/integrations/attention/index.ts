import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type AttentionAuth = {
  apiKey: string
}

type JsonObject = Record<string, unknown>

type AttentionContext = {
  auth?: unknown
  propsValue: JsonObject
  store?: {
    get(key: string): Promise<unknown>
    put(key: string, value: unknown): Promise<void>
    delete(key: string): Promise<void>
  }
}

const BASE_URL = 'https://api.attention.tech/v2'

// Official Attention docs checked 2026-06-21:
// https://docs.attention.com/api-authentication
// https://docs.attention.com/api-reference/conversation/list-conversations-optimized
// https://docs.attention.com/api-reference/conversation/get-conversation
// https://docs.attention.com/api-reference/team/list-teams
// https://docs.attention.com/api-reference/user/list-users
// https://docs.attention.com/api-reference/calendar/list-calendar-events

const authDescription = `
## Attention API setup

Create an organization API key in Attention settings, then paste it here. Attention API keys are sent as bearer tokens and require an Attention admin to create.
`

export const attentionAuth = PieceAuth.CustomAuth({
  required: true,
  description: authDescription,
  props: {
    apiKey: PieceAuth.SecretText({
      displayName: 'API Key',
      description: 'Attention organization API key.',
      required: true,
    }),
  },
  validate: async ({ auth }) => {
    try {
      await attentionRequest(getAuth(auth), '/conversations/list', { query: { page: 1, size: 1 } })
      return { valid: true }
    } catch (error) {
      return {
        valid: false,
        error: `Failed to validate Attention API key: ${error instanceof Error ? error.message : 'Unknown error'}`,
      }
    }
  },
})

function getAuth(auth: unknown): AttentionAuth {
  if (typeof auth === 'string') return { apiKey: auth }
  const value = auth && typeof auth === 'object' && 'props' in auth
    ? (auth as { props?: AttentionAuth }).props
    : auth as AttentionAuth | undefined
  if (!value?.apiKey) throw new Error('Attention API key is required.')
  return value
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function objectValue(value: unknown): JsonObject | undefined {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as JsonObject
  return undefined
}

function addQuery(params: URLSearchParams, key: string, value: unknown) {
  if (Array.isArray(value)) {
    for (const item of value) {
      if (hasValue(item)) params.append(key, String(item))
    }
    return
  }
  if (hasValue(value)) params.set(key, String(value))
}

function appendQuery(path: string, query?: JsonObject): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query ?? {})) addQuery(params, key, value)
  const qs = params.toString()
  return qs ? `${path}${path.includes('?') ? '&' : '?'}${qs}` : path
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

async function attentionRequest(auth: AttentionAuth, path: string, options: { method?: string; query?: JsonObject; body?: JsonObject } = {}) {
  if (!path.startsWith('/')) throw new Error('Attention API path must start with /.')
  const response = await fetch(`${BASE_URL}${appendQuery(path, options.query)}`, {
    method: options.method ?? 'GET',
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${auth.apiKey}`,
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(options.body ? { body: JSON.stringify(options.body) } : {}),
  })

  const text = await response.text()
  let parsed: unknown = {}
  if (text) {
    try {
      parsed = JSON.parse(text)
    } catch {
      parsed = { body: text }
    }
  }

  if (!response.ok) {
    const object = objectValue(parsed)
    const message = String(object?.message ?? object?.error ?? (text || response.statusText))
    throw new Error(`Attention API error (${response.status}): ${message}`)
  }

  return parsed
}

function conversationQuery(props: JsonObject): JsonObject {
  return cleanObject({
    fromDateTime: props.fromDateTime,
    toDateTime: props.toDateTime,
    page: props.page ?? 1,
    size: Math.max(1, Math.min(50, Math.trunc(Number(props.size ?? 25)))),
    'filter[owner.id]': props.ownerIds,
    'filter[owner.email]': props.ownerEmails,
    'filter[title]': props.title,
    'filter[participants.email]': props.participantEmails,
    'filter[external_opportunity.id]': props.externalOpportunityIds,
    'filter[team.id]': props.teamIds,
    'filter[hide_internal]': props.hideInternal,
    'filter[hide_non_analyzed]': props.hideNonAnalyzed,
    'filter[hide_pending]': props.hidePending,
    'filter[hide_transcript]': props.hideTranscript,
    'filter[hide_failed]': props.hideFailed,
    'filter[include_internal_participants]': props.includeInternalParticipants,
    'filter[include_zoom_metadata]': props.includeZoomMetadata,
    'filter[include_import_metadata]': props.includeImportMetadata,
    detailedTranscript: props.detailedTranscript,
    withCrmRecords: props.withCrmRecords,
    withIntelligenceItems: props.withIntelligenceItems,
  })
}

function conversationId(item: JsonObject): string {
  const attrs = objectValue(item.attributes)
  return String(item.id ?? attrs?.uuid ?? attrs?.id ?? attrs?.externalId ?? JSON.stringify(item).slice(0, 100))
}

function conversationMarker(item: JsonObject): string {
  const attrs = objectValue(item.attributes) ?? item
  return String(attrs.updatedAt ?? attrs.finishedAt ?? attrs.createdAt ?? attrs.transcriptStatus ?? attrs.videoStatus ?? '')
}

async function pollNewConversations(context: AttentionContext) {
  if (!context.store) throw new Error('Polling store is unavailable.')
  const auth = getAuth(context.auth)
  const props = context.propsValue
  const response = await attentionRequest(auth, '/conversations/list', { query: conversationQuery(props) })
  const data = Array.isArray(objectValue(response)?.data) ? objectValue(response)!.data as JsonObject[] : []
  const previous = objectValue(await context.store.get('attentionConversationSeen')) ?? {}
  const next: Record<string, string> = {}
  const events: JsonObject[] = []

  for (const item of data) {
    const id = conversationId(item)
    const marker = conversationMarker(item)
    next[id] = marker
    if (!previous[id]) events.push({ ...item, _dedupe_key: `attention:conversation:${id}:${marker}` })
  }

  await context.store.put('attentionConversationSeen', { ...previous, ...next })
  return Object.keys(previous).length === 0 ? [] : events
}

const validateConnectionAction = createAction({
  name: 'validate_connection',
  displayName: 'Validate Connection',
  description: 'Validate the Attention API key with a minimal conversations request.',
  requireAuth: true,
  props: {},
  async run(context) {
    return attentionRequest(getAuth(context.auth), '/conversations/list', { query: { page: 1, size: 1 } })
  },
})

const listConversationsAction = createAction({
  name: 'list_conversations',
  displayName: 'List Conversations',
  description: 'List Attention conversations with optimized pagination and explicit transcript/intelligence includes.',
  requireAuth: true,
  props: {
    fromDateTime: Property.ShortText({ displayName: 'From Date Time', description: 'ISO 8601 timestamp.', required: false }),
    toDateTime: Property.ShortText({ displayName: 'To Date Time', description: 'ISO 8601 timestamp.', required: false }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    size: Property.Number({ displayName: 'Page Size', description: 'Maximum 50.', required: false, defaultValue: 25 }),
    ownerIds: Property.Array({ displayName: 'Owner IDs', required: false }),
    ownerEmails: Property.Array({ displayName: 'Owner Emails', required: false }),
    title: Property.ShortText({ displayName: 'Title Contains', required: false }),
    participantEmails: Property.Array({ displayName: 'Participant Emails', required: false }),
    externalOpportunityIds: Property.Array({ displayName: 'External Opportunity IDs', required: false }),
    teamIds: Property.Array({ displayName: 'Team IDs', required: false }),
    hideInternal: Property.Checkbox({ displayName: 'Hide Internal', required: false }),
    hideNonAnalyzed: Property.Checkbox({ displayName: 'Hide Non-Analyzed', required: false, defaultValue: true }),
    hidePending: Property.Checkbox({ displayName: 'Hide Pending', required: false, defaultValue: true }),
    hideTranscript: Property.Checkbox({ displayName: 'Hide Without Transcript', required: false }),
    hideFailed: Property.Checkbox({ displayName: 'Hide Failed', required: false, defaultValue: true }),
    includeInternalParticipants: Property.Checkbox({ displayName: 'Include Internal Participants', required: false }),
    includeZoomMetadata: Property.Checkbox({ displayName: 'Include Zoom Metadata', required: false }),
    includeImportMetadata: Property.Checkbox({ displayName: 'Include Import Metadata', required: false }),
    detailedTranscript: Property.Checkbox({ displayName: 'Include Detailed Transcript', description: 'Explicitly include detailed transcript fields.', required: false, defaultValue: false }),
    withCrmRecords: Property.Checkbox({ displayName: 'Include CRM Records', required: false, defaultValue: false }),
    withIntelligenceItems: Property.Checkbox({ displayName: 'Include Intelligence Items', required: false, defaultValue: false }),
  },
  async run(context) {
    return attentionRequest(getAuth(context.auth), '/conversations/list', { query: conversationQuery(context.propsValue as JsonObject) })
  },
})

const getConversationAction = createAction({
  name: 'get_conversation',
  displayName: 'Get Conversation',
  description: 'Get one Attention conversation by ID with optional detailed transcript and intelligence fields.',
  requireAuth: true,
  props: {
    conversationId: Property.ShortText({ displayName: 'Conversation ID', required: true }),
    detailedTranscript: Property.Checkbox({ displayName: 'Include Detailed Transcript', required: false, defaultValue: false }),
    withCrmRecords: Property.Checkbox({ displayName: 'Include CRM Records', required: false, defaultValue: false }),
    withIntelligenceItems: Property.Checkbox({ displayName: 'Include Intelligence Items', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return attentionRequest(getAuth(context.auth), `/conversations/${encodeSegment(String(props.conversationId))}`, {
      query: cleanObject({
        detailedTranscript: props.detailedTranscript,
        withCrmRecords: props.withCrmRecords,
        withIntelligenceItems: props.withIntelligenceItems,
      }),
    })
  },
})

const getConversationByExternalIdAction = createAction({
  name: 'get_conversation_by_external_id',
  displayName: 'Get Conversation By External ID',
  description: 'Look up an Attention conversation using an external ID.',
  requireAuth: true,
  props: {
    externalId: Property.ShortText({ displayName: 'External ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { externalId: string }
    return attentionRequest(getAuth(context.auth), `/conversations/by-external-id/${encodeSegment(props.externalId)}`)
  },
})

const updateConversationTitleAction = createAction({
  name: 'update_conversation_title',
  displayName: 'Update Conversation Title',
  description: 'Change the title of an Attention conversation.',
  requireAuth: true,
  props: {
    conversationId: Property.ShortText({ displayName: 'Conversation ID', required: true }),
    title: Property.ShortText({ displayName: 'Title', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { conversationId: string; title: string }
    return attentionRequest(getAuth(context.auth), `/conversations/${encodeSegment(props.conversationId)}`, {
      method: 'PUT',
      body: { title: props.title },
    })
  },
})

const changeConversationPrivacyAction = createAction({
  name: 'change_conversation_privacy',
  displayName: 'Change Conversation Privacy',
  description: 'Set an Attention conversation privacy state to private or public.',
  requireAuth: true,
  props: {
    conversationId: Property.ShortText({ displayName: 'Conversation ID', required: true }),
    privacy: Property.StaticDropdown({
      displayName: 'Privacy',
      required: true,
      options: {
        options: [
          { label: 'Public', value: 'public' },
          { label: 'Private', value: 'private' },
        ],
      },
    }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { conversationId: string; privacy: 'public' | 'private' }
    return attentionRequest(getAuth(context.auth), `/conversations/${encodeSegment(props.conversationId)}/change_privacy`, {
      method: 'PUT',
      query: { privacy: props.privacy },
    })
  },
})

const archiveConversationAction = createAction({
  name: 'archive_conversation',
  displayName: 'Archive Conversation',
  description: 'Archive an Attention conversation by ID.',
  requireAuth: true,
  props: {
    conversationId: Property.ShortText({ displayName: 'Conversation ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { conversationId: string }
    return attentionRequest(getAuth(context.auth), `/conversations/${encodeSegment(props.conversationId)}`, { method: 'DELETE' })
  },
})

const generateMediaDownloadUrlAction = createAction({
  name: 'generate_media_download_url',
  displayName: 'Generate Media Download URL',
  description: 'Generate an Attention conversation media download URL.',
  requireAuth: true,
  props: {
    conversationId: Property.ShortText({ displayName: 'Conversation ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { conversationId: string }
    return attentionRequest(getAuth(context.auth), `/conversations/${encodeSegment(props.conversationId)}/media/download`, { method: 'POST' })
  },
})

const listTeamsAction = createAction({
  name: 'list_teams',
  displayName: 'List Teams',
  description: 'List Attention teams.',
  requireAuth: true,
  props: {},
  async run(context) {
    return attentionRequest(getAuth(context.auth), '/teams')
  },
})

const listUsersAction = createAction({
  name: 'list_users',
  displayName: 'List Users',
  description: 'List Attention users and their team/role metadata.',
  requireAuth: true,
  props: {},
  async run(context) {
    return attentionRequest(getAuth(context.auth), '/users')
  },
})

const listCalendarEventsAction = createAction({
  name: 'list_calendar_events',
  displayName: 'List Calendar Events',
  description: 'List paginated calendar events for an Attention user.',
  requireAuth: true,
  props: {
    userUuid: Property.ShortText({ displayName: 'User UUID', required: true }),
    dateFrom: Property.ShortText({ displayName: 'Date From', description: 'ISO 8601 datetime.', required: false }),
    dateTo: Property.ShortText({ displayName: 'Date To', description: 'ISO 8601 datetime.', required: false }),
    page: Property.Number({ displayName: 'Page', required: true, defaultValue: 1 }),
    size: Property.Number({ displayName: 'Page Size', required: true, defaultValue: 25 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return attentionRequest(getAuth(context.auth), `/calendar_events/${encodeSegment(String(props.userUuid))}`, {
      query: cleanObject({ dateFrom: props.dateFrom, dateTo: props.dateTo, page: props.page, size: props.size }),
    })
  },
})

const newConversationTrigger = createTrigger({
  name: 'new_conversation',
  displayName: 'New Conversation',
  description: 'Poll Attention conversations and trigger for newly visible conversations after the first baseline run.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    fromDateTime: Property.ShortText({ displayName: 'From Date Time', required: false }),
    toDateTime: Property.ShortText({ displayName: 'To Date Time', required: false }),
    size: Property.Number({ displayName: 'Page Size', description: 'Maximum 50.', required: false, defaultValue: 25 }),
    ownerEmails: Property.Array({ displayName: 'Owner Emails', required: false }),
    participantEmails: Property.Array({ displayName: 'Participant Emails', required: false }),
    teamIds: Property.Array({ displayName: 'Team IDs', required: false }),
    hideInternal: Property.Checkbox({ displayName: 'Hide Internal', required: false }),
    hideNonAnalyzed: Property.Checkbox({ displayName: 'Hide Non-Analyzed', required: false, defaultValue: true }),
    hidePending: Property.Checkbox({ displayName: 'Hide Pending', required: false, defaultValue: true }),
    hideTranscript: Property.Checkbox({ displayName: 'Hide Without Transcript', required: false }),
    hideFailed: Property.Checkbox({ displayName: 'Hide Failed', required: false, defaultValue: true }),
    detailedTranscript: Property.Checkbox({ displayName: 'Include Detailed Transcript', required: false, defaultValue: false }),
    withCrmRecords: Property.Checkbox({ displayName: 'Include CRM Records', required: false, defaultValue: false }),
    withIntelligenceItems: Property.Checkbox({ displayName: 'Include Intelligence Items', required: false, defaultValue: false }),
  },
  sampleData: {
    type: 'conversations',
    id: 'conv-uuid-123',
    attributes: {
      title: 'Q1 Deal Review - Acme Corp',
      createdAt: '2024-03-18T10:00:00Z',
      finishedAt: '2024-03-18T10:45:00Z',
      transcriptStatus: 'completed',
    },
  },
  async onEnable(context) {
    await pollNewConversations(context as unknown as AttentionContext)
  },
  async onDisable(context) {
    await context.store.delete('attentionConversationSeen')
  },
  async run(context) {
    return pollNewConversations(context as unknown as AttentionContext)
  },
})

export const attention = createPiece({
  displayName: 'Attention',
  description: 'Revenue conversation intelligence, transcripts, teams, users, calendar events, and conversation updates.',
  logoUrl: 'https://attention.com/favicon.ico',
  authors: [],
  categories: [PieceCategory.SALES_AND_CRM, PieceCategory.ARTIFICIAL_INTELLIGENCE],
  auth: attentionAuth,
  actions: [
    validateConnectionAction,
    listConversationsAction,
    getConversationAction,
    getConversationByExternalIdAction,
    updateConversationTitleAction,
    changeConversationPrivacyAction,
    archiveConversationAction,
    generateMediaDownloadUrlAction,
    listTeamsAction,
    listUsersAction,
    listCalendarEventsAction,
  ],
  triggers: [newConversationTrigger],
})
