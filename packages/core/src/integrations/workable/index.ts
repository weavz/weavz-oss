import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { customAuthPropsWithLegacySecret } from '../auth-helpers'

type WorkableAuth = {
  subdomain?: string
  apiKey: string
}

type WorkableRecord = Record<string, unknown>

function normalizeSubdomain(value: string): string {
  const trimmed = value.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '')
  const subdomain = trimmed.endsWith('.workable.com') ? trimmed.slice(0, -'.workable.com'.length) : trimmed
  if (!/^[a-z0-9][a-z0-9-]*$/.test(subdomain)) {
    throw new Error('Workable subdomain must be the subdomain from company.workable.com')
  }
  return subdomain
}

async function discoverSubdomain(apiKey: string): Promise<string> {
  const response = await fetch('https://workable.com/spi/v3/accounts', {
    headers: {
      Authorization: `Bearer ${apiKey}`,
      Accept: 'application/json',
    },
  })
  const text = await response.text()
  let data: unknown = text
  if (text) {
    try {
      data = JSON.parse(text)
    } catch {
      data = text
    }
  }
  if (!response.ok) {
    throw new Error(`Workable accounts API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  }
  const accounts = data && typeof data === 'object' && 'accounts' in data ? (data as { accounts?: unknown }).accounts : undefined
  const firstAccount = Array.isArray(accounts) ? accounts[0] : undefined
  const subdomain =
    firstAccount && typeof firstAccount === 'object' && 'subdomain' in firstAccount
      ? (firstAccount as { subdomain?: unknown }).subdomain
      : undefined
  if (typeof subdomain !== 'string' || !subdomain.trim()) {
    throw new Error('Workable account subdomain was not returned for this API token.')
  }
  return subdomain
}

async function baseUrl(auth: WorkableAuth): Promise<string> {
  const subdomain = auth.subdomain?.trim() || (await discoverSubdomain(auth.apiKey))
  return `https://${normalizeSubdomain(subdomain)}.workable.com/spi/v3`
}

function workableAuth(auth: unknown): WorkableAuth {
  return customAuthPropsWithLegacySecret<WorkableAuth>(
    auth,
    (apiKey) => ({ apiKey }),
    'Workable authentication',
  )
}

function compact(value: WorkableRecord): WorkableRecord {
  return Object.fromEntries(
    Object.entries(value).filter(([, entry]) => entry !== undefined && entry !== null && entry !== ''),
  )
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

function appendQuery(url: URL, query?: WorkableRecord): void {
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value === undefined || value === null || value === '') continue
    if (Array.isArray(value)) {
      const queryKey = key.endsWith('[]') ? key : `${key}[]`
      for (const item of toStringArray(value)) url.searchParams.append(queryKey, item)
      continue
    }
    url.searchParams.set(key, String(value))
  }
}

function normalizeLimit(value: unknown, fallback = 50): number {
  const parsed = Number(value)
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback
  return Math.min(Math.floor(parsed), 100)
}

function normalizePath(path: string): string {
  const trimmed = path.trim()
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || /^[a-z][a-z0-9+.-]*:/i.test(trimmed)) {
    throw new Error('Workable API path must be a relative path starting with /')
  }
  return trimmed
}

