import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type DoceboAuth = {
  token: string
  domain: string
}

async function doceboRequest(auth: DoceboAuth, path: string, method = 'GET', body?: Record<string, unknown>) {
  const baseUrl = `https://${auth.domain}.docebosaas.com`
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${auth.token}`,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data: any = await response.json()
  if (!response.ok) throw new Error(`Docebo API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

// --- Actions ---

const getUserAction = createAction({
  name: 'get_user',
  displayName: 'Get User',
  description: 'Get a user by ID',
  requireAuth: true,
  props: {
    userId: Property.Number({ displayName: 'User ID', required: true }),
  },
  async run(context) {
    const { userId } = context.propsValue as unknown as { userId: number }
    const auth = context.auth as unknown as DoceboAuth
    return doceboRequest(auth, `/manage/v1/user/${userId}`)
  },
})

const createUserAction = createAction({
  name: 'create_user',
  displayName: 'Create User',
  description: 'Create a new user in Docebo',
  requireAuth: true,
  props: {
    userid: Property.ShortText({ displayName: 'Username', required: true }),
    email: Property.ShortText({ displayName: 'Email', required: true }),
    firstname: Property.ShortText({ displayName: 'First Name', required: true }),
    lastname: Property.ShortText({ displayName: 'Last Name', required: true }),
    password: Property.ShortText({ displayName: 'Password', required: true }),
  },
  async run(context) {
    const { userid, email, firstname, lastname, password } = context.propsValue as unknown as {
      userid: string; email: string; firstname: string; lastname: string; password: string
    }
    const auth = context.auth as unknown as DoceboAuth
    return doceboRequest(auth, '/manage/v1/user', 'POST', {
      userid, email, firstname, lastname, password,
    })
  },
})

const enrollCourseAction = createAction({
  name: 'enroll_course',
  displayName: 'Enroll in Course',
  description: 'Enroll a user in a course in Docebo',
  requireAuth: true,
  props: {
    user_id: Property.Number({ displayName: 'User ID', required: true }),
    course_id: Property.Number({ displayName: 'Course ID', required: true }),
  },
  async run(context) {
    const { user_id, course_id } = context.propsValue as unknown as { user_id: number; course_id: number }
    const auth = context.auth as unknown as DoceboAuth
    return doceboRequest(auth, '/learn/v1/enrollment', 'POST', { user_id, course_id })
  },
})

const getLearningPlansAction = createAction({
  name: 'get_learning_plans',
  displayName: 'Get Learning Plans',
  description: 'List learning plans in Docebo',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false }),
    page_size: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 20 }),
  },
  async run(context) {
    const { page, page_size } = context.propsValue as unknown as { page?: number; page_size?: number }
    const auth = context.auth as unknown as DoceboAuth
    const params = new URLSearchParams()
    if (page !== undefined) params.set('page', String(page))
    params.set('page_size', String(page_size ?? 20))
    const query = params.toString() ? `?${params}` : ''
    return doceboRequest(auth, `/learn/v1/learningplan${query}`)
  },
})

const getReportsAction = createAction({
  name: 'get_reports',
  displayName: 'Get Reports',
  description: 'Get analytics reports from Docebo',
  requireAuth: true,
  props: {
    from: Property.ShortText({ displayName: 'From Date', description: 'YYYY-MM-DD', required: false }),
    to: Property.ShortText({ displayName: 'To Date', description: 'YYYY-MM-DD', required: false }),
  },
  async run(context) {
    const { from, to } = context.propsValue as unknown as { from?: string; to?: string }
    const auth = context.auth as unknown as DoceboAuth
    const params = new URLSearchParams()
    if (from) params.set('from', from)
    if (to) params.set('to', to)
    const query = params.toString() ? `?${params}` : ''
    return doceboRequest(auth, `/analytics/v1/reports${query}`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Docebo API',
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
    path: Property.ShortText({ displayName: 'Path', description: 'API path (e.g. /manage/v1/user)', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    const auth = context.auth as unknown as DoceboAuth
    return doceboRequest(auth, path, method, body ?? undefined)
  },
})

// --- Triggers ---

const courseCompletedTrigger = createTrigger({
  name: 'course_completed',
  displayName: 'Course Completed',
  description: 'Triggers when a user completes a course in Docebo',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: { user_id: 123, course_id: 456, completion_date: '2025-01-15' },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable() {},
  async run(context) {
    const lastPoll = (await context.store.get('lastPoll') as string) || new Date(0).toISOString()
    const auth = context.auth as unknown as DoceboAuth
    const result = await doceboRequest(auth, '/learn/v1/enrollment?sort=-date_complete&status=2')
    await context.store.put('lastPoll', new Date().toISOString())
    const items = result?.data?.items || result?.items || (Array.isArray(result) ? result : [])
    return items.filter((e: any) => e.date_complete && new Date(e.date_complete) > new Date(lastPoll))
  },
})

const userEnrolledTrigger = createTrigger({
  name: 'user_enrolled',
  displayName: 'User Enrolled',
  description: 'Triggers when a user is enrolled in a course in Docebo',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: { user_id: 123, course_id: 456 },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable() {},
  async run(context) {
    const lastPoll = (await context.store.get('lastPoll') as string) || new Date(0).toISOString()
    const auth = context.auth as unknown as DoceboAuth
    const result = await doceboRequest(auth, '/learn/v1/enrollment?sort=-date_inscr')
    await context.store.put('lastPoll', new Date().toISOString())
    const items = result?.data?.items || result?.items || (Array.isArray(result) ? result : [])
    return items.filter((e: any) => e.date_inscr && new Date(e.date_inscr) > new Date(lastPoll))
  },
})

// --- Piece ---

export const docebo = createPiece({
  displayName: 'Docebo',
  description: 'Enterprise learning management system powered by AI',
  logoUrl: 'https://weavz.io/integrations/docebo.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'Your Docebo API credentials',
    required: true,
    props: {
      token: Property.ShortText({
        displayName: 'API Token',
        description: 'Your Docebo API bearer token',
        required: true,
      }),
      domain: Property.ShortText({
        displayName: 'Domain',
        description: 'Your Docebo domain (e.g. yourcompany from yourcompany.docebosaas.com)',
        required: true,
      }),
    },
  }),
  actions: [getUserAction, createUserAction, enrollCourseAction, getLearningPlansAction, getReportsAction, customApiCallAction],
  triggers: [courseCompletedTrigger, userEnrolledTrigger],
})
