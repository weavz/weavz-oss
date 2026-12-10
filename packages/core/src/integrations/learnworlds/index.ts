import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type LearnWorldsAuth = {
  apiKey: string
  schoolDomain: string
}

async function learnworldsRequest(auth: LearnWorldsAuth, path: string, method = 'GET', body?: Record<string, unknown>): Promise<any> {
  const baseUrl = `${auth.schoolDomain.replace(/\/$/, '')}/api/v2`
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${auth.apiKey}`,
      'Content-Type': 'application/json',
      'Lw-Client': auth.apiKey,
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await response.json()
  if (!response.ok) throw new Error(`LearnWorlds API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

// --- Actions ---

const getUserAction = createAction({
  name: 'get_user',
  displayName: 'Get User',
  description: 'Get a user by ID',
  requireAuth: true,
  props: {
    userId: Property.ShortText({ displayName: 'User ID', required: true }),
  },
  async run(context) {
    const { userId } = context.propsValue as unknown as { userId: string }
    const auth = context.auth as unknown as LearnWorldsAuth
    return learnworldsRequest(auth, `/users/${userId}`)
  },
})

const createUserAction = createAction({
  name: 'create_user',
  displayName: 'Create User',
  description: 'Create a new user in LearnWorlds',
  requireAuth: true,
  props: {
    email: Property.ShortText({ displayName: 'Email', required: true }),
    username: Property.ShortText({ displayName: 'Username', required: false }),
  },
  async run(context) {
    const { email, username } = context.propsValue as unknown as { email: string; username?: string }
    const auth = context.auth as unknown as LearnWorldsAuth
    const body: Record<string, unknown> = { email }
    if (username) body.username = username
    return learnworldsRequest(auth, '/users', 'POST', body)
  },
})

const enrollCourseAction = createAction({
  name: 'enroll_course',
  displayName: 'Enroll User in Course',
  description: 'Enroll a user in a course in LearnWorlds',
  requireAuth: true,
  props: {
    userId: Property.ShortText({ displayName: 'User ID', required: true }),
    courseId: Property.ShortText({ displayName: 'Course ID', required: true }),
  },
  async run(context) {
    const { userId, courseId } = context.propsValue as unknown as { userId: string; courseId: string }
    const auth = context.auth as unknown as LearnWorldsAuth
    return learnworldsRequest(auth, `/users/${userId}/enrollment`, 'POST', { courseId })
  },
})

const getEnrollmentsAction = createAction({
  name: 'get_enrollments',
  displayName: 'Get Enrollments',
  description: 'Get enrollments for a user in LearnWorlds',
  requireAuth: true,
  props: {
    userId: Property.ShortText({ displayName: 'User ID', required: true }),
  },
  async run(context) {
    const { userId } = context.propsValue as unknown as { userId: string }
    const auth = context.auth as unknown as LearnWorldsAuth
    return learnworldsRequest(auth, `/users/${userId}/enrollments`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the LearnWorlds API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method', required: true, defaultValue: 'GET',
      options: { options: [
        { label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' },
        { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' },
        { label: 'DELETE', value: 'DELETE' },
      ]},
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'API path (e.g. /users)', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    const auth = context.auth as unknown as LearnWorldsAuth
    return learnworldsRequest(auth, path, method, body ?? undefined)
  },
})

// --- Triggers ---

const userEnrolledTrigger = createTrigger({
  name: 'user_enrolled',
  displayName: 'User Enrolled',
  description: 'Triggers when a user is enrolled in a course in LearnWorlds',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: { userId: '123', courseId: '456' },
  async onEnable(context) {
    const auth = context.auth as unknown as LearnWorldsAuth
    const result = await learnworldsRequest(auth, '/webhooks', 'POST', {
      url: context.webhookUrl,
      event: 'userEnrolled',
    })
    await context.store.put('webhookId', result.id || result.data?.id)
  },
  async onDisable(context) {
    const auth = context.auth as unknown as LearnWorldsAuth
    const webhookId = await context.store.get('webhookId') as string
    if (webhookId) {
      await learnworldsRequest(auth, `/webhooks/${webhookId}`, 'DELETE')
    }
  },
  async run(context) {
    return [context.payload.body]
  },
})

const courseCompletedTrigger = createTrigger({
  name: 'course_completed',
  displayName: 'Course Completed',
  description: 'Triggers when a user completes a course in LearnWorlds',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: { userId: '123', courseId: '456' },
  async onEnable(context) {
    const auth = context.auth as unknown as LearnWorldsAuth
    const result = await learnworldsRequest(auth, '/webhooks', 'POST', {
      url: context.webhookUrl,
      event: 'courseCompleted',
    })
    await context.store.put('webhookId', result.id || result.data?.id)
  },
  async onDisable(context) {
    const auth = context.auth as unknown as LearnWorldsAuth
    const webhookId = await context.store.get('webhookId') as string
    if (webhookId) {
      await learnworldsRequest(auth, `/webhooks/${webhookId}`, 'DELETE')
    }
  },
  async run(context) {
    return [context.payload.body]
  },
})

// --- Piece ---

export const learnworlds = createPiece({
  displayName: 'LearnWorlds',
  description: 'Online course platform for creating and selling courses',
  logoUrl: 'https://weavz.io/integrations/learnworlds.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'Your LearnWorlds API credentials',
    required: true,
    props: {
      apiKey: Property.ShortText({
        displayName: 'API Key',
        description: 'Your LearnWorlds API key',
        required: true,
      }),
      schoolDomain: Property.ShortText({
        displayName: 'School Domain',
        description: 'Your full school URL (e.g. https://yourschool.learnworlds.com)',
        required: true,
      }),
    },
  }),
  actions: [getUserAction, createUserAction, enrollCourseAction, getEnrollmentsAction, customApiCallAction],
  triggers: [userEnrolledTrigger, courseCompletedTrigger],
})
