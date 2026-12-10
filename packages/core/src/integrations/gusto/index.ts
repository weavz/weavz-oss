import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { oauthAccessToken } from '../auth-helpers'

type JsonRecord = Record<string, unknown>

const BASE_URL = 'https://api.gusto.com/v1'
const API_VERSION = '2024-04-01'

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

async function readResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return { success: true }
  try {
    return JSON.parse(text) as unknown
  } catch {
    return text
  }
}

async function gustoRequest<T = unknown>(
  auth: unknown,
  path: string,
  query: JsonRecord = {},
): Promise<T> {
  const url = new URL(`${BASE_URL}${path}`)
  appendQuery(url, query)
  const response = await fetch(url.toString(), {
    headers: {
      Authorization: `Bearer ${oauthAccessToken(auth, 'Gusto OAuth access token')}`,
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'X-Gusto-API-Version': API_VERSION,
    },
  })
  const data = await readResponse(response)
  if (!response.ok) {
    throw new Error(`Gusto API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  }
  return data as T
}

const listEmployeesAction = createAction({
  name: 'list_employees',
  displayName: 'List Employees',
  description: 'List Gusto employees for a company with explicit pagination.',
  requireAuth: true,
  props: {
    company_id: Property.ShortText({ displayName: 'Company UUID', required: true }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    per: Property.Number({ displayName: 'Per Page', description: 'Page size, capped at 100.', required: false, defaultValue: 25 }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return gustoRequest(context.auth, `/companies/${encodeSegment(props.company_id)}/employees`, {
      page: boundedNumber(props.page, 1, 10_000),
      per: boundedNumber(props.per, 25, 100),
    })
  },
})

const getEmployeeAction = createAction({
  name: 'get_employee',
  displayName: 'Get Employee',
  description: 'Get one Gusto employee by UUID.',
  requireAuth: true,
  props: {
    employee_id: Property.ShortText({ displayName: 'Employee UUID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return gustoRequest(context.auth, `/employees/${encodeSegment(props.employee_id)}`)
  },
})

const listPayrollsAction = createAction({
  name: 'list_payrolls',
  displayName: 'List Payrolls',
  description: 'List payrolls for a company. Use date filters to keep payroll reads bounded.',
  requireAuth: true,
  props: {
    company_id: Property.ShortText({ displayName: 'Company UUID', required: true }),
    start_date: Property.ShortText({ displayName: 'Start Date', description: 'Payroll period start date, YYYY-MM-DD.', required: false }),
    end_date: Property.ShortText({ displayName: 'End Date', description: 'Payroll period end date, YYYY-MM-DD.', required: false }),
    processed: Property.StaticDropdown({
      displayName: 'Processed',
      required: false,
      options: {
        options: [
          { label: 'Processed Only', value: 'true' },
          { label: 'Unprocessed Only', value: 'false' },
        ],
      },
    }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return gustoRequest(context.auth, `/companies/${encodeSegment(props.company_id)}/payrolls`, compact({
      start_date: props.start_date,
      end_date: props.end_date,
      processed: props.processed,
    }))
  },
})

const getPayrollAction = createAction({
  name: 'get_payroll',
  displayName: 'Get Payroll',
  description: 'Get one Gusto payroll by company and payroll UUID.',
  requireAuth: true,
  props: {
    company_id: Property.ShortText({ displayName: 'Company UUID', required: true }),
    payroll_id: Property.ShortText({ displayName: 'Payroll UUID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return gustoRequest(context.auth, `/companies/${encodeSegment(props.company_id)}/payrolls/${encodeSegment(props.payroll_id)}`)
  },
})

const getCompanyAction = createAction({
  name: 'get_company',
  displayName: 'Get Company',
  description: 'Get Gusto company details by UUID.',
  requireAuth: true,
  props: {
    company_id: Property.ShortText({ displayName: 'Company UUID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return gustoRequest(context.auth, `/companies/${encodeSegment(props.company_id)}`)
  },
})

const listDepartmentsAction = createAction({
  name: 'list_departments',
  displayName: 'List Departments',
  description: 'List Gusto departments for a company.',
  requireAuth: true,
  props: {
    company_id: Property.ShortText({ displayName: 'Company UUID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return gustoRequest(context.auth, `/companies/${encodeSegment(props.company_id)}/departments`)
  },
})

const listTimeOffPoliciesAction = createAction({
  name: 'list_time_off_policies',
  displayName: 'List Time Off Policies',
  description: 'List Gusto time off policies for a company.',
  requireAuth: true,
  props: {
    company_id: Property.ShortText({ displayName: 'Company UUID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return gustoRequest(context.auth, `/companies/${encodeSegment(props.company_id)}/time_off_policies`)
  },
})

export const gusto = createPiece({
  displayName: 'Gusto',
  description: 'Payroll, benefits, employees, departments, and company records from Gusto Embedded Payroll',
  logoUrl: 'https://weavz.io/integrations/gusto.svg',
  authors: [],
  categories: [PieceCategory.HUMAN_RESOURCES],
  auth: PieceAuth.OAuth2({
    displayName: 'Gusto OAuth2',
    description: 'Connect Gusto with the hosted OAuth2 authorization-code flow.',
    required: true,
    authUrl: 'https://api.gusto.com/oauth/authorize',
    tokenUrl: 'https://api.gusto.com/oauth/token',
    scope: ['companies:read', 'employees:read', 'payrolls:read', 'departments:read', 'time_off_policies:read'],
  }),
  actions: [
    listEmployeesAction,
    getEmployeeAction,
    listPayrollsAction,
    getPayrollAction,
    getCompanyAction,
    listDepartmentsAction,
    listTimeOffPoliciesAction,
  ],
  triggers: [],
})
