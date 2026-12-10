import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { oauthAccessToken } from '../auth-helpers'

type JsonObject = Record<string, unknown>

type ProcareOAuthProps = {
  apiBaseUrl?: string
}

function isRecord(value: unknown): value is JsonObject {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function normalizeBaseUrl(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error('Procare API Base URL is required.')
  }
  try {
    const url = new URL(value.trim().replace(/\/+$/, ''))
    if (url.protocol !== 'https:') throw new Error('Procare API Base URL must start with https://.')
    if (url.username || url.password || url.search || url.hash) {
      throw new Error('Procare API Base URL must not include credentials, query parameters, or fragments.')
    }
    if (!url.pathname.replace(/\/+$/, '').endsWith('/api/v1')) {
      throw new Error('Procare API Base URL must include the /api/v1 path.')
    }
    return url.toString().replace(/\/+$/, '')
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('Procare API Base URL')) throw error
    throw new Error('Procare API Base URL must be a valid tenant URL, for example https://example.procareconnect.com/api/v1.')
  }
}

function procareAuth(authInput: unknown): { accessToken: string; apiBaseUrl: string } {
  const props = isRecord(authInput) && isRecord(authInput.props)
    ? authInput.props as ProcareOAuthProps
    : {}
  return {
    accessToken: oauthAccessToken(authInput, 'Procare OAuth access token'),
    apiBaseUrl: normalizeBaseUrl(props.apiBaseUrl),
  }
}

function appendQuery(url: URL, query: JsonObject = {}): void {
  for (const [key, value] of Object.entries(query)) {
    if (!hasValue(value)) continue
    if (Array.isArray(value)) {
      for (const item of value) {
        if (hasValue(item)) url.searchParams.append(key, String(item))
      }
      continue
    }
    url.searchParams.set(key, String(value))
  }
}

