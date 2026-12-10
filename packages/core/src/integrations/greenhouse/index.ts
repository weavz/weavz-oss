import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://harvest.greenhouse.io/v3'
const GREENHOUSE_SCOPES = [
  'harvest:candidates:list',
  'harvest:candidates:create',
  'harvest:candidates:update',
  'harvest:applications:list',
  'harvest:jobs:list',
  'harvest:job_posts:list',
  'harvest:interviews:list',
  'harvest:scorecards:list',
  'harvest:notes:create',
]

type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
type GreenhouseRecord = Record<string, unknown>
type GreenhouseCandidate = GreenhouseRecord & {
  id?: number
  first_name?: string
  last_name?: string
  preferred_name?: string | null
  company?: string | null
  title?: string | null
  created_at?: string
  updated_at?: string
  last_activity_at?: string | null
  private?: boolean
  is_private?: boolean
  can_email?: boolean
  tags?: string[]
  email_addresses?: Array<{ value?: string; type?: string }>
  phone_numbers?: Array<{ value?: string; type?: string }>
  website_addresses?: Array<{ value?: string; type?: string }>
  social_media_addresses?: Array<{ value?: string; type?: string }>
}

const greenhouseAuth = PieceAuth.OAuth2({
  displayName: 'Greenhouse Harvest v3 OAuth2',
  description: `Connect Greenhouse with Harvest v3 OAuth. Required scopes: ${GREENHOUSE_SCOPES.join(', ')}.`,
  authUrl: 'https://auth.greenhouse.io/authorize',
  tokenUrl: 'https://auth.greenhouse.io/token',
  scope: GREENHOUSE_SCOPES,
  required: true,
} as any)
;(greenhouseAuth as any).authorizationMethod = 'HEADER'

function getAccessToken(auth: unknown): string {
  const token = (auth as { access_token?: string } | undefined)?.access_token
  if (!token) throw new Error('Greenhouse connection is missing an access token')
  return token
}

function normalizePath(path: string) {
  const trimmed = path.trim()
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || /^[a-z][a-z0-9+.-]*:/i.test(trimmed)) {
    throw new Error('Greenhouse API path must be a relative path starting with /')
  }
  return trimmed
}

function compact(value: GreenhouseRecord) {
  return Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined && entry !== null && entry !== ''))
}

function parseJsonLike(value: unknown, label: string): unknown {
  if (value === undefined || value === null || value === '') return undefined
  if (typeof value === 'string') {
    try {
      return JSON.parse(value)
    } catch {
      throw new Error(`${label} must be valid JSON`)
    }
  }
  return value
}

function toBooleanString(value: unknown): string | undefined {
  if (value === undefined || value === null || value === '') return undefined
  if (typeof value === 'boolean') return value ? 'true' : 'false'
  return String(value)
}

function toNumber(value: unknown) {
  const rawValue = value && typeof value === 'object' && 'value' in value ? (value as { value?: unknown }).value : value
  if (rawValue === undefined || rawValue === null || rawValue === '') return undefined
  const parsed = Number(rawValue)
  if (!Number.isFinite(parsed)) throw new Error(`Expected a numeric Greenhouse ID, received: ${String(rawValue)}`)
  return parsed
}

function splitCommaList(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value
      .map((item) => item && typeof item === 'object' && 'value' in item ? (item as { value?: unknown }).value : item)
      .map((item) => String(item ?? '').trim())
      .filter(Boolean)
  }
  if (typeof value !== 'string') return []
  return value.split(',').map((item) => item.trim()).filter(Boolean)
}

function toStringArray(value: unknown) {
  const items = splitCommaList(value)
  return items.length > 0 ? items : undefined
}

function addListParam(params: URLSearchParams, key: string, value: unknown) {
  const items = splitCommaList(value)
  if (items.length > 0) params.set(key, items.join(','))
}

function addNumberParam(params: URLSearchParams, key: string, value: unknown) {
  const parsed = toNumber(value)
  if (parsed !== undefined) params.set(key, String(parsed))
}

function addDateRangeParam(params: URLSearchParams, field: string, gte: unknown, lte?: unknown) {
  if (gte) params.set(`${field}[gte]`, String(gte))
  if (lte) params.set(`${field}[lte]`, String(lte))
}

function clampPerPage(value: unknown) {
  const parsed = Number(value)
  if (!Number.isFinite(parsed) || parsed <= 0) return 100
  return Math.min(Math.floor(parsed), 500)
}

