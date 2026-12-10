import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

type JsonRecord = Record<string, unknown>

const BASE_URL = 'https://api.joinhomebase.com'
const ACCEPT_HEADER = 'application/vnd.homebase-v1+json'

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

function parseLinkHeader(value: string | null): Record<string, string> {
  const links: Record<string, string> = {}
  if (!value) return links
  for (const part of value.split(',')) {
    const match = part.match(/<([^>]+)>;\s*rel="([^"]+)"/)
    if (match) links[match[2]] = match[1]
  }
  return links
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

async function homebaseRequest<T = unknown>(
  auth: unknown,
  path: string,
  query: JsonRecord = {},
): Promise<T> {
  const url = new URL(`${BASE_URL}${path}`)
  appendQuery(url, query)
  const response = await fetch(url.toString(), {
    headers: {
      Authorization: `Bearer ${secretTextValue(auth, 'Homebase API key')}`,
      Accept: ACCEPT_HEADER,
    },
  })
  const data = await readResponse(response)
  if (!response.ok) {
    throw new Error(`Homebase API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  }
  return {
    data,
    pagination: {
      total: response.headers.get('Total'),
      perPage: response.headers.get('Per-Page'),
      links: parseLinkHeader(response.headers.get('Link')),
    },
  } as T
}

const paginationProps = {
  page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
  per_page: Property.Number({
    displayName: 'Per Page',
    description: 'Page size. Homebase commonly returns pagination metadata in response headers.',
    required: false,
    defaultValue: 100,
  }),
}

const dateRangeProps = {
  start_date: Property.ShortText({
    displayName: 'Start Date',
    description: 'ISO 8601 start date/time. Required by Homebase for schedule and timecard reads.',
    required: true,
  }),
  end_date: Property.ShortText({
    displayName: 'End Date',
    description: 'ISO 8601 end date/time. Keep ranges narrow for workforce data.',
    required: true,
  }),
}

const listLocationsAction = createAction({
  name: 'list_locations',
  displayName: 'List Locations',
  description: 'List Homebase locations available to the API key.',
  requireAuth: true,
  props: {},
  async run(context) {
    return homebaseRequest(context.auth, '/locations')
  },
})

const getLocationAction = createAction({
  name: 'get_location',
  displayName: 'Get Location',
  description: 'Get one Homebase location by UUID.',
  requireAuth: true,
  props: {
    location_uuid: Property.ShortText({ displayName: 'Location UUID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return homebaseRequest(context.auth, `/locations/${encodeSegment(props.location_uuid)}`)
  },
})

const getCompanyAction = createAction({
  name: 'get_company',
  displayName: 'Get Company',
  description: 'Get the Homebase company attached to the API key.',
  requireAuth: true,
  props: {},
  async run(context) {
    return homebaseRequest(context.auth, '/company')
  },
})

const listEmployeesAction = createAction({
  name: 'list_employees',
  displayName: 'List Employees',
  description: 'List employees at one Homebase location with explicit pagination.',
  requireAuth: true,
  props: {
    location_uuid: Property.ShortText({ displayName: 'Location UUID', required: true }),
    ...paginationProps,
    with_archived: Property.Checkbox({
      displayName: 'Include Archived',
      description: 'Include archived employee records.',
      required: false,
      defaultValue: false,
    }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return homebaseRequest(context.auth, `/locations/${encodeSegment(props.location_uuid)}/employees`, compact({
      page: props.page,
      per_page: boundedNumber(props.per_page, 100, 100),
      with_archived: props.with_archived === true ? 'true' : undefined,
    }))
  },
})

const getEmployeeAction = createAction({
  name: 'get_employee',
  displayName: 'Get Employee',
  description: 'Get one Homebase employee by location UUID and employee ID.',
  requireAuth: true,
  props: {
    location_uuid: Property.ShortText({ displayName: 'Location UUID', required: true }),
    employee_id: Property.ShortText({ displayName: 'Employee ID', required: true }),
    with_archived: Property.Checkbox({ displayName: 'Include Archived', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return homebaseRequest(context.auth, `/locations/${encodeSegment(props.location_uuid)}/employees/${encodeSegment(props.employee_id)}`, compact({
      with_archived: props.with_archived === true ? 'true' : undefined,
    }))
  },
})

const listShiftsAction = createAction({
  name: 'list_shifts',
  displayName: 'List Shifts',
  description: 'List scheduled shifts for one location over an explicit date range.',
  requireAuth: true,
  props: {
    location_uuid: Property.ShortText({ displayName: 'Location UUID', required: true }),
    ...dateRangeProps,
    ...paginationProps,
    open: Property.Checkbox({ displayName: 'Open Shifts Only', required: false, defaultValue: false }),
    with_note: Property.Checkbox({ displayName: 'Include Notes', required: false, defaultValue: false }),
    date_filter: Property.StaticDropdown({
      displayName: 'Date Filter',
      required: false,
      options: {
        options: [
          { label: 'Start Date', value: 'start_date' },
          { label: 'End Date', value: 'end_date' },
        ],
      },
    }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return homebaseRequest(context.auth, `/locations/${encodeSegment(props.location_uuid)}/shifts`, compact({
      page: props.page,
      per_page: boundedNumber(props.per_page, 100, 100),
      start_date: props.start_date,
      end_date: props.end_date,
      open: props.open === true ? 'true' : undefined,
      with_note: props.with_note === true ? 'true' : undefined,
      date_filter: props.date_filter,
    }))
  },
})

const getShiftAction = createAction({
  name: 'get_shift',
  displayName: 'Get Shift',
  description: 'Get one Homebase shift by ID.',
  requireAuth: true,
  props: {
    location_uuid: Property.ShortText({ displayName: 'Location UUID', required: true }),
    shift_id: Property.ShortText({ displayName: 'Shift ID', required: true }),
    with_note: Property.Checkbox({ displayName: 'Include Notes', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return homebaseRequest(context.auth, `/locations/${encodeSegment(props.location_uuid)}/shifts/${encodeSegment(props.shift_id)}`, compact({
      with_note: props.with_note === true ? 'true' : undefined,
    }))
  },
})

const listTimecardsAction = createAction({
  name: 'list_timecards',
  displayName: 'List Timecards',
  description: 'List Homebase timecards for one location over an explicit date range.',
  requireAuth: true,
  props: {
    location_uuid: Property.ShortText({ displayName: 'Location UUID', required: true }),
    ...dateRangeProps,
    ...paginationProps,
    date_filter: Property.StaticDropdown({
      displayName: 'Date Filter',
      required: false,
      options: {
        options: [
          { label: 'Start Date', value: 'start_date' },
          { label: 'End Date', value: 'end_date' },
        ],
      },
    }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return homebaseRequest(context.auth, `/locations/${encodeSegment(props.location_uuid)}/timecards`, compact({
      page: props.page,
      per_page: boundedNumber(props.per_page, 100, 100),
      start_date: props.start_date,
      end_date: props.end_date,
      date_filter: props.date_filter,
    }))
  },
})

const getTimecardAction = createAction({
  name: 'get_timecard',
  displayName: 'Get Timecard',
  description: 'Get one Homebase timecard by ID.',
  requireAuth: true,
  props: {
    location_uuid: Property.ShortText({ displayName: 'Location UUID', required: true }),
    timecard_id: Property.ShortText({ displayName: 'Timecard ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return homebaseRequest(context.auth, `/locations/${encodeSegment(props.location_uuid)}/timecards/${encodeSegment(props.timecard_id)}`)
  },
})

const listDeletedShiftIdsAction = createAction({
  name: 'list_deleted_shift_ids',
  displayName: 'List Deleted Shift IDs',
  description: 'List deleted Homebase shift IDs for one location over an explicit date range.',
  requireAuth: true,
  props: {
    location_uuid: Property.ShortText({ displayName: 'Location UUID', required: true }),
    ...dateRangeProps,
    ...paginationProps,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return homebaseRequest(context.auth, `/locations/${encodeSegment(props.location_uuid)}/shifts/deleted`, compact({
      page: props.page,
      per_page: boundedNumber(props.per_page, 100, 100),
      start_date: props.start_date,
      end_date: props.end_date,
    }))
  },
})

const listDeletedTimecardIdsAction = createAction({
  name: 'list_deleted_timecard_ids',
  displayName: 'List Deleted Timecard IDs',
  description: 'List deleted Homebase timecard IDs for one location over an explicit date range.',
  requireAuth: true,
  props: {
    location_uuid: Property.ShortText({ displayName: 'Location UUID', required: true }),
    ...dateRangeProps,
    ...paginationProps,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return homebaseRequest(context.auth, `/locations/${encodeSegment(props.location_uuid)}/timecards/deleted`, compact({
      page: props.page,
      per_page: boundedNumber(props.per_page, 100, 100),
      start_date: props.start_date,
      end_date: props.end_date,
    }))
  },
})

const getLaborAction = createAction({
  name: 'get_labor',
  displayName: 'Get Labor Summary',
  description: 'Get aggregate Homebase labor for one location over an explicit date range.',
  requireAuth: true,
  props: {
    location_uuid: Property.ShortText({ displayName: 'Location UUID', required: true }),
    ...dateRangeProps,
    group_by: Property.StaticDropdown({
      displayName: 'Group By',
      required: false,
      options: {
        options: [
          { label: 'Hour', value: 'hour' },
          { label: 'Day', value: 'day' },
        ],
      },
    }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return homebaseRequest(context.auth, `/locations/${encodeSegment(props.location_uuid)}/labor`, compact({
      start_date: props.start_date,
      end_date: props.end_date,
      group_by: props.group_by,
    }))
  },
})

const getLaborByEmployeeAction = createAction({
  name: 'get_labor_by_employee',
  displayName: 'Get Labor By Employee',
  description: 'Get aggregate Homebase labor grouped by employee for one location and date range.',
  requireAuth: true,
  props: {
    location_uuid: Property.ShortText({ displayName: 'Location UUID', required: true }),
    ...dateRangeProps,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return homebaseRequest(context.auth, `/locations/${encodeSegment(props.location_uuid)}/labor/by_employee`, compact({
      start_date: props.start_date,
      end_date: props.end_date,
    }))
  },
})

const getTimeclockStatusAction = createAction({
  name: 'get_timeclock_status',
  displayName: 'Get Timeclock Status',
  description: 'Get the current Homebase timeclock status for one job ID.',
  requireAuth: true,
  props: {
    job_id: Property.ShortText({ displayName: 'Job ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return homebaseRequest(context.auth, '/timeclock/status', { job_id: props.job_id })
  },
})

export const homebase = createPiece({
  displayName: 'Homebase',
  description: 'Employee scheduling, time tracking, labor, and hourly workforce records from Homebase',
  logoUrl: 'https://weavz.io/integrations/homebase.svg',
  authors: [],
  categories: [PieceCategory.HUMAN_RESOURCES],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Homebase API key from Homebase API Settings.',
    required: true,
  }),
  actions: [
    listLocationsAction,
    getLocationAction,
    getCompanyAction,
    listEmployeesAction,
    getEmployeeAction,
    listShiftsAction,
    getShiftAction,
    listTimecardsAction,
    getTimecardAction,
    listDeletedShiftIdsAction,
    listDeletedTimecardIdsAction,
    getLaborAction,
    getLaborByEmployeeAction,
    getTimeclockStatusAction,
  ],
  triggers: [],
})
