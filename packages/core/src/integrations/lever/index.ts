import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
type JsonRecord = Record<string, unknown>

type LeverAuthInput =
  | string
  | {
      props?: {
        apiKey?: string
        environment?: string
      }
      apiKey?: string
      environment?: string
    }

type LeverAuth = {
  apiKey: string
  environment: 'production' | 'sandbox'
  baseUrl: string
}

type LeverListResponse<T = JsonRecord> = {
  data: T[]
  next?: string
  hasMore: boolean
}

const BASE_URLS: Record<LeverAuth['environment'], string> = {
  production: 'https://api.lever.co/v1',
  sandbox: 'https://api.sandbox.lever.co/v1',
}

const COMMON_ORIGINS = [
  { label: 'Applied', value: 'applied' },
  { label: 'Added', value: 'added' },
  { label: 'Referred', value: 'referred' },
  { label: 'Sourced', value: 'sourced' },
  { label: 'University', value: 'university' },
  { label: 'Agency', value: 'agency' },
  { label: 'Internal', value: 'internal' },
]

const PHONE_TYPES = [
  { label: 'Mobile', value: 'mobile' },
  { label: 'Home', value: 'home' },
  { label: 'Work', value: 'work' },
  { label: 'Skype', value: 'skype' },
  { label: 'Other', value: 'other' },
]

class LeverApiError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly body?: unknown,
  ) {
    super(message)
    this.name = 'LeverApiError'
  }
}

export const leverAuth = PieceAuth.CustomAuth({
  displayName: 'Lever API Key',
  description: 'Use a Lever API key with the permissions needed for the selected actions and webhooks.',
  required: true,
  props: {
    apiKey: PieceAuth.SecretText({
      displayName: 'API Key',
      description: 'Lever API key. It is sent as the Basic Auth username with an empty password.',
      required: true,
    }),
    environment: Property.StaticDropdown({
      displayName: 'Environment',
      required: true,
      defaultValue: 'production',
      options: {
        options: [
          { label: 'Production', value: 'production' },
          { label: 'Sandbox', value: 'sandbox' },
        ],
      },
    }),
  },
  validate: async ({ auth }) => {
    try {
      await leverRequest(getAuth(auth), '/stages', { query: { limit: 1 } })
      return { valid: true }
    } catch (error) {
      return {
        valid: false,
        error: `Invalid Lever connection: ${error instanceof Error ? error.message : String(error)}`,
      }
    }
  },
})

function getAuth(auth: unknown): LeverAuth {
  if (typeof auth === 'string') {
    const apiKey = auth.trim()
    if (!apiKey) throw new Error('Lever API key is required')
    return { apiKey, environment: 'production', baseUrl: BASE_URLS.production }
  }

  const value = (auth ?? {}) as LeverAuthInput
  if (!value || typeof value === 'string') throw new Error('Lever API key is required')
  const props = value.props ?? value
  const apiKey = props.apiKey?.trim()
  const environment = String(props.environment || 'production') as LeverAuth['environment']
  const baseUrl = BASE_URLS[environment]

  if (!apiKey) throw new Error('Lever API key is required')
  if (!baseUrl) throw new Error(`Unsupported Lever environment: ${environment}`)

  return { apiKey, environment, baseUrl }
}

function basicAuth(apiKey: string): string {
  return `Basic ${btoa(`${apiKey}:`)}`
}

function isRecord(value: unknown): value is JsonRecord {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function compact(value: JsonRecord): JsonRecord {
  return Object.fromEntries(
    Object.entries(value).filter(([, entry]) => entry !== undefined && entry !== null && entry !== ''),
  )
}

function normalizePath(path: string): string {
  const trimmed = path.trim()
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || /^[a-z][a-z0-9+.-]*:/i.test(trimmed)) {
    throw new Error('Lever API path must be a relative path starting with /')
  }
  return trimmed
}

function unwrapValue(value: unknown): unknown {
  return value && typeof value === 'object' && 'value' in value ? (value as { value?: unknown }).value : value
}

function toStringArray(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value
      .map(unwrapValue)
      .map((item) => String(item ?? '').trim())
      .filter(Boolean)
  }
  if (typeof value !== 'string') return []
  return value.split(',').map((item) => item.trim()).filter(Boolean)
}

function toEpochMs(value: unknown): number | undefined {
  const raw = unwrapValue(value)
  if (raw === undefined || raw === null || raw === '') return undefined
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw
  const parsed = new Date(String(raw)).getTime()
  if (!Number.isFinite(parsed)) throw new Error(`Expected a valid date/time, received: ${String(raw)}`)
  return parsed
}

function appendQuery(url: URL, query?: JsonRecord): void {
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value === undefined || value === null || value === '') continue
    if (Array.isArray(value)) {
      for (const item of toStringArray(value)) url.searchParams.append(key, item)
      continue
    }
    url.searchParams.set(key, String(value))
  }
}