function buildListParams(props: GreenhouseRecord, config: {
  ids?: boolean
  fields?: boolean
  createdAt?: boolean
  updatedAt?: boolean
  lastActivityAt?: boolean
  openedAt?: boolean
  closedAt?: boolean
  startsAt?: boolean
}) {
  const params = new URLSearchParams()
  if (props.cursor) {
    params.set('cursor', String(props.cursor))
    return params
  }

  params.set('per_page', String(clampPerPage(props.per_page)))
  if (config.ids) addListParam(params, 'ids', props.ids)
  if (config.fields) addListParam(params, 'fields', props.fields)
  if (config.createdAt) addDateRangeParam(params, 'created_at', props.created_at_gte, props.created_at_lte)
  if (config.updatedAt) addDateRangeParam(params, 'updated_at', props.updated_at_gte, props.updated_at_lte)
  if (config.lastActivityAt) addDateRangeParam(params, 'last_activity_at', props.last_activity_at_gte, props.last_activity_at_lte)
  if (config.openedAt) addDateRangeParam(params, 'opened_at', props.opened_at_gte, props.opened_at_lte)
  if (config.closedAt) addDateRangeParam(params, 'closed_at', props.closed_at_gte, props.closed_at_lte)
  if (config.startsAt) addDateRangeParam(params, 'starts_at', props.starts_at_gte, props.starts_at_lte)
  return params
}

async function readResponse(response: Response): Promise<unknown> {
  if (response.status === 204) return { success: true }
  const text = await response.text()
  if (!text) return { success: true }
  try {
    return JSON.parse(text) as unknown
  } catch {
    return text
  }
}

function extractNextCursor(response: Response): string | null {
  const link = response.headers.get('link') || response.headers.get('Link')
  if (!link) return null
  const nextMatch = link.match(/<([^>]+)>;\s*rel="?next"?/i) || link.match(/<([^>]+)>/)
  if (!nextMatch) return null
  try {
    return new URL(nextMatch[1]).searchParams.get('cursor')
  } catch {
    return null
  }
}

