import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { oauthAccessToken } from '../auth-helpers'

type JsonObject = Record<string, unknown>

type BlackboardAuth = {
  props?: {
    baseUrl?: string
  }
}

function authConfig(auth: unknown) {
  const props = (auth as BlackboardAuth)?.props ?? {}
  const baseUrl = String(props.baseUrl ?? '').replace(/\/+$/, '')
  if (!baseUrl) throw new Error('Blackboard Learn base URL is required.')
  return {
    baseUrl,
    accessToken: oauthAccessToken(auth, 'Blackboard Learn OAuth access token'),
  }
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function clean(values: JsonObject): JsonObject {
  const output: JsonObject = {}
  for (const [key, value] of Object.entries(values)) {
    if (hasValue(value)) output[key] = value
  }
  return output
}

function jsonObject(value: unknown, label: string): JsonObject {
  if (!hasValue(value)) return {}
  if (typeof value === 'string') {
    const parsed = JSON.parse(value) as unknown
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as JsonObject
  }
  if (typeof value === 'object' && !Array.isArray(value)) return value as JsonObject
  throw new Error(`${label} must be a JSON object.`)
}

function appendQuery(path: string, query: JsonObject = {}): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (hasValue(value)) params.set(key, String(value))
  }
  const qs = params.toString()
  return qs ? `${path}?${qs}` : path
}

