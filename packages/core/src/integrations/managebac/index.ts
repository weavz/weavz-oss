import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type JsonObject = Record<string, unknown>

type ManageBacAuth = {
  authToken: string
  region?: 'ca' | 'cn' | 'us' | 'us_alt' | 'test' | 'devel'
}

const REGION_BASE_URLS: Record<NonNullable<ManageBacAuth['region']>, string> = {
  ca: 'https://api.managebac.com',
  cn: 'https://api.managebac.cn',
  us: 'https://api.us.managebac.com',
  us_alt: 'https://api.managebac.us',
  test: 'https://api.managebactest.com',
  devel: 'https://api.devel.managebac.com',
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function authFromConnection(authInput: unknown): { authToken: string; baseUrl: string } {
  const auth = customAuthProps<ManageBacAuth>(authInput, 'ManageBac authentication')
  if (!auth.authToken?.trim()) throw new Error('ManageBac auth token is required.')
  return {
    authToken: auth.authToken.trim(),
    baseUrl: REGION_BASE_URLS[auth.region ?? 'ca'],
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

async function readResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return { success: true }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

async function manageBacRequest(authInput: unknown, path: string, options: { method?: string; query?: JsonObject; body?: unknown } = {}) {
  const auth = authFromConnection(authInput)
  const url = new URL(path, auth.baseUrl)
  appendQuery(url, options.query)
  const method = options.method ?? 'GET'
  const response = await fetch(url.toString(), {
    method,
    headers: {
      Accept: 'application/json',
      auth_token: auth.authToken,
      ...(method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(options.body !== undefined && method !== 'GET' ? { body: JSON.stringify(options.body) } : {}),
  })
  const data = await readResponse(response)
  if (!response.ok) throw new Error(`ManageBac API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

function itemsFromResponse(value: unknown, key: string): JsonObject[] {
  if (Array.isArray(value)) return value.filter((item): item is JsonObject => !!item && typeof item === 'object' && !Array.isArray(item))
  if (!value || typeof value !== 'object' || Array.isArray(value)) return []
  const nested = (value as JsonObject)[key]
  return Array.isArray(nested) ? nested.filter((item): item is JsonObject => !!item && typeof item === 'object' && !Array.isArray(item)) : []
}

function marker(item: JsonObject): string {
  return `${String(item.id ?? JSON.stringify(item))}:${String(item.updated_at ?? item.modified_at ?? item.created_at ?? '')}`
}

async function changedItems(context: { store: { get(key: string): Promise<unknown>; put(key: string, value: unknown): Promise<unknown> } }, key: string, items: JsonObject[]) {
  const previousValue = await context.store.get(key)
  const previous = previousValue && typeof previousValue === 'object' && !Array.isArray(previousValue) ? previousValue as JsonObject : {}
  const next: JsonObject = {}
  const changes: JsonObject[] = []
  for (const item of items) {
    const itemMarker = marker(item)
    next[itemMarker] = true
    if (!previous[itemMarker]) changes.push(item)
  }
  await context.store.put(key, next)
  return changes
}

const pagingProps = {
  page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
  perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 100 }),
}

const listStudentsAction = createAction({
  name: 'list_students',
  displayName: 'List Students',
  description: 'List ManageBac students with explicit filters and pagination.',
  requireAuth: true,
  props: {
    status: Property.StaticDropdown({
      displayName: 'Status',
      required: false,
      options: { options: [
        { label: 'Enrolled', value: 'enrolled' },
        { label: 'Withdrawn', value: 'withdrawn' },
        { label: 'Graduated', value: 'graduated' },
      ] },
    }),
    q: Property.ShortText({ displayName: 'Search', description: 'Search names, email, student ID, or identifier.', required: false }),
    modifiedSince: Property.ShortText({ displayName: 'Modified Since', description: 'Timestamp filter.', required: false }),
    deletedSince: Property.ShortText({ displayName: 'Deleted Since', description: 'Timestamp filter.', required: false }),
    yearGroupIds: Property.ShortText({ displayName: 'Year Group IDs', description: 'Comma-delimited year group IDs.', required: false }),
    ...pagingProps,
  },
  async run(context) {
    const props = context.propsValue as { status?: string; q?: string; modifiedSince?: string; deletedSince?: string; yearGroupIds?: string; page?: number; perPage?: number }
    return manageBacRequest(context.auth, '/v2p2/students', {
      query: {
        status: props.status,
        q: props.q,
        modified_since: props.modifiedSince,
        deleted_since: props.deletedSince,
        year_group_ids: props.yearGroupIds,
        page: props.page,
        per_page: props.perPage,
      },
    })
  },
})

const getStudentAction = createAction({
  name: 'get_student',
  displayName: 'Get Student',
  description: 'Get one ManageBac student by ID. This may include parent IDs and profile fields.',
  requireAuth: true,
  props: { studentId: Property.Number({ displayName: 'Student ID', required: true }) },
  async run(context) {
    const { studentId } = context.propsValue as { studentId: number }
    return manageBacRequest(context.auth, `/v2p2/students/${studentId}`)
  },
})

const createStudentAction = createAction({
  name: 'create_student',
  displayName: 'Create Student',
  description: 'Create a ManageBac student. Requires a token with admin role permissions.',
  requireAuth: true,
  props: {
    student: Property.Json({ displayName: 'Student', description: 'ManageBac student object.', required: true }),
  },
  async run(context) {
    const { student } = context.propsValue as { student: JsonObject }
    return manageBacRequest(context.auth, '/v2p2/students', { method: 'POST', body: { student } })
  },
})

const updateStudentAction = createAction({
  name: 'update_student',
  displayName: 'Update Student',
  description: 'Patch a ManageBac student by ID. Omitted fields are ignored.',
  requireAuth: true,
  props: {
    studentId: Property.Number({ displayName: 'Student ID', required: true }),
    student: Property.Json({ displayName: 'Student Updates', required: true }),
  },
  async run(context) {
    const { studentId, student } = context.propsValue as { studentId: number; student: JsonObject }
    return manageBacRequest(context.auth, `/v2p2/students/${studentId}`, { method: 'PATCH', body: { student } })
  },
})

const archiveStudentAction = createAction({
  name: 'archive_student',
  displayName: 'Archive Student',
  description: 'Archive a student with a withdrawn or graduation date.',
  requireAuth: true,
  props: {
    studentId: Property.Number({ displayName: 'Student ID', required: true }),
    withdrawnOn: Property.ShortText({ displayName: 'Withdrawn On', description: 'Date for withdrawn students.', required: false }),
    graduatedOn: Property.ShortText({ displayName: 'Graduated On', description: 'Date for graduated students.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { studentId: number; withdrawnOn?: string; graduatedOn?: string }
    return manageBacRequest(context.auth, `/v2p2/students/${props.studentId}/archive`, {
      method: 'PUT',
      body: { withdrawn_on: props.withdrawnOn, graduated_on: props.graduatedOn },
    })
  },
})

const unarchiveStudentAction = createAction({
  name: 'unarchive_student',
  displayName: 'Unarchive Student',
  description: 'Restore an archived ManageBac student.',
  requireAuth: true,
  props: { studentId: Property.Number({ displayName: 'Student ID', required: true }) },
  async run(context) {
    const { studentId } = context.propsValue as { studentId: number }
    return manageBacRequest(context.auth, `/v2p2/students/${studentId}/unarchive`, { method: 'PUT' })
  },
})

const listClassesAction = createAction({
  name: 'list_classes',
  displayName: 'List Classes',
  description: 'List ManageBac classes with academic and modified-date filters.',
  requireAuth: true,
  props: {
    academicYearId: Property.Number({ displayName: 'Academic Year ID', required: false }),
    yearGroupIds: Property.ShortText({ displayName: 'Year Group IDs', description: 'Comma-delimited IDs.', required: false }),
    teacherIds: Property.ShortText({ displayName: 'Teacher IDs', description: 'Comma-delimited IDs.', required: false }),
    modifiedSince: Property.ShortText({ displayName: 'Modified Since', required: false }),
    ...pagingProps,
  },
  async run(context) {
    const props = context.propsValue as { academicYearId?: number; yearGroupIds?: string; teacherIds?: string; modifiedSince?: string; page?: number; perPage?: number }
    return manageBacRequest(context.auth, '/v2p2/classes', {
      query: {
        academic_year_id: props.academicYearId,
        year_group_ids: props.yearGroupIds,
        teacher_ids: props.teacherIds,
        modified_since: props.modifiedSince,
        page: props.page,
        per_page: props.perPage,
      },
    })
  },
})

const getClassAttendanceByDateAction = createAction({
  name: 'get_class_attendance_by_date',
  displayName: 'Get Class Attendance By Date',
  description: 'Get ManageBac class attendance for one class and date, with optional student filtering.',
  requireAuth: true,
  props: {
    classId: Property.Number({ displayName: 'Class ID', required: true }),
    date: Property.ShortText({ displayName: 'Date', description: 'YYYY-MM-DD.', required: true }),
    studentIds: Property.ShortText({ displayName: 'Student IDs', description: 'Comma-delimited student IDs.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { classId: number; date: string; studentIds?: string }
    return manageBacRequest(context.auth, `/v2p2/classes/${props.classId}/attendance/date/${encodeURIComponent(props.date)}`, {
      query: { student_ids: props.studentIds },
    })
  },
})

const getClassAttendanceByTermAction = createAction({
  name: 'get_class_attendance_by_term',
  displayName: 'Get Class Attendance By Term',
  description: 'Get ManageBac class attendance summary for one class and academic term.',
  requireAuth: true,
  props: {
    classId: Property.Number({ displayName: 'Class ID', required: true }),
    termId: Property.Number({ displayName: 'Term ID', required: true }),
    archivedStudents: Property.Checkbox({ displayName: 'Archived Students', required: false }),
    studentIds: Property.ShortText({ displayName: 'Student IDs', description: 'Comma-delimited student IDs.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { classId: number; termId: number; archivedStudents?: boolean; studentIds?: string }
    return manageBacRequest(context.auth, `/v2p2/classes/${props.classId}/attendance/term/${props.termId}`, {
      query: { archived_students: props.archivedStudents, student_ids: props.studentIds },
    })
  },
})

const setClassAttendanceAction = createAction({
  name: 'set_class_attendance',
  displayName: 'Set Class Attendance',
  description: 'Create or update ManageBac class attendance records using the documented attendances array.',
  requireAuth: true,
  props: {
    classId: Property.Number({ displayName: 'Class ID', required: true }),
    attendances: Property.Json({ displayName: 'Attendances', description: 'Array of ManageBac attendance objects.', required: true }),
  },
  async run(context) {
    const { classId, attendances } = context.propsValue as { classId: number; attendances: unknown }
    return manageBacRequest(context.auth, `/v2p2/classes/${classId}/attendance`, { method: 'PUT', body: { attendances } })
  },
})

const listBehaviorNotesAction = createAction({
  name: 'list_behavior_notes',
  displayName: 'List Behavior Notes',
  description: 'List behavior notes with explicit student/date filters.',
  requireAuth: true,
  props: {
    studentId: Property.Number({ displayName: 'Student ID', required: false }),
    modifiedSince: Property.ShortText({ displayName: 'Modified Since', required: false }),
    ...pagingProps,
  },
  async run(context) {
    const props = context.propsValue as { studentId?: number; modifiedSince?: string; page?: number; perPage?: number }
    return manageBacRequest(context.auth, '/v2p2/behavior-notes', {
      query: { student_id: props.studentId, modified_since: props.modifiedSince, page: props.page, per_page: props.perPage },
    })
  },
})

const studentUpdatedTrigger = createTrigger({
  name: 'student_updated',
  displayName: 'Student Updated',
  description: 'Polling trigger for newly changed ManageBac students.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    status: Property.ShortText({ displayName: 'Status', required: false, defaultValue: 'enrolled' }),
  },
  sampleData: {},
  async onEnable(context) {
    const props = context.propsValue as { status?: string }
    const result = await manageBacRequest(context.auth, '/v2p2/students', { query: { status: props.status, page: 1, per_page: 100 } })
    const students = itemsFromResponse(result, 'students')
    const state: JsonObject = {}
    for (const student of students) state[marker(student)] = true
    await context.store.put('student_updated_seen', state)
  },
  async onDisable(context) {
    await context.store.delete('student_updated_seen')
  },
  async run(context) {
    const props = context.propsValue as { status?: string }
    const result = await manageBacRequest(context.auth, '/v2p2/students', { query: { status: props.status, page: 1, per_page: 100 } })
    return changedItems(context, 'student_updated_seen', itemsFromResponse(result, 'students'))
  },
})

export const managebac = createPiece({
  displayName: 'ManageBac',
  description: 'ManageBac school operations, students, classes, attendance, and behavior notes.',
  logoUrl: 'https://weavz.io/integrations/managebac.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.CustomAuth({
    displayName: 'ManageBac API Token',
    required: true,
    props: {
      authToken: PieceAuth.SecretText({ displayName: 'Auth Token', description: 'ManageBac V2 API authentication token.', required: true }),
      region: Property.StaticDropdown({
        displayName: 'API Region',
        required: false,
        defaultValue: 'ca',
        options: { options: [
          { label: 'Canada / Global', value: 'ca' },
          { label: 'China', value: 'cn' },
          { label: 'United States', value: 'us' },
          { label: 'United States Alternate', value: 'us_alt' },
          { label: 'Test', value: 'test' },
          { label: 'Development', value: 'devel' },
        ] },
      }),
    },
  }),
  actions: [
    listStudentsAction,
    getStudentAction,
    createStudentAction,
    updateStudentAction,
    archiveStudentAction,
    unarchiveStudentAction,
    listClassesAction,
    getClassAttendanceByDateAction,
    getClassAttendanceByTermAction,
    setClassAttendanceAction,
    listBehaviorNotesAction,
  ],
  triggers: [studentUpdatedTrigger],
})