async function parseResponse(response: Response) {
  const text = await response.text()
  if (!text) return { success: true }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

async function procareRequest(authInput: unknown, path: string, query?: JsonObject) {
  const auth = procareAuth(authInput)
  const url = new URL(`${auth.apiBaseUrl}${path}`)
  appendQuery(url, query)
  const response = await fetch(url.toString(), {
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${auth.accessToken}`,
    },
  })
  const data = await parseResponse(response)
  if (!response.ok) throw new Error(`Procare API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

function itemsFromResponse(value: unknown): JsonObject[] {
  if (Array.isArray(value)) return value.filter(isRecord)
  if (!isRecord(value)) return []
  for (const key of ['items', 'data', 'results', 'students', 'attendance', 'staff', 'transactions', 'leads', 'rooms', 'schools']) {
    const nested = value[key]
    if (Array.isArray(nested)) return nested.filter(isRecord)
  }
  for (const nested of Object.values(value)) {
    if (Array.isArray(nested)) return nested.filter(isRecord)
  }
  return []
}

function itemMarker(item: JsonObject): string {
  const id = item.id ?? item.uuid ?? item.student_id ?? item.staff_id ?? item.attendance_id ?? item.lead_id
  const updated = item.updated_at ?? item.updatedAt ?? item.updated_after ?? item.date ?? item.created_at ?? item.createdAt
  return `${String(id ?? JSON.stringify(item))}:${String(updated ?? '')}`
}

async function baselineDedupeState(context: { store: { put(key: string, value: unknown): Promise<unknown> } }, key: string, items: JsonObject[]) {
  const state: JsonObject = {}
  for (const item of items) state[itemMarker(item)] = true
  await context.store.put(key, state)
}

async function changedItems(context: { store: { get(key: string): Promise<unknown>; put(key: string, value: unknown): Promise<unknown> } }, key: string, items: JsonObject[]) {
  const stored = await context.store.get(key)
  const previous = isRecord(stored) ? stored : {}
  const next: JsonObject = {}
  const changes: JsonObject[] = []
  for (const item of items) {
    const marker = itemMarker(item)
    next[marker] = true
    if (!previous[marker]) changes.push(item)
  }
  await context.store.put(key, next)
  return changes
}

function today(): string {
  return new Date().toISOString().slice(0, 10)
}

const pageProp = {
  page: Property.Number({ displayName: 'Page', description: 'Result page number.', required: false, defaultValue: 1 }),
}

const listSchoolsAction = createAction({
  name: 'list_schools',
  displayName: 'List Schools',
  description: 'List Procare schools available to this enterprise account.',
  requireAuth: true,
  props: pageProp,
  async run(context) {
    const { page } = context.propsValue as { page?: number }
    return procareRequest(context.auth, '/schools', { page })
  },
})

const listRoomsAction = createAction({
  name: 'list_rooms',
  displayName: 'List Rooms',
  description: 'List active or inactive rooms for a school.',
  requireAuth: true,
  props: {
    schoolId: Property.ShortText({ displayName: 'School ID', required: true }),
    status: Property.StaticDropdown({
      displayName: 'Status',
      required: false,
      options: { options: [{ label: 'Active', value: 'active' }, { label: 'Inactive', value: 'inactive' }] },
    }),
    updatedAfter: Property.ShortText({ displayName: 'Updated After', description: 'UTC timestamp, for example 2026-06-21T00:00:00Z.', required: false }),
    ...pageProp,
  },
  async run(context) {
    const props = context.propsValue as { schoolId: string; status?: string; updatedAfter?: string; page?: number }
    return procareRequest(context.auth, '/rooms', {
      school_id: props.schoolId,
      'filters[room][status]': props.status,
      'filters[room][updated_after]': props.updatedAfter,
      page: props.page,
    })
  },
})

const listStudentsAction = createAction({
  name: 'list_students',
  displayName: 'List Students',
  description: 'List students with operational fields only. Use Get Student for full profile details.',
  requireAuth: true,
  props: {
    schoolId: Property.ShortText({ displayName: 'School ID', required: true }),
    roomId: Property.ShortText({ displayName: 'Room ID', required: false }),
    registrationStatus: Property.StaticDropdown({
      displayName: 'Registration Status',
      required: false,
      defaultValue: 'active',
      options: { options: [
        { label: 'Active', value: 'active' },
        { label: 'Hold', value: 'hold' },
        { label: 'Graduate', value: 'graduate' },
        { label: 'Inactive', value: 'inactive' },
      ] },
    }),
    updatedAfter: Property.ShortText({ displayName: 'Updated After', description: 'UTC timestamp, for example 2026-06-21T00:00:00Z.', required: false }),
    ...pageProp,
  },
  async run(context) {
    const props = context.propsValue as { schoolId: string; roomId?: string; registrationStatus?: string; updatedAfter?: string; page?: number }
    return procareRequest(context.auth, '/students', {
      school_id: props.schoolId,
      'filters[student][room_id]': props.roomId,
      'filters[student][registration_status]': props.registrationStatus ?? 'active',
      'filters[student][updated_after]': props.updatedAfter,
      page: props.page,
    })
  },
})

const getStudentAction = createAction({
  name: 'get_student',
  displayName: 'Get Student',
  description: 'Get one student profile by ID. This detail action may include sensitive guardian, health, or pickup fields from Procare.',
  requireAuth: true,
  props: {
    schoolId: Property.ShortText({ displayName: 'School ID', required: true }),
    studentId: Property.ShortText({ displayName: 'Student ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { schoolId: string; studentId: string }
    return procareRequest(context.auth, `/students/${encodeURIComponent(props.studentId)}`, { school_id: props.schoolId })
  },
})

const listStudentAttendanceAction = createAction({
  name: 'list_student_attendance',
  displayName: 'List Student Attendance',
  description: 'List student attendance records for a school and date range.',
  requireAuth: true,
  props: {
    schoolId: Property.ShortText({ displayName: 'School ID', required: true }),
    dateFrom: Property.ShortText({ displayName: 'Date From', description: 'YYYY-MM-DD.', required: true }),
    dateTo: Property.ShortText({ displayName: 'Date To', description: 'YYYY-MM-DD.', required: true }),
    roomId: Property.ShortText({ displayName: 'Room ID', required: false }),
    ...pageProp,
  },
  async run(context) {
    const props = context.propsValue as { schoolId: string; dateFrom: string; dateTo: string; roomId?: string; page?: number }
    return procareRequest(context.auth, '/students/attendance', {
      school_id: props.schoolId,
      'filters[attendance][date_from]': props.dateFrom,
      'filters[attendance][date_to]': props.dateTo,
      'filters[student][room_id]': props.roomId,
      page: props.page,
    })
  },
})

const listStaffAction = createAction({
  name: 'list_staff',
  displayName: 'List Staff',
  description: 'List staff members for a school.',
  requireAuth: true,
  props: {
    schoolId: Property.ShortText({ displayName: 'School ID', required: true }),
    status: Property.StaticDropdown({
      displayName: 'Status',
      required: false,
      defaultValue: 'active',
      options: { options: [{ label: 'Active', value: 'active' }, { label: 'Inactive', value: 'inactive' }] },
    }),
    updatedAfter: Property.ShortText({ displayName: 'Updated After', description: 'UTC timestamp.', required: false }),
    ...pageProp,
  },
  async run(context) {
    const props = context.propsValue as { schoolId: string; status?: string; updatedAfter?: string; page?: number }
    return procareRequest(context.auth, '/staff', {
      school_id: props.schoolId,
      'filters[staff_member][status]': props.status ?? 'active',
      'filters[staff_member][updated_after]': props.updatedAfter,
      page: props.page,
    })
  },
})

const listStaffTimecardsAction = createAction({
  name: 'list_staff_timecards',
  displayName: 'List Staff Timecards',
  description: 'List staff timecard records for a school and date range.',
  requireAuth: true,
  props: {
    schoolId: Property.ShortText({ displayName: 'School ID', required: true }),
    dateFrom: Property.ShortText({ displayName: 'Date From', description: 'YYYY-MM-DD.', required: true }),
    dateTo: Property.ShortText({ displayName: 'Date To', description: 'YYYY-MM-DD.', required: true }),
    ...pageProp,
  },
  async run(context) {
    const props = context.propsValue as { schoolId: string; dateFrom: string; dateTo: string; page?: number }
    return procareRequest(context.auth, '/staff/timecard', {
      school_id: props.schoolId,
      'filters[timecard][date_from]': props.dateFrom,
      'filters[timecard][date_to]': props.dateTo,
      page: props.page,
    })
  },
})

const listBillingTransactionsAction = createAction({
  name: 'list_billing_transactions',
  displayName: 'List Billing Transactions',
  description: 'List high-level billing transactions for reconciliation. Card data is not requested or returned by this action.',
  requireAuth: true,
  props: {
    schoolId: Property.ShortText({ displayName: 'School ID', required: true }),
    kind: Property.ShortText({ displayName: 'Transaction Kind', description: 'For example parent_invoice.', required: false }),
    dateFrom: Property.ShortText({ displayName: 'Date From', description: 'YYYY-MM-DD.', required: false }),
    dateTo: Property.ShortText({ displayName: 'Date To', description: 'YYYY-MM-DD.', required: false }),
    ...pageProp,
  },
  async run(context) {
    const props = context.propsValue as { schoolId: string; kind?: string; dateFrom?: string; dateTo?: string; page?: number }
    return procareRequest(context.auth, '/billing/transactions', {
      school_id: props.schoolId,
      'filters[transaction][kind]': props.kind,
      'filters[transaction][date_from]': props.dateFrom,
      'filters[transaction][date_to]': props.dateTo,
      page: props.page,
    })
  },
})

const listLeadsAction = createAction({
  name: 'list_enrollment_leads',
  displayName: 'List Enrollment Leads',
  description: 'List enrollment leads for a school with date and status filters.',
  requireAuth: true,
  props: {
    schoolId: Property.ShortText({ displayName: 'School ID', required: true }),
    dateFrom: Property.ShortText({ displayName: 'Date From', description: 'YYYY-MM-DD.', required: false }),
    dateTo: Property.ShortText({ displayName: 'Date To', description: 'YYYY-MM-DD.', required: false }),
    state: Property.ShortText({ displayName: 'Lead State', required: false }),
    archived: Property.Checkbox({ displayName: 'Archived', required: false }),
    ...pageProp,
  },
  async run(context) {
    const props = context.propsValue as { schoolId: string; dateFrom?: string; dateTo?: string; state?: string; archived?: boolean; page?: number }
    return procareRequest(context.auth, '/lead_crm', {
      school_id: props.schoolId,
      'filters[lead][date_from]': props.dateFrom,
      'filters[lead][date_to]': props.dateTo,
      'filters[lead][state]': props.state,
      'filters[lead][archived]': hasValue(props.archived) ? String(props.archived) : undefined,
      page: props.page,
    })
  },
})

const studentUpdatedTrigger = createTrigger({
  name: 'student_updated',
  displayName: 'Student Updated',
  description: 'Triggers when Procare students are created or updated after the previous poll.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    schoolId: Property.ShortText({ displayName: 'School ID', required: true }),
    roomId: Property.ShortText({ displayName: 'Room ID', required: false }),
    registrationStatus: Property.ShortText({ displayName: 'Registration Status', required: false, defaultValue: 'active' }),
  },
  sampleData: {},
  async onEnable(context) {
    await context.store.put('studentUpdated:lastPoll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('studentUpdated:lastPoll')
  },
  async run(context) {
    const lastPoll = String(await context.store.get('studentUpdated:lastPoll') ?? new Date().toISOString())
    const props = context.propsValue as { schoolId: string; roomId?: string; registrationStatus?: string }
    const result = await procareRequest(context.auth, '/students', {
      school_id: props.schoolId,
      'filters[student][room_id]': props.roomId,
      'filters[student][registration_status]': props.registrationStatus ?? 'active',
      'filters[student][updated_after]': lastPoll,
    })
    await context.store.put('studentUpdated:lastPoll', new Date().toISOString())
    return itemsFromResponse(result)
  },
})

const attendanceChangedTrigger = createTrigger({
  name: 'attendance_changed',
  displayName: 'Attendance Changed',
  description: 'Triggers when attendance records in a Procare date window are new or changed since the previous poll.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    schoolId: Property.ShortText({ displayName: 'School ID', required: true }),
    dateFrom: Property.ShortText({ displayName: 'Date From', description: 'YYYY-MM-DD. Defaults to today when omitted.', required: false }),
    dateTo: Property.ShortText({ displayName: 'Date To', description: 'YYYY-MM-DD. Defaults to today when omitted.', required: false }),
    roomId: Property.ShortText({ displayName: 'Room ID', required: false }),
  },
  sampleData: { id: 'attendance-id', student_id: 'student-id', date: '2026-06-21', status: 'signed_in' },
  async onEnable(context) {
    const props = context.propsValue as { schoolId: string; dateFrom?: string; dateTo?: string; roomId?: string }
    const day = today()
    const result = await procareRequest(context.auth, '/students/attendance', {
      school_id: props.schoolId,
      'filters[attendance][date_from]': props.dateFrom || day,
      'filters[attendance][date_to]': props.dateTo || day,
      'filters[student][room_id]': props.roomId,
    })
    await baselineDedupeState(context, 'attendanceChanged:seen', itemsFromResponse(result))
  },
  async onDisable(context) {
    await context.store.delete('attendanceChanged:seen')
  },
  async run(context) {
    const props = context.propsValue as { schoolId: string; dateFrom?: string; dateTo?: string; roomId?: string }
    const day = today()
    const result = await procareRequest(context.auth, '/students/attendance', {
      school_id: props.schoolId,
      'filters[attendance][date_from]': props.dateFrom || day,
      'filters[attendance][date_to]': props.dateTo || day,
      'filters[student][room_id]': props.roomId,
    })
    return changedItems(context, 'attendanceChanged:seen', itemsFromResponse(result))
  },
})

const enrollmentLeadCreatedTrigger = createTrigger({
  name: 'enrollment_lead_created',
  displayName: 'Enrollment Lead Created',
  description: 'Triggers when a new Procare enrollment lead appears in the selected date window.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    schoolId: Property.ShortText({ displayName: 'School ID', required: true }),
    dateFrom: Property.ShortText({ displayName: 'Date From', description: 'YYYY-MM-DD. Defaults to today when omitted.', required: false }),
    dateTo: Property.ShortText({ displayName: 'Date To', description: 'YYYY-MM-DD. Defaults to today when omitted.', required: false }),
    state: Property.ShortText({ displayName: 'Lead State', required: false }),
  },
  sampleData: { id: 'lead-id', state: 'new', created_at: '2026-06-21T12:00:00Z' },
  async onEnable(context) {
    const props = context.propsValue as { schoolId: string; dateFrom?: string; dateTo?: string; state?: string }
    const day = today()
    const result = await procareRequest(context.auth, '/lead_crm', {
      school_id: props.schoolId,
      'filters[lead][date_from]': props.dateFrom || day,
      'filters[lead][date_to]': props.dateTo || day,
      'filters[lead][state]': props.state,
      'filters[lead][archived]': 'false',
    })
    await baselineDedupeState(context, 'enrollmentLeadCreated:seen', itemsFromResponse(result))
  },
  async onDisable(context) {
    await context.store.delete('enrollmentLeadCreated:seen')
  },
  async run(context) {
    const props = context.propsValue as { schoolId: string; dateFrom?: string; dateTo?: string; state?: string }
    const day = today()
    const result = await procareRequest(context.auth, '/lead_crm', {
      school_id: props.schoolId,
      'filters[lead][date_from]': props.dateFrom || day,
      'filters[lead][date_to]': props.dateTo || day,
      'filters[lead][state]': props.state,
      'filters[lead][archived]': 'false',
    })
    return changedItems(context, 'enrollmentLeadCreated:seen', itemsFromResponse(result))
  },
})

const procareOnlineAuth = PieceAuth.OAuth2({
  displayName: 'Procare Online OAuth2',
  description: 'Use a Procare client-credentials OAuth app. Set API Base URL to your tenant URL ending in /api/v1.',
  required: true,
  props: {
    apiBaseUrl: Property.ShortText({
      displayName: 'API Base URL',
      description: 'Tenant API base URL, for example https://example.procareconnect.com/api/v1. Do not include a trailing slash.',
      required: true,
    }),
  },
  authUrl: '{apiBaseUrl}/authorize',
  tokenUrl: '{apiBaseUrl}/authorize',
  scope: [],
})
;(procareOnlineAuth as unknown as { grantType: string; authorizationMethod: string }).grantType = 'client_credentials'
;(procareOnlineAuth as unknown as { grantType: string; authorizationMethod: string }).authorizationMethod = 'BODY'

export const procareOnline = createPiece({
  displayName: 'Procare Online',
  description: 'Childcare center operations for schools, rooms, students, attendance, staff, billing, and enrollment leads.',
  logoUrl: 'https://weavz.io/integrations/procare-online.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY, PieceCategory.COMMERCE],
  auth: procareOnlineAuth,
  actions: [
    listSchoolsAction,
    listRoomsAction,
    listStudentsAction,
    getStudentAction,
    listStudentAttendanceAction,
    listStaffAction,
    listStaffTimecardsAction,
    listBillingTransactionsAction,
    listLeadsAction,
  ],
  triggers: [studentUpdatedTrigger, attendanceChangedTrigger, enrollmentLeadCreatedTrigger],
})
