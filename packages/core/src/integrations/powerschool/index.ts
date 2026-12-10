import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type PowerSchoolAuth = { baseUrl: string; clientId: string; clientSecret: string }

let cachedToken: { token: string; expiresAt: number } | null = null

async function getAccessToken(auth: PowerSchoolAuth): Promise<string> {
  if (cachedToken && Date.now() < cachedToken.expiresAt) {
    return cachedToken.token
  }

  const baseUrl = auth.baseUrl.replace(/\/+$/, '')
  const credentials = btoa(`${auth.clientId}:${auth.clientSecret}`)

  const response = await fetch(`${baseUrl}/oauth/access_token`, {
    method: 'POST',
    headers: {
      'Authorization': `Basic ${credentials}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: 'grant_type=client_credentials',
  })

  if (!response.ok) {
    const error = await response.text()
    throw new Error(`PowerSchool OAuth error (${response.status}): ${error}`)
  }

  const data = await response.json() as { access_token: string; expires_in?: number }
  cachedToken = {
    token: data.access_token,
    expiresAt: Date.now() + ((data.expires_in ?? 3600) - 60) * 1000,
  }
  return data.access_token
}

async function psRequest(auth: PowerSchoolAuth, path: string, method = 'GET', body?: Record<string, unknown>) {
  const baseUrl = auth.baseUrl.replace(/\/+$/, '')
  const token = await getAccessToken(auth)

  const response = await fetch(`${baseUrl}/ws/v1${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
      'Accept': 'application/json',
    },
    ...(body && { body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`PowerSchool API error (${response.status}): ${error}`)
  }
  return response.json()
}

const listStudentsAction = createAction({
  name: 'list_students',
  displayName: 'List Students',
  description: 'List all students in the district or a specific school',
  requireAuth: true,
  props: {
    schoolId: Property.ShortText({ displayName: 'School ID', description: 'Filter by school ID (leave empty for all district students)', required: false }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 100 }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    expansions: Property.StaticMultiSelectDropdown({
      displayName: 'Include Extra Data',
      description: 'Select additional data to include',
      required: false,
      options: {
        options: [
          { label: 'Demographics', value: 'demographics' },
          { label: 'Addresses', value: 'addresses' },
          { label: 'Phones', value: 'phones' },
          { label: 'School Enrollment', value: 'school_enrollment' },
          { label: 'Contact', value: 'contact' },
          { label: 'Contact Info', value: 'contact_info' },
        ],
      },
    }),
  },
  async run(context) {
    const { schoolId, pageSize, page, expansions } = context.propsValue as unknown as {
      schoolId?: string; pageSize?: number; page?: number; expansions?: string[]
    }
    const auth = context.auth as unknown as PowerSchoolAuth
    const basePath = schoolId ? `/school/${schoolId}/student` : '/district/student'
    const params = new URLSearchParams()
    params.set('pagesize', String(pageSize ?? 100))
    params.set('page', String(page ?? 1))
    if (expansions && expansions.length > 0) {
      params.set('expansions', expansions.join(','))
    }
    return psRequest(auth, `${basePath}?${params}`)
  },
})

const getStudentAction = createAction({
  name: 'get_student',
  displayName: 'Get Student',
  description: 'Get details of a specific student by ID',
  requireAuth: true,
  props: {
    studentId: Property.ShortText({ displayName: 'Student ID', required: true }),
    expansions: Property.StaticMultiSelectDropdown({
      displayName: 'Include Extra Data',
      description: 'Select additional data to include',
      required: false,
      options: {
        options: [
          { label: 'Demographics', value: 'demographics' },
          { label: 'Addresses', value: 'addresses' },
          { label: 'Phones', value: 'phones' },
          { label: 'School Enrollment', value: 'school_enrollment' },
          { label: 'Contact', value: 'contact' },
          { label: 'Contact Info', value: 'contact_info' },
          { label: 'Ethnicity/Race', value: 'ethnicity_race' },
        ],
      },
    }),
  },
  async run(context) {
    const { studentId, expansions } = context.propsValue as unknown as { studentId: string; expansions?: string[] }
    const auth = context.auth as unknown as PowerSchoolAuth
    const params = new URLSearchParams()
    if (expansions && expansions.length > 0) {
      params.set('expansions', expansions.join(','))
    }
    const query = params.toString() ? `?${params}` : ''
    return psRequest(auth, `/district/student/${studentId}${query}`)
  },
})

const listCoursesAction = createAction({
  name: 'list_courses',
  displayName: 'List Courses',
  description: 'List all courses in the district or a specific school',
  requireAuth: true,
  props: {
    schoolId: Property.ShortText({ displayName: 'School ID', description: 'Filter by school ID (leave empty for all district courses)', required: false }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 100 }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
  },
  async run(context) {
    const { schoolId, pageSize, page } = context.propsValue as unknown as { schoolId?: string; pageSize?: number; page?: number }
    const auth = context.auth as unknown as PowerSchoolAuth
    const basePath = schoolId ? `/school/${schoolId}/course` : '/district/course'
    const params = new URLSearchParams()
    params.set('pagesize', String(pageSize ?? 100))
    params.set('page', String(page ?? 1))
    return psRequest(auth, `${basePath}?${params}`)
  },
})

const getAttendanceAction = createAction({
  name: 'get_attendance',
  displayName: 'Get Attendance',
  description: 'Get attendance records for a specific student',
  requireAuth: true,
  props: {
    studentId: Property.ShortText({ displayName: 'Student ID', required: true }),
    startDate: Property.ShortText({ displayName: 'Start Date', description: 'Start date (YYYY-MM-DD)', required: false }),
    endDate: Property.ShortText({ displayName: 'End Date', description: 'End date (YYYY-MM-DD)', required: false }),
  },
  async run(context) {
    const { studentId, startDate, endDate } = context.propsValue as unknown as {
      studentId: string; startDate?: string; endDate?: string
    }
    const auth = context.auth as unknown as PowerSchoolAuth
    const params = new URLSearchParams()
    if (startDate) params.set('start_date', startDate)
    if (endDate) params.set('end_date', endDate)
    const query = params.toString() ? `?${params}` : ''
    return psRequest(auth, `/district/student/${studentId}/attendance${query}`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the PowerSchool API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      options: {
        options: [
          { label: 'GET', value: 'GET' },
          { label: 'POST', value: 'POST' },
          { label: 'PUT', value: 'PUT' },
          { label: 'PATCH', value: 'PATCH' },
          { label: 'DELETE', value: 'DELETE' },
        ],
      },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'API path relative to /ws/v1 (e.g., /district/student)', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    const auth = context.auth as unknown as PowerSchoolAuth
    return psRequest(auth, path, method, body ?? undefined)
  },
})

export const powerschool = createPiece({
  displayName: 'PowerSchool',
  description: 'Student information system (SIS) for K-12 schools and districts',
  logoUrl: 'https://weavz.io/integrations/powerschool.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'Your PowerSchool plugin API credentials',
    required: true,
    props: {
      baseUrl: Property.ShortText({
        displayName: 'PowerSchool URL',
        description: 'Your school\'s PowerSchool URL (e.g., https://myschool.powerschool.com)',
        required: true,
      }),
      clientId: Property.ShortText({
        displayName: 'Client ID',
        description: 'OAuth2 Client ID from your PowerSchool plugin',
        required: true,
      }),
      clientSecret: PieceAuth.SecretText({
        displayName: 'Client Secret',
        description: 'OAuth2 Client Secret from your PowerSchool plugin',
        required: true,
      }),
    },
  }),
  actions: [listStudentsAction, getStudentAction, listCoursesAction, getAttendanceAction, customApiCallAction],
  triggers: [],
})
