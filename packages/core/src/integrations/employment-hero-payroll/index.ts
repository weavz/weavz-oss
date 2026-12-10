import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'
import { normalizePublicHttpsServiceUrl } from '../url-safety'

type JsonRecord = Record<string, unknown>

type EmploymentHeroPayrollAuth = {
  apiKey: string
  baseUrl?: string
  region?: 'au' | 'nz' | 'uk' | 'sg' | 'my'
}

const REGION_BASE_URLS: Record<string, string> = {
  au: 'https://api.yourpayroll.com.au',
  nz: 'https://api.yourpayroll.co.nz',
  uk: 'https://api.yourpayroll.co.uk',
  sg: 'https://api.yourpayroll.com.sg',
  my: 'https://api.yourpayroll.com.my',
}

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

function normalizeBaseUrl(auth: EmploymentHeroPayrollAuth): string {
  return normalizePublicHttpsServiceUrl(
    auth.baseUrl,
    'Employment Hero Payroll API base URL',
    REGION_BASE_URLS[auth.region || 'au'] || REGION_BASE_URLS.au,
  )
}

function basicAuthHeader(apiKey: string): string {
  return `Basic ${btoa(`${apiKey}:`)}`
}

function requireConfirmation(value: unknown, action: string): void {
  if (value !== true) throw new Error(`Confirm ${action} before running this action.`)
}

function employmentHeroAuth(auth: unknown): EmploymentHeroPayrollAuth {
  const props = customAuthProps<EmploymentHeroPayrollAuth>(auth, 'Employment Hero Payroll authentication')
  if (!props.apiKey) throw new Error('Employment Hero Payroll API key is required.')
  return props
}

