import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

async function canvasRequest(auth: { baseUrl: string; accessToken: string }, path: string, method = 'GET', body?: Record<string, unknown>) {
  const url = `${auth.baseUrl.replace(/\/+$/, '')}/api/v1${path}`
  const response = await fetch(url, {
    method,
    headers: {
      'Authorization': `Bearer ${auth.accessToken}`,
      'Content-Type': 'application/json',
    },
    ...(body && { body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Canvas LMS API error (${response.status}): ${error}`)
  }
  return response.json()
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

const listCoursesAction = createAction({
  name: 'list_courses',
  displayName: 'List Courses',
  description: 'List all courses for the authenticated user',
  requireAuth: true,
  props: {
    enrollmentState: Property.StaticDropdown({
      displayName: 'Enrollment State',
      required: false,
      defaultValue: 'active',
      options: {
        options: [
          { label: 'Active', value: 'active' },
          { label: 'Completed', value: 'completed' },
          { label: 'Invited or Pending', value: 'invited_or_pending' },
        ],
      },
    }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 10 }),
  },
  async run(context) {
    const { enrollmentState, perPage } = context.propsValue as unknown as { enrollmentState?: string; perPage?: number }
    const auth = context.auth as unknown as { baseUrl: string; accessToken: string }
    const params = new URLSearchParams()
    if (enrollmentState) params.set('enrollment_state', enrollmentState)
    params.set('per_page', String(perPage ?? 10))
    return canvasRequest(auth, `/courses?${params}`)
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
    const auth = context.auth as unknown as { baseUrl: string; accessToken: string }
    return canvasRequest(auth, `/courses/${courseId}`)
  },
})

const listAssignmentsAction = createAction({
  name: 'list_assignments',
  displayName: 'List Assignments',
  description: 'List all assignments for a course',
  requireAuth: true,
  props: {
    courseId: Property.ShortText({ displayName: 'Course ID', required: true }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 10 }),
  },
  async run(context) {
    const { courseId, perPage } = context.propsValue as unknown as { courseId: string; perPage?: number }
    const auth = context.auth as unknown as { baseUrl: string; accessToken: string }
    return canvasRequest(auth, `/courses/${courseId}/assignments?per_page=${perPage ?? 10}`)
  },
})

const listStudentsAction = createAction({
  name: 'list_students',
  displayName: 'List Students',
  description: 'List all students enrolled in a course',
  requireAuth: true,
  props: {
    courseId: Property.ShortText({ displayName: 'Course ID', required: true }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 10 }),
  },
  async run(context) {
    const { courseId, perPage } = context.propsValue as unknown as { courseId: string; perPage?: number }
    const auth = context.auth as unknown as { baseUrl: string; accessToken: string }
    return canvasRequest(auth, `/courses/${courseId}/users?enrollment_type[]=student&per_page=${perPage ?? 10}`)
  },
})

const createCourseAction = createAction({
  name: 'create_course',
  displayName: 'Create Course',
  description: 'Create a Canvas course in an account.',
  requireAuth: true,
  props: {
    accountId: Property.ShortText({ displayName: 'Account ID', required: true }),
    name: Property.ShortText({ displayName: 'Course Name', required: true }),
    courseCode: Property.ShortText({ displayName: 'Course Code', required: false }),
    sisCourseId: Property.ShortText({ displayName: 'SIS Course ID', required: false }),
    additionalFields: Property.Json({ displayName: 'Additional Course Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { accountId: string; name: string; courseCode?: string; sisCourseId?: string; additionalFields?: unknown }
    const auth = context.auth as unknown as { baseUrl: string; accessToken: string }
    return canvasRequest(auth, `/accounts/${encodeURIComponent(props.accountId)}/courses`, 'POST', {
      course: {
        name: props.name,
        ...(props.courseCode ? { course_code: props.courseCode } : {}),
        ...(props.sisCourseId ? { sis_course_id: props.sisCourseId } : {}),
        ...jsonObject(props.additionalFields, 'Additional Course Fields'),
      },
    })
  },
})

const updateCourseAction = createAction({
  name: 'update_course',
  displayName: 'Update Course',
  description: 'Update Canvas course fields.',
  requireAuth: true,
  props: {
    courseId: Property.ShortText({ displayName: 'Course ID', required: true }),
    fields: Property.Json({ displayName: 'Course Fields', description: 'Canvas course fields such as name, course_code, start_at, end_at, or offer.', required: true }),
  },
  async run(context) {
    const { courseId, fields } = context.propsValue as unknown as { courseId: string; fields: unknown }
    const auth = context.auth as unknown as { baseUrl: string; accessToken: string }
    return canvasRequest(auth, `/courses/${encodeURIComponent(courseId)}`, 'PUT', { course: jsonObject(fields, 'Course Fields') })
  },
})

const deleteCourseAction = createAction({
  name: 'delete_course',
  displayName: 'Delete or Conclude Course',
  description: 'Delete or conclude a Canvas course.',
  requireAuth: true,
  props: {
    courseId: Property.ShortText({ displayName: 'Course ID', required: true }),
    event: Property.StaticDropdown({
      displayName: 'Event',
      required: true,
      defaultValue: 'delete',
      options: { options: [{ label: 'Delete', value: 'delete' }, { label: 'Conclude', value: 'conclude' }] },
    }),
  },
  async run(context) {
    const { courseId, event } = context.propsValue as unknown as { courseId: string; event: string }
    const auth = context.auth as unknown as { baseUrl: string; accessToken: string }
    return canvasRequest(auth, `/courses/${encodeURIComponent(courseId)}?event=${encodeURIComponent(event)}`, 'DELETE')
  },
})

const createAssignmentAction = createAction({
  name: 'create_assignment',
  displayName: 'Create Assignment',
  description: 'Create an assignment in a Canvas course.',
  requireAuth: true,
  props: {
    courseId: Property.ShortText({ displayName: 'Course ID', required: true }),
    name: Property.ShortText({ displayName: 'Assignment Name', required: true }),
    pointsPossible: Property.Number({ displayName: 'Points Possible', required: false }),
    dueAt: Property.ShortText({ displayName: 'Due At', description: 'ISO 8601 timestamp.', required: false }),
    additionalFields: Property.Json({ displayName: 'Additional Assignment Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { courseId: string; name: string; pointsPossible?: number; dueAt?: string; additionalFields?: unknown }
    const auth = context.auth as unknown as { baseUrl: string; accessToken: string }
    return canvasRequest(auth, `/courses/${encodeURIComponent(props.courseId)}/assignments`, 'POST', {
      assignment: {
        name: props.name,
        ...(props.pointsPossible !== undefined ? { points_possible: props.pointsPossible } : {}),
        ...(props.dueAt ? { due_at: props.dueAt } : {}),
        ...jsonObject(props.additionalFields, 'Additional Assignment Fields'),
      },
    })
  },
})

const updateAssignmentAction = createAction({
  name: 'update_assignment',
  displayName: 'Update Assignment',
  description: 'Update assignment fields in a Canvas course.',
  requireAuth: true,
  props: {
    courseId: Property.ShortText({ displayName: 'Course ID', required: true }),
    assignmentId: Property.ShortText({ displayName: 'Assignment ID', required: true }),
    fields: Property.Json({ displayName: 'Assignment Fields', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { courseId: string; assignmentId: string; fields: unknown }
    const auth = context.auth as unknown as { baseUrl: string; accessToken: string }
    return canvasRequest(auth, `/courses/${encodeURIComponent(props.courseId)}/assignments/${encodeURIComponent(props.assignmentId)}`, 'PUT', {
      assignment: jsonObject(props.fields, 'Assignment Fields'),
    })
  },
})

const deleteAssignmentAction = createAction({
  name: 'delete_assignment',
  displayName: 'Delete Assignment',
  description: 'Delete an assignment from a Canvas course.',
  requireAuth: true,
  props: {
    courseId: Property.ShortText({ displayName: 'Course ID', required: true }),
    assignmentId: Property.ShortText({ displayName: 'Assignment ID', required: true }),
  },
  async run(context) {
    const { courseId, assignmentId } = context.propsValue as unknown as { courseId: string; assignmentId: string }
    const auth = context.auth as unknown as { baseUrl: string; accessToken: string }
    return canvasRequest(auth, `/courses/${encodeURIComponent(courseId)}/assignments/${encodeURIComponent(assignmentId)}`, 'DELETE')
  },
})

const createEnrollmentAction = createAction({
  name: 'create_enrollment',
  displayName: 'Create Enrollment',
  description: 'Enroll a user in a Canvas course.',
  requireAuth: true,
  props: {
    courseId: Property.ShortText({ displayName: 'Course ID', required: true }),
    userId: Property.ShortText({ displayName: 'User ID', required: true }),
    type: Property.StaticDropdown({
      displayName: 'Enrollment Type',
      required: true,
      defaultValue: 'StudentEnrollment',
      options: { options: [
        { label: 'Student', value: 'StudentEnrollment' },
        { label: 'Teacher', value: 'TeacherEnrollment' },
        { label: 'TA', value: 'TaEnrollment' },
        { label: 'Observer', value: 'ObserverEnrollment' },
        { label: 'Designer', value: 'DesignerEnrollment' },
      ] },
    }),
    enrollmentState: Property.StaticDropdown({
      displayName: 'Enrollment State',
      required: false,
      defaultValue: 'active',
      options: { options: [{ label: 'Active', value: 'active' }, { label: 'Invited', value: 'invited' }] },
    }),
    sectionId: Property.ShortText({ displayName: 'Section ID', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { courseId: string; userId: string; type: string; enrollmentState?: string; sectionId?: string }
    const auth = context.auth as unknown as { baseUrl: string; accessToken: string }
    return canvasRequest(auth, `/courses/${encodeURIComponent(props.courseId)}/enrollments`, 'POST', {
      enrollment: {
        user_id: props.userId,
        type: props.type,
        enrollment_state: props.enrollmentState ?? 'active',
        ...(props.sectionId ? { course_section_id: props.sectionId } : {}),
      },
    })
  },
})

const deleteEnrollmentAction = createAction({
  name: 'delete_enrollment',
  displayName: 'Delete or Conclude Enrollment',
  description: 'Delete, conclude, deactivate, or mark an enrollment inactive.',
  requireAuth: true,
  props: {
    courseId: Property.ShortText({ displayName: 'Course ID', required: true }),
    enrollmentId: Property.ShortText({ displayName: 'Enrollment ID', required: true }),
    task: Property.StaticDropdown({
      displayName: 'Task',
      required: true,
      defaultValue: 'delete',
      options: { options: [
        { label: 'Delete', value: 'delete' },
        { label: 'Conclude', value: 'conclude' },
        { label: 'Deactivate', value: 'deactivate' },
        { label: 'Inactivate', value: 'inactivate' },
      ] },
    }),
  },
  async run(context) {
    const { courseId, enrollmentId, task } = context.propsValue as unknown as { courseId: string; enrollmentId: string; task: string }
    const auth = context.auth as unknown as { baseUrl: string; accessToken: string }
    return canvasRequest(auth, `/courses/${encodeURIComponent(courseId)}/enrollments/${encodeURIComponent(enrollmentId)}?task=${encodeURIComponent(task)}`, 'DELETE')
  },
})

const gradeSubmissionAction = createAction({
  name: 'grade_submission',
  displayName: 'Grade Submission',
  description: 'Grade or comment on a student assignment submission.',
  requireAuth: true,
  props: {
    courseId: Property.ShortText({ displayName: 'Course ID', required: true }),
    assignmentId: Property.ShortText({ displayName: 'Assignment ID', required: true }),
    userId: Property.ShortText({ displayName: 'User ID', required: true }),
    postedGrade: Property.ShortText({ displayName: 'Posted Grade', required: false }),
    textComment: Property.LongText({ displayName: 'Text Comment', required: false }),
    additionalFields: Property.Json({ displayName: 'Additional Submission Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { courseId: string; assignmentId: string; userId: string; postedGrade?: string; textComment?: string; additionalFields?: unknown }
    const auth = context.auth as unknown as { baseUrl: string; accessToken: string }
    const submission = {
      ...(props.postedGrade ? { posted_grade: props.postedGrade } : {}),
      ...jsonObject(props.additionalFields, 'Additional Submission Fields'),
    }
    return canvasRequest(auth, `/courses/${encodeURIComponent(props.courseId)}/assignments/${encodeURIComponent(props.assignmentId)}/submissions/${encodeURIComponent(props.userId)}`, 'PUT', {
      ...(Object.keys(submission).length ? { submission } : {}),
      ...(props.textComment ? { comment: { text_comment: props.textComment } } : {}),
    })
  },
})

export const canvasLms = createPiece({
  displayName: 'Canvas LMS',
  description: 'Learning management system for education and training',
  logoUrl: 'https://weavz.io/integrations/canvas-lms.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'Your Canvas LMS credentials',
    required: true,
    props: {
      baseUrl: Property.ShortText({ displayName: 'Canvas Base URL', description: 'e.g., https://yourschool.instructure.com', required: true }),
      accessToken: PieceAuth.SecretText({ displayName: 'Access Token', description: 'Your Canvas API access token', required: true }),
    },
  }),
  actions: [
    listCoursesAction,
    getCourseAction,
    listAssignmentsAction,
    listStudentsAction,
    createCourseAction,
    updateCourseAction,
    deleteCourseAction,
    createAssignmentAction,
    updateAssignmentAction,
    deleteAssignmentAction,
    createEnrollmentAction,
    deleteEnrollmentAction,
    gradeSubmissionAction,
  ],
  triggers: [],
})
