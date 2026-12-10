import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

type JsonRecord = Record<string, unknown>

const BASE_URL = 'https://api.factorialhr.com/api/2026-04-01/resources'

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

function boundedNumber(value: unknown, fallback: number, max: number): number {
  const parsed = Number(value)
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback
  return Math.min(Math.floor(parsed), max)
}

function requireConfirmation(value: unknown, action: string): void {
  if (value !== true) throw new Error(`Confirm ${action} before running this action.`)
}

function extractItems(value: unknown, keys: string[]): JsonRecord[] {
  if (Array.isArray(value)) return value.filter((item): item is JsonRecord => !!item && typeof item === 'object' && !Array.isArray(item))
  if (!value || typeof value !== 'object' || Array.isArray(value)) return []
  const record = value as JsonRecord
  for (const key of keys) {
    const nested = record[key]
    if (Array.isArray(nested)) return nested.filter((item): item is JsonRecord => !!item && typeof item === 'object' && !Array.isArray(item))
  }
  if (record.data && Array.isArray(record.data)) {
    return record.data.filter((item): item is JsonRecord => !!item && typeof item === 'object' && !Array.isArray(item))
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

async function factorialRequest<T = unknown>(
  auth: unknown,
  path: string,
  options: { method?: string; query?: JsonRecord; body?: JsonRecord } = {},
): Promise<T> {
  const url = new URL(`${BASE_URL}${path}`)
  appendQuery(url, options.query)
  const headers: Record<string, string> = {
    'x-api-key': secretTextValue(auth, 'Factorial API key'),
    Accept: 'application/json',
  }
  if (options.body !== undefined) headers['Content-Type'] = 'application/json'

  const response = await fetch(url.toString(), {
    method: options.method || 'GET',
    headers,
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  })
  const data = await readResponse(response)
  if (!response.ok) {
    throw new Error(`Factorial API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  }
  return data as T
}

const paginationProps = {
  page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
  perPage: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 50 }),
}

const listEmployeesAction = createAction({
  name: 'list_employees',
  displayName: 'List Employees',
  description: 'List Factorial employee records with pagination.',
  requireAuth: true,
  props: {
    ...paginationProps,
    updatedSince: Property.ShortText({ displayName: 'Updated Since', description: 'Optional ISO timestamp/date filter when supported by the Factorial account.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return factorialRequest(context.auth, '/employees/employees', {
      query: compact({
        page: props.page,
        per_page: boundedNumber(props.perPage, 50, 100),
        updated_since: props.updatedSince,
      }),
    })
  },
})

const getEmployeeAction = createAction({
  name: 'get_employee',
  displayName: 'Get Employee',
  description: 'Get one Factorial employee by ID.',
  requireAuth: true,
  props: {
    employeeId: Property.ShortText({ displayName: 'Employee ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return factorialRequest(context.auth, `/employees/employees/${encodeSegment(props.employeeId)}`)
  },
})

const createEmployeeWithContractAction = createAction({
  name: 'create_employee_with_contract',
  displayName: 'Create Employee With Contract',
  description: 'Create a Factorial employee and initial contract from a JSON body accepted by the API.',
  requireAuth: true,
  props: {
    body: Property.Json({ displayName: 'Employee And Contract Body', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return factorialRequest(context.auth, '/employees/employees/create-with-contract', {
      method: 'POST',
      body: props.body as JsonRecord,
    })
  },
})

const updateEmployeeAction = createAction({
  name: 'update_employee',
  displayName: 'Update Employee',
  description: 'Update one Factorial employee with a JSON body accepted by the API.',
  requireAuth: true,
  props: {
    employeeId: Property.ShortText({ displayName: 'Employee ID', required: true }),
    body: Property.Json({ displayName: 'Employee Update Body', required: true }),
    confirm: Property.Checkbox({ displayName: 'Confirm Employee Update', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    requireConfirmation(props.confirm, 'the employee update')
    return factorialRequest(context.auth, `/employees/employees/${encodeSegment(props.employeeId)}`, {
      method: 'PUT',
      body: props.body as JsonRecord,
    })
  },
})

const terminateEmployeeAction = createAction({
  name: 'terminate_employee',
  displayName: 'Terminate Employee',
  description: 'Terminate a Factorial employee using the API termination body.',
  requireAuth: true,
  props: {
    body: Property.Json({ displayName: 'Termination Body', description: 'Include the employee identifier and termination fields required by Factorial.', required: true }),
    confirm: Property.Checkbox({ displayName: 'Confirm Employee Termination', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    requireConfirmation(props.confirm, 'employee termination')
    return factorialRequest(context.auth, '/employees/employees/terminate', {
      method: 'POST',
      body: props.body as JsonRecord,
    })
  },
})

const listLeavesAction = createAction({
  name: 'list_time_off_leaves',
  displayName: 'List Time Off Leaves',
  description: 'List Factorial time-off leaves.',
  requireAuth: true,
  props: {
    ...paginationProps,
    employeeId: Property.ShortText({ displayName: 'Employee ID', required: false }),
    status: Property.ShortText({ displayName: 'Status', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return factorialRequest(context.auth, '/timeoff/leaves', {
      query: compact({
        page: props.page,
        per_page: boundedNumber(props.perPage, 50, 100),
        employee_id: props.employeeId,
        status: props.status,
      }),
    })
  },
})

const approveLeaveAction = createAction({
  name: 'approve_time_off_leave',
  displayName: 'Approve Time Off Leave',
  description: 'Approve a Factorial time-off leave or its approval flow.',
  requireAuth: true,
  props: {
    body: Property.Json({ displayName: 'Approval Body', description: 'Include the leave identifier and fields required by Factorial.', required: true }),
    confirm: Property.Checkbox({ displayName: 'Confirm Leave Approval', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    requireConfirmation(props.confirm, 'leave approval')
    return factorialRequest(context.auth, '/timeoff/leaves/approve', {
      method: 'POST',
      body: props.body as JsonRecord,
    })
  },
})

const rejectLeaveAction = createAction({
  name: 'reject_time_off_leave',
  displayName: 'Reject Time Off Leave',
  description: 'Reject a Factorial time-off leave.',
  requireAuth: true,
  props: {
    body: Property.Json({ displayName: 'Rejection Body', description: 'Include the leave identifier and rejection fields required by Factorial.', required: true }),
    confirm: Property.Checkbox({ displayName: 'Confirm Leave Rejection', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    requireConfirmation(props.confirm, 'leave rejection')
    return factorialRequest(context.auth, '/timeoff/leaves/reject', {
      method: 'POST',
      body: props.body as JsonRecord,
    })
  },
})

const listAttendanceShiftsAction = createAction({
  name: 'list_attendance_shifts',
  displayName: 'List Attendance Shifts',
  description: 'List Factorial attendance shifts.',
  requireAuth: true,
  props: {
    ...paginationProps,
    employeeId: Property.ShortText({ displayName: 'Employee ID', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return factorialRequest(context.auth, '/attendance/shifts', {
      query: compact({
        page: props.page,
        per_page: boundedNumber(props.perPage, 50, 100),
        employee_id: props.employeeId,
      }),
    })
  },
})

const listPayrollIdentifiersAction = createAction({
  name: 'list_payroll_employee_identifiers',
  displayName: 'List Payroll Employee Identifiers',
  description: 'List payroll employee identifier codes for supported Factorial countries.',
  requireAuth: true,
  props: {
    ...paginationProps,
    employeeId: Property.ShortText({ displayName: 'Employee ID', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return factorialRequest(context.auth, '/payroll/employees/identifiers', {
      query: compact({
        page: props.page,
        per_page: boundedNumber(props.perPage, 50, 100),
        employee_id: props.employeeId,
      }),
    })
  },
})

const employeeUpdatedTrigger = createTrigger({
  name: 'employee_updated',
  displayName: 'Employee Created Or Updated',
  description: 'Poll Factorial for employees created or updated since the previous check.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: {},
  async onEnable(context) {
    await context.store.put('factorial_employee_updated_last_poll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('factorial_employee_updated_last_poll')
  },
  async run(context) {
    const lastPoll = (await context.store.get<string>('factorial_employee_updated_last_poll')) ?? new Date(0).toISOString()
    const now = new Date().toISOString()
    const response = await factorialRequest(context.auth, '/employees/employees', {
      query: { per_page: 100 },
    })
    const employees = extractItems(response, ['employees']).filter((employee) => {
      const timestamp = timestampOf(employee, ['updated_at', 'updatedAt', 'created_at', 'createdAt'])
      return !!timestamp && timestamp > lastPoll
    })
    await context.store.put('factorial_employee_updated_last_poll', now)
    return employees
  },
})

const leaveCreatedTrigger = createTrigger({
  name: 'time_off_leave_created',
  displayName: 'Time Off Leave Created',
  description: 'Poll Factorial for new time-off leaves since the previous check.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: {
    id: 456,
    employee_id: 123,
    status: 'pending',
    created_at: '2026-01-15T10:00:00Z',
  },
  async onEnable(context) {
    await context.store.put('factorial_leave_created_last_poll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('factorial_leave_created_last_poll')
  },
  async run(context) {
    const lastPoll = (await context.store.get<string>('factorial_leave_created_last_poll')) ?? new Date(0).toISOString()
    const now = new Date().toISOString()
    const response = await factorialRequest(context.auth, '/timeoff/leaves', {
      query: { per_page: 100 },
    })
    const leaves = extractItems(response, ['leaves']).filter((leave) => {
      const timestamp = timestampOf(leave, ['created_at', 'createdAt'])
      return !!timestamp && timestamp > lastPoll
    })
    await context.store.put('factorial_leave_created_last_poll', now)
    return leaves
  },
})

export const factorial = createPiece({
  displayName: 'Factorial',
  description: 'Employee, attendance, payroll identifier, and time-off operations from Factorial',
  logoUrl: 'https://weavz.io/integrations/factorial.svg',
  authors: [],
  categories: [PieceCategory.HUMAN_RESOURCES],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Factorial API key sent in the x-api-key header.',
    required: true,
  }),
  actions: [
    listEmployeesAction,
    getEmployeeAction,
    createEmployeeWithContractAction,
    updateEmployeeAction,
    terminateEmployeeAction,
    listLeavesAction,
    approveLeaveAction,
    rejectLeaveAction,
    listAttendanceShiftsAction,
    listPayrollIdentifiersAction,
  ],
  triggers: [employeeUpdatedTrigger, leaveCreatedTrigger],
})
