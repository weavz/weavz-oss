import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type JsonObject = Record<string, unknown>

type LearnUponAuth = {
  subdomain: string
  username: string
  password: string
}

function learnUponAuth(authInput: unknown): LearnUponAuth {
  const auth = customAuthProps<LearnUponAuth>(authInput, 'LearnUpon authentication')
  const subdomain = auth.subdomain?.trim().toLowerCase()
  if (!subdomain) throw new Error('LearnUpon subdomain is required.')
  if (!/^[a-z0-9][a-z0-9-]*$/.test(subdomain)) throw new Error('LearnUpon subdomain may contain only lowercase letters, numbers, and hyphens.')
  if (!auth.username?.trim() || !auth.password?.trim()) throw new Error('LearnUpon API username and password are required.')
  return { subdomain, username: auth.username.trim(), password: auth.password.trim() }
}

function appendQuery(url: URL, query: JsonObject = {}): void {
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value))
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

async function learnUponRequest(authInput: unknown, path: string, options: { method?: string; query?: JsonObject; body?: unknown } = {}) {
  const auth = learnUponAuth(authInput)
  const url = new URL(`/api/v1/${path.replace(/^\/+/, '')}`, `https://${auth.subdomain}.learnupon.com`)
  appendQuery(url, options.query)
  const method = options.method ?? 'GET'
  const response = await fetch(url.toString(), {
    method,
    headers: {
      Accept: 'application/json',
      Authorization: `Basic ${btoa(`${auth.username}:${auth.password}`)}`,
      ...(method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(options.body !== undefined && method !== 'GET' ? { body: JSON.stringify(options.body) } : {}),
  })
  const data = await readResponse(response)
  if (!response.ok) throw new Error(`LearnUpon API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

function requireDeleteConfirmation(value: unknown, objectName: string): void {
  if (value !== 'DELETE') throw new Error(`Type DELETE to delete this ${objectName}.`)
}

const pageProp = {
  page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
}

const searchUsersAction = createAction({
  name: 'search_users',
  displayName: 'Search Users',
  description: 'Search LearnUpon users by email, username, ID, group, or portal filters.',
  requireAuth: true,
  props: {
    email: Property.ShortText({ displayName: 'Email', required: false }),
    username: Property.ShortText({ displayName: 'Username', required: false }),
    userId: Property.Number({ displayName: 'User ID', required: false }),
    groupId: Property.Number({ displayName: 'Group ID', required: false }),
    ...pageProp,
  },
  async run(context) {
    const props = context.propsValue as { email?: string; username?: string; userId?: number; groupId?: number; page?: number }
    return learnUponRequest(context.auth, '/users', {
      query: { email: props.email, username: props.username, user_id: props.userId, group_id: props.groupId, page: props.page },
    })
  },
})

const createUserAction = createAction({
  name: 'create_user',
  displayName: 'Create User',
  description: 'Create a LearnUpon user.',
  requireAuth: true,
  props: {
    user: Property.Json({ displayName: 'User', description: 'LearnUpon user object.', required: true }),
  },
  async run(context) {
    const { user } = context.propsValue as { user: JsonObject }
    return learnUponRequest(context.auth, '/users', { method: 'POST', body: { user } })
  },
})

const updateUserAction = createAction({
  name: 'update_user',
  displayName: 'Update User',
  description: 'Update a LearnUpon user by numeric user ID.',
  requireAuth: true,
  props: {
    userId: Property.Number({ displayName: 'User ID', required: true }),
    user: Property.Json({ displayName: 'User Updates', required: true }),
  },
  async run(context) {
    const { userId, user } = context.propsValue as { userId: number; user: JsonObject }
    return learnUponRequest(context.auth, `/users/${userId}`, { method: 'PUT', body: { user } })
  },
})

const deleteUserAction = createAction({
  name: 'delete_user',
  displayName: 'Delete User',
  description: 'Delete a LearnUpon user by numeric user ID.',
  requireAuth: true,
  props: {
    userId: Property.Number({ displayName: 'User ID', required: true }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: 'Type DELETE to delete the user.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { userId: number; confirmation: string }
    requireDeleteConfirmation(props.confirmation, 'LearnUpon user')
    return learnUponRequest(context.auth, `/users/${props.userId}`, { method: 'DELETE' })
  },
})

const searchCoursesAction = createAction({
  name: 'search_courses',
  displayName: 'Search Courses',
  description: 'Search LearnUpon courses.',
  requireAuth: true,
  props: {
    courseId: Property.Number({ displayName: 'Course ID', required: false }),
    title: Property.ShortText({ displayName: 'Title', required: false }),
    ...pageProp,
  },
  async run(context) {
    const props = context.propsValue as { courseId?: number; title?: string; page?: number }
    return learnUponRequest(context.auth, '/courses', { query: { course_id: props.courseId, title: props.title, page: props.page } })
  },
})

const enrollUserAction = createAction({
  name: 'enroll_user',
  displayName: 'Enroll User',
  description: 'Enroll a LearnUpon user on a course.',
  requireAuth: true,
  props: {
    enrollment: Property.Json({ displayName: 'Enrollment', description: 'LearnUpon enrollment object with user and course identifiers.', required: true }),
  },
  async run(context) {
    const { enrollment } = context.propsValue as { enrollment: JsonObject }
    return learnUponRequest(context.auth, '/enrollments', { method: 'POST', body: { enrollment } })
  },
})

const searchEnrollmentsAction = createAction({
  name: 'search_enrollments',
  displayName: 'Search Enrollments',
  description: 'Search LearnUpon enrollments by user, course, status, or page.',
  requireAuth: true,
  props: {
    enrollmentId: Property.Number({ displayName: 'Enrollment ID', required: false }),
    userId: Property.Number({ displayName: 'User ID', required: false }),
    courseId: Property.Number({ displayName: 'Course ID', required: false }),
    status: Property.ShortText({ displayName: 'Status', required: false }),
    ...pageProp,
  },
  async run(context) {
    const props = context.propsValue as { enrollmentId?: number; userId?: number; courseId?: number; status?: string; page?: number }
    return learnUponRequest(context.auth, '/enrollments', {
      query: { enrollment_id: props.enrollmentId, user_id: props.userId, course_id: props.courseId, status: props.status, page: props.page },
    })
  },
})

const updateEnrollmentAction = createAction({
  name: 'update_enrollment',
  displayName: 'Update Enrollment',
  description: 'Update a LearnUpon enrollment.',
  requireAuth: true,
  props: {
    enrollmentId: Property.Number({ displayName: 'Enrollment ID', required: true }),
    enrollment: Property.Json({ displayName: 'Enrollment Updates', required: true }),
  },
  async run(context) {
    const { enrollmentId, enrollment } = context.propsValue as { enrollmentId: number; enrollment: JsonObject }
    return learnUponRequest(context.auth, `/enrollments/${enrollmentId}`, { method: 'PUT', body: { enrollment } })
  },
})

const deleteEnrollmentAction = createAction({
  name: 'delete_enrollment',
  displayName: 'Delete Enrollment',
  description: 'Delete or unenroll a LearnUpon enrollment by ID.',
  requireAuth: true,
  props: {
    enrollmentId: Property.Number({ displayName: 'Enrollment ID', required: true }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: 'Type DELETE to delete the enrollment.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { enrollmentId: number; confirmation: string }
    requireDeleteConfirmation(props.confirmation, 'LearnUpon enrollment')
    return learnUponRequest(context.auth, `/enrollments/${props.enrollmentId}`, { method: 'DELETE' })
  },
})

const markEnrollmentCompleteAction = createAction({
  name: 'mark_enrollment_complete',
  displayName: 'Mark Enrollment Complete',
  description: 'Mark a LearnUpon enrollment complete.',
  requireAuth: true,
  props: {
    markComplete: Property.Json({ displayName: 'Mark Complete', description: 'LearnUpon MarkComplete object.', required: true }),
  },
  async run(context) {
    const { markComplete } = context.propsValue as { markComplete: JsonObject }
    return learnUponRequest(context.auth, '/mark_completes', { method: 'POST', body: { mark_complete: markComplete } })
  },
})

const searchGroupsAction = createAction({
  name: 'search_groups',
  displayName: 'Search Groups',
  description: 'Search LearnUpon groups.',
  requireAuth: true,
  props: {
    groupId: Property.Number({ displayName: 'Group ID', required: false }),
    name: Property.ShortText({ displayName: 'Name', required: false }),
    ...pageProp,
  },
  async run(context) {
    const props = context.propsValue as { groupId?: number; name?: string; page?: number }
    return learnUponRequest(context.auth, '/groups', { query: { group_id: props.groupId, name: props.name, page: props.page } })
  },
})

const createGroupAction = createAction({
  name: 'create_group',
  displayName: 'Create Group',
  description: 'Create a LearnUpon group.',
  requireAuth: true,
  props: { group: Property.Json({ displayName: 'Group', required: true }) },
  async run(context) {
    const { group } = context.propsValue as { group: JsonObject }
    return learnUponRequest(context.auth, '/groups', { method: 'POST', body: { group } })
  },
})

export const learnupon = createPiece({
  displayName: 'LearnUpon',
  description: 'LearnUpon LMS operations for users, courses, enrollments, completion, and groups.',
  logoUrl: 'https://weavz.io/integrations/learnupon.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.CustomAuth({
    displayName: 'LearnUpon API Keys',
    required: true,
    props: {
      subdomain: Property.ShortText({ displayName: 'Subdomain', description: 'Portal subdomain from https://subdomain.learnupon.com.', required: true }),
      username: PieceAuth.SecretText({ displayName: 'API Username', required: true }),
      password: PieceAuth.SecretText({ displayName: 'API Password', required: true }),
    },
  }),
  actions: [
    searchUsersAction,
    createUserAction,
    updateUserAction,
    deleteUserAction,
    searchCoursesAction,
    enrollUserAction,
    searchEnrollmentsAction,
    updateEnrollmentAction,
    deleteEnrollmentAction,
    markEnrollmentCompleteAction,
    searchGroupsAction,
    createGroupAction,
  ],
  triggers: [],
})
