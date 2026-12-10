import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

const BASE_URL = 'https://api.ashbyhq.com'
const DEFAULT_LIMIT = 100
const MAX_LIMIT = 100

type AshbyRecord = Record<string, unknown>

function basicAuth(apiKey: string): string {
  return `Basic ${btoa(`${apiKey}:`)}`
}

function compact(value: AshbyRecord): AshbyRecord {
  return Object.fromEntries(
    Object.entries(value).filter(([, entry]) => entry !== undefined && entry !== null && entry !== ''),
  )
}

function clampLimit(value: unknown): number {
  const parsed = Number(value)
  if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_LIMIT
  return Math.min(Math.floor(parsed), MAX_LIMIT)
}

function unwrapValue(value: unknown): unknown {
  return value && typeof value === 'object' && 'value' in value ? (value as { value?: unknown }).value : value
}

function toEpochMs(value: unknown): number | undefined {
  const raw = unwrapValue(value)
  if (raw === undefined || raw === null || raw === '') return undefined
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw
  const parsed = new Date(String(raw)).getTime()
  if (!Number.isFinite(parsed)) throw new Error(`Expected a valid date/time, received: ${String(raw)}`)
  return parsed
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

function paginationBody(props: AshbyRecord): AshbyRecord {
  return compact({
    cursor: props.cursor,
    syncToken: props.sync_token,
    limit: clampLimit(props.limit),
    createdAfter: toEpochMs(props.created_after),
  })
}

async function ashbyRequest<T = unknown>(apiKey: string, endpoint: string, body?: AshbyRecord): Promise<T> {
  const response = await fetch(`${BASE_URL}/${endpoint}`, {
    method: 'POST',
    headers: {
      Authorization: basicAuth(apiKey),
      Accept: 'application/json; version=1',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body ?? {}),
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
    throw new Error(`Ashby API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  }
  return data as T
}

const pagingProps = {
  cursor: Property.ShortText({
    displayName: 'Cursor',
    description: 'Pagination cursor returned by Ashby.',
    required: false,
  }),
  sync_token: Property.ShortText({
    displayName: 'Sync Token',
    description: 'Ashby sync token from a previous response.',
    required: false,
  }),
  limit: Property.Number({
    displayName: 'Limit',
    description: 'Number of records to return, up to 100.',
    required: false,
    defaultValue: DEFAULT_LIMIT,
  }),
  created_after: Property.DateTime({
    displayName: 'Created After',
    description: 'Only return records created after this time when the endpoint supports it.',
    required: false,
  }),
}

const listCandidatesAction = createAction({
  name: 'list_candidates',
  displayName: 'List Candidates',
  description: 'List Ashby candidates with cursor pagination.',
  requireAuth: true,
  props: {
    ...pagingProps,
  },
  async run(context) {
    return ashbyRequest(secretTextValue(context.auth, 'Ashby API key'), 'candidate.list', paginationBody(context.propsValue as AshbyRecord))
  },
})

const getCandidateAction = createAction({
  name: 'get_candidate',
  displayName: 'Get Candidate',
  description: 'Get one Ashby candidate by ID.',
  requireAuth: true,
  props: {
    candidate_id: Property.ShortText({ displayName: 'Candidate ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as AshbyRecord
    return ashbyRequest(secretTextValue(context.auth, 'Ashby API key'), 'candidate.info', { id: props.candidate_id })
  },
})

const createCandidateAction = createAction({
  name: 'create_candidate',
  displayName: 'Create Candidate',
  description: 'Create a candidate with a minimal identity payload.',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Full Name', required: true }),
    email: Property.ShortText({ displayName: 'Email Address', required: false }),
    phone_number: Property.ShortText({ displayName: 'Phone Number', required: false }),
    linked_in_url: Property.ShortText({ displayName: 'LinkedIn URL', required: false }),
    source_id: Property.ShortText({ displayName: 'Source ID', required: false }),
  },
  async run(context) {
    const props = context.propsValue as AshbyRecord
    return ashbyRequest(secretTextValue(context.auth, 'Ashby API key'), 'candidate.create', compact({
      name: props.name,
      email: props.email,
      phoneNumber: props.phone_number,
      linkedInUrl: props.linked_in_url,
      sourceId: props.source_id,
    }))
  },
})

const listJobsAction = createAction({
  name: 'list_jobs',
  displayName: 'List Jobs',
  description: 'List Ashby jobs. Draft jobs are only included when explicitly selected.',
  requireAuth: true,
  props: {
    ...pagingProps,
    status: Property.StaticMultiSelectDropdown({
      displayName: 'Statuses',
      description: 'Job statuses to include. Leave empty for Ashby defaults.',
      required: false,
      options: {
        options: [
          { label: 'Open', value: 'Open' },
          { label: 'Closed', value: 'Closed' },
          { label: 'Archived', value: 'Archived' },
          { label: 'Draft', value: 'Draft' },
        ],
      },
    }),
  },
  async run(context) {
    const props = context.propsValue as AshbyRecord
    const body = paginationBody(props)
    const statuses = toStringArray(props.status)
    if (statuses.length > 0) body.status = statuses
    return ashbyRequest(secretTextValue(context.auth, 'Ashby API key'), 'job.list', body)
  },
})

const getJobAction = createAction({
  name: 'get_job',
  displayName: 'Get Job',
  description: 'Get one Ashby job by ID.',
  requireAuth: true,
  props: {
    job_id: Property.ShortText({ displayName: 'Job ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as AshbyRecord
    return ashbyRequest(secretTextValue(context.auth, 'Ashby API key'), 'job.info', { id: props.job_id })
  },
})

const listApplicationsAction = createAction({
  name: 'list_applications',
  displayName: 'List Applications',
  description: 'List Ashby applications with optional job and status filters.',
  requireAuth: true,
  props: {
    ...pagingProps,
    job_id: Property.ShortText({ displayName: 'Job ID', required: false }),
    status: Property.StaticDropdown({
      displayName: 'Status',
      required: false,
      options: {
        options: [
          { label: 'Active', value: 'Active' },
          { label: 'Lead', value: 'Lead' },
          { label: 'Hired', value: 'Hired' },
          { label: 'Archived', value: 'Archived' },
        ],
      },
    }),
    expand_openings: Property.Checkbox({
      displayName: 'Expand Openings',
      description: 'Include opening details for each application.',
      required: false,
      defaultValue: false,
    }),
  },
  async run(context) {
    const props = context.propsValue as AshbyRecord
    return ashbyRequest(secretTextValue(context.auth, 'Ashby API key'), 'application.list', compact({
      ...paginationBody(props),
      jobId: props.job_id,
      status: props.status,
      expand: props.expand_openings ? ['openings'] : undefined,
    }))
  },
})

const getApplicationAction = createAction({
  name: 'get_application',
  displayName: 'Get Application',
  description: 'Get one Ashby application by ID.',
  requireAuth: true,
  props: {
    application_id: Property.ShortText({ displayName: 'Application ID', required: true }),
    expand_openings: Property.Checkbox({ displayName: 'Expand Openings', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as AshbyRecord
    return ashbyRequest(secretTextValue(context.auth, 'Ashby API key'), 'application.info', compact({
      applicationId: props.application_id,
      expand: props.expand_openings ? ['openings'] : undefined,
    }))
  },
})

const listInterviewsAction = createAction({
  name: 'list_interviews',
  displayName: 'List Interviews',
  description: 'List Ashby interviews with pagination.',
  requireAuth: true,
  props: {
    ...pagingProps,
    include_archived: Property.Checkbox({ displayName: 'Include Archived', required: false, defaultValue: false }),
    include_non_shared: Property.Checkbox({
      displayName: 'Include Non-Shared Interviews',
      description: 'Only include interviews not shared with candidates when explicitly enabled.',
      required: false,
      defaultValue: false,
    }),
  },
  async run(context) {
    const props = context.propsValue as AshbyRecord
    return ashbyRequest(secretTextValue(context.auth, 'Ashby API key'), 'interview.list', compact({
      ...paginationBody(props),
      includeArchived: props.include_archived === true,
      includeNonSharedInterviews: props.include_non_shared === true,
    }))
  },
})

export const ashby = createPiece({
  displayName: 'Ashby',
  description: 'Recruiting platform for candidates, jobs, applications, and interviews',
  logoUrl: 'https://weavz.io/integrations/ashby.svg',
  authors: [],
  categories: [PieceCategory.HUMAN_RESOURCES],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Ashby API key. It is sent as the Basic Auth username with an empty password.',
    required: true,
  }),
  actions: [
    listCandidatesAction,
    getCandidateAction,
    createCandidateAction,
    listJobsAction,
    getJobAction,
    listApplicationsAction,
    getApplicationAction,
    listInterviewsAction,
  ],
  triggers: [],
})