async function readResponse(response: Response): Promise<unknown> {
  if (response.status === 204) return { success: true }
  const text = await response.text()
  if (!text) return { success: true }
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

async function leverRequest<T = unknown>(
  auth: LeverAuth,
  path: string,
  options: {
    method?: HttpMethod
    query?: JsonRecord
    body?: unknown
    headers?: JsonRecord
  } = {},
): Promise<T> {
  const method = options.method || 'GET'
  const url = new URL(`${auth.baseUrl}${normalizePath(path)}`)
  appendQuery(url, options.query)

  const headers: Record<string, string> = {
    Authorization: basicAuth(auth.apiKey),
    Accept: 'application/json',
    'Content-Type': 'application/json',
  }
  for (const [key, value] of Object.entries(options.headers ?? {})) {
    const normalized = key.toLowerCase()
    if (['authorization', 'cookie', 'host', 'content-length'].includes(normalized)) continue
    if (value !== undefined && value !== null) headers[key] = String(value)
  }

  const response = await fetch(url.toString(), {
    method,
    headers,
    ...(method !== 'GET' && options.body !== undefined
      ? { body: typeof options.body === 'string' ? options.body : JSON.stringify(options.body) }
      : {}),
  })
  const data = await readResponse(response)
  if (!response.ok) {
    throw new LeverApiError(
      `Lever API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`,
      response.status,
      data,
    )
  }
  return data as T
}

function unwrapData<T = unknown>(body: unknown): T {
  if (isRecord(body) && 'data' in body) return body.data as T
  return body as T
}

async function leverList<T = JsonRecord>(auth: LeverAuth, path: string, query?: JsonRecord): Promise<LeverListResponse<T>> {
  const body = await leverRequest<{ data?: T[]; next?: string } | T[]>(auth, path, { query })
  if (Array.isArray(body)) return { data: body, hasMore: false }
  return {
    data: Array.isArray(body.data) ? body.data : [],
    next: body.next,
    hasMore: Boolean(body.next),
  }
}

async function fetchDropdownOptions(
  auth: LeverAuth,
  path: string,
  labelKeys: string[],
  query?: JsonRecord,
): Promise<Array<{ label: string; value: string }>> {
  const options: Array<{ label: string; value: string }> = []
  let offset = query?.offset as string | undefined
  do {
    const result = await leverList<JsonRecord>(auth, path, {
      limit: 100,
      ...query,
      ...(offset ? { offset } : {}),
    })
    for (const item of result.data) {
      const id = item.id
      if (id === undefined || id === null) continue
      const label = labelKeys
        .map((key) => item[key])
        .find((entry) => typeof entry === 'string' && entry.trim())
      options.push({ label: String(label || id), value: String(id) })
    }
    offset = result.next
  } while (offset && options.length < 500)
  return options
}

function disabledOptions(placeholder: string) {
  return { disabled: true, placeholder, options: [] }
}

function authForDropdown(auth: unknown): LeverAuth | null {
  try {
    return auth ? getAuth(auth) : null
  } catch {
    return null
  }
}

function arrayProp(displayName: string, description?: string) {
  return Property.Array({
    displayName,
    description,
    required: false,
    properties: {
      value: Property.ShortText({ displayName: 'Value', required: true }),
    },
  })
}

const pagingProps = {
  limit: Property.Number({
    displayName: 'Limit',
    description: 'Number of records to return.',
    required: false,
    defaultValue: 100,
  }),
  offset: Property.ShortText({
    displayName: 'Offset',
    description: 'Pagination cursor returned as next from a previous Lever response.',
    required: false,
  }),
}

const includeProp = arrayProp('Include Fields', 'Fields to include in each Lever response. Examples: contact, applications, resumes, stage.')
const expandProp = arrayProp('Expand Fields', 'Fields to expand in each Lever response. Examples: applications, contact, stage, owner.')

const performAsProp = Property.Dropdown({
  displayName: 'Perform As User',
  description: 'Lever user ID used for write actions.',
  required: false,
  auth: leverAuth,
  refreshers: ['auth'],
  async options({ auth }) {
    const leverAuth = authForDropdown(auth)
    if (!leverAuth) return disabledOptions('Please connect Lever first.')
    return { options: await fetchDropdownOptions(leverAuth, '/users', ['name', 'email'], { include: 'name' }) }
  },
})

const performAsRequiredProp = Property.Dropdown({
  displayName: 'Perform As User',
  description: 'Lever user ID used for this create action. Lever requires perform_as when creating opportunities.',
  required: true,
  auth: leverAuth,
  refreshers: ['auth'],
  async options({ auth }) {
    const leverAuth = authForDropdown(auth)
    if (!leverAuth) return disabledOptions('Please connect Lever first.')
    return { options: await fetchDropdownOptions(leverAuth, '/users', ['name', 'email'], { include: 'name' }) }
  },
})

const stageProp = Property.Dropdown({
  displayName: 'Stage',
  required: true,
  auth: leverAuth,
  refreshers: ['auth'],
  async options({ auth }) {
    const leverAuth = authForDropdown(auth)
    if (!leverAuth) return disabledOptions('Please connect Lever first.')
    return { options: await fetchDropdownOptions(leverAuth, '/stages', ['text']) }
  },
})

const phoneTypeProp = Property.StaticDropdown({
  displayName: 'Phone Type',
  required: false,
  defaultValue: 'mobile',
  options: { options: PHONE_TYPES },
})

const listOpportunitiesAction = createAction({
  name: 'list_opportunities',
  displayName: 'List Opportunities',
  description: 'List candidate opportunities with useful filters and pagination',
  requireAuth: true,
  props: {
    ...pagingProps,
    contact_id: Property.ShortText({ displayName: 'Contact IDs', description: 'Comma-separated contact IDs.', required: false }),
    posting_id: Property.ShortText({ displayName: 'Posting IDs', description: 'Comma-separated posting IDs.', required: false }),
    archived_posting_id: Property.ShortText({ displayName: 'Archived Posting IDs', description: 'Comma-separated posting IDs whose applications were archived.', required: false }),
    stage_id: Property.ShortText({ displayName: 'Stage IDs', description: 'Comma-separated stage IDs.', required: false }),
    archive_reason_id: Property.ShortText({ displayName: 'Archive Reason IDs', description: 'Comma-separated archive reason IDs.', required: false }),
    email: Property.ShortText({ displayName: 'Email Address', required: false }),
    tag: Property.ShortText({ displayName: 'Tags', description: 'Comma-separated tags. Lever tag filters are case-sensitive.', required: false }),
    source: Property.ShortText({ displayName: 'Sources', description: 'Comma-separated source names.', required: false }),
    origin: Property.StaticMultiSelectDropdown({ displayName: 'Origins', required: false, options: { options: COMMON_ORIGINS } }),
    confidentiality: Property.StaticDropdown({
      displayName: 'Confidentiality',
      required: false,
      options: {
        options: [
          { label: 'Non-confidential', value: 'non-confidential' },
          { label: 'Confidential', value: 'confidential' },
          { label: 'All', value: 'all' },
        ],
      },
    }),
    archived: Property.StaticDropdown({
      displayName: 'Archived State',
      required: false,
      options: {
        options: [
          { label: 'Active Only', value: 'false' },
          { label: 'Archived Only', value: 'true' },
          { label: 'All', value: 'all' },
        ],
      },
    }),
    snoozed: Property.StaticDropdown({
      displayName: 'Snoozed State',
      required: false,
      options: {
        options: [
          { label: 'Snoozed Only', value: 'true' },
          { label: 'Unsnoozed Only', value: 'false' },
        ],
      },
    }),
    created_at_start: Property.DateTime({ displayName: 'Created At Start', required: false }),
    created_at_end: Property.DateTime({ displayName: 'Created At End', required: false }),
    updated_at_start: Property.DateTime({ displayName: 'Updated At Start', required: false }),
    updated_at_end: Property.DateTime({ displayName: 'Updated At End', required: false }),
    advanced_at_start: Property.DateTime({ displayName: 'Advanced At Start', required: false }),
    advanced_at_end: Property.DateTime({ displayName: 'Advanced At End', required: false }),
    archived_at_start: Property.DateTime({ displayName: 'Archived At Start', required: false }),
    archived_at_end: Property.DateTime({ displayName: 'Archived At End', required: false }),
    include: includeProp,
    expand: expandProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const query = compact({
      limit: props.limit ?? 100,
      offset: props.offset,
      contact_id: toStringArray(props.contact_id),
      posting_id: toStringArray(props.posting_id),
      archived_posting_id: toStringArray(props.archived_posting_id),
      stage_id: toStringArray(props.stage_id),
      archive_reason_id: toStringArray(props.archive_reason_id),
      email: props.email,
      tag: toStringArray(props.tag),
      source: toStringArray(props.source),
      origin: toStringArray(props.origin),
      confidentiality: props.confidentiality,
      archived: props.archived === 'all' ? undefined : props.archived,
      snoozed: props.snoozed,
      created_at_start: toEpochMs(props.created_at_start),
      created_at_end: toEpochMs(props.created_at_end),
      updated_at_start: toEpochMs(props.updated_at_start),
      updated_at_end: toEpochMs(props.updated_at_end),
      advanced_at_start: toEpochMs(props.advanced_at_start),
      advanced_at_end: toEpochMs(props.advanced_at_end),
      archived_at_start: toEpochMs(props.archived_at_start),
      archived_at_end: toEpochMs(props.archived_at_end),
      include: toStringArray(props.include),
      expand: toStringArray(props.expand),
    })
    return leverList(getAuth(context.auth), '/opportunities', query)
  },
})

const getOpportunityAction = createAction({
  name: 'get_opportunity',
  displayName: 'Get Opportunity',
  description: 'Retrieve a single candidate opportunity by ID',
  requireAuth: true,
  props: {
    opportunity_id: Property.ShortText({ displayName: 'Opportunity ID', required: true }),
    include: includeProp,
    expand: expandProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const body = await leverRequest(getAuth(context.auth), `/opportunities/${encodeURIComponent(String(props.opportunity_id))}`, {
      query: compact({
        include: toStringArray(props.include),
        expand: toStringArray(props.expand),
      }),
    })
    return unwrapData(body)
  },
})

const findOpportunityByEmailAction = createAction({
  name: 'find_opportunity_by_email',
  displayName: 'Find Opportunity by Email',
  description: 'Find the first Lever opportunity matching a candidate email address',
  requireAuth: true,
  props: {
    email: Property.ShortText({ displayName: 'Email Address', required: true }),
    include: includeProp,
    expand: expandProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const result = await leverList<JsonRecord>(getAuth(context.auth), '/opportunities', compact({
      email: props.email,
      limit: 1,
      include: toStringArray(props.include),
      expand: toStringArray(props.expand),
    }))
    return result.data[0] ? { found: true, opportunity: result.data[0] } : { found: false }
  },
})

function buildOpportunityBody(props: JsonRecord): JsonRecord {
  const body = compact({
    name: props.name,
    headline: props.headline,
    location: props.location,
    origin: props.origin,
    owner: props.owner_id,
    contact: props.contact_id,
    stage: props.stage_id,
  })

  const email = String(props.email ?? '').trim()
  if (email) body.emails = [email]
  const phone = String(props.phone ?? '').trim()
  if (phone) body.phones = [compact({ value: phone, type: props.phone_type })]
  const createdAt = toEpochMs(props.created_at)
  if (createdAt !== undefined) body.createdAt = createdAt

  const links = toStringArray(props.links)
  if (links.length) body.links = links
  const tags = toStringArray(props.tags)
  if (tags.length) body.tags = tags
  const sources = toStringArray(props.sources)
  if (sources.length) body.sources = sources
  const postings = toStringArray(props.posting_ids)
  if (postings.length) body.postings = postings
  const followers = toStringArray(props.follower_ids)
  if (followers.length) body.followers = followers

  if (props.archived_reason_id || props.archived_at) {
    body.archived = compact({
      reason: props.archived_reason_id,
      archivedAt: toEpochMs(props.archived_at),
    })
  }

  return body
}

const createOpportunityAction = createAction({
  name: 'create_opportunity',
  displayName: 'Create Opportunity',
  description: 'Create a candidate opportunity in Lever',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Candidate Name', required: true }),
    perform_as: performAsRequiredProp,
    headline: Property.ShortText({ displayName: 'Headline', required: false }),
    email: Property.ShortText({ displayName: 'Email Address', required: false }),
    phone: Property.ShortText({ displayName: 'Phone Number', required: false }),
    phone_type: phoneTypeProp,
    location: Property.ShortText({ displayName: 'Location', required: false }),
    origin: Property.StaticDropdown({ displayName: 'Origin', required: false, defaultValue: 'sourced', options: { options: COMMON_ORIGINS } }),
    owner_id: Property.ShortText({ displayName: 'Owner/User ID', required: false }),
    contact_id: Property.ShortText({ displayName: 'Existing Contact ID', required: false }),
    stage_id: Property.ShortText({ displayName: 'Stage ID', required: false }),
    created_at: Property.DateTime({ displayName: 'Created At', description: 'Historical opportunity creation time. Future dates are not allowed by Lever.', required: false }),
    parse_resume: Property.Checkbox({ displayName: 'Parse Resume', description: 'Ask Lever to parse a resume when one is included through Lever-supported upload fields.', required: false, defaultValue: false }),
    perform_as_posting_owner: Property.Checkbox({ displayName: 'Use Posting Owner', description: 'When exactly one posting ID is provided, set the owner to the posting owner.', required: false, defaultValue: false }),
    posting_ids: arrayProp('Posting IDs'),
    follower_ids: arrayProp('Follower User IDs'),
    tags: arrayProp('Tags'),
    sources: arrayProp('Sources'),
    links: arrayProp('Links', 'Candidate links such as LinkedIn, portfolio, or GitHub URLs.'),
    archived_reason_id: Property.Dropdown({
      displayName: 'Archived Reason',
      description: 'Optional archive reason to create this opportunity as archived.',
      required: false,
      auth: leverAuth,
      refreshers: ['auth'],
      async options({ auth }) {
        const leverAuth = authForDropdown(auth)
        if (!leverAuth) return disabledOptions('Please connect Lever first.')
        return { options: await fetchDropdownOptions(leverAuth, '/archive_reasons', ['text']) }
      },
    }),
    archived_at: Property.DateTime({ displayName: 'Archived At', description: 'Optional historical archive time. Requires an archive reason.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const body = await leverRequest(getAuth(context.auth), '/opportunities', {
      method: 'POST',
      query: compact({
        perform_as: props.perform_as,
        parse: props.parse_resume ? true : undefined,
        perform_as_posting_owner: props.perform_as_posting_owner ? true : undefined,
      }),
      body: buildOpportunityBody(props),
    })
    return unwrapData(body)
  },
})