async function workableRequest<T = unknown>(
  auth: WorkableAuth,
  path: string,
  options: {
    method?: 'GET' | 'POST'
    query?: WorkableRecord
    body?: WorkableRecord
  } = {},
): Promise<T> {
  const url = new URL(`${await baseUrl(auth)}${normalizePath(path)}`)
  appendQuery(url, options.query)

  const headers: Record<string, string> = {
    Authorization: `Bearer ${auth.apiKey}`,
    Accept: 'application/json',
  }
  if (options.body !== undefined) headers['Content-Type'] = 'application/json'

  const response = await fetch(url.toString(), {
    method: options.method || 'GET',
    headers,
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  })

  const text = await response.text()
  let data: unknown = text
  if (text) {
    try {
      data = JSON.parse(text)
    } catch {
      data = text
    }
  } else {
    data = { success: true }
  }

  if (!response.ok) {
    throw new Error(`Workable API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  }
  return data as T
}

const includeFieldsProp = Property.StaticMultiSelectDropdown({
  displayName: 'Include Fields',
  description: 'Optional larger job fields to include. Leave empty for compact job payloads.',
  required: false,
  options: {
    options: [
      { label: 'Description', value: 'description' },
      { label: 'Full Description', value: 'full_description' },
      { label: 'Requirements', value: 'requirements' },
      { label: 'Benefits', value: 'benefits' },
    ],
  },
})

const listJobsAction = createAction({
  name: 'list_jobs',
  displayName: 'List Jobs',
  description: 'List Workable jobs with published jobs as the default.',
  requireAuth: true,
  props: {
    state: Property.StaticDropdown({
      displayName: 'State',
      required: false,
      defaultValue: 'published',
      options: {
        options: [
          { label: 'Published', value: 'published' },
          { label: 'Draft', value: 'draft' },
          { label: 'Archived', value: 'archived' },
          { label: 'Closed', value: 'closed' },
        ],
      },
    }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    since_id: Property.ShortText({ displayName: 'Since ID', required: false }),
    max_id: Property.ShortText({ displayName: 'Max ID', required: false }),
    created_after: Property.DateTime({ displayName: 'Created After', required: false }),
    updated_after: Property.DateTime({ displayName: 'Updated After', required: false }),
    include_fields: includeFieldsProp,
  },
  async run(context) {
    const auth = workableAuth(context.auth)
    const props = context.propsValue as WorkableRecord
    return workableRequest(auth, '/jobs', {
      query: compact({
        state: props.state || 'published',
        limit: normalizeLimit(props.limit),
        since_id: props.since_id,
        max_id: props.max_id,
        created_after: props.created_after,
        updated_after: props.updated_after,
        include_fields: toStringArray(props.include_fields),
      }),
    })
  },
})

const getJobAction = createAction({
  name: 'get_job',
  displayName: 'Get Job',
  description: 'Get one Workable job by shortcode.',
  requireAuth: true,
  props: {
    shortcode: Property.ShortText({ displayName: 'Job Shortcode', required: true }),
    include_fields: includeFieldsProp,
  },
  async run(context) {
    const auth = workableAuth(context.auth)
    const props = context.propsValue as WorkableRecord
    return workableRequest(auth, `/jobs/${encodeURIComponent(String(props.shortcode))}`, {
      query: compact({ include_fields: toStringArray(props.include_fields) }),
    })
  },
})

const listCandidatesAction = createAction({
  name: 'list_candidates',
  displayName: 'List Candidates',
  description: 'List Workable candidates with explicit filters.',
  requireAuth: true,
  props: {
    email: Property.ShortText({ displayName: 'Email Address', required: false }),
    shortcode: Property.ShortText({ displayName: 'Job Shortcode', required: false }),
    stage: Property.ShortText({ displayName: 'Stage', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    since_id: Property.ShortText({ displayName: 'Since ID', required: false }),
    max_id: Property.ShortText({ displayName: 'Max ID', required: false }),
    created_after: Property.DateTime({ displayName: 'Created After', required: false }),
    updated_after: Property.DateTime({ displayName: 'Updated After', required: false }),
  },
  async run(context) {
    const auth = workableAuth(context.auth)
    const props = context.propsValue as WorkableRecord
    return workableRequest(auth, '/candidates', {
      query: compact({
        email: props.email,
        shortcode: props.shortcode,
        stage: props.stage,
        limit: normalizeLimit(props.limit),
        since_id: props.since_id,
        max_id: props.max_id,
        created_after: props.created_after,
        updated_after: props.updated_after,
      }),
    })
  },
})

const getCandidateAction = createAction({
  name: 'get_candidate',
  displayName: 'Get Candidate',
  description: 'Get one Workable candidate by ID.',
  requireAuth: true,
  props: {
    candidate_id: Property.ShortText({ displayName: 'Candidate ID', required: true }),
  },
  async run(context) {
    const auth = workableAuth(context.auth)
    const props = context.propsValue as WorkableRecord
    return workableRequest(auth, `/candidates/${encodeURIComponent(String(props.candidate_id))}`)
  },
})

const listStagesAction = createAction({
  name: 'list_stages',
  displayName: 'List Job Stages',
  description: 'List stages for a Workable job.',
  requireAuth: true,
  props: {
    shortcode: Property.ShortText({ displayName: 'Job Shortcode', required: true }),
  },
  async run(context) {
    const auth = workableAuth(context.auth)
    const props = context.propsValue as WorkableRecord
    return workableRequest(auth, `/jobs/${encodeURIComponent(String(props.shortcode))}/stages`)
  },
})

const listMembersAction = createAction({
  name: 'list_members',
  displayName: 'List Members',
  description: 'List Workable account members with active members as the default.',
  requireAuth: true,
  props: {
    status: Property.StaticDropdown({
      displayName: 'Status',
      required: false,
      defaultValue: 'active',
      options: {
        options: [
          { label: 'Active', value: 'active' },
          { label: 'Inactive', value: 'inactive' },
          { label: 'All', value: 'all' },
        ],
      },
    }),
    role: Property.StaticDropdown({
      displayName: 'Role',
      required: false,
      options: {
        options: [
          { label: 'Simple', value: 'simple' },
          { label: 'Admin', value: 'admin' },
          { label: 'Reviewer', value: 'reviewer' },
        ],
      },
    }),
    shortcode: Property.ShortText({ displayName: 'Job Shortcode', required: false }),
    email: Property.ShortText({ displayName: 'Email Address', required: false }),
    name: Property.ShortText({ displayName: 'Name', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    since_id: Property.ShortText({ displayName: 'Since ID', required: false }),
    max_id: Property.ShortText({ displayName: 'Max ID', required: false }),
  },
  async run(context) {
    const auth = workableAuth(context.auth)
    const props = context.propsValue as WorkableRecord
    return workableRequest(auth, '/members', {
      query: compact({
        status: props.status || 'active',
        role: props.role,
        shortcode: props.shortcode,
        email: props.email,
        name: props.name,
        limit: normalizeLimit(props.limit),
        since_id: props.since_id,
        max_id: props.max_id,
      }),
    })
  },
})

const moveCandidateAction = createAction({
  name: 'move_candidate',
  displayName: 'Move Candidate',
  description: 'Move a Workable candidate to another stage.',
  requireAuth: true,
  props: {
    candidate_id: Property.ShortText({ displayName: 'Candidate ID', required: true }),
    member_id: Property.ShortText({
      displayName: 'Member ID',
      description: 'Workable member ID performing the move.',
      required: true,
    }),
    target_stage: Property.ShortText({ displayName: 'Target Stage', required: true }),
    fill_reserved_requisition: Property.Checkbox({
      displayName: 'Fill Reserved Requisition',
      required: false,
      defaultValue: false,
    }),
    requisition_id: Property.ShortText({ displayName: 'Requisition ID', required: false }),
  },
  async run(context) {
    const auth = workableAuth(context.auth)
    const props = context.propsValue as WorkableRecord
    return workableRequest(auth, `/candidates/${encodeURIComponent(String(props.candidate_id))}/move`, {
      method: 'POST',
      body: compact({
        member_id: props.member_id,
        target_stage: props.target_stage,
        fill_reserved_requisition: props.fill_reserved_requisition === true,
        requisition_id: props.requisition_id,
      }),
    })
  },
})

export const workable = createPiece({
  displayName: 'Workable',
  description: 'Recruiting jobs, candidates, stages, and member workflows',
  logoUrl: 'https://weavz.io/integrations/workable.svg',
  authors: [],
  categories: [PieceCategory.HUMAN_RESOURCES],
  auth: PieceAuth.CustomAuth({
    displayName: 'Workable API Token',
    description: 'Use a Workable account subdomain and API token.',
    required: true,
    props: {
      subdomain: Property.ShortText({
        displayName: 'Subdomain',
        description: 'Subdomain from company.workable.com.',
        required: true,
      }),
      apiKey: PieceAuth.SecretText({
        displayName: 'API Token',
        description: 'Workable API token with the needed r_jobs, r_candidates, and w_candidates scopes.',
        required: true,
      }),
    },
  }),
  actions: [
    listJobsAction,
    getJobAction,
    listCandidatesAction,
    getCandidateAction,
    listStagesAction,
    listMembersAction,
    moveCandidateAction,
  ],
  triggers: [],
})
