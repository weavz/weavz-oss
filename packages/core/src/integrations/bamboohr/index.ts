import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type BambooHrAuth = {
  companyDomain: string
  apiKey: string
}

type BambooHrRecord = Record<string, unknown>

const DEFAULT_EMPLOYEE_FIELDS = [
  'firstName',
  'lastName',
  'preferredName',
  'workEmail',
  'jobTitle',
  'department',
  'division',
  'location',
  'supervisor',
  'hireDate',
  'employmentHistoryStatus',
].join(',')

const DEFAULT_LIST_EMPLOYEE_FIELDS = [
  'workEmail',
  'jobTitleName',
  'department',
  'division',
  'location',
  'supervisor',
  'hireDate',
  'employmentHistoryStatus',
].join(',')

function normalizeCompanyDomain(value: string): string {
  const trimmed = value.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '')
  const subdomain = trimmed.endsWith('.bamboohr.com') ? trimmed.slice(0, -'.bamboohr.com'.length) : trimmed
  if (!/^[a-z0-9][a-z0-9-]*$/.test(subdomain)) {
    throw new Error('BambooHR company domain must be the subdomain from company.bamboohr.com')
  }
  return subdomain
}

function baseUrl(companyDomain: string): string {
  return `https://${normalizeCompanyDomain(companyDomain)}.bamboohr.com/api/v1`
}

function basicAuth(apiKey: string): string {
  return `Basic ${btoa(`${apiKey}:x`)}`
}

function compact(value: BambooHrRecord): BambooHrRecord {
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

function appendQuery(url: URL, query?: BambooHrRecord): void {
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value === undefined || value === null || value === '') continue
    if (Array.isArray(value)) {
      for (const item of toStringArray(value)) url.searchParams.append(key, item)
      continue
    }
    url.searchParams.set(key, String(value))
  }
}

function normalizeLimit(value: unknown, fallback: number, max: number): number {
  const parsed = Number(value)
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback
  return Math.min(Math.floor(parsed), max)
}

function employeeListQuery(props: BambooHrRecord): BambooHrRecord {
  return compact({
    fields: props.fields || DEFAULT_LIST_EMPLOYEE_FIELDS,
    ids: props.employee_ids,
    'page[limit]': normalizeLimit(props.limit, 250, 2500),
    'page[after]': props.page_after,
    'page[before]': props.page_before,
    filter: props.filter,
    sort: props.sort,
  })
}