const updateOpportunityStageAction = createAction({
  name: 'update_opportunity_stage',
  displayName: 'Update Opportunity Stage',
  description: 'Move an opportunity to another Lever stage',
  requireAuth: true,
  props: {
    opportunity_id: Property.ShortText({ displayName: 'Opportunity ID', required: true }),
    stage: stageProp,
    perform_as: performAsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const body = await leverRequest(getAuth(context.auth), `/opportunities/${encodeURIComponent(String(props.opportunity_id))}/stage`, {
      method: 'PUT',
      query: compact({ perform_as: props.perform_as }),
      body: { stage: props.stage },
    })
    return unwrapData(body)
  },
})

const updateOpportunityArchiveStateAction = createAction({
  name: 'update_opportunity_archive_state',
  displayName: 'Update Opportunity Archive State',
  description: 'Archive or unarchive an opportunity by setting or clearing the archive reason',
  requireAuth: true,
  props: {
    opportunity_id: Property.ShortText({ displayName: 'Opportunity ID', required: true }),
    reason_id: Property.Dropdown({
      displayName: 'Archive Reason',
      description: 'Leave empty to unarchive.',
      required: false,
      auth: leverAuth,
      refreshers: ['auth'],
      async options({ auth }) {
        const leverAuth = authForDropdown(auth)
        if (!leverAuth) return disabledOptions('Please connect Lever first.')
        return { options: await fetchDropdownOptions(leverAuth, '/archive_reasons', ['text']) }
      },
    }),
    clean_interviews: Property.Checkbox({
      displayName: 'Clean Interviews',
      description: 'Remove pending interviews from the opportunity when archiving.',
      required: false,
      defaultValue: false,
    }),
    requisition_id: Property.ShortText({
      displayName: 'Requisition ID',
      description: 'Optional requisition used when hiring against a requisition.',
      required: false,
    }),
    perform_as: performAsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const payload = compact({
      cleanInterviews: props.clean_interviews ? true : undefined,
      requisitionId: props.requisition_id,
    })
    payload.reason = props.reason_id || null
    const body = await leverRequest(getAuth(context.auth), `/opportunities/${encodeURIComponent(String(props.opportunity_id))}/archived`, {
      method: 'PUT',
      query: compact({ perform_as: props.perform_as }),
      body: payload,
    })
    return unwrapData(body)
  },
})

