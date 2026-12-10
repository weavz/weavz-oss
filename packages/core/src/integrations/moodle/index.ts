import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type MoodleAuth = { baseUrl: string; token: string }

async function moodleRequest(
  auth: MoodleAuth,
  wsfunction: string,
  params: Record<string, string> = {},
  method = 'GET',
) {
  const baseUrl = auth.baseUrl.replace(/\/+$/, '')
  const url = new URL(`${baseUrl}/webservice/rest/server.php`)
  url.searchParams.set('wstoken', auth.token)
  url.searchParams.set('wsfunction', wsfunction)
  url.searchParams.set('moodlewsrestformat', 'json')

  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, value)
  }

  const response = await fetch(url.toString(), { method })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Moodle API error (${response.status}): ${error}`)
  }

  const data = await response.json()
  if (data && typeof data === 'object' && 'exception' in data) {
    throw new Error(`Moodle error: ${(data as { message?: string }).message ?? 'Unknown error'}`)
  }
  return data
}

function jsonObject(value: unknown, label: string): Record<string, unknown> {
  if (value === undefined || value === null || value === '') return {}
  if (typeof value === 'string') {
    const parsed = JSON.parse(value) as unknown
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Record<string, unknown>
  }
  if (typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
  throw new Error(`${label} must be a JSON object.`)
}

function flatten(prefix: string, value: unknown, out: Record<string, string>): void {
  if (Array.isArray(value)) {
    value.forEach((item, index) => flatten(`${prefix}[${index}]`, item, out))
    return
  }
  if (value && typeof value === 'object') {
    for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
      flatten(`${prefix}[${key}]`, nested, out)
    }
    return
  }
  if (value !== undefined && value !== null) out[prefix] = String(value)
}

const listCoursesAction = createAction({
  name: 'list_courses',
  displayName: 'List Courses',
  description: 'List all courses in the Moodle instance',
  requireAuth: true,
  props: {},
  async run(context) {
    const auth = context.auth as unknown as MoodleAuth
    return moodleRequest(auth, 'core_course_get_courses')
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
    const auth = context.auth as unknown as MoodleAuth
    return moodleRequest(auth, 'core_course_get_courses', {
      'options[ids][0]': courseId,
    })
  },
})

const listUsersAction = createAction({
  name: 'list_users',
  displayName: 'List Users',
  description: 'Search for users by criteria',
  requireAuth: true,
  props: {
    key: Property.StaticDropdown({
      displayName: 'Search By',
      required: true,
      defaultValue: 'email',
      options: {
        options: [
          { label: 'Email', value: 'email' },
          { label: 'Username', value: 'username' },
          { label: 'First Name', value: 'firstname' },
          { label: 'Last Name', value: 'lastname' },
        ],
      },
    }),
    value: Property.ShortText({ displayName: 'Search Value', required: true }),
  },
  async run(context) {
    const { key, value } = context.propsValue as unknown as { key: string; value: string }
    const auth = context.auth as unknown as MoodleAuth
    return moodleRequest(auth, 'core_user_get_users', {
      'criteria[0][key]': key,
      'criteria[0][value]': value,
    })
  },
})

const createUserAction = createAction({
  name: 'create_user',
  displayName: 'Create User',
  description: 'Create a new user in Moodle',
  requireAuth: true,
  props: {
    username: Property.ShortText({ displayName: 'Username', required: true }),
    password: Property.ShortText({ displayName: 'Password', required: true }),
    firstname: Property.ShortText({ displayName: 'First Name', required: true }),
    lastname: Property.ShortText({ displayName: 'Last Name', required: true }),
    email: Property.ShortText({ displayName: 'Email', required: true }),
  },
  async run(context) {
    const { username, password, firstname, lastname, email } = context.propsValue as unknown as {
      username: string; password: string; firstname: string; lastname: string; email: string
    }
    const auth = context.auth as unknown as MoodleAuth
    return moodleRequest(auth, 'core_user_create_users', {
      'users[0][username]': username,
      'users[0][password]': password,
      'users[0][firstname]': firstname,
      'users[0][lastname]': lastname,
      'users[0][email]': email,
    })
  },
})

const updateUserAction = createAction({
  name: 'update_user',
  displayName: 'Update User',
  description: 'Update a Moodle user with core_user_update_users.',
  requireAuth: true,
  props: {
    userId: Property.ShortText({ displayName: 'User ID', required: true }),
    fields: Property.Json({ displayName: 'User Fields', description: 'Moodle user fields such as firstname, lastname, email, suspended, or customfields.', required: true }),
  },
  async run(context) {
    const { userId, fields } = context.propsValue as unknown as { userId: string; fields: unknown }
    const auth = context.auth as unknown as MoodleAuth
    const params: Record<string, string> = { 'users[0][id]': userId }
    for (const [key, value] of Object.entries(jsonObject(fields, 'User Fields'))) {
      flatten(`users[0][${key}]`, value, params)
    }
    return moodleRequest(auth, 'core_user_update_users', params, 'POST')
  },
})

const createCourseAction = createAction({
  name: 'create_course',
  displayName: 'Create Course',
  description: 'Create a Moodle course with core_course_create_courses.',
  requireAuth: true,
  props: {
    fullname: Property.ShortText({ displayName: 'Full Name', required: true }),
    shortname: Property.ShortText({ displayName: 'Short Name', required: true }),
    categoryid: Property.Number({ displayName: 'Category ID', required: true }),
    fields: Property.Json({ displayName: 'Additional Course Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { fullname: string; shortname: string; categoryid: number; fields?: unknown }
    const auth = context.auth as unknown as MoodleAuth
    const course = { fullname: props.fullname, shortname: props.shortname, categoryid: props.categoryid, ...jsonObject(props.fields, 'Additional Course Fields') }
    const params: Record<string, string> = {}
    for (const [key, value] of Object.entries(course)) flatten(`courses[0][${key}]`, value, params)
    return moodleRequest(auth, 'core_course_create_courses', params, 'POST')
  },
})

const updateCourseAction = createAction({
  name: 'update_course',
  displayName: 'Update Course',
  description: 'Update a Moodle course with core_course_update_courses.',
  requireAuth: true,
  props: {
    courseId: Property.ShortText({ displayName: 'Course ID', required: true }),
    fields: Property.Json({ displayName: 'Course Fields', required: true }),
  },
  async run(context) {
    const { courseId, fields } = context.propsValue as unknown as { courseId: string; fields: unknown }
    const auth = context.auth as unknown as MoodleAuth
    const params: Record<string, string> = { 'courses[0][id]': courseId }
    for (const [key, value] of Object.entries(jsonObject(fields, 'Course Fields'))) flatten(`courses[0][${key}]`, value, params)
    return moodleRequest(auth, 'core_course_update_courses', params, 'POST')
  },
})

const deleteCourseAction = createAction({
  name: 'delete_course',
  displayName: 'Delete Course',
  description: 'Delete one Moodle course with core_course_delete_courses.',
  requireAuth: true,
  props: {
    courseId: Property.ShortText({ displayName: 'Course ID', required: true }),
  },
  async run(context) {
    const { courseId } = context.propsValue as unknown as { courseId: string }
    const auth = context.auth as unknown as MoodleAuth
    return moodleRequest(auth, 'core_course_delete_courses', { 'courseids[0]': courseId }, 'POST')
  },
})

const getEnrolledUsersAction = createAction({
  name: 'get_enrolled_users',
  displayName: 'Get Enrolled Users',
  description: 'List users enrolled in a Moodle course.',
  requireAuth: true,
  props: {
    courseId: Property.ShortText({ displayName: 'Course ID', required: true }),
  },
  async run(context) {
    const { courseId } = context.propsValue as unknown as { courseId: string }
    const auth = context.auth as unknown as MoodleAuth
    return moodleRequest(auth, 'core_enrol_get_enrolled_users', { courseid: courseId })
  },
})

const enrollUserAction = createAction({
  name: 'enroll_user',
  displayName: 'Enroll User',
  description: 'Enroll a Moodle user with enrol_manual_enrol_users.',
  requireAuth: true,
  props: {
    roleId: Property.Number({ displayName: 'Role ID', description: 'For example 5 for the default student role.', required: true }),
    userId: Property.Number({ displayName: 'User ID', required: true }),
    courseId: Property.Number({ displayName: 'Course ID', required: true }),
    timestart: Property.Number({ displayName: 'Start Time', description: 'Unix timestamp.', required: false }),
    timeend: Property.Number({ displayName: 'End Time', description: 'Unix timestamp, or 0 for no end.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { roleId: number; userId: number; courseId: number; timestart?: number; timeend?: number }
    const auth = context.auth as unknown as MoodleAuth
    return moodleRequest(auth, 'enrol_manual_enrol_users', {
      'enrolments[0][roleid]': String(props.roleId),
      'enrolments[0][userid]': String(props.userId),
      'enrolments[0][courseid]': String(props.courseId),
      ...(props.timestart !== undefined ? { 'enrolments[0][timestart]': String(props.timestart) } : {}),
      ...(props.timeend !== undefined ? { 'enrolments[0][timeend]': String(props.timeend) } : {}),
    }, 'POST')
  },
})

const unenrollUserAction = createAction({
  name: 'unenroll_user',
  displayName: 'Unenroll User',
  description: 'Unenroll a Moodle user with enrol_manual_unenrol_users.',
  requireAuth: true,
  props: {
    userId: Property.Number({ displayName: 'User ID', required: true }),
    courseId: Property.Number({ displayName: 'Course ID', required: true }),
    roleId: Property.Number({ displayName: 'Role ID', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { userId: number; courseId: number; roleId?: number }
    const auth = context.auth as unknown as MoodleAuth
    return moodleRequest(auth, 'enrol_manual_unenrol_users', {
      'enrolments[0][userid]': String(props.userId),
      'enrolments[0][courseid]': String(props.courseId),
      ...(props.roleId !== undefined ? { 'enrolments[0][roleid]': String(props.roleId) } : {}),
    }, 'POST')
  },
})

const getGradesAction = createAction({
  name: 'get_grades',
  displayName: 'Get Grades',
  description: 'Get grades for a course, optionally filtered by user',
  requireAuth: true,
  props: {
    courseId: Property.ShortText({ displayName: 'Course ID', required: true }),
    userId: Property.ShortText({ displayName: 'User ID', description: 'Optional user ID to filter grades', required: false }),
  },
  async run(context) {
    const { courseId, userId } = context.propsValue as unknown as { courseId: string; userId?: string }
    const auth = context.auth as unknown as MoodleAuth
    const params: Record<string, string> = { courseid: courseId }
    if (userId) params['userid'] = userId
    return moodleRequest(auth, 'gradereport_user_get_grade_items', params)
  },
})

const newEnrollmentTrigger = createTrigger({
  name: 'new_enrollment',
  displayName: 'New Enrollment',
  description: 'Triggers when a new user is enrolled in a course',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    courseId: Property.ShortText({ displayName: 'Course ID', required: true }),
  },
  sampleData: {
    id: 1,
    userid: 5,
    courseid: 2,
    roleid: 5,
    timestart: 1705312800,
    timeend: 0,
  },
  async onEnable(context) {
    await context.store.put('lastPoll', Date.now())
  },
  async onDisable(context) {
    await context.store.delete('lastPoll')
  },
  async run(context) {
    const { courseId } = context.propsValue as unknown as { courseId: string }
    const auth = context.auth as unknown as MoodleAuth
    const lastPoll = await context.store.get<number>('lastPoll') ?? 0

    const result = await moodleRequest(auth, 'core_enrol_get_enrolled_users', {
      courseid: courseId,
    }) as Array<Record<string, unknown>>

    const newEnrollments = result.filter((user) => {
      const enrolledCourses = user.enrolledcourses as Array<{ id: number; timeenrolled?: number }> | undefined
      if (!enrolledCourses) return false
      return enrolledCourses.some(
        (c) => String(c.id) === courseId && c.timeenrolled && c.timeenrolled * 1000 > lastPoll,
      )
    })

    await context.store.put('lastPoll', Date.now())
    return newEnrollments
  },
})

export const moodle = createPiece({
  displayName: 'Moodle',
  description: 'Open-source learning management system for educators and institutions',
  logoUrl: 'https://weavz.io/integrations/moodle.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'Your Moodle instance credentials',
    required: true,
    props: {
      baseUrl: Property.ShortText({
        displayName: 'Moodle URL',
        description: 'Your Moodle instance URL (e.g., https://mymoodle.com)',
        required: true,
      }),
      token: PieceAuth.SecretText({
        displayName: 'Web Service Token',
        description: 'Your Moodle web service token (generated in Site Administration > Plugins > Web Services > Manage Tokens)',
        required: true,
      }),
    },
  }),
  actions: [
    listCoursesAction,
    getCourseAction,
    createCourseAction,
    updateCourseAction,
    deleteCourseAction,
    listUsersAction,
    createUserAction,
    updateUserAction,
    getEnrolledUsersAction,
    enrollUserAction,
    unenrollUserAction,
    getGradesAction,
  ],
  triggers: [newEnrollmentTrigger],
})
