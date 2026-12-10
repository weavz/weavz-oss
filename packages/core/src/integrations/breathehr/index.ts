import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

type JsonRecord = Record<string, unknown>

const BASE_URL = 'https://api.breathehr.com/v1'

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function compact(value: JsonRecord): JsonRecord {
  return Object.fromEntries(Object.entries(value).filter(([, entry]) => hasValue(entry)))
}

function encodeSegment(value: unknown): string {
  return encodeURIComponent(String(value ?? ''))
}

function appendQuery(url: URL, query: JsonRecord = {}): void {
  for (const [key, value] of Object.entries(query)) {
    if (!hasValue(value)) continue
    url.searchParams.set(key, String(value))
  }
}

function nestedFormBody(root: string, body: JsonRecord): URLSearchParams {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(body)) {
    if (!hasValue(value)) continue
    params.set(`${root}[${key}]`, String(value))
  }
  return params
}

function extractItems(value: unknown, keys: string[]): JsonRecord[] {
  if (Array.isArray(value)) return value.filter((item): item is JsonRecord => !!item && typeof item === 'object' && !Array.isArray(item))
  if (!value || typeof value !== 'object' || Array.isArray(value)) return []
  const record = value as JsonRecord
  for (const key of keys) {
    const nested = record[key]
    if (Array.isArray(nested)) return nested.filter((item): item is JsonRecord => !!item && typeof item === 'object' && !Array.isArray(item))
  }
  return []
}

function timestampOf(item: JsonRecord, fields: string[]): string | null {
  for (const field of fields) {
    const value = item[field]
    if (typeof value === 'string' && value) return value
  }
  return null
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

async function breatheRequest<T = unknown>(
  auth: unknown,
  path: string,
  options: { method?: string; query?: JsonRecord; body?: JsonRecord; formRoot?: string } = {},
): Promise<T> {
  const url = new URL(`${BASE_URL}${path}`)
  appendQuery(url, options.query)
  const headers: Record<string, string> = {
    'X-API-KEY': secretTextValue(auth, 'BreatheHR API key'),
    Accept: 'application/json',
  }
  let body: string | undefined
  if (options.body !== undefined && options.formRoot) {
    headers['Content-Type'] = 'application/x-www-form-urlencoded'
    body = nestedFormBody(options.formRoot, options.body).toString()
  } else if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json'
    body = JSON.stringify(options.body)
  }

  const response = await fetch(url.toString(), {
    method: options.method || 'GET',
    headers,
    ...(body !== undefined ? { body } : {}),
  })
  const data = await readResponse(response)
  if (!response.ok) {
    throw new Error(`BreatheHR API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  }
  return data as T
}

const listEmployeesAction = createAction({
  name: 'list_employees',
  displayName: 'List Employees',
  description: 'List BreatheHR employees.',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false }),
    perPage: Property.Number({ displayName: 'Per Page', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return breatheRequest(context.auth, '/employees', {
      query: compact({
        page: props.page,
        per_page: props.perPage,
      }),
    })
  },
})

const getEmployeeAction = createAction({
  name: 'get_employee',
  displayName: 'Get Employee',
  description: 'Get one BreatheHR employee by ID.',
  requireAuth: true,
  props: {
    employeeId: Property.ShortText({ displayName: 'Employee ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return breatheRequest(context.auth, `/employees/${encodeSegment(props.employeeId)}`)
  },
})

const createEmployeeAction = createAction({
  name: 'create_employee',
  displayName: 'Create Employee',
  description: 'Create a BreatheHR employee using the documented employee form parameters.',
  requireAuth: true,
  props: {
    firstName: Property.ShortText({ displayName: 'First Name', required: true }),
    lastName: Property.ShortText({ displayName: 'Last Name', required: true }),
    email: Property.ShortText({ displayName: 'Email', required: true }),
    jobTitle: Property.ShortText({ displayName: 'Job Title', required: false }),
    joinDate: Property.ShortText({ displayName: 'Join Date', description: 'YYYY/MM/DD or another date format accepted by BreatheHR.', required: false }),
    extraEmployeeFields: Property.Json({ displayName: 'Extra Employee Fields', description: 'Additional flat employee fields to send as employee[field_name].', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return breatheRequest(context.auth, '/employees', {
      method: 'POST',
      formRoot: 'employee',
      body: compact({
        ...(props.extraEmployeeFields && typeof props.extraEmployeeFields === 'object' && !Array.isArray(props.extraEmployeeFields) ? props.extraEmployeeFields as JsonRecord : {}),
        first_name: props.firstName,
        last_name: props.lastName,
        email: props.email,
        job_title: props.jobTitle,
        join_date: props.joinDate,
      }),
    })
  },
})

const listDepartmentsAction = createAction({
  name: 'list_departments',
  displayName: 'List Departments',
  description: 'List BreatheHR departments.',
  requireAuth: true,
  props: {},
  async run(context) {
    return breatheRequest(context.auth, '/departments')
  },
})

const listAbsencesAction = createAction({
  name: 'list_absences',
  displayName: 'List Absences',
  description: 'List BreatheHR absences or leave records when enabled for the API account.',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false }),
    perPage: Property.Number({ displayName: 'Per Page', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return breatheRequest(context.auth, '/absences', {
      query: compact({
        page: props.page,
        per_page: props.perPage,
      }),
    })
  },
})

const employeeCreatedTrigger = createTrigger({
  name: 'employee_created',
  displayName: 'Employee Created',
  description: 'Poll BreatheHR for employees created since the previous check.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: {},
  async onEnable(context) {
    await context.store.put('breathehr_employee_created_last_poll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('breathehr_employee_created_last_poll')
  },
  async run(context) {
    const lastPoll = (await context.store.get<string>('breathehr_employee_created_last_poll')) ?? new Date(0).toISOString()
    const now = new Date().toISOString()
    const response = await breatheRequest(context.auth, '/employees')
    const employees = extractItems(response, ['employees']).filter((employee) => {
      const timestamp = timestampOf(employee, ['created_at', 'createdAt'])
      return !!timestamp && timestamp > lastPoll
    })
    await context.store.put('breathehr_employee_created_last_poll', now)
    return employees
  },
})

const employeeUpdatedTrigger = createTrigger({
  name: 'employee_updated',
  displayName: 'Employee Updated',
  description: 'Poll BreatheHR for employees updated since the previous check.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: {},
  async onEnable(context) {
    await context.store.put('breathehr_employee_updated_last_poll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('breathehr_employee_updated_last_poll')
  },
  async run(context) {
    const lastPoll = (await context.store.get<string>('breathehr_employee_updated_last_poll')) ?? new Date(0).toISOString()
    const now = new Date().toISOString()
    const response = await breatheRequest(context.auth, '/employees')
    const employees = extractItems(response, ['employees']).filter((employee) => {
      const timestamp = timestampOf(employee, ['updated_at', 'updatedAt'])
      return !!timestamp && timestamp > lastPoll
    })
    await context.store.put('breathehr_employee_updated_last_poll', now)
    return employees
  },
})

export const breathehr = createPiece({
  displayName: 'BreatheHR',
  description: 'Employee, department, and absence operations from BreatheHR',
  logoUrl: 'https://weavz.io/integrations/breathehr.svg',
  authors: [],
  categories: [PieceCategory.HUMAN_RESOURCES],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'BreatheHR API token sent in the X-API-KEY header.',
    required: true,
  }),
  actions: [listEmployeesAction, getEmployeeAction, createEmployeeAction, listDepartmentsAction, listAbsencesAction],
  triggers: [employeeCreatedTrigger, employeeUpdatedTrigger],
})
