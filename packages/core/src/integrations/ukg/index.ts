import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type JsonObject = Record<string, unknown>

type UkgAuth = {
  hostname: string
  username: string
  password: string
  customerApiKey: string
}

const PERSONNEL_PREFIX = '/personnel/v1'

function compact(value: JsonObject): JsonObject {
  return Object.fromEntries(
    Object.entries(value).filter(([, entry]) => entry !== undefined && entry !== null && entry !== ''),
  )
}

function clampInt(value: unknown, fallback: number, max: number): number {
  const parsed = Number(value ?? fallback)
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback
  return Math.min(Math.floor(parsed), max)
}

function normalizeBaseUrl(hostname: string): string {
  const trimmed = String(hostname || '').trim()
  if (!trimmed) throw new Error('UKG hostname is required.')

  const withProtocol = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`
  const url = new URL(withProtocol)
  if (url.protocol !== 'https:') throw new Error('UKG hostname must use HTTPS.')
  if (!url.hostname || url.username || url.password) throw new Error('UKG hostname must be a tenant API host only.')

  url.pathname = ''
  url.search = ''
  url.hash = ''
  return url.toString().replace(/\/$/, '')
}

function normalizePath(path: string): string {
  const trimmed = String(path || '').trim()
  if (!trimmed.startsWith('/')) throw new Error('UKG API path must start with /.')
  if (trimmed.includes('://')) throw new Error('UKG API path must be relative.')
  if (!trimmed.startsWith(`${PERSONNEL_PREFIX}/`)) {
    throw new Error(`UKG custom paths are limited to ${PERSONNEL_PREFIX}/ endpoints.`)
  }
  return trimmed
}

function appendQuery(url: URL, query?: JsonObject): void {
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value === undefined || value === null || value === '') continue
    url.searchParams.set(key, String(value))
  }
}

function basicAuth(auth: UkgAuth): string {
  return `Basic ${btoa(`${auth.username}:${auth.password}`)}`
}

async function ukgRequest<T = unknown>(
  auth: UkgAuth,
  path: string,
  options: {
    query?: JsonObject
  } = {},
): Promise<T> {
  const url = new URL(`${normalizeBaseUrl(auth.hostname)}${normalizePath(path)}`)
  appendQuery(url, options.query)

  const response = await fetch(url.toString(), {
    method: 'GET',
    headers: {
      Authorization: basicAuth(auth),
      'US-CUSTOMER-API-KEY': auth.customerApiKey,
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
  } else {
    data = { success: true }
  }

  if (!response.ok) {
    throw new Error(`UKG API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  }

  return data as T
}

function authFrom(contextAuth: unknown): UkgAuth {
  return customAuthProps<UkgAuth>(contextAuth, 'UKG Pro authentication')
}

function personnelQuery(props: JsonObject): JsonObject {
  return compact({
    companyId: props.company_id,
    employeeId: props.employee_id,
    emailAddress: props.email_address,
    lastName: props.last_name,
    dateTimeChanged: props.date_time_changed,
    page: clampInt(props.page, 1, 2147483647),
    per_Page: clampInt(props.per_page, 100, 500),
  })
}

function employeeChangesQuery(props: JsonObject): JsonObject {
  return compact({
    startDate: props.start_date,
    endDate: props.end_date,
    page: clampInt(props.page, 1, 2147483647),
    per_page: clampInt(props.per_page, 100, 500),
  })
}

function collectionFrom(value: unknown): unknown[] {
  if (Array.isArray(value)) return value
  if (!value || typeof value !== 'object') return []

  const record = value as JsonObject
  for (const key of [
    'data',
    'items',
    'results',
    'employeeChanges',
    'employee_changes',
    'personDetails',
    'employmentDetails',
    'employeeEmploymentDetails',
  ]) {
    const entry = record[key]
    if (Array.isArray(entry)) return entry
  }

  return []
}

const validateConnectionAction = createAction({
  name: 'validate_connection',
  displayName: 'Validate Connection',
  description: 'Validate the UKG Pro HCM credentials against the person details endpoint.',
  requireAuth: true,
  props: {},
  async run(context) {
    return ukgRequest(authFrom(context.auth), '/personnel/v1/person-details', {
      query: { page: 1, per_Page: 1 },
    })
  },
})