function extractItems(value: unknown): JsonRecord[] {
  if (Array.isArray(value)) return value.filter((item): item is JsonRecord => !!item && typeof item === 'object' && !Array.isArray(item))
  if (!value || typeof value !== 'object' || Array.isArray(value)) return []
  const record = value as JsonRecord
  for (const key of ['items', 'data', 'employees', 'payRuns', 'leaveRequests', 'timesheets']) {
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

async function payrollRequest<T = unknown>(
  auth: EmploymentHeroPayrollAuth,
  path: string,
  options: { method?: string; query?: JsonRecord; body?: JsonRecord } = {},
): Promise<T> {
  const url = new URL(`${normalizeBaseUrl(auth)}${path}`)
  appendQuery(url, options.query)
  const headers: Record<string, string> = {
    Authorization: basicAuthHeader(auth.apiKey),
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
    throw new Error(`Employment Hero Payroll API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  }
  return data as T
}

const odataProps = {
  filter: Property.ShortText({ displayName: 'OData Filter', description: 'Optional $filter expression.', required: false }),
  orderBy: Property.ShortText({ displayName: 'OData Order By', description: 'Optional $orderby expression.', required: false }),
  top: Property.Number({ displayName: 'Top', description: 'Optional $top limit.', required: false }),
  skip: Property.Number({ displayName: 'Skip', description: 'Optional $skip offset.', required: false }),
}

function odataQuery(props: JsonRecord): JsonRecord {
  return compact({
    $filter: props.filter,
    $orderby: props.orderBy,
    $top: props.top,
    $skip: props.skip,
  })
}

const getCurrentUserAction = createAction({
  name: 'get_current_user',
  displayName: 'Get Current User',
  description: 'Validate the API key and return the current Employment Hero Payroll API user.',
  requireAuth: true,
  props: {},
  async run(context) {
    return payrollRequest(employmentHeroAuth(context.auth), '/api/v2/user')
  },
})

const listEmployeesAction = createAction({
  name: 'list_employees',
  displayName: 'List Employees',
  description: 'List unstructured employee records for a business.',
  requireAuth: true,
  props: {
    businessId: Property.ShortText({ displayName: 'Business ID', required: true }),
    ...odataProps,
  },
  async run(context) {
    const auth = employmentHeroAuth(context.auth)
    const props = context.propsValue as JsonRecord
    return payrollRequest(auth, `/api/v2/business/${encodeSegment(props.businessId)}/employee/unstructured`, {
      query: odataQuery(props),
    })
  },
})

const getEmployeeAction = createAction({
  name: 'get_employee',
  displayName: 'Get Employee',
  description: 'Get one unstructured employee record by ID.',
  requireAuth: true,
  props: {
    businessId: Property.ShortText({ displayName: 'Business ID', required: true }),
    employeeId: Property.ShortText({ displayName: 'Employee ID', required: true }),
  },
  async run(context) {
    const auth = employmentHeroAuth(context.auth)
    const props = context.propsValue as JsonRecord
    return payrollRequest(auth, `/api/v2/business/${encodeSegment(props.businessId)}/employee/unstructured/${encodeSegment(props.employeeId)}`)
  },
})

const createOrUpdateEmployeeAction = createAction({
  name: 'create_or_update_employee',
  displayName: 'Create Or Update Employee',
  description: 'Create or update an employee using the Employment Hero Payroll employee body.',
  requireAuth: true,
  props: {
    businessId: Property.ShortText({ displayName: 'Business ID', required: true }),
    body: Property.Json({ displayName: 'Employee Body', required: true }),
    confirm: Property.Checkbox({ displayName: 'Confirm Employee Write', required: true, defaultValue: false }),
  },
  async run(context) {
    const auth = employmentHeroAuth(context.auth)
    const props = context.propsValue as JsonRecord
    requireConfirmation(props.confirm, 'employee create/update')
    return payrollRequest(auth, `/api/v2/business/${encodeSegment(props.businessId)}/employee`, {
      method: 'POST',
      body: props.body as JsonRecord,
    })
  },
})

const deleteEmployeeAction = createAction({
  name: 'delete_employee',
  displayName: 'Delete Employee',
  description: 'Delete an Employment Hero Payroll employee by ID.',
  requireAuth: true,
  props: {
    businessId: Property.ShortText({ displayName: 'Business ID', required: true }),
    employeeId: Property.ShortText({ displayName: 'Employee ID', required: true }),
    confirm: Property.Checkbox({ displayName: 'Confirm Employee Deletion', required: true, defaultValue: false }),
  },
  async run(context) {
    const auth = employmentHeroAuth(context.auth)
    const props = context.propsValue as JsonRecord
    requireConfirmation(props.confirm, 'employee deletion')
    return payrollRequest(auth, `/api/v2/business/${encodeSegment(props.businessId)}/employee/${encodeSegment(props.employeeId)}`, {
      method: 'DELETE',
    })
  },
})

const listPayRunsAction = createAction({
  name: 'list_pay_runs',
  displayName: 'List Pay Runs',
  description: 'List pay runs for a business with optional OData filters.',
  requireAuth: true,
  props: {
    businessId: Property.ShortText({ displayName: 'Business ID', required: true }),
    ...odataProps,
  },
  async run(context) {
    const auth = employmentHeroAuth(context.auth)
    const props = context.propsValue as JsonRecord
    return payrollRequest(auth, `/api/v2/business/${encodeSegment(props.businessId)}/payrun`, {
      query: odataQuery(props),
    })
  },
})

const getPayRunAction = createAction({
  name: 'get_pay_run',
  displayName: 'Get Pay Run',
  description: 'Get one pay run by ID.',
  requireAuth: true,
  props: {
    businessId: Property.ShortText({ displayName: 'Business ID', required: true }),
    payRunId: Property.ShortText({ displayName: 'Pay Run ID', required: true }),
  },
  async run(context) {
    const auth = employmentHeroAuth(context.auth)
    const props = context.propsValue as JsonRecord
    return payrollRequest(auth, `/api/v2/business/${encodeSegment(props.businessId)}/payrun/${encodeSegment(props.payRunId)}`)
  },
})

const listTimesheetsAction = createAction({
  name: 'list_timesheets',
  displayName: 'List Timesheets',
  description: 'List business timesheets with optional OData filters.',
  requireAuth: true,
  props: {
    businessId: Property.ShortText({ displayName: 'Business ID', required: true }),
    ...odataProps,
  },
  async run(context) {
    const auth = employmentHeroAuth(context.auth)
    const props = context.propsValue as JsonRecord
    return payrollRequest(auth, `/api/v2/business/${encodeSegment(props.businessId)}/timesheet`, {
      query: odataQuery(props),
    })
  },
})

const listLeaveRequestsAction = createAction({
  name: 'list_leave_requests',
  displayName: 'List Leave Requests',
  description: 'List leave requests for a business with optional OData filters.',
  requireAuth: true,
  props: {
    businessId: Property.ShortText({ displayName: 'Business ID', required: true }),
    ...odataProps,
  },
  async run(context) {
    const auth = employmentHeroAuth(context.auth)
    const props = context.propsValue as JsonRecord
    return payrollRequest(auth, `/api/v2/business/${encodeSegment(props.businessId)}/leaverequest`, {
      query: odataQuery(props),
    })
  },
})

const approveLeaveRequestAction = createAction({
  name: 'approve_leave_request',
  displayName: 'Approve Leave Request',
  description: 'Approve an Employment Hero Payroll leave request.',
  requireAuth: true,
  props: {
    businessId: Property.ShortText({ displayName: 'Business ID', required: true }),
    leaveRequestId: Property.ShortText({ displayName: 'Leave Request ID', required: true }),
    confirm: Property.Checkbox({ displayName: 'Confirm Leave Approval', required: true, defaultValue: false }),
  },
  async run(context) {
    const auth = employmentHeroAuth(context.auth)
    const props = context.propsValue as JsonRecord
    requireConfirmation(props.confirm, 'leave request approval')
    return payrollRequest(auth, `/api/v2/business/${encodeSegment(props.businessId)}/leaverequest/${encodeSegment(props.leaveRequestId)}/approve`, {
      method: 'POST',
    })
  },
})

const employeeChangedTrigger = createTrigger({
  name: 'employee_created_or_updated',
  displayName: 'Employee Created Or Updated',
  description: 'Poll Employment Hero Payroll employees created or updated since the previous check.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    businessId: Property.ShortText({ displayName: 'Business ID', required: true }),
  },
  sampleData: {},
  async onEnable(context) {
    await context.store.put('employment_hero_payroll_employee_changed_last_poll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('employment_hero_payroll_employee_changed_last_poll')
  },
  async run(context) {
    const auth = employmentHeroAuth(context.auth)
    const props = context.propsValue as JsonRecord
    const lastPoll = (await context.store.get<string>('employment_hero_payroll_employee_changed_last_poll')) ?? new Date(0).toISOString()
    const now = new Date().toISOString()
    const response = await payrollRequest(auth, `/api/v2/business/${encodeSegment(props.businessId)}/employee/unstructured`, {
      query: { $top: 100, $orderby: 'LastModified desc' },
    })
    const employees = extractItems(response).filter((employee) => {
      const timestamp = timestampOf(employee, ['lastModified', 'LastModified', 'updatedAt', 'updated_at'])
      return !!timestamp && timestamp > lastPoll
    })
    await context.store.put('employment_hero_payroll_employee_changed_last_poll', now)
    return employees
  },
})

export const employmentHeroPayroll = createPiece({
  displayName: 'Employment Hero Payroll',
  description: 'Regional payroll, employee, leave, timesheet, and pay-run operations from Employment Hero Payroll',
  logoUrl: 'https://weavz.io/integrations/employment-hero-payroll.svg',
  authors: [],
  categories: [PieceCategory.HUMAN_RESOURCES, PieceCategory.COMMERCE],
  auth: PieceAuth.CustomAuth({
    displayName: 'API Key',
    description: 'Employment Hero Payroll API key using HTTP Basic authentication with a blank password.',
    required: true,
    props: {
      apiKey: PieceAuth.SecretText({ displayName: 'API Key', required: true }),
      region: Property.StaticDropdown({
        displayName: 'Region',
        required: false,
        defaultValue: 'au',
        options: {
          options: [
            { label: 'Australia', value: 'au' },
            { label: 'New Zealand', value: 'nz' },
            { label: 'United Kingdom', value: 'uk' },
            { label: 'Singapore', value: 'sg' },
            { label: 'Malaysia', value: 'my' },
          ],
        },
      }),
      baseUrl: Property.ShortText({
        displayName: 'API Base URL Override',
        description: 'Optional regional API base URL, for example https://api.yourpayroll.com.au.',
        required: false,
      }),
    },
  }),
  actions: [
    getCurrentUserAction,
    listEmployeesAction,
    getEmployeeAction,
    createOrUpdateEmployeeAction,
    deleteEmployeeAction,
    listPayRunsAction,
    getPayRunAction,
    listTimesheetsAction,
    listLeaveRequestsAction,
    approveLeaveRequestAction,
  ],
  triggers: [employeeChangedTrigger],
})
