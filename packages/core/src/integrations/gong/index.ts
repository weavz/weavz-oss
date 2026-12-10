import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type JsonObject = Record<string, unknown>

type GongAuth = {
  accessKey: string
  accessKeySecret: string
}

const BASE_URL = 'https://api.gong.io/v2'

// Official Gong docs checked 2026-06-21:
// https://help.gong.io/docs/what-the-gong-api-provides
// https://help.gong.io/docs/receive-access-to-the-api
// https://help.gong.io/apidocs/retrieve-scorecards-details-v2settingsscorecards
// API version: Gong Public API v2.

function getAuth(auth: unknown): GongAuth {
  const value = auth && typeof auth === 'object' && 'props' in auth
    ? (auth as { props?: GongAuth }).props
    : auth as GongAuth | undefined
  if (!value?.accessKey?.trim()) throw new Error('Gong access key is required.')
  if (!value?.accessKeySecret?.trim()) throw new Error('Gong access key secret is required.')
  return { accessKey: value.accessKey.trim(), accessKeySecret: value.accessKeySecret.trim() }
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function encodeSegment(value: unknown, label: string): string {
  const segment = String(value ?? '').trim()
  if (!segment || segment === '.' || segment === '..' || /[\/\\?#\0]/.test(segment)) {
    throw new Error(`Gong ${label} must be a single path segment.`)
  }
  return encodeURIComponent(segment)
}

function cleanObject(values: JsonObject): JsonObject {
  const cleaned: JsonObject = {}
  for (const [key, value] of Object.entries(values)) {
    if (!hasValue(value)) continue
    if (Array.isArray(value) && value.length === 0) continue
    cleaned[key] = value
  }
  return cleaned
}

function appendQuery(url: URL, query?: JsonObject) {
  for (const [key, value] of Object.entries(query ?? {})) {
    if (!hasValue(value)) continue
    url.searchParams.set(key, String(value))
  }
}

function basicAuth(auth: GongAuth): string {
  return btoa(`${auth.accessKey}:${auth.accessKeySecret}`)
}

async function parseResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return { success: true, status: response.status }
  try {
    return JSON.parse(text) as unknown
  } catch {
    return text
  }
}

function errorMessage(payload: unknown, fallback: string): string {
  if (!payload || typeof payload !== 'object') return String(payload || fallback)
  const requestId = (payload as JsonObject).requestId
  const value = (payload as JsonObject).message ?? (payload as JsonObject).error ?? (payload as JsonObject).errors
  const message = typeof value === 'string' && value ? value : fallback
  return requestId ? `${message} (requestId: ${requestId})` : message
}

async function gongRequest(authInput: unknown, path: string, options: { method?: string; query?: JsonObject; body?: unknown } = {}): Promise<unknown> {
  const method = options.method ?? 'GET'
  const auth = getAuth(authInput)
  const url = new URL(`${BASE_URL}${path}`)
  appendQuery(url, options.query)
  const response = await fetch(url.toString(), {
    method,
    headers: {
      Accept: 'application/json',
      Authorization: `Basic ${basicAuth(auth)}`,
      ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(options.body !== undefined && method !== 'GET' ? { body: JSON.stringify(options.body) } : {}),
  })
  const parsed = await parseResponse(response)
  if (!response.ok) throw new Error(`Gong API error (${response.status}): ${errorMessage(parsed, response.statusText)}`)
  return parsed
}

function dateRangeProps() {
  return {
    fromDateTime: Property.ShortText({ displayName: 'From Date Time', description: 'ISO 8601 timestamp. Use a narrow date range to stay within Gong rate limits.', required: true }),
    toDateTime: Property.ShortText({ displayName: 'To Date Time', description: 'ISO 8601 timestamp.', required: true }),
    cursor: Property.ShortText({ displayName: 'Cursor', description: 'Optional cursor from the previous response. Gong cursors are short-lived.', required: false }),
    workspaceId: Property.ShortText({ displayName: 'Workspace ID', required: false }),
  }
}

const listCallsAction = createAction({
  name: 'list_calls',
  displayName: 'List Calls',
  description: 'List Gong calls for a bounded date range. Does not include transcript bodies.',
  requireAuth: true,
  props: dateRangeProps(),
  async run(context) {
    const props = context.propsValue as JsonObject
    return gongRequest(context.auth, '/calls', {
      query: cleanObject({
        fromDateTime: props.fromDateTime,
        toDateTime: props.toDateTime,
        cursor: props.cursor,
        workspaceId: props.workspaceId,
      }),
    })
  },
})

const getCallAction = createAction({
  name: 'get_call',
  displayName: 'Get Call',
  description: 'Retrieve basic data for a specific Gong call.',
  requireAuth: true,
  props: {
    callId: Property.ShortText({ displayName: 'Call ID', required: true }),
  },
  async run(context) {
    const { callId } = context.propsValue as unknown as { callId: string }
    return gongRequest(context.auth, `/calls/${encodeSegment(callId, 'call ID')}`)
  },
})

const listCallDetailsAction = createAction({
  name: 'list_call_details',
  displayName: 'List Call Details',
  description: 'Retrieve extensive Gong call metadata for a bounded date range. Transcript bodies and media URLs are excluded by default.',
  requireAuth: true,
  props: {
    ...dateRangeProps(),
    includeParties: Property.Checkbox({ displayName: 'Include Parties', required: false, defaultValue: true }),
    includeInteraction: Property.Checkbox({ displayName: 'Include Interaction Stats', required: false, defaultValue: true }),
    includeCollaboration: Property.Checkbox({ displayName: 'Include Collaboration', required: false, defaultValue: false }),
    includeMediaUrls: Property.Checkbox({ displayName: 'Include Media URLs', description: 'Explicitly request media URL fields when enabled for your Gong plan.', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const body = cleanObject({
      filter: cleanObject({
        fromDateTime: props.fromDateTime,
        toDateTime: props.toDateTime,
        workspaceId: props.workspaceId,
      }),
      cursor: props.cursor,
      contentSelector: {
        exposedFields: {
          parties: props.includeParties === true,
          content: {
            structure: true,
            trackers: true,
            topics: true,
          },
          interaction: props.includeInteraction === true,
          collaboration: props.includeCollaboration === true,
          media: props.includeMediaUrls === true,
        },
      },
    })
    return gongRequest(context.auth, '/calls/extensive', { method: 'POST', body })
  },
})

const getCallTranscriptAction = createAction({
  name: 'get_call_transcript',
  displayName: 'Get Call Transcript',
  description: 'Retrieve transcript body for one Gong call. Requires explicit confirmation because transcripts can contain sensitive customer data.',
  requireAuth: true,
  props: {
    callId: Property.ShortText({ displayName: 'Call ID', required: true }),
    fromDateTime: Property.ShortText({ displayName: 'From Date Time', description: 'ISO 8601 timestamp for the call date range.', required: false }),
    toDateTime: Property.ShortText({ displayName: 'To Date Time', description: 'ISO 8601 timestamp for the call date range.', required: false }),
    confirmIncludeTranscript: Property.Checkbox({ displayName: 'Confirm Include Transcript Body', required: true, defaultValue: false }),
  },
  async run(context) {
    const { callId, fromDateTime, toDateTime, confirmIncludeTranscript } = context.propsValue as unknown as {
      callId: string
      fromDateTime?: string
      toDateTime?: string
      confirmIncludeTranscript: boolean
    }
    if (confirmIncludeTranscript !== true) throw new Error('Retrieving Gong transcript bodies requires explicit confirmation.')
    return gongRequest(context.auth, '/calls/transcript', {
      method: 'POST',
      body: {
        filter: cleanObject({
          callIds: [callId],
          fromDateTime,
          toDateTime,
        }),
      },
    })
  },
})

const listUsersAction = createAction({
  name: 'list_users',
  displayName: 'List Users',
  description: 'List Gong users visible to the API key.',
  requireAuth: true,
  props: {
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
  },
  async run(context) {
    const { cursor } = context.propsValue as unknown as { cursor?: string }
    return gongRequest(context.auth, '/users', { query: cleanObject({ cursor }) })
  },
})

const listWorkspacesAction = createAction({
  name: 'list_workspaces',
  displayName: 'List Workspaces',
  description: 'List Gong company workspaces.',
  requireAuth: true,
  props: {},
  async run(context) {
    return gongRequest(context.auth, '/workspaces')
  },
})

const listScorecardsAction = createAction({
  name: 'list_scorecards',
  displayName: 'List Scorecards',
  description: 'Retrieve Gong scorecard definitions.',
  requireAuth: true,
  props: {},
  async run(context) {
    return gongRequest(context.auth, '/settings/scorecards')
  },
})

export const gong = createPiece({
  displayName: 'Gong',
  description: 'Revenue intelligence platform for calls, transcripts, workspaces, users, and scorecards.',
  logoUrl: 'https://weavz.io/integrations/gong.svg',
  authors: [],
  categories: [PieceCategory.SALES_AND_CRM, PieceCategory.ARTIFICIAL_INTELLIGENCE],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'Your Gong API credentials from Admin center > Settings > Ecosystem > API.',
    required: true,
    props: {
      accessKey: Property.ShortText({ displayName: 'Access Key', required: true }),
      accessKeySecret: PieceAuth.SecretText({ displayName: 'Access Key Secret', description: 'Your Gong API access key secret.', required: true }),
    },
  }),
  actions: [
    listCallsAction,
    getCallAction,
    listCallDetailsAction,
    getCallTranscriptAction,
    listUsersAction,
    listWorkspacesAction,
    listScorecardsAction,
  ],
  triggers: [],
})