async function greenhouseFetch<T = unknown>(
  token: string,
  path: string,
  method: HttpMethod = 'GET',
  body?: unknown,
  params?: URLSearchParams,
  headers?: Record<string, unknown>,
): Promise<{ data: T; response: Response }> {
  const url = new URL(`${BASE_URL}${normalizePath(path)}`)
  for (const [key, value] of params ?? new URLSearchParams()) url.searchParams.set(key, value)

  const safeHeaders: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/json',
    'Content-Type': 'application/json',
  }
  for (const [key, value] of Object.entries(headers || {})) {
    const normalized = key.toLowerCase()
    if (['authorization', 'cookie', 'host', 'content-length'].includes(normalized)) continue
    if (value !== undefined && value !== null) safeHeaders[key] = String(value)
  }

  const response = await fetch(url.toString(), {
    method,
    headers: safeHeaders,
    ...(body !== undefined && method !== 'GET' ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}),
  })
  const data = await readResponse(response)
  if (!response.ok) {
    throw new Error(`Greenhouse API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  }
  return { data: data as T, response }
}

async function greenhouseRequest<T = unknown>(token: string, path: string, method: HttpMethod = 'GET', body?: unknown, params?: URLSearchParams) {
  const { data } = await greenhouseFetch<T>(token, path, method, body, params)
  return data
}

async function greenhouseListRequest<T = unknown>(token: string, path: string, params: URLSearchParams) {
  const { data, response } = await greenhouseFetch<T[]>(token, path, 'GET', undefined, params)
  const records = Array.isArray(data) ? data : []
  const nextCursor = extractNextCursor(response)
  return {
    data: records,
    nextCursor,
    hasMore: Boolean(nextCursor),
  }
}

function shapeCandidate(candidate: GreenhouseCandidate) {
  const primaryEmail = candidate.email_addresses?.[0]
  const primaryPhone = candidate.phone_numbers?.[0]
  const website = candidate.website_addresses?.[0]
  const social = candidate.social_media_addresses?.[0]

  return {
    id: candidate.id,
    firstName: candidate.first_name ?? null,
    lastName: candidate.last_name ?? null,
    preferredName: candidate.preferred_name ?? null,
    company: candidate.company ?? null,
    title: candidate.title ?? null,
    createdAt: candidate.created_at ?? null,
    updatedAt: candidate.updated_at ?? null,
    lastActivityAt: candidate.last_activity_at ?? null,
    private: candidate.private ?? candidate.is_private ?? null,
    canEmail: candidate.can_email ?? null,
    primaryEmail: primaryEmail?.value ?? null,
    primaryEmailType: primaryEmail?.type ?? null,
    primaryPhone: primaryPhone?.value ?? null,
    primaryPhoneType: primaryPhone?.type ?? null,
    websiteUrl: website?.value ?? null,
    websiteType: website?.type ?? null,
    socialUrl: social?.value ?? null,
    socialType: social?.type ?? null,
    tags: candidate.tags ?? [],
    raw: candidate,
  }
}

function unwrapCandidate(data: unknown): GreenhouseCandidate {
  if (data && typeof data === 'object' && 'candidate' in data) {
    return (data as { candidate: GreenhouseCandidate }).candidate
  }
  return data as GreenhouseCandidate
}

function buildCandidateBody(props: GreenhouseRecord, options?: { prospect?: boolean }) {
  const body: GreenhouseRecord = compact({
    first_name: props.first_name,
    last_name: props.last_name,
    preferred_name: props.preferred_name,
    time_zone: props.time_zone,
    company: props.company,
    title: props.title,
    is_private: props.is_private ?? props.private,
    can_email: props.can_email,
    tags: toStringArray(props.tags),
    custom_fields: parseJsonLike(props.custom_fields, 'Custom Fields'),
  })

  if (props.email) body.email_addresses = [{ value: props.email, type: props.email_type ?? 'personal' }]
  if (props.phone) body.phone_numbers = [{ value: props.phone, type: props.phone_type ?? 'mobile' }]
  if (props.website_url) body.website_addresses = [{ value: props.website_url, type: props.website_type ?? 'personal' }]
  if (props.linkedin_url) body.social_media_addresses = [{ value: props.linkedin_url, type: 'linkedin' }]

  const application = parseJsonLike(props.application, 'Application')
  if (options?.prospect) {
    body.application = {
      ...(application && typeof application === 'object' && !Array.isArray(application) ? application as GreenhouseRecord : {}),
      prospect: true,
    }
  } else if (application) {
    body.application = application
  }

  return body
}

async function getLastPollEpochMs(context: { store: { get(key: string): Promise<unknown> } }) {
  return Number((await context.store.get('lastPollEpochMs')) || 0)
}

async function enablePolling(context: { store: { put(key: string, value: unknown): Promise<unknown> } }) {
  await context.store.put('lastPollEpochMs', String(Date.now()))
}

function dateEpoch(value: unknown) {
  const parsed = typeof value === 'string' ? new Date(value).getTime() : NaN
  return Number.isFinite(parsed) ? parsed : 0
}

function sortNewRecords<T extends GreenhouseRecord>(records: T[], field: string) {
  return records
    .filter((record) => dateEpoch(record[field]) > 0)
    .sort((a, b) => dateEpoch(a[field]) - dateEpoch(b[field]))
}

async function pollList(context: any, path: string, field: string, extraParams?: Record<string, string>) {
  const token = getAccessToken(context.auth)
  const lastPollEpochMs = await getLastPollEpochMs(context)
  const lastPollIso = lastPollEpochMs > 0 ? new Date(lastPollEpochMs).toISOString() : new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()
  const nextPollEpochMs = Date.now()
  const params = new URLSearchParams({
    [`${field}[gte]`]: lastPollIso,
    per_page: '500',
    ...(extraParams || {}),
  })
  const result = await greenhouseListRequest<GreenhouseRecord>(token, path, params)
  await context.store.put('lastPollEpochMs', String(nextPollEpochMs))
  return sortNewRecords(result.data, field)
}

const emailTypeProp = Property.StaticDropdown({
  displayName: 'Email Type',
  required: false,
  defaultValue: 'personal',
  options: { options: [
    { label: 'Personal', value: 'personal' },
    { label: 'Work', value: 'work' },
    { label: 'Other', value: 'other' },
  ] },
})

const phoneTypeProp = Property.StaticDropdown({
  displayName: 'Phone Type',
  required: false,
  defaultValue: 'mobile',
  options: { options: [
    { label: 'Mobile', value: 'mobile' },
    { label: 'Home', value: 'home' },
    { label: 'Work', value: 'work' },
    { label: 'Skype', value: 'skype' },
    { label: 'Other', value: 'other' },
  ] },
})

const booleanFilterProp = (displayName: string) => Property.StaticDropdown({
  displayName,
  required: false,
  options: { options: [
    { label: 'True', value: 'true' },
    { label: 'False', value: 'false' },
  ] },
})

const cursorAndPagingProps = {
  cursor: Property.ShortText({ displayName: 'Cursor', description: 'Cursor from the previous page response. Do not combine with other filters.', required: false }),
  per_page: Property.Number({ displayName: 'Per Page', description: '1 to 500 results per page.', required: false, defaultValue: 100 }),
}

const dateFilterProps = {
  created_at_gte: Property.ShortText({ displayName: 'Created At >=', description: 'ISO-8601 timestamp lower bound.', required: false }),
  created_at_lte: Property.ShortText({ displayName: 'Created At <=', description: 'ISO-8601 timestamp upper bound.', required: false }),
  updated_at_gte: Property.ShortText({ displayName: 'Updated At >=', description: 'ISO-8601 timestamp lower bound.', required: false }),
  updated_at_lte: Property.ShortText({ displayName: 'Updated At <=', description: 'ISO-8601 timestamp upper bound.', required: false }),
}

const candidateWriteProps = {
  first_name: Property.ShortText({ displayName: 'First Name', required: true }),
  last_name: Property.ShortText({ displayName: 'Last Name', required: true }),
  preferred_name: Property.ShortText({ displayName: 'Preferred Name', required: false }),
  time_zone: Property.ShortText({ displayName: 'Time Zone', description: 'Greenhouse time zone value.', required: false }),
  email: Property.ShortText({ displayName: 'Email Address', required: false }),
  email_type: emailTypeProp,
  phone: Property.ShortText({ displayName: 'Phone Number', required: false }),
  phone_type: phoneTypeProp,
  company: Property.ShortText({ displayName: 'Current Company', required: false }),
  title: Property.ShortText({ displayName: 'Current Job Title', required: false }),
  linkedin_url: Property.ShortText({ displayName: 'LinkedIn URL', required: false }),
  website_url: Property.ShortText({ displayName: 'Website URL', required: false }),
  website_type: Property.ShortText({ displayName: 'Website Type', required: false, defaultValue: 'personal' }),
  tags: Property.Array({
    displayName: 'Tags',
    required: false,
    properties: {
      value: Property.ShortText({ displayName: 'Tag', required: true }),
    },
  }),
  is_private: Property.Checkbox({ displayName: 'Private Candidate', required: false, defaultValue: false }),
  can_email: Property.Checkbox({ displayName: 'Can Email', required: false, defaultValue: true }),
  custom_fields: Property.Json({ displayName: 'Custom Fields', description: 'Greenhouse custom_fields array payload.', required: false }),
}

const listCandidatesAction = createAction({
  name: 'list_candidates',
  displayName: 'List Candidates',
  description: 'List Greenhouse candidates with Harvest v3 filters and cursor pagination',
  requireAuth: true,
  props: {
    ...cursorAndPagingProps,
    ids: Property.ShortText({ displayName: 'Candidate IDs', description: 'Comma-separated candidate IDs, max 50.', required: false }),
    email: Property.ShortText({ displayName: 'Email Address', required: false }),
    tag: Property.ShortText({ displayName: 'Tag', required: false }),
    private: booleanFilterProp('Private'),
    custom_field_option_id: Property.ShortText({ displayName: 'Custom Field Option ID', required: false }),
    fields: Property.ShortText({ displayName: 'Fields', description: 'Comma-separated fields to return, max 50.', required: false }),
    ...dateFilterProps,
    last_activity_at_gte: Property.ShortText({ displayName: 'Last Activity At >=', required: false }),
    last_activity_at_lte: Property.ShortText({ displayName: 'Last Activity At <=', required: false }),
  },
  async run(context) {
    const props = context.propsValue as GreenhouseRecord
    const params = buildListParams(props, { ids: true, fields: true, createdAt: true, updatedAt: true, lastActivityAt: true })
    if (!props.cursor) {
      if (props.email) params.set('email', String(props.email))
      if (props.tag) params.set('tag', String(props.tag))
      if (props.private !== undefined && props.private !== '') params.set('private', String(props.private))
      addNumberParam(params, 'custom_field_option_id', props.custom_field_option_id)
    }
    return greenhouseListRequest(getAccessToken(context.auth), '/candidates', params)
  },
})

const getCandidateAction = createAction({
  name: 'get_candidate',
  displayName: 'Get Candidate',
  description: 'Get a candidate by Greenhouse candidate ID',
  requireAuth: true,
  props: {
    candidate_id: Property.ShortText({ displayName: 'Candidate ID', required: true }),
    fields: Property.ShortText({ displayName: 'Fields', description: 'Comma-separated fields to return.', required: false }),
  },
  async run(context) {
    const { candidate_id, fields } = context.propsValue as { candidate_id: string; fields?: string }
    const params = new URLSearchParams()
    addListParam(params, 'fields', fields)
    const data = await greenhouseRequest(getAccessToken(context.auth), `/candidates/${encodeURIComponent(candidate_id)}`, 'GET', undefined, params)
    return shapeCandidate(unwrapCandidate(data))
  },
})

const createCandidateAction = createAction({
  name: 'create_candidate',
  displayName: 'Create Candidate',
  description: 'Create a candidate in Greenhouse Harvest v3',
  requireAuth: true,
  props: {
    ...candidateWriteProps,
    application: Property.Json({ displayName: 'Application', description: 'Optional Greenhouse application object to attach while creating the candidate.', required: false }),
  },
  async run(context) {
    const data = await greenhouseRequest(getAccessToken(context.auth), '/candidates', 'POST', buildCandidateBody(context.propsValue as GreenhouseRecord))
    return shapeCandidate(unwrapCandidate(data))
  },
})

const updateCandidateAction = createAction({
  name: 'update_candidate',
  displayName: 'Update Candidate',
  description: 'Update a candidate in Greenhouse Harvest v3',
  requireAuth: true,
  props: {
    candidate_id: Property.ShortText({ displayName: 'Candidate ID', required: true }),
    first_name: Property.ShortText({ displayName: 'First Name', required: false }),
    last_name: Property.ShortText({ displayName: 'Last Name', required: false }),
    preferred_name: Property.ShortText({ displayName: 'Preferred Name', required: false }),
    time_zone: Property.ShortText({ displayName: 'Time Zone', required: false }),
    email: Property.ShortText({ displayName: 'Email Address', required: false }),
    email_type: emailTypeProp,
    phone: Property.ShortText({ displayName: 'Phone Number', required: false }),
    phone_type: phoneTypeProp,
    company: Property.ShortText({ displayName: 'Current Company', required: false }),
    title: Property.ShortText({ displayName: 'Current Job Title', required: false }),
    linkedin_url: Property.ShortText({ displayName: 'LinkedIn URL', required: false }),
    website_url: Property.ShortText({ displayName: 'Website URL', required: false }),
    website_type: Property.ShortText({ displayName: 'Website Type', required: false, defaultValue: 'personal' }),
    tags: candidateWriteProps.tags,
    is_private: Property.Checkbox({ displayName: 'Private Candidate', required: false }),
    can_email: Property.Checkbox({ displayName: 'Can Email', required: false }),
    custom_fields: candidateWriteProps.custom_fields,
  },
  async run(context) {
    const props = context.propsValue as GreenhouseRecord & { candidate_id: string }
    const data = await greenhouseRequest(getAccessToken(context.auth), `/candidates/${encodeURIComponent(props.candidate_id)}`, 'PATCH', buildCandidateBody(props))
    return shapeCandidate(unwrapCandidate(data))
  },
})

const createProspectAction = createAction({
  name: 'create_prospect',
  displayName: 'Create Prospect',
  description: 'Create a Greenhouse prospect using the Harvest v3 candidate endpoint',
  requireAuth: true,
  props: {
    ...candidateWriteProps,
    application: Property.Json({ displayName: 'Application', description: 'Optional application fields. prospect=true is always enforced.', required: false }),
  },
  async run(context) {
    const data = await greenhouseRequest(getAccessToken(context.auth), '/candidates', 'POST', buildCandidateBody(context.propsValue as GreenhouseRecord, { prospect: true }))
    return shapeCandidate(unwrapCandidate(data))
  },
})

const createCandidateNoteAction = createAction({
  name: 'create_candidate_note',
  displayName: 'Create Candidate Note',
  description: 'Add a note to an existing candidate profile in Greenhouse',
  requireAuth: true,
  props: {
    candidate_id: Property.ShortText({ displayName: 'Candidate ID', required: true }),
    note_type: Property.StaticDropdown({
      displayName: 'Note Type',
      required: true,
      defaultValue: 'NOTE',
      options: { options: [
        { label: 'Note', value: 'NOTE' },
        { label: 'Activity', value: 'ACTIVITY' },
      ] },
    }),
    body: Property.LongText({ displayName: 'Note', required: true }),
    visibility: Property.StaticDropdown({
      displayName: 'Visibility',
      required: true,
      defaultValue: 'public',
      options: { options: [
        { label: 'Public', value: 'public' },
        { label: 'Private', value: 'private' },
        { label: 'Admin Only', value: 'admin_only' },
      ] },
    }),
    user_id: Property.ShortText({ displayName: 'Author User ID', required: false }),
  },
  async run(context) {
    const props = context.propsValue as GreenhouseRecord
    return greenhouseRequest(getAccessToken(context.auth), '/notes', 'POST', compact({
      candidate_id: toNumber(props.candidate_id),
      note_type: props.note_type,
      body: props.body,
      visibility: props.visibility,
      user_id: toNumber(props.user_id),
    }))
  },
})

const findCandidateAction = createAction({
  name: 'find_candidate',
  displayName: 'Find Candidate',
  description: 'Find the first candidate matching an email address',
  requireAuth: true,
  props: {
    email: Property.ShortText({ displayName: 'Email Address', required: true }),
  },
  async run(context) {
    const { email } = context.propsValue as { email: string }
    const params = new URLSearchParams({ email, per_page: '1' })
    const result = await greenhouseListRequest<GreenhouseCandidate>(getAccessToken(context.auth), '/candidates', params)
    const candidate = result.data[0]
    if (!candidate) return { found: false }
    return { found: true, ...shapeCandidate(candidate) }
  },
})

const findOrCreateCandidateAction = createAction({
  name: 'find_or_create_candidate',
  displayName: 'Find or Create Candidate',
  description: 'Find a candidate by email, or create one if no candidate exists',
  requireAuth: true,
  props: {
    ...candidateWriteProps,
    email: Property.ShortText({ displayName: 'Email Address', required: true }),
    application: Property.Json({ displayName: 'Application', description: 'Optional Greenhouse application object for new candidates.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as GreenhouseRecord & { email: string }
    const params = new URLSearchParams({ email: props.email, per_page: '1' })
    const existing = await greenhouseListRequest<GreenhouseCandidate>(getAccessToken(context.auth), '/candidates', params)
    if (existing.data[0]) return { created: false, found: true, ...shapeCandidate(existing.data[0]) }
    const data = await greenhouseRequest(getAccessToken(context.auth), '/candidates', 'POST', buildCandidateBody(props))
    return { created: true, found: false, ...shapeCandidate(unwrapCandidate(data)) }
  },
})

const findDueScorecardAction = createAction({
  name: 'find_due_scorecard',
  displayName: 'Find Due Scorecard',
  description: 'Retrieve scorecard details by ID, typically from a New Scorecard Due trigger',
  requireAuth: true,
  props: {
    scorecard_id: Property.ShortText({ displayName: 'Scorecard ID', required: true }),
  },
  async run(context) {
    const { scorecard_id } = context.propsValue as { scorecard_id: string }
    const params = new URLSearchParams({ ids: scorecard_id, per_page: '1' })
    const result = await greenhouseListRequest<GreenhouseRecord>(getAccessToken(context.auth), '/scorecards', params)
    return result.data[0] ?? null
  },
})

const listJobsAction = createAction({
  name: 'list_jobs',
  displayName: 'List Jobs',
  description: 'List jobs with Greenhouse Harvest v3 filters',
  requireAuth: true,
  props: {
    ...cursorAndPagingProps,
    ids: Property.ShortText({ displayName: 'Job IDs', description: 'Comma-separated job IDs, max 50.', required: false }),
    status: Property.StaticDropdown({
      displayName: 'Status',
      required: false,
      options: { options: [
        { label: 'Open', value: 'open' },
        { label: 'Draft', value: 'draft' },
        { label: 'Closed', value: 'closed' },
      ] },
    }),
    requisition_id: Property.ShortText({ displayName: 'Requisition ID', required: false }),
    department_id: Property.ShortText({ displayName: 'Department ID', required: false }),
    office_id: Property.ShortText({ displayName: 'Office ID', required: false }),
    confidential: booleanFilterProp('Confidential'),
    fields: Property.ShortText({ displayName: 'Fields', required: false }),
    ...dateFilterProps,
    opened_at_gte: Property.ShortText({ displayName: 'Opened At >=', required: false }),
    opened_at_lte: Property.ShortText({ displayName: 'Opened At <=', required: false }),
    closed_at_gte: Property.ShortText({ displayName: 'Closed At >=', required: false }),
    closed_at_lte: Property.ShortText({ displayName: 'Closed At <=', required: false }),
  },
  async run(context) {
    const props = context.propsValue as GreenhouseRecord
    const params = buildListParams(props, { ids: true, fields: true, createdAt: true, updatedAt: true, openedAt: true, closedAt: true })
    if (!props.cursor) {
      if (props.status) params.set('status', String(props.status))
      if (props.requisition_id) params.set('requisition_id', String(props.requisition_id))
      addNumberParam(params, 'department_id', props.department_id)
      addNumberParam(params, 'office_id', props.office_id)
      const confidential = toBooleanString(props.confidential)
      if (confidential !== undefined) params.set('confidential', confidential)
    }
    return greenhouseListRequest(getAccessToken(context.auth), '/jobs', params)
  },
})

const getJobAction = createAction({
  name: 'get_job',
  displayName: 'Get Job',
  description: 'Get a Greenhouse job by ID',
  requireAuth: true,
  props: {
    job_id: Property.ShortText({ displayName: 'Job ID', required: true }),
    fields: Property.ShortText({ displayName: 'Fields', required: false }),
  },
  async run(context) {
    const { job_id, fields } = context.propsValue as { job_id: string; fields?: string }
    const params = new URLSearchParams()
    addListParam(params, 'fields', fields)
    return greenhouseRequest(getAccessToken(context.auth), `/jobs/${encodeURIComponent(job_id)}`, 'GET', undefined, params)
  },
})

const listApplicationsAction = createAction({
  name: 'list_applications',
  displayName: 'List Applications',
  description: 'List candidate and prospect applications with Harvest v3 filters',
  requireAuth: true,
  props: {
    ...cursorAndPagingProps,
    ids: Property.ShortText({ displayName: 'Application IDs', required: false }),
    candidate_ids: Property.ShortText({ displayName: 'Candidate IDs', required: false }),
    job_ids: Property.ShortText({ displayName: 'Job IDs', required: false }),
    prospective_job_ids: Property.ShortText({ displayName: 'Prospective Job IDs', required: false }),
    job_post_ids: Property.ShortText({ displayName: 'Job Post IDs', required: false }),
    source_ids: Property.ShortText({ displayName: 'Source IDs', required: false }),
    referrer_ids: Property.ShortText({ displayName: 'Referrer IDs', required: false }),
    stage_ids: Property.ShortText({ displayName: 'Stage IDs', required: false }),
    fields: Property.ShortText({ displayName: 'Fields', required: false }),
    status: Property.StaticDropdown({
      displayName: 'Status',
      required: false,
      options: { options: [
        { label: 'Active', value: 'active' },
        { label: 'Converted', value: 'converted' },
        { label: 'Rejected', value: 'rejected' },
        { label: 'Hired', value: 'hired' },
      ] },
    }),
    stage_name: Property.ShortText({ displayName: 'Stage Name', required: false }),
    prospect: booleanFilterProp('Prospect'),
    custom_field_option_id: Property.ShortText({ displayName: 'Custom Field Option ID', required: false }),
    ...dateFilterProps,
    last_activity_at_gte: Property.ShortText({ displayName: 'Last Activity At >=', required: false }),
    last_activity_at_lte: Property.ShortText({ displayName: 'Last Activity At <=', required: false }),
  },
  async run(context) {
    const props = context.propsValue as GreenhouseRecord
    const params = buildListParams(props, { ids: true, fields: true, createdAt: true, updatedAt: true, lastActivityAt: true })
    if (!props.cursor) {
      for (const key of ['candidate_ids', 'job_ids', 'prospective_job_ids', 'job_post_ids', 'source_ids', 'referrer_ids', 'stage_ids']) {
        addListParam(params, key, props[key])
      }
      if (props.status) params.set('status', String(props.status))
      if (props.stage_name) params.set('stage_name', String(props.stage_name))
      const prospect = toBooleanString(props.prospect)
      if (prospect !== undefined) params.set('prospect', prospect)
      addNumberParam(params, 'custom_field_option_id', props.custom_field_option_id)
    }
    return greenhouseListRequest(getAccessToken(context.auth), '/applications', params)
  },
})

const getApplicationAction = createAction({
  name: 'get_application',
  displayName: 'Get Application',
  description: 'Get a Greenhouse application by ID',
  requireAuth: true,
  props: {
    application_id: Property.ShortText({ displayName: 'Application ID', required: true }),
    fields: Property.ShortText({ displayName: 'Fields', required: false }),
  },
  async run(context) {
    const { application_id, fields } = context.propsValue as { application_id: string; fields?: string }
    const params = new URLSearchParams()
    addListParam(params, 'fields', fields)
    return greenhouseRequest(getAccessToken(context.auth), `/applications/${encodeURIComponent(application_id)}`, 'GET', undefined, params)
  },
})

const listJobPostsAction = createAction({
  name: 'list_job_posts',
  displayName: 'List Job Posts',
  description: 'List Greenhouse job posts',
  requireAuth: true,
  props: {
    ...cursorAndPagingProps,
    ids: Property.ShortText({ displayName: 'Job Post IDs', required: false }),
    job_ids: Property.ShortText({ displayName: 'Job IDs', required: false }),
    fields: Property.ShortText({ displayName: 'Fields', required: false }),
    active: booleanFilterProp('Active'),
    live: booleanFilterProp('Live'),
    internal: booleanFilterProp('Internal'),
    ...dateFilterProps,
  },
  async run(context) {
    const props = context.propsValue as GreenhouseRecord
    const params = buildListParams(props, { ids: true, fields: true, createdAt: true, updatedAt: true })
    if (!props.cursor) {
      addListParam(params, 'job_ids', props.job_ids)
      for (const key of ['active', 'live', 'internal']) {
        const value = toBooleanString(props[key])
        if (value !== undefined) params.set(key, value)
      }
    }
    return greenhouseListRequest(getAccessToken(context.auth), '/job_posts', params)
  },
})

const listInterviewsAction = createAction({
  name: 'list_interviews',
  displayName: 'List Interviews',
  description: 'List scheduled interviews',
  requireAuth: true,
  props: {
    ...cursorAndPagingProps,
    ids: Property.ShortText({ displayName: 'Interview IDs', required: false }),
    application_ids: Property.ShortText({ displayName: 'Application IDs', required: false }),
    fields: Property.ShortText({ displayName: 'Fields', required: false }),
    status: Property.ShortText({ displayName: 'Status', required: false }),
    ...dateFilterProps,
    starts_at_gte: Property.ShortText({ displayName: 'Starts At >=', required: false }),
    starts_at_lte: Property.ShortText({ displayName: 'Starts At <=', required: false }),
  },
  async run(context) {
    const props = context.propsValue as GreenhouseRecord
    const params = buildListParams(props, { ids: true, fields: true, createdAt: true, updatedAt: true, startsAt: true })
    if (!props.cursor) {
      addListParam(params, 'application_ids', props.application_ids)
      if (props.status) params.set('status', String(props.status))
    }
    return greenhouseListRequest(getAccessToken(context.auth), '/interviews', params)
  },
})

const newCandidateApplicationTrigger = createTrigger({
  name: 'new_candidate_application',
  displayName: 'New Candidate Application',
  description: 'Triggers when a new application is submitted by a candidate',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: {
    id: 985314,
    candidate_id: 123456,
    job_id: 144371,
    prospect: false,
    status: 'active',
    created_at: '2026-01-15T09:30:00.000Z',
  },
  async onEnable(context) {
    await enablePolling(context)
  },
  async onDisable() {},
  async run(context) {
    return pollList(context, '/applications', 'created_at')
  },
})

const candidateHiredTrigger = createTrigger({
  name: 'candidate_hired',
  displayName: 'Candidate Hired',
  description: 'Triggers when an application is marked hired',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: {
    id: 48206478,
    candidate_id: 36952451,
    job_id: 211706,
    prospect: false,
    status: 'hired',
    last_activity_at: '2026-01-15T10:00:00.000Z',
  },
  async onEnable(context) {
    await enablePolling(context)
  },
  async onDisable() {},
  async run(context) {
    return pollList(context, '/applications', 'last_activity_at', { status: 'hired' })
  },
})

const newJobPostTrigger = createTrigger({
  name: 'new_job_post',
  displayName: 'New Job Post',
  description: 'Triggers when a new job post is created',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: {
    id: 123,
    title: 'Software Engineer',
    job_id: 1234,
    active: true,
    live: true,
    created_at: '2026-01-15T09:00:00.000Z',
  },
  async onEnable(context) {
    await enablePolling(context)
  },
  async onDisable() {},
  async run(context) {
    return pollList(context, '/job_posts', 'created_at')
  },
})

const jobUpdatedTrigger = createTrigger({
  name: 'job_updated',
  displayName: 'Job Updated',
  description: 'Triggers when an existing job is updated',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: {
    id: 6404,
    name: 'Senior Software Engineer',
    status: 'open',
    updated_at: '2026-01-15T16:22:15.000Z',
  },
  async onEnable(context) {
    await enablePolling(context)
  },
  async onDisable() {},
  async run(context) {
    return pollList(context, '/jobs', 'updated_at')
  },
})

const newScheduledInterviewTrigger = createTrigger({
  name: 'new_scheduled_interview',
  displayName: 'New Scheduled Interview',
  description: 'Triggers when a new scheduled interview is created within the configured time window',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    days_ahead: Property.Number({ displayName: 'Time Window (Days)', required: false, defaultValue: 7 }),
  },
  sampleData: {
    id: 109170954,
    application_id: 102717457,
    status: 'scheduled',
    starts_at: '2026-01-20T13:15:00.000Z',
    created_at: '2026-01-15T19:22:07.000Z',
  },
  async onEnable(context) {
    await enablePolling(context)
  },
  async onDisable() {},
  async run(context) {
    const daysAhead = Number((context.propsValue as { days_ahead?: number }).days_ahead ?? 7)
    const startsBefore = new Date(Date.now() + daysAhead * 24 * 60 * 60 * 1000).toISOString()
    return pollList(context, '/interviews', 'created_at', { 'starts_at[lte]': startsBefore })
  },
})

const newScorecardDueTrigger = createTrigger({
  name: 'new_scorecard_due',
  displayName: 'New Scorecard Due',
  description: 'Triggers when a new draft scorecard is due',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: {
    id: 11274,
    application_id: 3456,
    status: 'draft',
    candidate_rating: 'strong_yes',
    created_at: '2026-01-15T17:00:00.000Z',
  },
  async onEnable(context) {
    await enablePolling(context)
  },
  async onDisable() {},
  async run(context) {
    return pollList(context, '/scorecards', 'created_at', { status: 'draft' })
  },
})

export const greenhouse = createPiece({
  displayName: 'Greenhouse',
  description: 'Recruiting and applicant tracking platform powered by Harvest v3',
  logoUrl: 'https://weavz.io/integrations/greenhouse.svg',
  authors: [],
  categories: [PieceCategory.HUMAN_RESOURCES],
  auth: greenhouseAuth,
  actions: [
    listCandidatesAction,
    getCandidateAction,
    createCandidateAction,
    updateCandidateAction,
    createProspectAction,
    createCandidateNoteAction,
    findCandidateAction,
    findOrCreateCandidateAction,
    findDueScorecardAction,
    listJobsAction,
    getJobAction,
    listApplicationsAction,
    getApplicationAction,
    listJobPostsAction,
    listInterviewsAction,
  ],
  triggers: [
    newCandidateApplicationTrigger,
    candidateHiredTrigger,
    newJobPostTrigger,
    jobUpdatedTrigger,
    newScheduledInterviewTrigger,
    newScorecardDueTrigger,
  ],
})
