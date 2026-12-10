import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const BASE_URL = 'https://developers.teachable.com/v1'

async function teachableRequest(apiKey: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'apiKey': apiKey,
      'Content-Type': 'application/json',
    },
    ...(body && { body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Teachable API error (${response.status}): ${error}`)
  }
  return response.json()
}

const listCoursesAction = createAction({
  name: 'list_courses',
  displayName: 'List Courses',
  description: 'List all courses in your Teachable school',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 20 }),
  },
  async run(context) {
    const { page, perPage } = context.propsValue as unknown as { page?: number; perPage?: number }
    const params = new URLSearchParams()
    params.set('page', String(page ?? 1))
    params.set('per', String(perPage ?? 20))
    return teachableRequest(context.auth as unknown as string, `/courses?${params}`)
  },
})

const getCourseAction = createAction({
  name: 'get_course',
  displayName: 'Get Course',
  description: 'Get details of a specific course',
  requireAuth: true,
  props: {
    courseId: Property.ShortText({ displayName: 'Course ID', required: true }),
  },
  async run(context) {
    const { courseId } = context.propsValue as unknown as { courseId: string }
    return teachableRequest(context.auth as unknown as string, `/courses/${courseId}`)
  },
})

const listUsersAction = createAction({
  name: 'list_users',
  displayName: 'List Users',
  description: 'List all users in your Teachable school',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 20 }),
    email: Property.ShortText({ displayName: 'Email Filter', description: 'Filter users by email address', required: false }),
    name: Property.ShortText({ displayName: 'Name Filter', description: 'Filter users by name', required: false }),
  },
  async run(context) {
    const { page, perPage, email, name } = context.propsValue as unknown as { page?: number; perPage?: number; email?: string; name?: string }
    const params = new URLSearchParams()
    params.set('page', String(page ?? 1))
    params.set('per', String(perPage ?? 20))
    if (email) params.set('email', email)
    if (name) params.set('name', name)
    return teachableRequest(context.auth as unknown as string, `/users?${params}`)
  },
})

const listEnrollmentsAction = createAction({
  name: 'list_enrollments',
  displayName: 'List Enrollments',
  description: 'List enrollments for a specific course',
  requireAuth: true,
  props: {
    courseId: Property.ShortText({ displayName: 'Course ID', required: true }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 20 }),
  },
  async run(context) {
    const { courseId, page, perPage } = context.propsValue as unknown as { courseId: string; page?: number; perPage?: number }
    const params = new URLSearchParams()
    params.set('page', String(page ?? 1))
    params.set('per', String(perPage ?? 20))
    return teachableRequest(context.auth as unknown as string, `/courses/${courseId}/enrollments?${params}`)
  },
})

const getUserCoursesAction = createAction({
  name: 'get_user_courses',
  displayName: 'Get User Courses',
  description: 'Get courses a specific user is enrolled in',
  requireAuth: true,
  props: {
    userId: Property.ShortText({ displayName: 'User ID', required: true }),
  },
  async run(context) {
    const { userId } = context.propsValue as unknown as { userId: string }
    return teachableRequest(context.auth as unknown as string, `/users/${userId}/courses`)
  },
})

export const teachable = createPiece({
  displayName: 'Teachable',
  description: 'Online course platform for creating and selling courses',
  logoUrl: 'https://cdn.activepieces.com/pieces/teachable.png',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your Teachable API key (found in Settings > API)',
    required: true,
  }),
  actions: [listCoursesAction, getCourseAction, listUsersAction, listEnrollmentsAction, getUserCoursesAction],
  triggers: [],
})
