import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

const BASE_URL = 'https://api.thinkific.com/api/public/v1'
const WEBHOOKS_BASE_URL = 'https://api.thinkific.com/api/v2'

type ThinkificAuth = { apiKey: string; subdomain: string }

function thinkificAuth(authInput: unknown): ThinkificAuth {
  const auth = customAuthProps<ThinkificAuth>(authInput, 'Thinkific authentication')
  const subdomain = auth.subdomain?.trim().toLowerCase()
  if (!auth.apiKey?.trim()) throw new Error('Thinkific API key is required.')
  if (!subdomain) throw new Error('Thinkific subdomain is required.')
  if (!/^[a-z0-9][a-z0-9-]*$/.test(subdomain)) throw new Error('Thinkific subdomain may contain only lowercase letters, numbers, and hyphens.')
  return { apiKey: auth.apiKey.trim(), subdomain }
}

function requireDeleteConfirmation(value: unknown, objectName: string): void {
  if (value !== 'DELETE') throw new Error(`Type DELETE to delete this ${objectName}.`)
}

async function thinkificRequest(auth: ThinkificAuth, path: string, method = 'GET', body?: Record<string, unknown>, baseUrl = BASE_URL) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      'X-Auth-API-Key': auth.apiKey,
      'X-Auth-Subdomain': auth.subdomain,
      'Content-Type': 'application/json',
    },
    ...(body !== undefined && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  if (!response.ok) {
    throw new Error(`Thinkific API error (${response.status}): ${text || response.statusText}`)
  }
  if (!text) return { success: true }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

const listCoursesAction = createAction({
  name: 'list_courses',
  displayName: 'List Courses',
  description: 'List all courses on your Thinkific site',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
  },
  async run(context) {
    const { page, limit } = context.propsValue as unknown as { page?: number; limit?: number }
    const auth = thinkificAuth(context.auth)
    const params = new URLSearchParams()
    params.set('page', String(page ?? 1))
    params.set('limit', String(limit ?? 25))
    return thinkificRequest(auth, `/courses?${params}`)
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
    const auth = thinkificAuth(context.auth)
    return thinkificRequest(auth, `/courses/${courseId}`)
  },
})

const listEnrollmentsAction = createAction({
  name: 'list_enrollments',
  displayName: 'List Enrollments',
  description: 'List all enrollments, optionally filtered by course or user',
  requireAuth: true,
  props: {
    courseId: Property.ShortText({ displayName: 'Course ID', description: 'Filter by course ID', required: false }),
    userId: Property.ShortText({ displayName: 'User ID', description: 'Filter by user ID', required: false }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
  },
  async run(context) {
    const { courseId, userId, page, limit } = context.propsValue as unknown as {
      courseId?: string; userId?: string; page?: number; limit?: number
    }
    const auth = thinkificAuth(context.auth)
    const params = new URLSearchParams()
    if (courseId) params.set('query[course_id]', courseId)
    if (userId) params.set('query[user_id]', userId)
    params.set('page', String(page ?? 1))
    params.set('limit', String(limit ?? 25))
    return thinkificRequest(auth, `/enrollments?${params}`)
  },
})

const createEnrollmentAction = createAction({
  name: 'create_enrollment',
  displayName: 'Create Enrollment',
  description: 'Enroll a user in a course',
  requireAuth: true,
  props: {
    courseId: Property.ShortText({ displayName: 'Course ID', required: true }),
    userId: Property.ShortText({ displayName: 'User ID', required: true }),
    activatedAt: Property.ShortText({
      displayName: 'Activated At',
      description: 'Enrollment activation date (ISO 8601, e.g., 2025-01-15T00:00:00Z). Defaults to now.',
      required: false,
    }),
  },
  async run(context) {
    const { courseId, userId, activatedAt } = context.propsValue as unknown as {
      courseId: string; userId: string; activatedAt?: string
    }
    const auth = thinkificAuth(context.auth)
    return thinkificRequest(auth, '/enrollments', 'POST', {
      course_id: Number(courseId),
      user_id: Number(userId),
      activated_at: activatedAt ?? new Date().toISOString(),
    })
  },
})

const listUsersAction = createAction({
  name: 'list_users',
  displayName: 'List Users',
  description: 'List all users on your Thinkific site',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
    email: Property.ShortText({ displayName: 'Email Filter', description: 'Filter users by email', required: false }),
  },
  async run(context) {
    const { page, limit, email } = context.propsValue as unknown as { page?: number; limit?: number; email?: string }
    const auth = thinkificAuth(context.auth)
    const params = new URLSearchParams()
    params.set('page', String(page ?? 1))
    params.set('limit', String(limit ?? 25))
    if (email) params.set('query[email]', email)
    return thinkificRequest(auth, `/users?${params}`)
  },
})

