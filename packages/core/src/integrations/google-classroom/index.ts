import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://classroom.googleapis.com/v1'

async function gcRequest(accessToken: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    ...(body && { body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Google Classroom API error (${response.status}): ${error}`)
  }
  return response.json()
}

const listCoursesAction = createAction({
  name: 'list_courses',
  displayName: 'List Courses',
  description: 'List all courses the authenticated user has access to',
  requireAuth: true,
  props: {
    courseStates: Property.StaticDropdown({
      displayName: 'Course State',
      description: 'Filter by course state',
      required: false,
      options: {
        options: [
          { label: 'Active', value: 'ACTIVE' },
          { label: 'Archived', value: 'ARCHIVED' },
          { label: 'Provisioned', value: 'PROVISIONED' },
          { label: 'Declined', value: 'DECLINED' },
        ],
      },
    }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 20 }),
    pageToken: Property.ShortText({ displayName: 'Page Token', required: false }),
  },
  async run(context) {
    const { courseStates, pageSize, pageToken } = context.propsValue as unknown as {
      courseStates?: string; pageSize?: number; pageToken?: string
    }
    const token = (context.auth as unknown as { access_token: string }).access_token
    const params = new URLSearchParams()
    if (courseStates) params.set('courseStates', courseStates)
    params.set('pageSize', String(pageSize ?? 20))
    if (pageToken) params.set('pageToken', pageToken)
    return gcRequest(token, `/courses?${params}`)
  },
})

const getCourseAction = createAction({
  name: 'get_course',
  displayName: 'Get Course',
  description: 'Get details of a specific course by ID',
  requireAuth: true,
  props: {
    courseId: Property.ShortText({ displayName: 'Course ID', required: true }),
  },
  async run(context) {
    const { courseId } = context.propsValue as unknown as { courseId: string }
    const token = (context.auth as unknown as { access_token: string }).access_token
    return gcRequest(token, `/courses/${courseId}`)
  },
})

const listStudentsAction = createAction({
  name: 'list_students',
  displayName: 'List Students',
  description: 'List all students enrolled in a course',
  requireAuth: true,
  props: {
    courseId: Property.ShortText({ displayName: 'Course ID', required: true }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 20 }),
    pageToken: Property.ShortText({ displayName: 'Page Token', required: false }),
  },
  async run(context) {
    const { courseId, pageSize, pageToken } = context.propsValue as unknown as {
      courseId: string; pageSize?: number; pageToken?: string
    }
    const token = (context.auth as unknown as { access_token: string }).access_token
    const params = new URLSearchParams()
    params.set('pageSize', String(pageSize ?? 20))
    if (pageToken) params.set('pageToken', pageToken)
    return gcRequest(token, `/courses/${courseId}/students?${params}`)
  },
})

const createCourseworkAction = createAction({
  name: 'create_coursework',
  displayName: 'Create Coursework',
  description: 'Create a new coursework item (assignment, question, etc.) in a course',
  requireAuth: true,
  props: {
    courseId: Property.ShortText({ displayName: 'Course ID', required: true }),
    title: Property.ShortText({ displayName: 'Title', required: true }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    workType: Property.StaticDropdown({
      displayName: 'Work Type',
      required: true,
      defaultValue: 'ASSIGNMENT',
      options: {
        options: [
          { label: 'Assignment', value: 'ASSIGNMENT' },
          { label: 'Short Answer Question', value: 'SHORT_ANSWER_QUESTION' },
          { label: 'Multiple Choice Question', value: 'MULTIPLE_CHOICE_QUESTION' },
        ],
      },
    }),
    maxPoints: Property.Number({ displayName: 'Max Points', required: false, defaultValue: 100 }),
    state: Property.StaticDropdown({
      displayName: 'State',
      required: false,
      defaultValue: 'PUBLISHED',
      options: {
        options: [
          { label: 'Published', value: 'PUBLISHED' },
          { label: 'Draft', value: 'DRAFT' },
        ],
      },
    }),
  },
  async run(context) {
    const { courseId, title, description, workType, maxPoints, state } = context.propsValue as unknown as {
      courseId: string; title: string; description?: string; workType: string; maxPoints?: number; state?: string
    }
    const token = (context.auth as unknown as { access_token: string }).access_token
    return gcRequest(token, `/courses/${courseId}/courseWork`, 'POST', {
      title,
      ...(description && { description }),
      workType,
      maxPoints: maxPoints ?? 100,
      state: state ?? 'PUBLISHED',
    })
  },
})

const listSubmissionsAction = createAction({
  name: 'list_submissions',
  displayName: 'List Submissions',
  description: 'List student submissions for a coursework item',
  requireAuth: true,
  props: {
    courseId: Property.ShortText({ displayName: 'Course ID', required: true }),
    courseWorkId: Property.ShortText({ displayName: 'Coursework ID', required: true }),
    states: Property.StaticDropdown({
      displayName: 'Submission State',
      description: 'Filter by submission state',
      required: false,
      options: {
        options: [
          { label: 'New', value: 'NEW' },
          { label: 'Created', value: 'CREATED' },
          { label: 'Turned In', value: 'TURNED_IN' },
          { label: 'Returned', value: 'RETURNED' },
          { label: 'Reclaimed by Student', value: 'RECLAIMED_BY_STUDENT' },
        ],
      },
    }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 20 }),
  },
  async run(context) {
    const { courseId, courseWorkId, states, pageSize } = context.propsValue as unknown as {
      courseId: string; courseWorkId: string; states?: string; pageSize?: number
    }
    const token = (context.auth as unknown as { access_token: string }).access_token
    const params = new URLSearchParams()
    if (states) params.set('states', states)
    params.set('pageSize', String(pageSize ?? 20))
    return gcRequest(token, `/courses/${courseId}/courseWork/${courseWorkId}/studentSubmissions?${params}`)
  },
})

const newSubmissionTrigger = createTrigger({
  name: 'new_submission',
  displayName: 'New Submission',
  description: 'Triggers when a new student submission is turned in',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    courseId: Property.ShortText({ displayName: 'Course ID', required: true }),
    courseWorkId: Property.ShortText({
      displayName: 'Coursework ID',
      description: 'Specific coursework ID, or use "-" for all coursework',
      required: true,
      defaultValue: '-',
    }),
  },
  sampleData: {
    courseId: '123456',
    courseWorkId: '789',
    id: 'sub_001',
    userId: 'user_123',
    state: 'TURNED_IN',
    updateTime: '2025-01-15T10:30:00Z',
  },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('lastPoll')
  },
  async run(context) {
    const { courseId, courseWorkId } = context.propsValue as unknown as { courseId: string; courseWorkId: string }
    const token = (context.auth as unknown as { access_token: string }).access_token
    const lastPoll = await context.store.get<string>('lastPoll') ?? new Date(0).toISOString()

    const submissions: Record<string, unknown>[] = []
    let pageToken: string | undefined

    do {
      const params = new URLSearchParams()
      params.set('states', 'TURNED_IN')
      params.set('pageSize', '50')
      if (pageToken) params.set('pageToken', pageToken)

      const result = await gcRequest(
        token,
        `/courses/${courseId}/courseWork/${courseWorkId}/studentSubmissions?${params}`,
      ) as { studentSubmissions?: Record<string, unknown>[]; nextPageToken?: string }

      const items = result.studentSubmissions ?? []
      for (const item of items) {
        if (typeof item.updateTime === 'string' && item.updateTime > lastPoll) {
          submissions.push(item)
        }
      }
      pageToken = result.nextPageToken
    } while (pageToken)

    await context.store.put('lastPoll', new Date().toISOString())
    return submissions
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Google Classroom API',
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
    path: Property.ShortText({ displayName: 'Path', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    const token = (context.auth as unknown as { access_token: string }).access_token
    return gcRequest(token, path, method, body ?? undefined)
  },
})

export const googleClassroom = createPiece({
  displayName: 'Google Classroom',
  description: 'Learning management system for schools to create, distribute, and grade assignments',
  logoUrl: 'https://weavz.io/integrations/google-classroom.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.OAuth2({
    displayName: 'Authentication',
    description: 'Connect your Google Classroom account',
    required: true,
    authUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: 'https://oauth2.googleapis.com/token',
    scope: [
      'https://www.googleapis.com/auth/classroom.courses.readonly',
      'https://www.googleapis.com/auth/classroom.rosters.readonly',
      'https://www.googleapis.com/auth/classroom.coursework.students',
    ],
    prompt: 'consent',
    extra: { access_type: 'offline' },
  }),
  actions: [listCoursesAction, getCourseAction, listStudentsAction, createCourseworkAction, listSubmissionsAction, customApiCallAction],
  triggers: [newSubmissionTrigger],
})
