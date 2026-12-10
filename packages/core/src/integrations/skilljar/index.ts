import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://api.skilljar.com/v1'

async function skilljarRequest(apiKey: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': 'Basic ' + btoa(apiKey + ':'),
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await response.json()
  if (!response.ok) throw new Error(`Skilljar API error (${response.status}): ${JSON.stringify(data)}`)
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
    const auth = (context.auth as any).username as string
    return skilljarRequest(auth, `/users/${userId}`)
  },
})

const createUserAction = createAction({
  name: 'create_user',
  displayName: 'Create User',
  description: 'Create a new user in Skilljar',
  requireAuth: true,
  props: {
    email: Property.ShortText({ displayName: 'Email', required: true }),
    first_name: Property.ShortText({ displayName: 'First Name', required: true }),
    last_name: Property.ShortText({ displayName: 'Last Name', required: true }),
  },
  async run(context) {
    const { email, first_name, last_name } = context.propsValue as unknown as {
      email: string; first_name: string; last_name: string
    }
    const auth = (context.auth as any).username as string
    return skilljarRequest(auth, '/users', 'POST', { email, first_name, last_name })
  },
})

const enrollCourseAction = createAction({
  name: 'enroll_course',
  displayName: 'Enroll User in Course',
  description: 'Enroll a user in a course in Skilljar',
  requireAuth: true,
  props: {
    userId: Property.ShortText({ displayName: 'User ID', required: true }),
    courseId: Property.ShortText({ displayName: 'Course ID', required: true }),
  },
  async run(context) {
    const { userId, courseId } = context.propsValue as unknown as { userId: string; courseId: string }
    const auth = (context.auth as any).username as string
    return skilljarRequest(auth, `/users/${userId}/courses/${courseId}/enrollments`, 'POST')
  },
})

const getCertificationsAction = createAction({
  name: 'get_certifications',
  displayName: 'Get Certifications',
  description: 'Get certifications for a user',
  requireAuth: true,
  props: {
    userId: Property.ShortText({ displayName: 'User ID', required: true }),
  },
  async run(context) {
    const { userId } = context.propsValue as unknown as { userId: string }
    const auth = (context.auth as any).username as string
    return skilljarRequest(auth, `/users/${userId}/certifications`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Skilljar API',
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
    const auth = (context.auth as any).username as string
    return skilljarRequest(auth, path, method, body ?? undefined)
  },
})

// --- Triggers ---

const courseCompletedTrigger = createTrigger({
  name: 'course_completed',
  displayName: 'Course Completed',
  description: 'Triggers when a user completes a course in Skilljar',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: { user_id: '123', course_id: '456' },
  async onEnable(context) {
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    return [context.payload.body]
  },
})

const certificationEarnedTrigger = createTrigger({
  name: 'certification_earned',
  displayName: 'Certification Earned',
  description: 'Triggers when a user earns a certification in Skilljar',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: { user_id: '123', certification_id: '789' },
  async onEnable(context) {
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    return [context.payload.body]
  },
})

// --- Piece ---

export const skilljar = createPiece({
  displayName: 'Skilljar',
  description: 'Customer education platform for training and certification',
  logoUrl: 'https://weavz.io/integrations/skilljar.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.BasicAuth({
    displayName: 'Authentication',
    description: 'Use your Skilljar API key as the username (leave password empty)',
    required: true,
    username: {
      displayName: 'API Key',
      description: 'Your Skilljar API key',
    },
    password: {
      displayName: 'Password',
      description: 'Leave empty',
    },
  }),
  actions: [getUserAction, createUserAction, enrollCourseAction, getCertificationsAction, customApiCallAction],
  triggers: [courseCompletedTrigger, certificationEarnedTrigger],
})
