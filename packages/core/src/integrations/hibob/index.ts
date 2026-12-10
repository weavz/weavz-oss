import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type JsonRecord = Record<string, unknown>

type HiBobAuth = {
  serviceUserId: string
  token: string
}

const BASE_URL = 'https://api.hibob.com/v1'
const DEFAULT_PEOPLE_FIELDS = [
  'root.id',
  'root.email',
  'root.firstName',
  'root.surname',
  'work.title',
  'work.department',
  'work.site',
  'work.reportsTo',
  'work.startDate',
  'work.employeeIdInCompany',
  'internal.lifecycleStatus',
].join(',')

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function compact(value: JsonRecord): JsonRecord {
  return Object.fromEntries(Object.entries(value).filter(([, entry]) => hasValue(entry)))
}

function encodeSegment(value: unknown): string {
  return encodeURIComponent(String(value ?? ''))
}

function toStringArray(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((item) => String(item ?? '').trim()).filter(Boolean)
  if (typeof value !== 'string') return []
  return value.split(',').map((item) => item.trim()).filter(Boolean)
}

function appendQuery(url: URL, query: JsonRecord = {}): void {
  for (const [key, value] of Object.entries(query)) {
    if (!hasValue(value)) continue
    url.searchParams.set(key, String(value))
  }
}

function parseJsonObject(value: unknown, label: string): JsonRecord | undefined {
  if (!hasValue(value)) return undefined
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value) as unknown
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as JsonRecord
    } catch {
      throw new Error(`${label} must be valid JSON.`)
    }
    throw new Error(`${label} must be a JSON object.`)
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as JsonRecord
  throw new Error(`${label} must be a JSON object.`)
}

async function readResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return { success: true }
  try {
    return JSON.parse(text) as unknown
  } catch {
    return text
  }
}