const listPersonDetailsAction = createAction({
  name: 'list_person_details',
  displayName: 'List Person Details',
  description: 'Retrieve UKG Pro person details with optional employee, company, email, or changed-date filters.',
  requireAuth: true,
  props: {
    company_id: Property.ShortText({ displayName: 'Company ID', required: false }),
    employee_id: Property.ShortText({ displayName: 'Employee ID', required: false }),
    email_address: Property.ShortText({ displayName: 'Email Address', required: false }),
    last_name: Property.ShortText({ displayName: 'Last Name', required: false }),
    date_time_changed: Property.ShortText({
      displayName: 'Changed Since',
      description: 'Date-time filter accepted by UKG, for example 2026-06-20T00:00:00.',
      required: false,
    }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    per_page: Property.Number({ displayName: 'Per Page', description: 'Mapped to UKG per_Page. Maximum 500.', required: false, defaultValue: 100 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return ukgRequest(authFrom(context.auth), '/personnel/v1/person-details', {
      query: personnelQuery(props),
    })
  },
})

const listEmploymentDetailsAction = createAction({
  name: 'list_employment_details',
  displayName: 'List Employment Details',
  description: 'Retrieve UKG Pro employment details with optional employee, company, email, or changed-date filters.',
  requireAuth: true,
  props: {
    company_id: Property.ShortText({ displayName: 'Company ID', required: false }),
    employee_id: Property.ShortText({ displayName: 'Employee ID', required: false }),
    email_address: Property.ShortText({ displayName: 'Email Address', required: false }),
    last_name: Property.ShortText({ displayName: 'Last Name', required: false }),
    date_time_changed: Property.ShortText({ displayName: 'Changed Since', required: false }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    per_page: Property.Number({ displayName: 'Per Page', description: 'Mapped to UKG per_Page. Maximum 500.', required: false, defaultValue: 100 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return ukgRequest(authFrom(context.auth), '/personnel/v1/employment-details', {
      query: personnelQuery(props),
    })
  },
})

const listEmployeeEmploymentDetailsAction = createAction({
  name: 'list_employee_employment_details',
  displayName: 'List Employee Employment Details',
  description: 'Retrieve UKG Pro employee employment details with optional employee, company, email, or changed-date filters.',
  requireAuth: true,
  props: {
    company_id: Property.ShortText({ displayName: 'Company ID', required: false }),
    employee_id: Property.ShortText({ displayName: 'Employee ID', required: false }),
    email_address: Property.ShortText({ displayName: 'Email Address', required: false }),
    last_name: Property.ShortText({ displayName: 'Last Name', required: false }),
    date_time_changed: Property.ShortText({ displayName: 'Changed Since', required: false }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    per_page: Property.Number({ displayName: 'Per Page', description: 'Mapped to UKG per_Page. Maximum 500.', required: false, defaultValue: 100 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return ukgRequest(authFrom(context.auth), '/personnel/v1/employee-employment-details', {
      query: personnelQuery(props),
    })
  },
})

const listEmployeeChangesAction = createAction({
  name: 'list_employee_changes',
  displayName: 'List Employee Changes',
  description: 'Retrieve employee changes over a date range from UKG Pro HCM.',
  requireAuth: true,
  props: {
    start_date: Property.ShortText({
      displayName: 'Start Date',
      description: 'Start date or date-time accepted by UKG, for example 2026-06-20T00:00:00.',
      required: true,
    }),
    end_date: Property.ShortText({
      displayName: 'End Date',
      description: 'End date or date-time accepted by UKG.',
      required: true,
    }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    per_page: Property.Number({ displayName: 'Per Page', description: 'Maximum 500.', required: false, defaultValue: 100 }),
  },
  async run(context) {
    return ukgRequest(authFrom(context.auth), '/personnel/v1/employee-changes', {
      query: employeeChangesQuery(context.propsValue as JsonObject),
    })
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Call a UKG Pro HCM personnel GET endpoint with explicit query parameters.',
  requireAuth: true,
  props: {
    path: Property.ShortText({
      displayName: 'Path',
      description: 'Relative path under /personnel/v1, for example /personnel/v1/person-details.',
      required: true,
    }),
    query: Property.Json({
      displayName: 'Query Parameters',
      description: 'JSON object of query parameters.',
      required: false,
    }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return ukgRequest(authFrom(context.auth), String(props.path), {
      query: props.query && typeof props.query === 'object' && !Array.isArray(props.query) ? props.query as JsonObject : {},
    })
  },
})

const employeeChangedTrigger = createTrigger({
  name: 'employee_changed',
  displayName: 'Employee Changed',
  description: 'Triggers when UKG Pro HCM reports employee changes since the last poll.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    lookback_minutes: Property.Number({
      displayName: 'Initial Lookback Minutes',
      description: 'Used only before the first stored poll timestamp exists.',
      required: false,
      defaultValue: 60,
    }),
    per_page: Property.Number({ displayName: 'Per Page', description: 'Maximum 500.', required: false, defaultValue: 100 }),
  },
  sampleData: {
    employeeId: 'A12345',
    companyId: 'ABC',
    changeType: 'updated',
    dateTimeChanged: '2026-06-20T10:00:00',
  },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('lastPoll')
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const previousPoll = (await context.store.get('lastPoll')) as string | null
    const lookbackMinutes = clampInt(props.lookback_minutes, 60, 1440)
    const startDate = previousPoll ?? new Date(Date.now() - lookbackMinutes * 60 * 1000).toISOString()
    const endDate = new Date().toISOString()

    const result = await ukgRequest(authFrom(context.auth), '/personnel/v1/employee-changes', {
      query: {
        startDate,
        endDate,
        page: 1,
        per_page: clampInt(props.per_page, 100, 500),
      },
    })
    await context.store.put('lastPoll', endDate)

    return collectionFrom(result)
  },
})

export const ukg = createPiece({
  displayName: 'UKG',
  description: 'UKG Pro HCM personnel, employment details, and employee changes',
  logoUrl: 'https://weavz.io/integrations/ukg.svg',
  authors: [],
  categories: [PieceCategory.HUMAN_RESOURCES],
  auth: PieceAuth.CustomAuth({
    displayName: 'UKG Pro Service Account',
    description: 'Use a UKG Pro HCM service account, tenant API hostname, and customer API key.',
    required: true,
    props: {
      hostname: Property.ShortText({
        displayName: 'Tenant API Hostname',
        description: 'UKG Pro API hostname, for example service4.ultipro.com.',
        required: true,
      }),
      username: Property.ShortText({
        displayName: 'Service Account Username',
        required: true,
      }),
      password: PieceAuth.SecretText({
        displayName: 'Service Account Password',
        required: true,
      }),
      customerApiKey: PieceAuth.SecretText({
        displayName: 'Customer API Key',
        description: 'Value sent as the US-CUSTOMER-API-KEY header.',
        required: true,
      }),
    },
  }),
  actions: [
    validateConnectionAction,
    listPersonDetailsAction,
    listEmploymentDetailsAction,
    listEmployeeEmploymentDetailsAction,
    listEmployeeChangesAction,
    customApiCallAction,
  ],
  triggers: [employeeChangedTrigger],
})
