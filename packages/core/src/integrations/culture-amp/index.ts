import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type JsonObject = Record<string, unknown>

type CultureAmpAuth = {
  accessToken: string
  baseUrl?: string
}

const DEFAULT_BASE_URL = 'https://api.cultureamp.com/v1'
const SANDBOX_BASE_URL = 'https://sandbox.public-api.development.cultureamp.net/v1'

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function compact(value: JsonObject): JsonObject {
  return Object.fromEntries(Object.entries(value).filter(([, entry]) => hasValue(entry)))
}

function encodeSegment(value: unknown): string {
  return encodeURIComponent(String(value ?? ''))
}

function appendQuery(url: URL, query: JsonObject = {}): void {
  for (const [key, value] of Object.entries(query)) {
    if (!hasValue(value)) continue
    url.searchParams.set(key, String(value))
  }
}

function normalizeBaseUrl(value?: string): string {
  const raw = (value || DEFAULT_BASE_URL).trim().replace(/\/+$/, '')
  if (raw === 'sandbox') return SANDBOX_BASE_URL
  const url = new URL(raw)
  if (url.protocol !== 'https:') throw new Error('Culture Amp API base URL must use https.')
  if (!url.pathname.endsWith('/v1')) throw new Error('Culture Amp API base URL must include /v1.')
  return url.toString().replace(/\/+$/, '')
}

function normalizePath(path: unknown): string {
  const value = String(path ?? '').trim()
  if (!value.startsWith('/')) throw new Error('Culture Amp API path must start with /.')
  if (value.includes('://')) throw new Error('Culture Amp API path must be relative.')
  if (value.startsWith('/v1/')) return value.slice('/v1'.length)
  return value
}

function parseJsonObject(value: unknown, label: string): JsonObject | undefined {
  if (value === undefined || value === null || value === '') return undefined
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value) as unknown
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as JsonObject
    } catch {
      throw new Error(`${label} must be valid JSON.`)
    }
    throw new Error(`${label} must be a JSON object.`)
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as JsonObject
  throw new Error(`${label} must be a JSON object.`)
}

async function readCultureAmpResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return { success: true }
  try {
    return JSON.parse(text) as unknown
  } catch {
    return text
  }
}

