import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type TalentLMSAuth = {
  apiKey: string
  domain: string
}

async function talentlmsRequest(auth: TalentLMSAuth, path: string, method = 'GET', body?: Record<string, unknown>) {
  const baseUrl = `https://${auth.domain}.talentlms.com/api/v1`
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      'Authorization': 'Basic ' + btoa(auth.apiKey + ':'),
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await response.json() as any
  if (!response.ok) throw new Error(`TalentLMS API error (${response.status}): ${JSON.stringify(data)}`)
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
    const auth = context.auth as unknown as TalentLMSAuth
    return talentlmsRequest(auth, `/users/id:${userId}`)
  },
})

const createUserAction = createAction({
  name: 'create_user',
  displayName: 'Create User',
  description: 'Create a new user in TalentLMS',
  requireAuth: true,
  props: {
    first_name: Property.ShortText({ displayName: 'First Name', required: true }),
    last_name: Property.ShortText({ displayName: 'Last Name', required: true }),
    email: Property.ShortText({ displayName: 'Email', required: true }),
    login: Property.ShortText({ displayName: 'Login', required: true }),
    password: Property.ShortText({ displayName: 'Password', required: true }),
  },
  async run(context) {
    const { first_name, last_name, email, login, password } = context.propsValue as unknown as {
      first_name: string; last_name: string; email: string; login: string; password: string
    }
    const auth = context.auth as unknown as TalentLMSAuth
    return talentlmsRequest(auth, '/usersignup', 'POST', {
      first_name, last_name, email, login, password,
    })
  },
})

const getCourseAction = createAction({
  name: 'get_course',
  displayName: 'Get Course',
  description: 'Get a course by ID',
  requireAuth: true,
  props: {
    courseId: Property.Number({ displayName: 'Course ID', required: true }),
  },
  async run(context) {
    const { courseId } = context.propsValue as unknown as { courseId: number }
    const auth = context.auth as unknown as TalentLMSAuth
    return talentlmsRequest(auth, `/courses/id:${courseId}`)
  },
})

const createCourseAction = createAction({
  name: 'create_course',
  displayName: 'Create Course',
  description: 'Create a new course in TalentLMS',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Course Name', required: true }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    category_id: Property.Number({ displayName: 'Category ID', required: false }),
  },
  async run(context) {
    const { name, description, category_id } = context.propsValue as unknown as {
      name: string; description?: string; category_id?: number
    }
    const auth = context.auth as unknown as TalentLMSAuth
    const body: Record<string, unknown> = { name }
    if (description) body.description = description
    if (category_id !== undefined) body.category_id = category_id
    return talentlmsRequest(auth, '/createcourse', 'POST', body)
  },
})

const enrollUserAction = createAction({
  name: 'enroll_user',
  displayName: 'Enroll User in Course',
  description: 'Enroll a user in a course in TalentLMS',
  requireAuth: true,
  props: {
    user_id: Property.Number({ displayName: 'User ID', required: true }),
    course_id: Property.Number({ displayName: 'Course ID', required: true }),
    role: Property.StaticDropdown({
      displayName: 'Role', required: false, defaultValue: 'learner',
      options: { options: [
        { label: 'Learner', value: 'learner' },
        { label: 'Instructor', value: 'instructor' },
      ]},
    }),
  },
  async run(context) {
    const { user_id, course_id, role } = context.propsValue as unknown as {
      user_id: number; course_id: number; role?: string
    }
    const auth = context.auth as unknown as TalentLMSAuth
    return talentlmsRequest(auth, '/addusertocourse', 'POST', {
      user_id, course_id, role: role || 'learner',
    })
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the TalentLMS API',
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
    const auth = context.auth as unknown as TalentLMSAuth
    return talentlmsRequest(auth, path, method, body ?? undefined)
  },
})

// --- Triggers ---

const courseCompletedTrigger = createTrigger({
  name: 'course_completed',
  displayName: 'Course Completed',
  description: 'Triggers when a user completes a course in TalentLMS',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    course_id: Property.Number({ displayName: 'Course ID', description: 'Course to monitor for completions', required: true }),
  },
  sampleData: { user_id: 123, course_id: 456, completion_percentage: 100 },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
    await context.store.put('completedUserIds', JSON.stringify([]))
  },
  async onDisable() {},
  async run(context) {
    const { course_id } = context.propsValue as unknown as { course_id: number }
    const auth = context.auth as unknown as TalentLMSAuth
    const knownCompleted = JSON.parse((await context.store.get('completedUserIds') as string) || '[]') as number[]
    const result = await talentlmsRequest(auth, `/getusersprogressincourse/course_id:${course_id}`)
    const users = Array.isArray(result) ? result : []
    const newlyCompleted = users.filter(
      (u: any) => (u.completion_percentage === '100' || u.completion_percentage === 100) && !knownCompleted.includes(u.user_id),
    )
    if (newlyCompleted.length > 0) {
      const updatedIds = [...knownCompleted, ...newlyCompleted.map((u: any) => u.user_id)]
      await context.store.put('completedUserIds', JSON.stringify(updatedIds.slice(-500)))
    }
    await context.store.put('lastPoll', new Date().toISOString())
    return newlyCompleted
  },
})

const userEnrolledTrigger = createTrigger({
  name: 'user_enrolled',
  displayName: 'User Enrolled',
  description: 'Triggers when a user is enrolled in a course',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    course_id: Property.Number({ displayName: 'Course ID', description: 'Course to monitor for enrollments', required: true }),
  },
  sampleData: { user_id: 123, course_id: 456, enrolled_on: '2025-01-15' },
  async onEnable(context) {
    await context.store.put('knownUserIds', JSON.stringify([]))
  },
  async onDisable() {},
  async run(context) {
    const { course_id } = context.propsValue as unknown as { course_id: number }
    const auth = context.auth as unknown as TalentLMSAuth
    const knownUserIds = JSON.parse((await context.store.get('knownUserIds') as string) || '[]') as number[]
    const result = await talentlmsRequest(auth, `/courses/id:${course_id}`)
    const users = Array.isArray(result?.users) ? result.users : []
    const newUsers = users.filter((u: any) => !knownUserIds.includes(u.id))
    if (newUsers.length > 0) {
      const updatedIds = [...knownUserIds, ...newUsers.map((u: any) => u.id)]
      await context.store.put('knownUserIds', JSON.stringify(updatedIds.slice(-500)))
    }
    return newUsers.map((u: any) => ({ user_id: u.id, course_id, enrolled_on: u.enrolled_on || new Date().toISOString() }))
  },
})

// --- Piece ---

export const talentlms = createPiece({
  displayName: 'TalentLMS',
  description: 'Cloud-based learning management system for training delivery',
  logoUrl: 'https://weavz.io/integrations/talentlms.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'Your TalentLMS API credentials',
    required: true,
    props: {
      apiKey: Property.ShortText({
        displayName: 'API Key',
        description: 'Your TalentLMS API key',
        required: true,
      }),
      domain: Property.ShortText({
        displayName: 'Domain',
        description: 'Your TalentLMS domain (e.g. yourcompany from yourcompany.talentlms.com)',
        required: true,
      }),
    },
  }),
  actions: [getUserAction, createUserAction, getCourseAction, createCourseAction, enrollUserAction, customApiCallAction],
  triggers: [courseCompletedTrigger, userEnrolledTrigger],
})