async function hibobRequest<T = unknown>(
  auth: HiBobAuth,
  path: string,
  options: {
    method?: 'GET' | 'POST'
    query?: JsonRecord
    body?: JsonRecord
  } = {},
): Promise<T> {
  const url = new URL(`${BASE_URL}${path}`)
  appendQuery(url, options.query)
  const response = await fetch(url.toString(), {
    method: options.method || 'GET',
    headers: {
      Authorization: `Basic ${btoa(`${auth.serviceUserId}:${auth.token}`)}`,
      Accept: 'application/json',
      ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  })
  const data = await readResponse(response)
  if (!response.ok) {
    throw new Error(`HiBob API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  }
  return data as T
}

const listEmployeesAction = createAction({
  name: 'list_employees',
  displayName: 'List Employees',
  description: 'Search HiBob employees with an explicit field allowlist. Defaults to work profile fields.',
  requireAuth: true,
  props: {
    fields: Property.ShortText({
      displayName: 'Fields',
      description: 'Comma-separated HiBob field IDs to include.',
      required: false,
      defaultValue: DEFAULT_PEOPLE_FIELDS,
    }),
    filters: Property.Json({
      displayName: 'Filters',
      description: 'Optional HiBob /people/search filters object. Use to bound employee reads.',
      required: false,
    }),
    show_inactive: Property.Checkbox({ displayName: 'Show Inactive', required: false, defaultValue: false }),
  },
  async run(context) {
    const auth = customAuthProps<HiBobAuth>(context.auth, 'HiBob authentication')
    const props = context.propsValue as JsonRecord
    return hibobRequest(auth, '/people/search', {
      method: 'POST',
      body: compact({
        fields: toStringArray(props.fields || DEFAULT_PEOPLE_FIELDS),
        filters: parseJsonObject(props.filters, 'Filters'),
        showInactive: props.show_inactive === true,
      }),
    })
  },
})

const getEmployeeAction = createAction({
  name: 'get_employee',
  displayName: 'Get Employee',
  description: 'Get one HiBob employee by ID or email with an explicit field allowlist.',
  requireAuth: true,
  props: {
    employee_id: Property.ShortText({ displayName: 'Employee ID or Email', required: true }),
    fields: Property.ShortText({
      displayName: 'Fields',
      description: 'Comma-separated HiBob field IDs to include.',
      required: false,
      defaultValue: DEFAULT_PEOPLE_FIELDS,
    }),
  },
  async run(context) {
    const auth = customAuthProps<HiBobAuth>(context.auth, 'HiBob authentication')
    const props = context.propsValue as JsonRecord
    return hibobRequest(auth, `/people/${encodeSegment(props.employee_id)}`, {
      method: 'POST',
      body: { fields: toStringArray(props.fields || DEFAULT_PEOPLE_FIELDS) },
    })
  },
})

const listTimeOffAction = createAction({
  name: 'list_time_off',
  displayName: "List Who's Out",
  description: "List employees who are out over an explicit date range.",
  requireAuth: true,
  props: {
    from: Property.ShortText({ displayName: 'From Date', description: 'Start date, YYYY-MM-DD.', required: true }),
    to: Property.ShortText({ displayName: 'To Date', description: 'End date, YYYY-MM-DD.', required: true }),
  },
  async run(context) {
    const auth = customAuthProps<HiBobAuth>(context.auth, 'HiBob authentication')
    const props = context.propsValue as JsonRecord
    return hibobRequest(auth, '/timeoff/whosout', {
      query: { from: props.from, to: props.to },
    })
  },
})

const listAttendanceEntriesAction = createAction({
  name: 'list_attendance_entries',
  displayName: 'List Attendance Entries',
  description: 'Search HiBob attendance entries for one employee and an explicit clock-in date range.',
  requireAuth: true,
  props: {
    employee_id: Property.ShortText({ displayName: 'Employee ID', required: true }),
    from: Property.ShortText({ displayName: 'From Date', description: 'Clock-in start date, YYYY-MM-DD.', required: true }),
    to: Property.ShortText({ displayName: 'To Date', description: 'Clock-in end date, YYYY-MM-DD. HiBob caps this endpoint at 33 days.', required: true }),
    fields: Property.ShortText({
      displayName: 'Fields',
      description: 'Comma-separated attendance field IDs.',
      required: false,
      defaultValue: '/attendanceEntry/id,/attendanceEntry/employeeId,/attendanceEntry/clockInDate,/attendanceEntry/clockInTime,/attendanceEntry/clockOutTime,/attendanceEntry/duration',
    }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
  },
  async run(context) {
    const auth = customAuthProps<HiBobAuth>(context.auth, 'HiBob authentication')
    const props = context.propsValue as JsonRecord
    return hibobRequest(auth, '/attendance/entries/search', {
      method: 'POST',
      body: compact({
        fields: toStringArray(props.fields),
        limit: props.limit,
        cursor: props.cursor,
        filters: [
          { fieldPath: '/attendanceEntry/employeeId', operator: 'equals', values: [String(props.employee_id)] },
          { fieldPath: '/attendanceEntry/clockInDate', operator: 'between', values: [String(props.from), String(props.to)] },
        ],
      }),
    })
  },
})

const listCompanyListsAction = createAction({
  name: 'list_company_lists',
  displayName: 'List Company Lists',
  description: 'List HiBob named company lists used by fields and profile values.',
  requireAuth: true,
  props: {},
  async run(context) {
    const auth = customAuthProps<HiBobAuth>(context.auth, 'HiBob authentication')
    return hibobRequest(auth, '/company/named-lists')
  },
})

const listPeopleFieldsAction = createAction({
  name: 'list_people_fields',
  displayName: 'List People Fields',
  description: 'List HiBob people field metadata so agents can request only required employee fields.',
  requireAuth: true,
  props: {},
  async run(context) {
    const auth = customAuthProps<HiBobAuth>(context.auth, 'HiBob authentication')
    return hibobRequest(auth, '/people/fields')
  },
})

export const hibob = createPiece({
  displayName: 'HiBob',
  description: 'Employee, time off, attendance, and metadata records from HiBob',
  logoUrl: 'https://weavz.io/integrations/hibob.svg',
  authors: [],
  categories: [PieceCategory.HUMAN_RESOURCES],
  auth: PieceAuth.CustomAuth({
    displayName: 'Service User',
    description: 'Use a HiBob API service user ID and token with least required permissions.',
    required: true,
    props: {
      serviceUserId: Property.ShortText({ displayName: 'Service User ID', required: true }),
      token: PieceAuth.SecretText({ displayName: 'Token', description: 'HiBob service user token.', required: true }),
    },
  }),
  actions: [
    listEmployeesAction,
    getEmployeeAction,
    listTimeOffAction,
    listAttendanceEntriesAction,
    listCompanyListsAction,
    listPeopleFieldsAction,
  ],
  triggers: [],
})