async function bamboohrRequest<T = unknown>(
  auth: BambooHrAuth,
  path: string,
  options: {
    method?: 'GET' | 'POST'
    query?: BambooHrRecord
    body?: BambooHrRecord
  } = {},
): Promise<T> {
  const url = new URL(`${baseUrl(auth.companyDomain)}${path}`)
  appendQuery(url, options.query)

  const headers: Record<string, string> = {
    Authorization: basicAuth(auth.apiKey),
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
    throw new Error(`BambooHR API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  }
  return data as T
}

const listEmployeesAction = createAction({
  name: 'list_employees',
  displayName: 'List Employees',
  description: 'List BambooHR employees with explicit fields and cursor pagination.',
  requireAuth: true,
  props: {
    fields: Property.ShortText({
      displayName: 'Additional Fields',
      description: 'Comma-separated fields to include. Defaults to non-sensitive work profile fields.',
      required: false,
      defaultValue: DEFAULT_LIST_EMPLOYEE_FIELDS,
    }),
    employee_ids: Property.ShortText({
      displayName: 'Employee IDs',
      description: 'Comma-separated employee IDs to retrieve.',
      required: false,
    }),
    limit: Property.Number({
      displayName: 'Limit',
      description: 'Page size, up to 2500.',
      required: false,
      defaultValue: 250,
    }),
    page_after: Property.ShortText({ displayName: 'Page After Cursor', required: false }),
    page_before: Property.ShortText({ displayName: 'Page Before Cursor', required: false }),
    filter: Property.ShortText({
      displayName: 'Filter',
      description: 'BambooHR filter expression for the list employees endpoint.',
      required: false,
    }),
    sort: Property.ShortText({
      displayName: 'Sort',
      description: 'BambooHR sort expression, for example lastName.',
      required: false,
    }),
  },
  async run(context) {
    const auth = customAuthProps<BambooHrAuth>(context.auth, 'BambooHR authentication')
    const props = context.propsValue as BambooHrRecord
    return bamboohrRequest(auth, '/employees', { query: employeeListQuery(props) })
  },
})

const getEmployeeAction = createAction({
  name: 'get_employee',
  displayName: 'Get Employee',
  description: 'Get one BambooHR employee with an explicit field allowlist.',
  requireAuth: true,
  props: {
    employee_id: Property.ShortText({ displayName: 'Employee ID', required: true }),
    fields: Property.ShortText({
      displayName: 'Fields',
      description: 'Comma-separated fields to include.',
      required: false,
      defaultValue: DEFAULT_EMPLOYEE_FIELDS,
    }),
    only_current: Property.Checkbox({
      displayName: 'Only Current',
      description: 'Only return current values for historical fields.',
      required: false,
      defaultValue: true,
    }),
  },
  async run(context) {
    const auth = customAuthProps<BambooHrAuth>(context.auth, 'BambooHR authentication')
    const props = context.propsValue as BambooHrRecord
    return bamboohrRequest(auth, `/employees/${encodeURIComponent(String(props.employee_id))}`, {
      query: compact({
        fields: props.fields || DEFAULT_EMPLOYEE_FIELDS,
        onlyCurrent: props.only_current === false ? 'false' : 'true',
      }),
    })
  },
})

const getChangedEmployeeIdsAction = createAction({
  name: 'get_changed_employee_ids',
  displayName: 'Get Changed Employee IDs',
  description: 'Return employee IDs changed since a timestamp.',
  requireAuth: true,
  props: {
    since: Property.DateTime({ displayName: 'Since', required: true }),
    change_type: Property.StaticDropdown({
      displayName: 'Change Type',
      required: false,
      defaultValue: 'all',
      options: {
        options: [
          { label: 'All', value: 'all' },
          { label: 'Inserted', value: 'inserted' },
          { label: 'Updated', value: 'updated' },
          { label: 'Deleted', value: 'deleted' },
        ],
      },
    }),
  },
  async run(context) {
    const auth = customAuthProps<BambooHrAuth>(context.auth, 'BambooHR authentication')
    const props = context.propsValue as BambooHrRecord
    return bamboohrRequest(auth, '/employees/changed', {
      query: compact({ since: props.since, type: props.change_type || 'all' }),
    })
  },
})

const listAtsJobsAction = createAction({
  name: 'list_ats_jobs',
  displayName: 'List ATS Jobs',
  description: 'List BambooHR applicant tracking jobs.',
  requireAuth: true,
  props: {
    status_groups: Property.ShortText({
      displayName: 'Status Groups',
      description: 'Comma-separated status groups. Defaults to Open.',
      required: false,
      defaultValue: 'Open',
    }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
    sort: Property.ShortText({ displayName: 'Sort', required: false }),
  },
  async run(context) {
    const auth = customAuthProps<BambooHrAuth>(context.auth, 'BambooHR authentication')
    const props = context.propsValue as BambooHrRecord
    return bamboohrRequest(auth, '/applicant_tracking/jobs', {
      query: compact({
        statusGroups: props.status_groups || 'Open',
        page: props.page,
        limit: normalizeLimit(props.limit, 100, 500),
        sort: props.sort,
      }),
    })
  },
})

const listApplicationsAction = createAction({
  name: 'list_applications',
  displayName: 'List Applications',
  description: 'List BambooHR applicant tracking applications with active defaults.',
  requireAuth: true,
  props: {
    application_status: Property.StaticDropdown({
      displayName: 'Application Status',
      required: false,
      defaultValue: 'ALL_ACTIVE',
      options: {
        options: [
          { label: 'All Active', value: 'ALL_ACTIVE' },
          { label: 'All', value: 'ALL' },
          { label: 'New', value: 'NEW' },
          { label: 'Reviewed', value: 'REVIEWED' },
          { label: 'Rejected', value: 'REJECTED' },
        ],
      },
    }),
    job_id: Property.ShortText({ displayName: 'Job ID', required: false }),
    job_status_groups: Property.ShortText({
      displayName: 'Job Status Groups',
      description: 'Comma-separated job status groups. Defaults to Open.',
      required: false,
      defaultValue: 'Open',
    }),
    new_since: Property.ShortText({
      displayName: 'New Since',
      description: 'BambooHR timestamp, for example 2026-06-20 09:30:00.',
      required: false,
    }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
    sort: Property.ShortText({ displayName: 'Sort', required: false }),
  },
  async run(context) {
    const auth = customAuthProps<BambooHrAuth>(context.auth, 'BambooHR authentication')
    const props = context.propsValue as BambooHrRecord
    return bamboohrRequest(auth, '/applicant_tracking/applications', {
      query: compact({
        applicationStatus: props.application_status || 'ALL_ACTIVE',
        jobId: props.job_id,
        jobStatusGroups: props.job_status_groups || 'Open',
        newSince: props.new_since,
        page: props.page,
        limit: normalizeLimit(props.limit, 100, 500),
        sort: props.sort,
      }),
    })
  },
})

const getApplicationAction = createAction({
  name: 'get_application',
  displayName: 'Get Application',
  description: 'Get one BambooHR applicant tracking application.',
  requireAuth: true,
  props: {
    application_id: Property.ShortText({ displayName: 'Application ID', required: true }),
  },
  async run(context) {
    const auth = customAuthProps<BambooHrAuth>(context.auth, 'BambooHR authentication')
    const props = context.propsValue as BambooHrRecord
    return bamboohrRequest(auth, `/applicant_tracking/applications/${encodeURIComponent(String(props.application_id))}`)
  },
})

const listApplicantStatusesAction = createAction({
  name: 'list_applicant_statuses',
  displayName: 'List Applicant Statuses',
  description: 'List BambooHR applicant tracking statuses.',
  requireAuth: true,
  props: {},
  async run(context) {
    return bamboohrRequest(customAuthProps<BambooHrAuth>(context.auth, 'BambooHR authentication'), '/applicant_tracking/statuses')
  },
})

const updateApplicantStatusAction = createAction({
  name: 'update_applicant_status',
  displayName: 'Update Applicant Status',
  description: 'Move a BambooHR applicant tracking application to a supported status.',
  requireAuth: true,
  props: {
    application_id: Property.ShortText({ displayName: 'Application ID', required: true }),
    status_id: Property.Number({ displayName: 'Status ID', required: true }),
  },
  async run(context) {
    const auth = customAuthProps<BambooHrAuth>(context.auth, 'BambooHR authentication')
    const props = context.propsValue as BambooHrRecord
    return bamboohrRequest(auth, `/applicant_tracking/applications/${encodeURIComponent(String(props.application_id))}/status`, {
      method: 'POST',
      body: { status: Number(props.status_id) },
    })
  },
})

const addApplicationCommentAction = createAction({
  name: 'add_application_comment',
  displayName: 'Add Application Comment',
  description: 'Add a BambooHR applicant tracking comment.',
  requireAuth: true,
  props: {
    application_id: Property.ShortText({ displayName: 'Application ID', required: true }),
    comment: Property.LongText({ displayName: 'Comment', required: true }),
  },
  async run(context) {
    const auth = customAuthProps<BambooHrAuth>(context.auth, 'BambooHR authentication')
    const props = context.propsValue as BambooHrRecord
    return bamboohrRequest(auth, `/applicant_tracking/applications/${encodeURIComponent(String(props.application_id))}/comments`, {
      method: 'POST',
      body: { comment: props.comment },
    })
  },
})

const employeeChangedTrigger = createTrigger({
  name: 'employee_changed',
  displayName: 'Employee Changed',
  description: 'Triggers when BambooHR reports inserted or updated employee IDs.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: {
    id: '123',
    action: 'updated',
    lastChanged: '2026-06-20T10:00:00+00:00',
  },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable() {},
  async run(context) {
    const auth = customAuthProps<BambooHrAuth>(context.auth, 'BambooHR authentication')
    const lastPoll = (await context.store.get('lastPoll')) as string | null
    const since = lastPoll || new Date(0).toISOString()
    const result = await bamboohrRequest<{ employees?: Record<string, BambooHrRecord> }>(auth, '/employees/changed', {
      query: { since, type: 'all' },
    })
    await context.store.put('lastPoll', new Date().toISOString())

    const employees = Object.values(result.employees ?? {})
    return employees.filter((employee) => String(employee.action ?? '').toLowerCase() !== 'deleted')
  },
})

export const bambooHr = createPiece({
  displayName: 'BambooHR',
  description: 'HR and applicant tracking records from BambooHR',
  logoUrl: 'https://weavz.io/integrations/bamboohr.svg',
  authors: [],
  categories: [PieceCategory.HUMAN_RESOURCES],
  auth: PieceAuth.CustomAuth({
    displayName: 'BambooHR API Key',
    description: 'Use your BambooHR company subdomain and API key.',
    required: true,
    props: {
      companyDomain: Property.ShortText({
        displayName: 'Company Domain',
        description: 'Subdomain from company.bamboohr.com.',
        required: true,
      }),
      apiKey: PieceAuth.SecretText({
        displayName: 'API Key',
        description: 'BambooHR API key.',
        required: true,
      }),
    },
  }),
  actions: [
    listEmployeesAction,
    getEmployeeAction,
    getChangedEmployeeIdsAction,
    listAtsJobsAction,
    listApplicationsAction,
    getApplicationAction,
    listApplicantStatusesAction,
    updateApplicantStatusAction,
    addApplicationCommentAction,
  ],
  triggers: [employeeChangedTrigger],
})
