import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

type JsonRecord = Record<string, unknown>

const BASE_URL = 'https://partners.humi.ca'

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

function extractItems(value: unknown): JsonRecord[] {
  if (Array.isArray(value)) return value.filter((item): item is JsonRecord => !!item && typeof item === 'object' && !Array.isArray(item))
  if (!value || typeof value !== 'object' || Array.isArray(value)) return []
  const record = value as JsonRecord
  if (Array.isArray(record.data)) {
    return record.data.filter((item): item is JsonRecord => !!item && typeof item === 'object' && !Array.isArray(item))
  }
  return []
}

function timestampOf(item: JsonRecord, fields: string[]): string | null {
  const attrs = item.attributes && typeof item.attributes === 'object' && !Array.isArray(item.attributes) ? item.attributes as JsonRecord : {}
  for (const field of fields) {
    const value = item[field] ?? attrs[field]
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

async function humiRequest<T = unknown>(auth: unknown, path: string, query: JsonRecord = {}): Promise<T> {
  const url = new URL(`${BASE_URL}${path}`)
  appendQuery(url, query)
  const response = await fetch(url.toString(), {
    headers: {
      Authorization: `Bearer ${secretTextValue(auth, 'Humi Partners API token')}`,
      Accept: 'application/vnd.api+json, application/json',
    },
  })
  const data = await readResponse(response)
  if (!response.ok) {
    throw new Error(`Humi API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  }
  return data as T
}

const paginationProps = {
  pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 50 }),
  pageNumber: Property.Number({ displayName: 'Page Number', required: false, defaultValue: 1 }),
}

const listEmployeesAction = createAction({
  name: 'list_employees',
  displayName: 'List Employees',
  description: 'List Humi employee records through the Partners API.',
  requireAuth: true,
  props: {
    ...paginationProps,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return humiRequest(context.auth, '/v1/employees', compact({
      'page[size]': props.pageSize,
      'page[number]': props.pageNumber,
    }))
  },
})

const getEmployeeAction = createAction({
  name: 'get_employee',
  displayName: 'Get Employee',
  description: 'Get one Humi employee by ID.',
  requireAuth: true,
  props: {
    employeeId: Property.ShortText({ displayName: 'Employee ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return humiRequest(context.auth, `/v1/employees/${encodeSegment(props.employeeId)}`)
  },
})

const listTimeOffAction = createAction({
  name: 'list_time_off',
  displayName: 'List Time Off',
  description: 'List Humi time-off records.',
  requireAuth: true,
  props: {
    ...paginationProps,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return humiRequest(context.auth, '/v1/timeoff', compact({
      'page[size]': props.pageSize,
      'page[number]': props.pageNumber,
    }))
  },
})

const getEmployeeTimeOffAction = createAction({
  name: 'get_employee_time_off',
  displayName: 'Get Employee Time Off',
  description: 'Get Humi time-off records for one employee.',
  requireAuth: true,
  props: {
    employeeId: Property.ShortText({ displayName: 'Employee ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return humiRequest(context.auth, `/v1/timeoff/${encodeSegment(props.employeeId)}`)
  },
})

const employeeChangedTrigger = createTrigger({
  name: 'employee_created_or_updated',
  displayName: 'Employee Created Or Updated',
  description: 'Poll Humi for employee records created or updated since the previous check.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: {},
  async onEnable(context) {
    await context.store.put('humi_employee_changed_last_poll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('humi_employee_changed_last_poll')
  },
  async run(context) {
    const lastPoll = (await context.store.get<string>('humi_employee_changed_last_poll')) ?? new Date(0).toISOString()
    const now = new Date().toISOString()
    const response = await humiRequest(context.auth, '/v1/employees', { 'page[size]': 100, 'page[number]': 1 })
    const employees = extractItems(response).filter((employee) => {
      const timestamp = timestampOf(employee, ['updated_at', 'updatedAt', 'created_at', 'createdAt'])
      return !!timestamp && timestamp > lastPoll
    })
    await context.store.put('humi_employee_changed_last_poll', now)
    return employees
  },
})

const timeOffChangedTrigger = createTrigger({
  name: 'time_off_created_or_updated',
  displayName: 'Time Off Created Or Updated',
  description: 'Poll Humi for time-off records created or updated since the previous check.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: {
    id: 'timeoff_123',
    type: 'timeoff',
    attributes: {
      employee_id: 'employee_123',
      updated_at: '2026-01-15T10:00:00Z',
    },
  },
  async onEnable(context) {
    await context.store.put('humi_timeoff_changed_last_poll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('humi_timeoff_changed_last_poll')
  },
  async run(context) {
    const lastPoll = (await context.store.get<string>('humi_timeoff_changed_last_poll')) ?? new Date(0).toISOString()
    const now = new Date().toISOString()
    const response = await humiRequest(context.auth, '/v1/timeoff', { 'page[size]': 100, 'page[number]': 1 })
    const timeOffRecords = extractItems(response).filter((record) => {
      const timestamp = timestampOf(record, ['updated_at', 'updatedAt', 'created_at', 'createdAt'])
      return !!timestamp && timestamp > lastPoll
    })
    await context.store.put('humi_timeoff_changed_last_poll', now)
    return timeOffRecords
  },
})

export const humi = createPiece({
  displayName: 'Humi',
  description: 'Canadian employee and time-off data from the Humi Partners API',
  logoUrl: 'https://weavz.io/integrations/humi.svg',
  authors: [],
  categories: [PieceCategory.HUMAN_RESOURCES],
  auth: PieceAuth.SecretText({
    displayName: 'Partners API Token',
    description: 'Humi Partners API bearer token.',
    required: true,
  }),
  actions: [listEmployeesAction, getEmployeeAction, listTimeOffAction, getEmployeeTimeOffAction],
  triggers: [employeeChangedTrigger, timeOffChangedTrigger],
})