const addNoteToOpportunityAction = createAction({
  name: 'add_note_to_opportunity',
  displayName: 'Add Note to Opportunity',
  description: 'Add an internal note to a Lever opportunity',
  requireAuth: true,
  props: {
    opportunity_id: Property.ShortText({ displayName: 'Opportunity ID', required: true }),
    note: Property.LongText({ displayName: 'Note', required: true }),
    perform_as: performAsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const body = await leverRequest(getAuth(context.auth), `/opportunities/${encodeURIComponent(String(props.opportunity_id))}/notes`, {
      method: 'POST',
      query: compact({ perform_as: props.perform_as }),
      body: { value: props.note },
    })
    return unwrapData(body)
  },
})

const listOpportunityNotesAction = createAction({
  name: 'list_opportunity_notes',
  displayName: 'List Opportunity Notes',
  description: 'List notes for a Lever opportunity',
  requireAuth: true,
  props: {
    opportunity_id: Property.ShortText({ displayName: 'Opportunity ID', required: true }),
    ...pagingProps,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return leverList(getAuth(context.auth), `/opportunities/${encodeURIComponent(String(props.opportunity_id))}/notes`, compact({
      limit: props.limit ?? 100,
      offset: props.offset,
    }))
  },
})

function createOpportunityArrayUpdateAction(config: {
  name: string
  displayName: string
  description: string
  pathSuffix: string
  fieldName: 'links' | 'tags' | 'sources'
  fieldDisplayName: string
}) {
  return createAction({
    name: config.name,
    displayName: config.displayName,
    description: config.description,
    requireAuth: true,
    props: {
      opportunity_id: Property.ShortText({ displayName: 'Opportunity ID', required: true }),
      values: Property.Array({
        displayName: config.fieldDisplayName,
        required: true,
        properties: {
          value: Property.ShortText({ displayName: 'Value', required: true }),
        },
      }),
      perform_as: performAsProp,
    },
    async run(context) {
      const props = context.propsValue as JsonRecord
      const values = toStringArray(props.values)
      if (values.length === 0) throw new Error(`${config.fieldDisplayName} must include at least one value`)
      const body = await leverRequest(getAuth(context.auth), `/opportunities/${encodeURIComponent(String(props.opportunity_id))}/${config.pathSuffix}`, {
        method: 'POST',
        query: compact({ perform_as: props.perform_as }),
        body: { [config.fieldName]: values },
      })
      return unwrapData(body)
    },
  })
}

