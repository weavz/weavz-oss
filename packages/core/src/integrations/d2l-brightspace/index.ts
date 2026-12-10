import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { oauthAccessToken } from '../auth-helpers'

type JsonObject = Record<string, unknown>

type D2LAuth = {
  access_token?: string
  props?: {
    baseUrl?: string
    lpVersion?: string
    leVersion?: string
  }
}

function authProps(auth: unknown) {
  const value = auth as D2LAuth
  const props = value?.props ?? {}
  const baseUrl = String(props.baseUrl ?? '').replace(/\/+$/, '')
  if (!baseUrl) throw new Error('Brightspace base URL is required.')
  return {
    accessToken: oauthAccessToken(auth, 'Brightspace OAuth access token'),
    baseUrl,
    lpVersion: String(props.lpVersion || '1.49'),
    leVersion: String(props.leVersion || '1.82'),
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

async function d2lRequest(auth: unknown, product: 'lp' | 'le', path: string, method = 'GET', body?: unknown, query?: JsonObject) {
  const connection = authProps(auth)
  const version = product === 'lp' ? connection.lpVersion : connection.leVersion
  const response = await fetch(`${connection.baseUrl}/d2l/api/${product}/${version}${appendQuery(path, query)}`, {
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
  if (!response.ok) throw new Error(`Brightspace API error (${response.status}): ${text || response.statusText}`)
  return data
}

const getWhoamiAction = createAction({
  name: 'get_whoami',
  displayName: 'Get Current User',
  description: 'Get the Brightspace user represented by the OAuth connection.',
  requireAuth: true,
  props: {},
  async run(context) {
    return d2lRequest(context.auth, 'lp', '/users/whoami')
  },
})

const getCourseAction = createAction({
  name: 'get_course',
  displayName: 'Get Course',
  description: 'Get a Brightspace course offering by org unit ID.',
  requireAuth: true,
  props: {
    orgUnitId: Property.Number({ displayName: 'Org Unit ID', required: true }),
  },
  async run(context) {
    const { orgUnitId } = context.propsValue as { orgUnitId: number }
    return d2lRequest(context.auth, 'lp', `/courses/${encodeURIComponent(String(orgUnitId))}`)
  },
})

const createCourseAction = createAction({
  name: 'create_course',
  displayName: 'Create Course',
  description: 'Create a Brightspace course offering from official course fields.',
  requireAuth: true,
  props: {
    fields: Property.Json({ displayName: 'Course Fields', description: 'CourseOffering JSON accepted by Brightspace, including name, code, path, template, and semester fields.', required: true }),
  },
  async run(context) {
    const { fields } = context.propsValue as { fields: unknown }
    return d2lRequest(context.auth, 'lp', '/courses/', 'POST', jsonObject(fields, 'Course Fields'))
  },
})

const updateCourseAction = createAction({
  name: 'update_course',
  displayName: 'Update Course',
  description: 'Update Brightspace course offering fields.',
  requireAuth: true,
  props: {
    orgUnitId: Property.Number({ displayName: 'Org Unit ID', required: true }),
    fields: Property.Json({ displayName: 'Course Fields', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { orgUnitId: number; fields: unknown }
    return d2lRequest(context.auth, 'lp', `/courses/${encodeURIComponent(String(props.orgUnitId))}`, 'PUT', jsonObject(props.fields, 'Course Fields'))
  },
})

const deleteCourseAction = createAction({
  name: 'delete_course',
  displayName: 'Delete Course',
  description: 'Delete a Brightspace course offering by org unit ID.',
  requireAuth: true,
  props: {
    orgUnitId: Property.Number({ displayName: 'Org Unit ID', required: true }),
  },
  async run(context) {
    const { orgUnitId } = context.propsValue as { orgUnitId: number }
    return d2lRequest(context.auth, 'lp', `/courses/${encodeURIComponent(String(orgUnitId))}`, 'DELETE')
  },
})

const createUserAction = createAction({
  name: 'create_user',
  displayName: 'Create User',
  description: 'Create a Brightspace user.',
  requireAuth: true,
  props: {
    orgDefinedId: Property.ShortText({ displayName: 'Org Defined ID', required: true }),
    firstName: Property.ShortText({ displayName: 'First Name', required: true }),
    lastName: Property.ShortText({ displayName: 'Last Name', required: true }),
    userName: Property.ShortText({ displayName: 'Username', required: true }),
    roleId: Property.Number({ displayName: 'Role ID', required: true }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
    fields: Property.Json({ displayName: 'Additional User Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { orgDefinedId: string; firstName: string; lastName: string; userName: string; roleId: number; email?: string; fields?: unknown }
    return d2lRequest(context.auth, 'lp', '/users/', 'POST', {
      ...clean({
        OrgDefinedId: props.orgDefinedId,
        FirstName: props.firstName,
        LastName: props.lastName,
        UserName: props.userName,
        RoleId: props.roleId,
        Email: props.email,
      }),
      ...jsonObject(props.fields, 'Additional User Fields'),
    })
  },
})

const updateUserAction = createAction({
  name: 'update_user',
  displayName: 'Update User',
  description: 'Update data for a Brightspace user.',
  requireAuth: true,
  props: {
    userId: Property.Number({ displayName: 'User ID', required: true }),
    fields: Property.Json({ displayName: 'User Fields', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { userId: number; fields: unknown }
    return d2lRequest(context.auth, 'lp', `/users/${encodeURIComponent(String(props.userId))}`, 'PUT', jsonObject(props.fields, 'User Fields'))
  },
})

const listClasslistAction = createAction({
  name: 'list_classlist',
  displayName: 'List Classlist',
  description: 'List enrolled users in a Brightspace org unit using the paged classlist.',
  requireAuth: true,
  props: {
    orgUnitId: Property.Number({ displayName: 'Org Unit ID', required: true }),
    searchTerm: Property.ShortText({ displayName: 'Search Term', required: false }),
    roleId: Property.Number({ displayName: 'Role ID', required: false }),
    bookmark: Property.ShortText({ displayName: 'Bookmark', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { orgUnitId: number; searchTerm?: string; roleId?: number; bookmark?: string }
    return d2lRequest(context.auth, 'le', `/${encodeURIComponent(String(props.orgUnitId))}/classlist/paged/`, 'GET', undefined, clean({
      searchTerm: props.searchTerm,
      roleId: props.roleId,
      bookmark: props.bookmark,
    }))
  },
})

const enrollUserAction = createAction({
  name: 'enroll_user',
  displayName: 'Enroll User',
  description: 'Create a Brightspace enrollment in an org unit.',
  requireAuth: true,
  props: {
    orgUnitId: Property.Number({ displayName: 'Org Unit ID', required: true }),
    userId: Property.Number({ displayName: 'User ID', required: true }),
    roleId: Property.Number({ displayName: 'Role ID', required: true }),
    sendEnrollmentEmail: Property.Checkbox({ displayName: 'Send Enrollment Email', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { orgUnitId: number; userId: number; roleId: number; sendEnrollmentEmail?: boolean }
    return d2lRequest(context.auth, 'lp', '/enrollments/', 'POST', {
      OrgUnitId: props.orgUnitId,
      UserId: props.userId,
      RoleId: props.roleId,
      SendEnrollmentEmail: props.sendEnrollmentEmail === true,
    })
  },
})

const unenrollUserAction = createAction({
  name: 'unenroll_user',
  displayName: 'Unenroll User',
  description: 'Delete a user enrollment from a Brightspace org unit.',
  requireAuth: true,
  props: {
    orgUnitId: Property.Number({ displayName: 'Org Unit ID', required: true }),
    userId: Property.Number({ displayName: 'User ID', required: true }),
  },
  async run(context) {
    const { orgUnitId, userId } = context.propsValue as { orgUnitId: number; userId: number }
    return d2lRequest(context.auth, 'lp', `/enrollments/orgUnits/${encodeURIComponent(String(orgUnitId))}/users/${encodeURIComponent(String(userId))}`, 'DELETE')
  },
})

const listGradeObjectsAction = createAction({
  name: 'list_grade_objects',
  displayName: 'List Grade Objects',
  description: 'List grade objects for a Brightspace org unit.',
  requireAuth: true,
  props: {
    orgUnitId: Property.Number({ displayName: 'Org Unit ID', required: true }),
  },
  async run(context) {
    const { orgUnitId } = context.propsValue as { orgUnitId: number }
    return d2lRequest(context.auth, 'le', `/${encodeURIComponent(String(orgUnitId))}/grades/`)
  },
})

const updateGradeValueAction = createAction({
  name: 'update_grade_value',
  displayName: 'Update Grade Value',
  description: 'Provide a Brightspace grade value for a user.',
  requireAuth: true,
  props: {
    orgUnitId: Property.Number({ displayName: 'Org Unit ID', required: true }),
    gradeObjectId: Property.Number({ displayName: 'Grade Object ID', required: true }),
    userId: Property.Number({ displayName: 'User ID', required: true }),
    gradeValue: Property.Json({ displayName: 'Grade Value', description: 'IncomingGradeValue JSON, such as DisplayedGrade or PointsNumerator.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { orgUnitId: number; gradeObjectId: number; userId: number; gradeValue: unknown }
    return d2lRequest(
      context.auth,
      'le',
      `/${encodeURIComponent(String(props.orgUnitId))}/grades/${encodeURIComponent(String(props.gradeObjectId))}/values/${encodeURIComponent(String(props.userId))}`,
      'PUT',
      jsonObject(props.gradeValue, 'Grade Value'),
    )
  },
})

const listContentRootAction = createAction({
  name: 'list_content_root',
  displayName: 'List Content Root',
  description: 'List root course content modules and topics for a Brightspace org unit.',
  requireAuth: true,
  props: {
    orgUnitId: Property.Number({ displayName: 'Org Unit ID', required: true }),
  },
  async run(context) {
    const { orgUnitId } = context.propsValue as { orgUnitId: number }
    return d2lRequest(context.auth, 'le', `/${encodeURIComponent(String(orgUnitId))}/content/root/`)
  },
})

const d2lBrightspaceAuth = PieceAuth.OAuth2({
  displayName: 'Brightspace OAuth2',
  description: 'Connect Brightspace with OAuth2 authorization-code access. Register required scopes in Brightspace Manage Extensibility.',
  required: true,
  props: {
    baseUrl: Property.ShortText({ displayName: 'Brightspace Base URL', description: 'For example https://school.brightspace.com', required: true }),
    lpVersion: Property.ShortText({ displayName: 'LP API Version', description: 'Defaults to 1.49.', required: false }),
    leVersion: Property.ShortText({ displayName: 'LE API Version', description: 'Defaults to 1.82.', required: false }),
  },
  authUrl: 'https://auth.brightspace.com/oauth2/auth',
  tokenUrl: 'https://auth.brightspace.com/core/connect/token',
  scope: [
    'users:userdata:read',
    'users:userdata:create',
    'users:userdata:update',
    'enrollment:orgunit:read',
    'enrollment:orgunit:create',
    'enrollment:orgunit:delete',
    'grades:gradeobjects:read',
    'grades:gradevalues:write',
    'content:modules:read',
    'content:topics:read',
    'content:file:read',
    'managecourses:course:read',
    'managecourses:course:create',
    'managecourses:course:update',
    'managecourses:course:delete',
  ],
})

export const d2lBrightspace = createPiece({
  displayName: 'D2L Brightspace',
  description: 'Learning platform APIs for users, courses, enrollments, grades, and content.',
  logoUrl: 'https://weavz.io/integrations/d2l-brightspace.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: d2lBrightspaceAuth,
  actions: [
    getWhoamiAction,
    getCourseAction,
    createCourseAction,
    updateCourseAction,
    deleteCourseAction,
    createUserAction,
    updateUserAction,
    listClasslistAction,
    enrollUserAction,
    unenrollUserAction,
    listGradeObjectsAction,
    updateGradeValueAction,
    listContentRootAction,
  ],
  triggers: [],
})