const getUserAction = createAction({
  name: 'get_user',
  displayName: 'Get User',
  description: 'Get a Thinkific user by ID.',
  requireAuth: true,
  props: {
    userId: Property.ShortText({ displayName: 'User ID', required: true }),
  },
  async run(context) {
    const { userId } = context.propsValue as unknown as { userId: string }
    return thinkificRequest(thinkificAuth(context.auth), `/users/${userId}`)
  },
})

const createUserAction = createAction({
  name: 'create_user',
  displayName: 'Create User',
  description: 'Create a Thinkific user.',
  requireAuth: true,
  props: {
    user: Property.Json({ displayName: 'User', description: 'Thinkific user request body.', required: true }),
  },
  async run(context) {
    const { user } = context.propsValue as unknown as { user: Record<string, unknown> }
    return thinkificRequest(thinkificAuth(context.auth), '/users', 'POST', user)
  },
})

const updateUserAction = createAction({
  name: 'update_user',
  displayName: 'Update User',
  description: 'Update a Thinkific user. Omitted fields are ignored.',
  requireAuth: true,
  props: {
    userId: Property.ShortText({ displayName: 'User ID', required: true }),
    user: Property.Json({ displayName: 'User Updates', required: true }),
  },
  async run(context) {
    const { userId, user } = context.propsValue as unknown as { userId: string; user: Record<string, unknown> }
    return thinkificRequest(thinkificAuth(context.auth), `/users/${userId}`, 'PUT', user)
  },
})

const deleteUserAction = createAction({
  name: 'delete_user',
  displayName: 'Delete User',
  description: 'Delete a Thinkific user by ID.',
  requireAuth: true,
  props: {
    userId: Property.ShortText({ displayName: 'User ID', required: true }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: 'Type DELETE to delete the user.', required: true }),
  },
  async run(context) {
    const { userId, confirmation } = context.propsValue as unknown as { userId: string; confirmation: string }
    requireDeleteConfirmation(confirmation, 'Thinkific user')
    return thinkificRequest(thinkificAuth(context.auth), `/users/${userId}`, 'DELETE')
  },
})

const updateEnrollmentAction = createAction({
  name: 'update_enrollment',
  displayName: 'Update Enrollment',
  description: 'Update a Thinkific enrollment by ID.',
  requireAuth: true,
  props: {
    enrollmentId: Property.ShortText({ displayName: 'Enrollment ID', required: true }),
    enrollment: Property.Json({ displayName: 'Enrollment Updates', required: true }),
  },
  async run(context) {
    const { enrollmentId, enrollment } = context.propsValue as unknown as { enrollmentId: string; enrollment: Record<string, unknown> }
    return thinkificRequest(thinkificAuth(context.auth), `/enrollments/${enrollmentId}`, 'PUT', enrollment)
  },
})

const deleteEnrollmentAction = createAction({
  name: 'delete_enrollment',
  displayName: 'Delete Enrollment',
  description: 'Delete or unenroll a Thinkific enrollment by ID.',
  requireAuth: true,
  props: {
    enrollmentId: Property.ShortText({ displayName: 'Enrollment ID', required: true }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: 'Type DELETE to delete the enrollment.', required: true }),
  },
  async run(context) {
    const { enrollmentId, confirmation } = context.propsValue as unknown as { enrollmentId: string; confirmation: string }
    requireDeleteConfirmation(confirmation, 'Thinkific enrollment')
    return thinkificRequest(thinkificAuth(context.auth), `/enrollments/${enrollmentId}`, 'DELETE')
  },
})

const listWebhooksAction = createAction({
  name: 'list_webhooks',
  displayName: 'List Webhooks',
  description: 'List Thinkific webhook subscriptions.',
  requireAuth: true,
  props: {},
  async run(context) {
    return thinkificRequest(thinkificAuth(context.auth), '/webhooks', 'GET', undefined, WEBHOOKS_BASE_URL)
  },
})