const addLinksToOpportunityAction = createOpportunityArrayUpdateAction({
  name: 'add_links_to_opportunity',
  displayName: 'Add Links to Opportunity',
  description: 'Add profile, portfolio, or other links to an opportunity contact',
  pathSuffix: 'addLinks',
  fieldName: 'links',
  fieldDisplayName: 'Links',
})

const removeLinksFromOpportunityAction = createOpportunityArrayUpdateAction({
  name: 'remove_links_from_opportunity',
  displayName: 'Remove Links from Opportunity',
  description: 'Remove links from an opportunity contact',
  pathSuffix: 'removeLinks',
  fieldName: 'links',
  fieldDisplayName: 'Links',
})

const addTagsToOpportunityAction = createOpportunityArrayUpdateAction({
  name: 'add_tags_to_opportunity',
  displayName: 'Add Tags to Opportunity',
  description: 'Add tags to a Lever opportunity',
  pathSuffix: 'addTags',
  fieldName: 'tags',
  fieldDisplayName: 'Tags',
})

const removeTagsFromOpportunityAction = createOpportunityArrayUpdateAction({
  name: 'remove_tags_from_opportunity',
  displayName: 'Remove Tags from Opportunity',
  description: 'Remove tags from a Lever opportunity',
  pathSuffix: 'removeTags',
  fieldName: 'tags',
  fieldDisplayName: 'Tags',
})

