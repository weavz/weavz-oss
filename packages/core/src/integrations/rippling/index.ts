import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

type JsonRecord = Record<string, unknown>

const BASE_URL = 'https://api.rippling.com/platform/api'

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

async function ripplingRequest<T = unknown>(
  auth: unknown,
  path: string,
  query: JsonRecord = {},
): Promise<T> {
  const url = new URL(`${BASE_URL}${path}`)
  appendQuery(url, query)
  const response = await fetch(url.toString(), {
    headers: {
      Authorization: `Bearer ${secretTextValue(auth, 'Rippling API token')}`,
      Accept: 'application/json',
    },
  })
  const data = await readResponse(response)
  if (!response.ok) {
    throw new Error(`Rippling API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  }
  return data as T
}

const paginatedProps = {
  limit: Property.Number({
    displayName: 'Limit',
    description: 'Cursor page size. Rippling list APIs commonly default to 50 and cap at 100.',
    required: false,
    defaultValue: 50,
  }),
  cursor: Property.ShortText({
    displayName: 'Cursor',
    description: 'Cursor from the previous response.',
    required: false,
  }),
}

const listEmployeesAction = createAction({
  name: 'list_employees',
  displayName: 'List Employees',
  description: 'List Rippling workers with cursor pagination.',
  requireAuth: true,
  props: {
    ...paginatedProps,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return ripplingRequest(context.auth, '/workers', compact({
      limit: boundedNumber(props.limit, 50, 100),
      cursor: props.cursor,
    }))
  },
})

const getEmployeeAction = createAction({
  name: 'get_employee',
  displayName: 'Get Employee',
  description: 'Get one Rippling worker by ID.',
  requireAuth: true,
  props: {
    employee_id: Property.ShortText({ displayName: 'Employee/Worker ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return ripplingRequest(context.auth, `/workers/${encodeSegment(props.employee_id)}`)
  },
})

const listDepartmentsAction = createAction({
  name: 'list_departments',
  displayName: 'List Departments',
  description: 'List Rippling departments with cursor pagination.',
  requireAuth: true,
  props: {
    ...paginatedProps,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return ripplingRequest(context.auth, '/departments', compact({
      limit: boundedNumber(props.limit, 50, 100),
      cursor: props.cursor,
    }))
  },
})

const listWorkLocationsAction = createAction({
  name: 'list_work_locations',
  displayName: 'List Work Locations',
  description: 'List Rippling work locations with cursor pagination.',
  requireAuth: true,
  props: {
    ...paginatedProps,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return ripplingRequest(context.auth, '/work_locations', compact({
      limit: boundedNumber(props.limit, 50, 100),
      cursor: props.cursor,
    }))
  },
})

export const rippling = createPiece({
  displayName: 'Rippling',
  description: 'Worker, department, and work-location records from Rippling',
  logoUrl: 'https://weavz.io/integrations/rippling.svg',
  authors: [],
  categories: [PieceCategory.HUMAN_RESOURCES],
  auth: PieceAuth.SecretText({
    displayName: 'API Token',
    description: 'Rippling API token with the least read scopes needed for the selected actions.',
    required: true,
  }),
  actions: [listEmployeesAction, getEmployeeAction, listDepartmentsAction, listWorkLocationsAction],
  triggers: [],
})
