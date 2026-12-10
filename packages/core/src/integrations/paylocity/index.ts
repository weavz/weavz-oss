import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type JsonRecord = Record<string, unknown>

type PaylocityAuth = {
  clientId: string
  clientSecret: string
  companyId: string
}

const BASE_URL = 'https://api.paylocity.com/api/v2'
const TOKEN_URL = 'https://api.paylocity.com/IdentityServer/connect/token'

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

async function getAccessToken(auth: PaylocityAuth): Promise<string> {
  const response = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({
      client_id: auth.clientId,
      client_secret: auth.clientSecret,
      grant_type: 'client_credentials',
      scope: 'WebLinkAPI',
    }).toString(),
  })
  const data = await readResponse(response)
  if (!response.ok) {
    throw new Error(`Paylocity auth error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  }
  const accessToken = (data as { access_token?: string }).access_token
  if (!accessToken) throw new Error('Paylocity auth response did not include an access token.')
  return accessToken
}

async function paylocityRequest<T = unknown>(
  auth: PaylocityAuth,
  path: string,
  query: JsonRecord = {},
): Promise<T> {
  const accessToken = await getAccessToken(auth)
  const url = new URL(`${BASE_URL}${path}`)
  appendQuery(url, query)
  const response = await fetch(url.toString(), {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: 'application/json',
    },
  })
  const data = await readResponse(response)
  if (!response.ok) {
    throw new Error(`Paylocity API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  }
  return data as T
}

function paylocityAuth(auth: unknown): PaylocityAuth {
  return customAuthProps<PaylocityAuth>(auth, 'Paylocity authentication')
}

const listEmployeesAction = createAction({
  name: 'list_employees',
  displayName: 'List Employees',
  description: 'List Paylocity employees for the configured company with explicit pagination.',
  requireAuth: true,
  props: {
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 100 }),
    pageNumber: Property.Number({ displayName: 'Page Number', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const auth = paylocityAuth(context.auth)
    const props = context.propsValue as JsonRecord
    return paylocityRequest(auth, `/companies/${encodeSegment(auth.companyId)}/employees`, {
      pagesize: boundedNumber(props.pageSize, 100, 100),
      pagenumber: props.pageNumber ?? 0,
    })
  },
})

const getEmployeeAction = createAction({
  name: 'get_employee',
  displayName: 'Get Employee',
  description: 'Get details for one Paylocity employee by exact employee ID.',
  requireAuth: true,
  props: {
    employeeId: Property.ShortText({ displayName: 'Employee ID', required: true }),
  },
  async run(context) {
    const auth = paylocityAuth(context.auth)
    const props = context.propsValue as JsonRecord
    return paylocityRequest(auth, `/companies/${encodeSegment(auth.companyId)}/employees/${encodeSegment(props.employeeId)}`)
  },
})

const listChangedEmployeesAction = createAction({
  name: 'list_changed_employees',
  displayName: 'List Changed Employees',
  description: 'List Paylocity employee IDs changed since a date. Fetch each employee by ID for details.',
  requireAuth: true,
  props: {
    fromDate: Property.ShortText({ displayName: 'From Date', description: 'Start date, YYYY-MM-DD.', required: true }),
  },
  async run(context) {
    const auth = paylocityAuth(context.auth)
    const props = context.propsValue as JsonRecord
    return paylocityRequest(auth, `/companies/${encodeSegment(auth.companyId)}/employees/changed`, {
      fromDate: props.fromDate,
    })
  },
})

const listEarningsAction = createAction({
  name: 'list_earnings',
  displayName: 'List Earnings',
  description: 'List earnings for one Paylocity employee by exact employee ID.',
  requireAuth: true,
  props: {
    employeeId: Property.ShortText({ displayName: 'Employee ID', required: true }),
  },
  async run(context) {
    const auth = paylocityAuth(context.auth)
    const props = context.propsValue as JsonRecord
    return paylocityRequest(auth, `/companies/${encodeSegment(auth.companyId)}/employees/${encodeSegment(props.employeeId)}/earnings`)
  },
})