const createWebhookAction = createAction({
  name: 'create_webhook',
  displayName: 'Create Webhook',
  description: 'Create a Thinkific webhook subscription.',
  requireAuth: true,
  props: {
    topic: Property.ShortText({ displayName: 'Topic', description: 'Thinkific webhook topic, for example enrollment.created.', required: true }),
    targetUrl: Property.ShortText({ displayName: 'Target URL', required: true }),
  },
  async run(context) {
    const { topic, targetUrl } = context.propsValue as unknown as { topic: string; targetUrl: string }
    return thinkificRequest(thinkificAuth(context.auth), '/webhooks', 'POST', { topic, target_url: targetUrl }, WEBHOOKS_BASE_URL)
  },
})

const updateWebhookAction = createAction({
  name: 'update_webhook',
  displayName: 'Update Webhook',
  description: 'Update a Thinkific webhook subscription.',
  requireAuth: true,
  props: {
    webhookId: Property.ShortText({ displayName: 'Webhook ID', required: true }),
    topic: Property.ShortText({ displayName: 'Topic', required: false }),
    targetUrl: Property.ShortText({ displayName: 'Target URL', required: false }),
  },
  async run(context) {
    const { webhookId, topic, targetUrl } = context.propsValue as unknown as { webhookId: string; topic?: string; targetUrl?: string }
    return thinkificRequest(thinkificAuth(context.auth), `/webhooks/${webhookId}`, 'PUT', { topic, target_url: targetUrl }, WEBHOOKS_BASE_URL)
  },
})

const deleteWebhookAction = createAction({
  name: 'delete_webhook',
  displayName: 'Delete Webhook',
  description: 'Delete a Thinkific webhook subscription.',
  requireAuth: true,
  props: {
    webhookId: Property.ShortText({ displayName: 'Webhook ID', required: true }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: 'Type DELETE to delete the webhook.', required: true }),
  },
  async run(context) {
    const { webhookId, confirmation } = context.propsValue as unknown as { webhookId: string; confirmation: string }
    requireDeleteConfirmation(confirmation, 'Thinkific webhook')
    return thinkificRequest(thinkificAuth(context.auth), `/webhooks/${webhookId}`, 'DELETE', undefined, WEBHOOKS_BASE_URL)
  },
})

const newEnrollmentTrigger = createTrigger({
  name: 'new_enrollment',
  displayName: 'New Enrollment',
  description: 'Triggers when a user is enrolled in a course',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: {
    id: 12345,
    user_id: 678,
    course_id: 91011,
    activated_at: '2025-01-15T10:30:00Z',
    created_at: '2025-01-15T10:30:00Z',
  },
  async onEnable(context) {
    const auth = thinkificAuth(context.auth)
    const result = await thinkificRequest(auth, '/webhooks', 'POST', {
      topic: 'enrollment.created',
      target_url: context.webhookUrl,
    }, WEBHOOKS_BASE_URL) as { id: number }
    await context.store.put('webhookId', result.id)
  },
  async onDisable(context) {
    const auth = thinkificAuth(context.auth)
    const webhookId = await context.store.get<number>('webhookId')
    if (webhookId) {
      await thinkificRequest(auth, `/webhooks/${webhookId}`, 'DELETE', undefined, WEBHOOKS_BASE_URL)
    }
    await context.store.delete('webhookId')
  },
  async run(context) {
    return [context.payload.body]
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Thinkific API',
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
    const auth = thinkificAuth(context.auth)
    return thinkificRequest(auth, path, method, body ?? undefined)
  },
})

export const thinkific = createPiece({
  displayName: 'Thinkific',
  description: 'Online course platform for creating, marketing, and selling courses',
  logoUrl: 'https://weavz.io/integrations/thinkific.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'Your Thinkific API credentials',
    required: true,
    props: {
      apiKey: PieceAuth.SecretText({
        displayName: 'API Key',
        description: 'Your Thinkific API key (found in Settings > Code & analytics > API)',
        required: true,
      }),
      subdomain: Property.ShortText({
        displayName: 'Subdomain',
        description: 'Your Thinkific subdomain (e.g., "myschool" from myschool.thinkific.com)',
        required: true,
      }),
    },
  }),
  actions: [
    listCoursesAction,
    getCourseAction,
    listUsersAction,
    getUserAction,
    createUserAction,
    updateUserAction,
    deleteUserAction,
    listEnrollmentsAction,
    createEnrollmentAction,
    updateEnrollmentAction,
    deleteEnrollmentAction,
    listWebhooksAction,
    createWebhookAction,
    updateWebhookAction,
    deleteWebhookAction,
    customApiCallAction,
  ],
  triggers: [newEnrollmentTrigger],
})