async function blackboardRequest(auth: unknown, path: string, method = 'GET', body?: unknown, query?: JsonObject) {
  const connection = authConfig(auth)
  const response = await fetch(`${connection.baseUrl}/learn/api/public${appendQuery(path, query)}`, {
    method,
    headers: {
      Authorization: `Bearer ${connection.accessToken}`,
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    ...(body !== undefined && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : { success: response.ok }
  if (!response.ok) throw new Error(`Blackboard Learn API error (${response.status}): ${text || response.statusText}`)
  return data
}

const listCoursesAction = createAction({
  name: 'list_courses',
  displayName: 'List Courses',
  description: 'List Blackboard Learn courses.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
    courseId: Property.ShortText({ displayName: 'Course ID Filter', required: false }),
    name: Property.ShortText({ displayName: 'Name Filter', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { limit?: number; offset?: number; courseId?: string; name?: string }
    return blackboardRequest(context.auth, '/v3/courses', 'GET', undefined, clean(props as JsonObject))
  },
})

const getCourseAction = createAction({
  name: 'get_course',
  displayName: 'Get Course',
  description: 'Get a Blackboard Learn course by ID, UUID, externalId, or courseId.',
  requireAuth: true,
  props: {
    courseId: Property.ShortText({ displayName: 'Course Identifier', required: true }),
  },
  async run(context) {
    const { courseId } = context.propsValue as { courseId: string }
    return blackboardRequest(context.auth, `/v3/courses/${encodeURIComponent(courseId)}`)
  },
})

const createCourseAction = createAction({
  name: 'create_course',
  displayName: 'Create Course',
  description: 'Create a Blackboard Learn course.',
  requireAuth: true,
  props: {
    courseId: Property.ShortText({ displayName: 'Course ID', required: true }),
    name: Property.ShortText({ displayName: 'Name', required: true }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    fields: Property.Json({ displayName: 'Additional Course Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { courseId: string; name: string; description?: string; fields?: unknown }
    return blackboardRequest(context.auth, '/v3/courses', 'POST', {
      ...clean({ courseId: props.courseId, name: props.name, description: props.description }),
      ...jsonObject(props.fields, 'Additional Course Fields'),
    })
  },
})

const updateCourseAction = createAction({
  name: 'update_course',
  displayName: 'Update Course',
  description: 'Patch a Blackboard Learn course.',
  requireAuth: true,
  props: {
    courseId: Property.ShortText({ displayName: 'Course Identifier', required: true }),
    fields: Property.Json({ displayName: 'Course Fields', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { courseId: string; fields: unknown }
    return blackboardRequest(context.auth, `/v3/courses/${encodeURIComponent(props.courseId)}`, 'PATCH', jsonObject(props.fields, 'Course Fields'))
  },
})

const deleteCourseAction = createAction({
  name: 'delete_course',
  displayName: 'Delete Course',
  description: 'Delete a Blackboard Learn course.',
  requireAuth: true,
  props: {
    courseId: Property.ShortText({ displayName: 'Course Identifier', required: true }),
  },
  async run(context) {
    const { courseId } = context.propsValue as { courseId: string }
    return blackboardRequest(context.auth, `/v3/courses/${encodeURIComponent(courseId)}`, 'DELETE')
  },
})

const listUsersAction = createAction({
  name: 'list_users',
  displayName: 'List Users',
  description: 'List Blackboard Learn users.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
    userName: Property.ShortText({ displayName: 'Username Filter', required: false }),
    email: Property.ShortText({ displayName: 'Email Filter', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { limit?: number; offset?: number; userName?: string; email?: string }
    return blackboardRequest(context.auth, '/v1/users', 'GET', undefined, clean(props as JsonObject))
  },
})

const getUserAction = createAction({
  name: 'get_user',
  displayName: 'Get User',
  description: 'Get a Blackboard Learn user.',
  requireAuth: true,
  props: {
    userId: Property.ShortText({ displayName: 'User Identifier', required: true }),
  },
  async run(context) {
    const { userId } = context.propsValue as { userId: string }
    return blackboardRequest(context.auth, `/v1/users/${encodeURIComponent(userId)}`)
  },
})

const createUserAction = createAction({
  name: 'create_user',
  displayName: 'Create User',
  description: 'Create a Blackboard Learn user.',
  requireAuth: true,
  props: {
    userName: Property.ShortText({ displayName: 'Username', required: true }),
    given: Property.ShortText({ displayName: 'Given Name', required: true }),
    family: Property.ShortText({ displayName: 'Family Name', required: true }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
    fields: Property.Json({ displayName: 'Additional User Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { userName: string; given: string; family: string; email?: string; fields?: unknown }
    return blackboardRequest(context.auth, '/v1/users', 'POST', {
      ...clean({ userName: props.userName, contact: clean({ email: props.email }) }),
      name: { given: props.given, family: props.family },
      ...jsonObject(props.fields, 'Additional User Fields'),
    })
  },
})

const updateUserAction = createAction({
  name: 'update_user',
  displayName: 'Update User',
  description: 'Patch a Blackboard Learn user.',
  requireAuth: true,
  props: {
    userId: Property.ShortText({ displayName: 'User Identifier', required: true }),
    fields: Property.Json({ displayName: 'User Fields', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { userId: string; fields: unknown }
    return blackboardRequest(context.auth, `/v1/users/${encodeURIComponent(props.userId)}`, 'PATCH', jsonObject(props.fields, 'User Fields'))
  },
})

const enrollUserAction = createAction({
  name: 'enroll_user',
  displayName: 'Enroll User',
  description: 'Create or update a user course membership.',
  requireAuth: true,
  props: {
    courseId: Property.ShortText({ displayName: 'Course Identifier', required: true }),
    userId: Property.ShortText({ displayName: 'User Identifier', required: true }),
    courseRoleId: Property.ShortText({ displayName: 'Course Role ID', description: 'For example Student, Instructor, TeachingAssistant.', required: true }),
    availability: Property.StaticDropdown({
      displayName: 'Availability',
      required: false,
      options: { options: [{ label: 'Yes', value: 'Yes' }, { label: 'No', value: 'No' }] },
    }),
  },
  async run(context) {
    const props = context.propsValue as { courseId: string; userId: string; courseRoleId: string; availability?: string }
    return blackboardRequest(context.auth, `/v1/courses/${encodeURIComponent(props.courseId)}/users/${encodeURIComponent(props.userId)}`, 'PUT', {
      courseRoleId: props.courseRoleId,
      ...(props.availability ? { availability: { available: props.availability } } : {}),
    })
  },
})

const unenrollUserAction = createAction({
  name: 'unenroll_user',
  displayName: 'Unenroll User',
  description: 'Remove a user from a Blackboard Learn course.',
  requireAuth: true,
  props: {
    courseId: Property.ShortText({ displayName: 'Course Identifier', required: true }),
    userId: Property.ShortText({ displayName: 'User Identifier', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { courseId: string; userId: string }
    return blackboardRequest(context.auth, `/v1/courses/${encodeURIComponent(props.courseId)}/users/${encodeURIComponent(props.userId)}`, 'DELETE')
  },
})

const listGradeColumnsAction = createAction({
  name: 'list_grade_columns',
  displayName: 'List Grade Columns',
  description: 'List gradebook columns for a Blackboard Learn course.',
  requireAuth: true,
  props: {
    courseId: Property.ShortText({ displayName: 'Course Identifier', required: true }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const props = context.propsValue as { courseId: string; limit?: number; offset?: number }
    return blackboardRequest(context.auth, `/v2/courses/${encodeURIComponent(props.courseId)}/gradebook/columns`, 'GET', undefined, clean({ limit: props.limit, offset: props.offset }))
  },
})

const updateGradeAction = createAction({
  name: 'update_grade',
  displayName: 'Update Grade',
  description: 'Update a user grade for a Blackboard Learn gradebook column.',
  requireAuth: true,
  props: {
    courseId: Property.ShortText({ displayName: 'Course Identifier', required: true }),
    columnId: Property.ShortText({ displayName: 'Grade Column ID', required: true }),
    userId: Property.ShortText({ displayName: 'User Identifier', required: true }),
    fields: Property.Json({ displayName: 'Grade Fields', description: 'Grade payload accepted by Learn for the column/user grade.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { courseId: string; columnId: string; userId: string; fields: unknown }
    return blackboardRequest(
      context.auth,
      `/v2/courses/${encodeURIComponent(props.courseId)}/gradebook/columns/${encodeURIComponent(props.columnId)}/users/${encodeURIComponent(props.userId)}`,
      'PATCH',
      jsonObject(props.fields, 'Grade Fields'),
    )
  },
})

const listContentAction = createAction({
  name: 'list_content',
  displayName: 'List Content',
  description: 'List content items in a Blackboard Learn course.',
  requireAuth: true,
  props: {
    courseId: Property.ShortText({ displayName: 'Course Identifier', required: true }),
    parentId: Property.ShortText({ displayName: 'Parent Content ID', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const props = context.propsValue as { courseId: string; parentId?: string; limit?: number; offset?: number }
    const path = props.parentId
      ? `/v1/courses/${encodeURIComponent(props.courseId)}/contents/${encodeURIComponent(props.parentId)}/children`
      : `/v1/courses/${encodeURIComponent(props.courseId)}/contents`
    return blackboardRequest(context.auth, path, 'GET', undefined, clean({ limit: props.limit, offset: props.offset }))
  },
})

const createContentAction = createAction({
  name: 'create_content',
  displayName: 'Create Content',
  description: 'Create a Blackboard Learn course content item.',
  requireAuth: true,
  props: {
    courseId: Property.ShortText({ displayName: 'Course Identifier', required: true }),
    parentId: Property.ShortText({ displayName: 'Parent Content ID', required: false }),
    title: Property.ShortText({ displayName: 'Title', required: true }),
    body: Property.LongText({ displayName: 'Body', required: false }),
    fields: Property.Json({ displayName: 'Additional Content Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { courseId: string; parentId?: string; title: string; body?: string; fields?: unknown }
    const path = props.parentId
      ? `/v1/courses/${encodeURIComponent(props.courseId)}/contents/${encodeURIComponent(props.parentId)}/children`
      : `/v1/courses/${encodeURIComponent(props.courseId)}/contents`
    return blackboardRequest(context.auth, path, 'POST', {
      ...clean({ title: props.title, body: props.body }),
      ...jsonObject(props.fields, 'Additional Content Fields'),
    })
  },
})

const updateContentAction = createAction({
  name: 'update_content',
  displayName: 'Update Content',
  description: 'Patch a Blackboard Learn course content item.',
  requireAuth: true,
  props: {
    courseId: Property.ShortText({ displayName: 'Course Identifier', required: true }),
    contentId: Property.ShortText({ displayName: 'Content ID', required: true }),
    fields: Property.Json({ displayName: 'Content Fields', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { courseId: string; contentId: string; fields: unknown }
    return blackboardRequest(context.auth, `/v1/courses/${encodeURIComponent(props.courseId)}/contents/${encodeURIComponent(props.contentId)}`, 'PATCH', jsonObject(props.fields, 'Content Fields'))
  },
})

const deleteContentAction = createAction({
  name: 'delete_content',
  displayName: 'Delete Content',
  description: 'Delete a Blackboard Learn course content item.',
  requireAuth: true,
  props: {
    courseId: Property.ShortText({ displayName: 'Course Identifier', required: true }),
    contentId: Property.ShortText({ displayName: 'Content ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { courseId: string; contentId: string }
    return blackboardRequest(context.auth, `/v1/courses/${encodeURIComponent(props.courseId)}/contents/${encodeURIComponent(props.contentId)}`, 'DELETE')
  },
})

const blackboardAuth = PieceAuth.OAuth2({
  displayName: 'Blackboard Learn OAuth2',
  description: 'Use a Blackboard Learn REST application registered on the target Learn site. The token request uses client credentials from the Weavz OAuth app.',
  required: true,
  props: {
    baseUrl: Property.ShortText({ displayName: 'Learn Base URL', description: 'For example https://learn.example.edu', required: true }),
  },
  authUrl: '{baseUrl}/learn/api/public/v1/oauth2/token',
  tokenUrl: '{baseUrl}/learn/api/public/v1/oauth2/token',
  scope: [],
})
;(blackboardAuth as unknown as { grantType: string; authorizationMethod: string }).grantType = 'client_credentials'
;(blackboardAuth as unknown as { grantType: string; authorizationMethod: string }).authorizationMethod = 'HEADER'

export const blackboard = createPiece({
  displayName: 'Blackboard Learn',
  description: 'Anthology Blackboard Learn REST APIs for courses, users, memberships, grades, and course content.',
  logoUrl: 'https://weavz.io/integrations/blackboard.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: blackboardAuth,
  actions: [
    listCoursesAction,
    getCourseAction,
    createCourseAction,
    updateCourseAction,
    deleteCourseAction,
    listUsersAction,
    getUserAction,
    createUserAction,
    updateUserAction,
    enrollUserAction,
    unenrollUserAction,
    listGradeColumnsAction,
    updateGradeAction,
    listContentAction,
    createContentAction,
    updateContentAction,
    deleteContentAction,
  ],
  triggers: [],
})