const addSourcesToOpportunityAction = createOpportunityArrayUpdateAction({
  name: 'add_sources_to_opportunity',
  displayName: 'Add Sources to Opportunity',
  description: 'Add sources to a Lever opportunity',
  pathSuffix: 'addSources',
  fieldName: 'sources',
  fieldDisplayName: 'Sources',
})

const removeSourcesFromOpportunityAction = createOpportunityArrayUpdateAction({
  name: 'remove_sources_from_opportunity',
  displayName: 'Remove Sources from Opportunity',
  description: 'Remove sources from a Lever opportunity',
  pathSuffix: 'removeSources',
  fieldName: 'sources',
  fieldDisplayName: 'Sources',
})

const listOpportunityFeedbackAction = createAction({
  name: 'list_opportunity_feedback',
  displayName: 'List Opportunity Feedback',
  description: 'List feedback for a Lever opportunity, optionally filtered by template',
  requireAuth: true,
  props: {
    opportunity_id: Property.ShortText({ displayName: 'Opportunity ID', required: true }),
    template_id: Property.Dropdown({
      displayName: 'Feedback Template',
      required: false,
      auth: leverAuth,
      refreshers: ['auth'],
      async options({ auth }) {
        const leverAuth = authForDropdown(auth)
        if (!leverAuth) return disabledOptions('Please connect Lever first.')
        return { options: await fetchDropdownOptions(leverAuth, '/feedback_templates', ['text'], { include: 'text' }) }
      },
    }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const result = await leverList<JsonRecord>(getAuth(context.auth), `/opportunities/${encodeURIComponent(String(props.opportunity_id))}/feedback`)
    if (!props.template_id) return result
    return {
      ...result,
      data: result.data.filter((entry) => entry.baseTemplateId === props.template_id),
    }
  },
})

const listOpportunityFormsAction = createAction({
  name: 'list_opportunity_forms',
  displayName: 'List Opportunity Forms',
  description: 'List forms for a Lever opportunity, optionally filtered by template',
  requireAuth: true,
  props: {
    opportunity_id: Property.ShortText({ displayName: 'Opportunity ID', required: true }),
    template_id: Property.Dropdown({
      displayName: 'Form Template',
      required: false,
      auth: leverAuth,
      refreshers: ['auth'],
      async options({ auth }) {
        const leverAuth = authForDropdown(auth)
        if (!leverAuth) return disabledOptions('Please connect Lever first.')
        return { options: await fetchDropdownOptions(leverAuth, '/form_templates', ['text'], { include: 'text' }) }
      },
    }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const result = await leverList<JsonRecord>(getAuth(context.auth), `/opportunities/${encodeURIComponent(String(props.opportunity_id))}/forms`)
    if (!props.template_id) return result
    return {
      ...result,
      data: result.data.filter((entry) => entry.baseTemplateId === props.template_id),
    }
  },
})

const listOpportunityInterviewsAction = createAction({
  name: 'list_opportunity_interviews',
  displayName: 'List Opportunity Interviews',
  description: 'List interview panels and interviews scheduled for an opportunity',
  requireAuth: true,
  props: {
    opportunity_id: Property.ShortText({ displayName: 'Opportunity ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return leverList(getAuth(context.auth), `/opportunities/${encodeURIComponent(String(props.opportunity_id))}/panels`, {
      expand: ['stage'],
      include: ['id', 'stage', 'start', 'interviews'],
    })
  },
})

const listOpportunityFileActionsAction = createAction({
  name: 'list_opportunity_file_actions',
  displayName: 'List Opportunity File Actions',
  description: 'List recent file upload, resume import, and file removal activity for an opportunity',
  requireAuth: true,
  props: {
    opportunity_id: Property.ShortText({ displayName: 'Opportunity ID', required: true }),
    limit: Property.Number({
      displayName: 'Limit',
      description: 'Number of file actions to return, up to 100.',
      required: false,
      defaultValue: 50,
    }),
    offset: pagingProps.offset,
    occurred_at_start: Property.DateTime({ displayName: 'Occurred At Start', required: false }),
    occurred_at_end: Property.DateTime({ displayName: 'Occurred At End', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return leverList(getAuth(context.auth), `/opportunities/${encodeURIComponent(String(props.opportunity_id))}/file_actions`, compact({
      limit: props.limit ?? 50,
      offset: props.offset,
      occurred_at_start: toEpochMs(props.occurred_at_start),
      occurred_at_end: toEpochMs(props.occurred_at_end),
    }))
  },
})

const listDeletedOpportunitiesAction = createAction({
  name: 'list_deleted_opportunities',
  displayName: 'List Deleted Opportunities',
  description: 'List opportunities deleted from Lever within an optional time range',
  requireAuth: true,
  props: {
    ...pagingProps,
    deleted_at_start: Property.DateTime({ displayName: 'Deleted At Start', required: false }),
    deleted_at_end: Property.DateTime({ displayName: 'Deleted At End', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return leverList(getAuth(context.auth), '/opportunities/deleted', compact({
      limit: props.limit ?? 100,
      offset: props.offset,
      deleted_at_start: toEpochMs(props.deleted_at_start),
      deleted_at_end: toEpochMs(props.deleted_at_end),
    }))
  },
})

const listPostingsAction = createAction({
  name: 'list_postings',
  displayName: 'List Postings',
  description: 'List Lever job postings',
  requireAuth: true,
  props: {
    ...pagingProps,
    state: Property.StaticDropdown({
      displayName: 'State',
      required: false,
      options: {
        options: [
          { label: 'Published', value: 'published' },
          { label: 'Internal', value: 'internal' },
          { label: 'Pending', value: 'pending' },
          { label: 'Closed', value: 'closed' },
          { label: 'Draft', value: 'draft' },
        ],
      },
    }),
    include: includeProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return leverList(getAuth(context.auth), '/postings', compact({
      limit: props.limit ?? 100,
      offset: props.offset,
      state: props.state,
      include: toStringArray(props.include),
    }))
  },
})

const getPostingAction = createAction({
  name: 'get_posting',
  displayName: 'Get Posting',
  description: 'Get a Lever job posting by ID',
  requireAuth: true,
  props: {
    posting_id: Property.ShortText({ displayName: 'Posting ID', required: true }),
    include: includeProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const body = await leverRequest(getAuth(context.auth), `/postings/${encodeURIComponent(String(props.posting_id))}`, {
      query: compact({ include: toStringArray(props.include) }),
    })
    return unwrapData(body)
  },
})

function createListReferenceAction(name: string, displayName: string, description: string, path: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: { ...pagingProps },
    async run(context) {
      const props = context.propsValue as JsonRecord
      return leverList(getAuth(context.auth), path, compact({ limit: props.limit ?? 100, offset: props.offset }))
    },
  })
}

const listStagesAction = createListReferenceAction('list_stages', 'List Stages', 'List Lever pipeline stages', '/stages')
const listUsersAction = createListReferenceAction('list_users', 'List Users', 'List Lever users', '/users')
const listArchiveReasonsAction = createListReferenceAction('list_archive_reasons', 'List Archive Reasons', 'List Lever archive reasons', '/archive_reasons')
const listTagsAction = createListReferenceAction('list_tags', 'List Tags', 'List Lever tags', '/tags')
const listSourcesAction = createListReferenceAction('list_sources', 'List Sources', 'List Lever sources', '/sources')

async function createLeverWebhook(
  auth: LeverAuth,
  event: string,
  url: string,
  conditions?: JsonRecord,
): Promise<JsonRecord> {
  const configuration = conditions && Object.keys(conditions).length > 0
    ? { conditions }
    : undefined
  const body = await leverRequest(auth, '/webhooks', {
    method: 'POST',
    body: compact({
      url,
      event,
      verifyConnection: false,
      configuration,
    }),
  })
  return unwrapData<JsonRecord>(body)
}

function toHex(bytes: ArrayBuffer): string {
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let index = 0; index < a.length; index += 1) {
    diff |= a.charCodeAt(index) ^ b.charCodeAt(index)
  }
  return diff === 0
}

async function hmacSha256Hex(secret: string, value: string): Promise<string> {
  const encoder = new TextEncoder()
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  return toHex(await crypto.subtle.sign('HMAC', key, encoder.encode(value)))
}

async function verifyWebhookPayload(context: any): Promise<void> {
  const signatureToken = await context.store.get('signatureToken') as string | null
  if (!signatureToken) return
  const body = context.payload?.body
  if (!isRecord(body)) throw new Error('Lever webhook payload is missing a JSON body.')
  const token = typeof body.token === 'string' ? body.token : ''
  const triggeredAt = body.triggeredAt != null ? String(body.triggeredAt) : ''
  const signature = typeof body.signature === 'string' ? body.signature : ''
  if (!token || !triggeredAt || !signature) {
    throw new Error('Lever webhook payload is missing token, triggeredAt, or signature.')
  }
  const expected = await hmacSha256Hex(signatureToken, `${token}${triggeredAt}`)
  if (!constantTimeEqual(expected.toLowerCase(), signature.toLowerCase())) {
    throw new Error('Lever webhook signature verification failed.')
  }
}

function createLeverWebhookTrigger(config: {
  name: string
  displayName: string
  description: string
  event: string
  sampleData: JsonRecord
  allowOriginFilter?: boolean
}) {
  return createTrigger({
    name: config.name,
    displayName: config.displayName,
    description: config.description,
    type: TriggerStrategy.WEBHOOK,
    requireAuth: true,
    props: config.allowOriginFilter
      ? {
          origins: Property.StaticMultiSelectDropdown({
            displayName: 'Origins',
            description: 'Only receive events for these candidate origins. Leave empty for all origins.',
            required: false,
            options: { options: COMMON_ORIGINS },
          }),
        }
      : {},
    sampleData: config.sampleData,
    async onEnable(context) {
      const props = context.propsValue as JsonRecord
      const origins = toStringArray(props.origins)
      const webhook = await createLeverWebhook(
        getAuth(context.auth),
        config.event,
        context.webhookUrl,
        origins.length ? { origins } : undefined,
      )
      await context.store.put('webhookId', String(webhook.id ?? ''))
      if (webhook.signatureToken) await context.store.put('signatureToken', webhook.signatureToken)
    },
    async onDisable(context) {
      const webhookId = await context.store.get('webhookId') as string | null
      if (!webhookId) return
      try {
        await leverRequest(getAuth(context.auth), `/webhooks/${encodeURIComponent(webhookId)}`, { method: 'DELETE' })
      } catch {
        // Webhook may already be deleted in Lever.
      }
    },
    async run(context) {
      await verifyWebhookPayload(context)
      return [context.payload.body]
    },
  })
}

const applicationCreatedTrigger = createLeverWebhookTrigger({
  name: 'application_created',
  displayName: 'Application Created',
  description: 'Triggers when a new application is created in Lever',
  event: 'applicationCreated',
  allowOriginFilter: true,
  sampleData: {
    event: 'applicationCreated',
    data: { opportunityId: 'opp_123', candidateId: 'candidate_123', postingId: 'posting_123' },
  },
})

const candidateStageChangedTrigger = createLeverWebhookTrigger({
  name: 'candidate_stage_changed',
  displayName: 'Candidate Stage Changed',
  description: 'Triggers when a candidate opportunity changes stage',
  event: 'candidateStageChange',
  allowOriginFilter: true,
  sampleData: {
    event: 'candidateStageChange',
    data: { opportunityId: 'opp_123', fromStageId: 'stage_1', toStageId: 'stage_2' },
  },
})

const candidateArchivedStateChangedTrigger = createLeverWebhookTrigger({
  name: 'candidate_archived_state_changed',
  displayName: 'Candidate Archived State Changed',
  description: 'Triggers when a candidate is archived or unarchived',
  event: 'candidateArchiveChange',
  allowOriginFilter: true,
  sampleData: {
    event: 'candidateArchiveChange',
    data: { opportunityId: 'opp_123', archived: { reason: 'reason_123' } },
  },
})

const candidateHiredTrigger = createLeverWebhookTrigger({
  name: 'candidate_hired',
  displayName: 'Candidate Hired',
  description: 'Triggers when a candidate is marked hired',
  event: 'candidateHired',
  allowOriginFilter: true,
  sampleData: {
    event: 'candidateHired',
    data: { opportunityId: 'opp_123', postingId: 'posting_123' },
  },
})

const interviewCreatedTrigger = createLeverWebhookTrigger({
  name: 'interview_created',
  displayName: 'Interview Created',
  description: 'Triggers when an interview is created',
  event: 'interviewCreated',
  sampleData: {
    event: 'interviewCreated',
    data: { opportunityId: 'opp_123', interviewId: 'interview_123' },
  },
})

const interviewUpdatedTrigger = createLeverWebhookTrigger({
  name: 'interview_updated',
  displayName: 'Interview Updated',
  description: 'Triggers when an interview is updated',
  event: 'interviewUpdated',
  sampleData: {
    event: 'interviewUpdated',
    data: { opportunityId: 'opp_123', interviewId: 'interview_123' },
  },
})

const contactCreatedTrigger = createLeverWebhookTrigger({
  name: 'contact_created',
  displayName: 'Contact Created',
  description: 'Triggers when a Lever contact is created',
  event: 'contactCreated',
  sampleData: {
    event: 'contactCreated',
    data: { contactId: 'contact_123' },
  },
})

const contactUpdatedTrigger = createLeverWebhookTrigger({
  name: 'contact_updated',
  displayName: 'Contact Updated',
  description: 'Triggers when a Lever contact is updated',
  event: 'contactUpdated',
  sampleData: {
    event: 'contactUpdated',
    data: { contactId: 'contact_123' },
  },
})

export const lever = createPiece({
  displayName: 'Lever',
  description: 'Applicant tracking and recruiting platform for candidate, opportunity, interview, and hiring workflows',
  logoUrl: 'https://weavz.io/integrations/lever.svg',
  authors: [],
  categories: [PieceCategory.HUMAN_RESOURCES],
  auth: leverAuth,
  actions: [
    listOpportunitiesAction,
    getOpportunityAction,
    findOpportunityByEmailAction,
    createOpportunityAction,
    updateOpportunityStageAction,
    updateOpportunityArchiveStateAction,
    addNoteToOpportunityAction,
    listOpportunityNotesAction,
    addLinksToOpportunityAction,
    removeLinksFromOpportunityAction,
    addTagsToOpportunityAction,
    removeTagsFromOpportunityAction,
    addSourcesToOpportunityAction,
    removeSourcesFromOpportunityAction,
    listOpportunityFeedbackAction,
    listOpportunityFormsAction,
    listOpportunityInterviewsAction,
    listOpportunityFileActionsAction,
    listDeletedOpportunitiesAction,
    listPostingsAction,
    getPostingAction,
    listStagesAction,
    listUsersAction,
    listArchiveReasonsAction,
    listTagsAction,
    listSourcesAction,
  ],
  triggers: [
    applicationCreatedTrigger,
    candidateStageChangedTrigger,
    candidateArchivedStateChangedTrigger,
    candidateHiredTrigger,
    interviewCreatedTrigger,
    interviewUpdatedTrigger,
    contactCreatedTrigger,
    contactUpdatedTrigger,
  ],
})