const getEarningByCodeAction = createAction({
  name: 'get_earning_by_code',
  displayName: 'Get Earning By Code',
  description: 'Get Paylocity earnings for one employee and earning code.',
  requireAuth: true,
  props: {
    employeeId: Property.ShortText({ displayName: 'Employee ID', required: true }),
    earningCode: Property.ShortText({ displayName: 'Earning Code', required: true }),
  },
  async run(context) {
    const auth = paylocityAuth(context.auth)
    const props = context.propsValue as JsonRecord
    return paylocityRequest(auth, `/companies/${encodeSegment(auth.companyId)}/employees/${encodeSegment(props.employeeId)}/earnings/${encodeSegment(props.earningCode)}`)
  },
})

const getCompanyCodesAction = createAction({
  name: 'get_company_codes',
  displayName: 'Get Company Codes',
  description: 'Get Paylocity company codes for one known code resource.',
  requireAuth: true,
  props: {
    codeResource: Property.StaticDropdown({
      displayName: 'Code Resource',
      required: true,
      options: {
        options: [
          { label: 'Department', value: 'department' },
          { label: 'Employee Status', value: 'employeeStatus' },
          { label: 'Job Title', value: 'jobTitle' },
          { label: 'Cost Center 1', value: 'costCenter1' },
          { label: 'Cost Center 2', value: 'costCenter2' },
          { label: 'Cost Center 3', value: 'costCenter3' },
          { label: 'Pay Grade', value: 'payGrade' },
          { label: 'State', value: 'state' },
          { label: 'Workers Comp Code', value: 'workersCompCode' },
        ],
      },
    }),
  },
  async run(context) {
    const auth = paylocityAuth(context.auth)
    const props = context.propsValue as JsonRecord
    return paylocityRequest(auth, `/companies/${encodeSegment(auth.companyId)}/codes/${encodeSegment(props.codeResource)}`)
  },
})

const getEmployeeCustomFieldsAction = createAction({
  name: 'get_employee_custom_fields',
  displayName: 'Get Employee Custom Fields',
  description: 'Get custom fields for one Paylocity employee by exact employee ID.',
  requireAuth: true,
  props: {
    employeeId: Property.ShortText({ displayName: 'Employee ID', required: true }),
  },
  async run(context) {
    const auth = paylocityAuth(context.auth)
    const props = context.propsValue as JsonRecord
    return paylocityRequest(auth, `/companies/${encodeSegment(auth.companyId)}/employees/${encodeSegment(props.employeeId)}/customfields`)
  },
})

const getEmployeeBenefitsAction = createAction({
  name: 'get_employee_benefits',
  displayName: 'Get Employee Benefits',
  description: 'Get benefit setup for one Paylocity employee by exact employee ID.',
  requireAuth: true,
  props: {
    employeeId: Property.ShortText({ displayName: 'Employee ID', required: true }),
  },
  async run(context) {
    const auth = paylocityAuth(context.auth)
    const props = context.propsValue as JsonRecord
    return paylocityRequest(auth, `/companies/${encodeSegment(auth.companyId)}/employees/${encodeSegment(props.employeeId)}/benefitSetup`)
  },
})

export const paylocity = createPiece({
  displayName: 'Paylocity',
  description: 'Employee, payroll setup, and company code records from Paylocity WebLink',
  logoUrl: 'https://weavz.io/integrations/paylocity.svg',
  authors: [],
  categories: [PieceCategory.HUMAN_RESOURCES],
  auth: PieceAuth.CustomAuth({
    displayName: 'WebLink API Credentials',
    description: 'Paylocity WebLink API credentials and company ID.',
    required: true,
    props: {
      clientId: Property.ShortText({ displayName: 'Client ID', required: true }),
      clientSecret: PieceAuth.SecretText({ displayName: 'Client Secret', required: true }),
      companyId: Property.ShortText({ displayName: 'Company ID', description: 'Paylocity company ID/code.', required: true }),
    },
  }),
  actions: [
    listEmployeesAction,
    getEmployeeAction,
    listChangedEmployeesAction,
    listEarningsAction,
    getEarningByCodeAction,
    getCompanyCodesAction,
    getEmployeeCustomFieldsAction,
    getEmployeeBenefitsAction,
  ],
  triggers: [],
})