async function cultureAmpRequest<T = unknown>(
  auth: CultureAmpAuth,
  path: string,
  options: {
    method?: string
    query?: JsonObject
    body?: JsonObject
  } = {},
): Promise<T> {
  const accessToken = String(auth.accessToken ?? '').trim()
  if (!accessToken) throw new Error('Culture Amp bearer access token is required.')

  const url = new URL(`${normalizeBaseUrl(auth.baseUrl)}${normalizePath(path)}`)
  appendQuery(url, options.query)

  const headers: Record<string, string> = {
    Authorization: `Bearer ${accessToken}`,
    Accept: 'application/json',
  }
  if (options.body !== undefined) headers['Content-Type'] = 'application/json'

  const response = await fetch(url.toString(), {
    method: options.method || 'GET',
    headers,
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  })
  const data = await readCultureAmpResponse(response)
  if (!response.ok) {
    throw new Error(`Culture Amp API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  }
  return data as T
}

function getAuth(auth: unknown): CultureAmpAuth {
  return customAuthProps<CultureAmpAuth>(auth, 'Culture Amp authentication')
}

const validateConnectionAction = createAction({
  name: 'validate_connection',
  displayName: 'Validate Connection',
  description: 'Validate the token by requesting the first employee page.',
  requireAuth: true,
  props: {},
  async run(context) {
    return cultureAmpRequest(getAuth(context.auth), '/employees')
  },
})

const listEmployeesAction = createAction({
  name: 'list_employees',
  displayName: 'List Employees',
  description: 'List employees, optionally filtered by email or employee identifier.',
  requireAuth: true,
  props: {
    email: Property.ShortText({ displayName: 'Email', required: false }),
    employee_identifier: Property.ShortText({ displayName: 'Employee Identifier', required: false }),
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return cultureAmpRequest(getAuth(context.auth), '/employees', {
      query: compact({
        email: props.email,
        employee_identifier: props.employee_identifier,
        cursor: props.cursor,
      }),
    })
  },
})

const getEmployeeAction = createAction({
  name: 'get_employee',
  displayName: 'Get Employee',
  description: 'Get one Culture Amp employee by Culture Amp employee ID.',
  requireAuth: true,
  props: {
    employee_id: Property.ShortText({ displayName: 'Employee ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return cultureAmpRequest(getAuth(context.auth), `/employees/${encodeSegment(props.employee_id)}`)
  },
})

const listEmployeeDemographicsAction = createAction({
  name: 'list_employee_demographics',
  displayName: 'List Employee Demographics',
  description: 'List demographic assignments for one employee.',
  requireAuth: true,
  props: {
    employee_id: Property.ShortText({ displayName: 'Employee ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return cultureAmpRequest(getAuth(context.auth), `/employees/${encodeSegment(props.employee_id)}/demographics`)
  },
})

const listPerformanceCyclesAction = createAction({
  name: 'list_performance_cycles',
  displayName: 'List Performance Cycles',
  description: 'List Culture Amp performance cycles.',
  requireAuth: true,
  props: {
    after: Property.ShortText({ displayName: 'After Date', description: 'ISO date or datetime.', required: false }),
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
    state: Property.StaticDropdown({
      displayName: 'State',
      required: false,
      options: {
        options: [
          { label: 'Active', value: 'active' },
          { label: 'Complete', value: 'complete' },
          { label: 'Draft', value: 'draft' },
        ],
      },
    }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return cultureAmpRequest(getAuth(context.auth), '/performance-cycles', {
      query: compact({
        after: props.after,
        cursor: props.cursor,
        state: props.state,
      }),
    })
  },
})

const getPerformanceCycleAction = createAction({
  name: 'get_performance_cycle',
  displayName: 'Get Performance Cycle',
  description: 'Get one Culture Amp performance cycle.',
  requireAuth: true,
  props: {
    performance_cycle_id: Property.ShortText({ displayName: 'Performance Cycle ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return cultureAmpRequest(getAuth(context.auth), `/performance-cycles/${encodeSegment(props.performance_cycle_id)}`)
  },
})

const listManagerReviewsAction = createAction({
  name: 'list_manager_reviews',
  displayName: 'List Manager Reviews',
  description: 'List Culture Amp manager reviews for the account.',
  requireAuth: true,
  props: {
    after: Property.ShortText({ displayName: 'After Date', description: 'ISO date or datetime.', required: false }),
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return cultureAmpRequest(getAuth(context.auth), '/manager-reviews', {
      query: compact({ after: props.after, cursor: props.cursor }),
    })
  },
})

const getManagerReviewAction = createAction({
  name: 'get_manager_review',
  displayName: 'Get Manager Review',
  description: 'Get one Culture Amp manager review.',
  requireAuth: true,
  props: {
    manager_review_id: Property.ShortText({ displayName: 'Manager Review ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return cultureAmpRequest(getAuth(context.auth), `/manager-reviews/${encodeSegment(props.manager_review_id)}`)
  },
})

const listEmployeeManagerReviewsAction = createAction({
  name: 'list_employee_manager_reviews',
  displayName: 'List Employee Manager Reviews',
  description: 'List manager reviews for one employee.',
  requireAuth: true,
  props: {
    employee_id: Property.ShortText({ displayName: 'Employee ID', required: true }),
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return cultureAmpRequest(getAuth(context.auth), `/employees/${encodeSegment(props.employee_id)}/manager-reviews`, {
      query: compact({ cursor: props.cursor }),
    })
  },
})

const listCycleManagerReviewsAction = createAction({
  name: 'list_cycle_manager_reviews',
  displayName: 'List Cycle Manager Reviews',
  description: 'List manager reviews for one performance cycle.',
  requireAuth: true,
  props: {
    performance_cycle_id: Property.ShortText({ displayName: 'Performance Cycle ID', required: true }),
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return cultureAmpRequest(getAuth(context.auth), `/performance-cycles/${encodeSegment(props.performance_cycle_id)}/manager-reviews`, {
      query: compact({ cursor: props.cursor }),
    })
  },
})

const listSurveysAction = createAction({
  name: 'list_surveys',
  displayName: 'List Surveys',
  description: 'List surveys from the legacy surveys endpoint when available on the account.',
  requireAuth: true,
  props: {
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return cultureAmpRequest(getAuth(context.auth), '/surveys', { query: compact({ cursor: props.cursor }) })
  },
})

const getSurveyAction = createAction({
  name: 'get_survey',
  displayName: 'Get Survey',
  description: 'Get one survey from the legacy surveys endpoint when available on the account.',
  requireAuth: true,
  props: {
    survey_id: Property.ShortText({ displayName: 'Survey ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return cultureAmpRequest(getAuth(context.auth), `/surveys/${encodeSegment(props.survey_id)}`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a scoped read-only custom call to the Culture Amp /v1 API.',
  requireAuth: true,
  props: {
    path: Property.ShortText({ displayName: 'Path', description: 'Relative API path, for example /employees.', required: true }),
    query: Property.Json({ displayName: 'Query Parameters', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return cultureAmpRequest(getAuth(context.auth), String(props.path), {
      query: parseJsonObject(props.query, 'Query parameters'),
    })
  },
})

export const cultureAmp = createPiece({
  displayName: 'Culture Amp',
  description: 'Retrieve Culture Amp employees, demographics, performance cycles, reviews, and legacy survey data.',
  logoUrl: 'https://weavz.io/integrations/culture-amp.svg',
  authors: [],
  categories: [PieceCategory.HUMAN_RESOURCES, PieceCategory.FORMS_AND_SURVEYS],
  auth: PieceAuth.CustomAuth({
    displayName: 'Culture Amp Bearer Token',
    description: 'Use a bearer access token obtained through Culture Amp authentication. OAuth app credentials are not stored in this connection.',
    required: true,
    props: {
      accessToken: PieceAuth.SecretText({
        displayName: 'Bearer Access Token',
        description: 'Culture Amp API bearer token.',
        required: true,
      }),
      baseUrl: Property.ShortText({
        displayName: 'API Base URL',
        description: 'Defaults to https://api.cultureamp.com/v1. Use sandbox for the published development server.',
        required: false,
      }),
    },
  }),
  actions: [
    validateConnectionAction,
    listEmployeesAction,
    getEmployeeAction,
    listEmployeeDemographicsAction,
    listPerformanceCyclesAction,
    getPerformanceCycleAction,
    listManagerReviewsAction,
    getManagerReviewAction,
    listEmployeeManagerReviewsAction,
    listCycleManagerReviewsAction,
    listSurveysAction,
    getSurveyAction,
    customApiCallAction,
  ],
  triggers: [],
})
