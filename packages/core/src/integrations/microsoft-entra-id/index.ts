import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type JsonObject = Record<string, unknown>

type GraphAuthShape = {
  access_token?: string
  accessToken?: string
  secret_text?: string
  props?: {
    access_token?: string
    accessToken?: string
    secret_text?: string
    tenantId?: string
  }
}

const GRAPH_BASE = 'https://graph.microsoft.com/v1.0'
const GRAPH_HOST = 'graph.microsoft.com'
const DELETE_CONFIRMATION = 'DELETE'
const CREATE_USER_CONFIRMATION = 'CREATE_USER'

const microsoftEntraIdAuth = PieceAuth.OAuth2({
  displayName: 'Microsoft Entra ID OAuth2',
  description: 'Connect a Microsoft Entra ID tenant through Microsoft Graph delegated permissions. Admin consent may be required for directory, user, group, and application reads or writes.',
  props: {
    tenantId: Property.ShortText({
      displayName: 'Tenant ID',
      description: 'Microsoft Entra tenant ID, tenant domain, organizations, or common for multitenant sign-in.',
      defaultValue: 'common',
      required: true,
    }),
  },
  required: true,
  authUrl: 'https://login.microsoftonline.com/{tenantId}/oauth2/v2.0/authorize',
  tokenUrl: 'https://login.microsoftonline.com/{tenantId}/oauth2/v2.0/token',
  scope: [
    'openid',
    'email',
    'profile',
    'offline_access',
    'User.Read',
    'User.Read.All',
    'User.ReadWrite.All',
    'Group.Read.All',
    'Group.ReadWrite.All',
    'Directory.Read.All',
    'Application.Read.All',
  ],
  prompt: 'omit',
})

function graphToken(auth: unknown): string {
  if (typeof auth === 'string') return auth
  const value = auth as GraphAuthShape | undefined
  const token = value?.props?.access_token
    ?? value?.props?.accessToken
    ?? value?.props?.secret_text
    ?? value?.access_token
    ?? value?.accessToken
    ?? value?.secret_text
  if (!token) throw new Error('Microsoft Graph access token is missing.')
  return token
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function csvList(value: unknown): string[] | undefined {
  if (!hasValue(value)) return undefined
  return String(value).split(/[\n,]/).map(item => item.trim()).filter(Boolean)
}

function cleanBody(body: JsonObject): JsonObject {
  const cleaned: JsonObject = {}
  for (const [key, value] of Object.entries(body)) {
    if (!hasValue(value)) continue
    if (Array.isArray(value) && value.length === 0) continue
    cleaned[key] = value
  }
  return cleaned
}

function appendQuery(path: string, queryParams?: JsonObject): string {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(queryParams ?? {})) {
    if (!hasValue(value)) continue
    if (Array.isArray(value)) query.set(key, value.map(item => String(item)).join(','))
    else query.set(key, String(value))
  }
  const qs = query.toString()
  if (!qs) return path
  return `${path}${path.includes('?') ? '&' : '?'}${qs}`
}

function graphUrl(path: string, queryParams?: JsonObject): URL {
  const relativePath = path.startsWith('/') ? path : `/${path}`
  const normalized = path.startsWith('http')
    ? path
    : relativePath.startsWith('/v1.0/') || relativePath === '/v1.0'
      ? `https://${GRAPH_HOST}${relativePath}`
      : `${GRAPH_BASE}${relativePath}`
  const url = new URL(normalized)
  if (url.hostname !== GRAPH_HOST) throw new Error('Microsoft Graph calls must target graph.microsoft.com.')
  if (!url.pathname.startsWith('/v1.0/') && url.pathname !== '/v1.0') {
    throw new Error('Microsoft Entra ID calls in this connector must target Microsoft Graph v1.0.')
  }
  const queryPath = appendQuery(`${url.pathname}${url.search}`, queryParams)
  return new URL(`${url.origin}${queryPath}`)
}

async function readBody(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return { success: true, status: response.status }
  const contentType = response.headers.get('content-type') ?? ''
  if (contentType.includes('application/json') || contentType.includes('+json')) {
    try {
      return JSON.parse(text)
    } catch {
      return text
    }
  }
  return text
}

function retryAfterMs(response: Response, attempt: number): number {
  const retryAfter = response.headers.get('retry-after')
  if (retryAfter) {
    const seconds = Number(retryAfter)
    if (Number.isFinite(seconds)) return Math.min(seconds * 1000, 5000)
    const dateMs = Date.parse(retryAfter)
    if (Number.isFinite(dateMs)) return Math.min(Math.max(dateMs - Date.now(), 0), 5000)
  }
  return Math.min(500 * (2 ** attempt), 5000)
}

async function wait(ms: number): Promise<void> {
  await new Promise(resolve => setTimeout(resolve, ms))
}

async function graphRequest(token: string, path: string, method = 'GET', body?: unknown, queryParams?: JsonObject, consistencyLevel?: boolean): Promise<unknown> {
  const normalizedMethod = method.toUpperCase()
  const hasBody = body !== undefined && !['GET', 'HEAD'].includes(normalizedMethod)
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const response = await fetch(graphUrl(path, queryParams).toString(), {
      method: normalizedMethod,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
        ...(hasBody ? { 'Content-Type': 'application/json' } : {}),
        ...(consistencyLevel ? { ConsistencyLevel: 'eventual' } : {}),
      },
      ...(hasBody ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}),
    })
    const data = await readBody(response)
    if (response.ok) return data
    if (attempt < 2 && ['GET', 'HEAD', 'DELETE'].includes(normalizedMethod) && [429, 503, 504].includes(response.status)) {
      await wait(retryAfterMs(response, attempt))
      continue
    }
    throw new Error(`Microsoft Graph API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  }
  throw new Error('Microsoft Graph API request failed after retries.')
}

function tokenFromContext(context: { auth: unknown }): string {
  return graphToken(context.auth)
}

function listQuery(props: {
  select?: string
  filter?: string
  search?: string
  orderBy?: string
  top?: number
  count?: boolean
}): { query: JsonObject; consistency: boolean } {
  const consistency = hasValue(props.search) || props.count === true || (hasValue(props.filter) && hasValue(props.orderBy))
  return {
    consistency,
    query: cleanBody({
      $select: props.select,
      $filter: props.filter,
      $search: props.search,
      $orderby: props.orderBy,
      $top: Math.min(Math.max(props.top ?? 25, 1), 999),
      $count: props.count === true ? true : undefined,
    }),
  }
}

const listUsersAction = createAction({
  name: 'list_users',
  displayName: 'List Users',
  description: 'List Microsoft Entra ID users through Microsoft Graph v1.0.',
  requireAuth: true,
  props: {
    select: Property.ShortText({ displayName: '$select', description: 'Comma-separated properties to return.', required: false }),
    filter: Property.ShortText({ displayName: '$filter', required: false }),
    search: Property.ShortText({ displayName: '$search', description: 'Microsoft Graph search expression, for example "displayName:Alex".', required: false }),
    orderBy: Property.ShortText({ displayName: '$orderby', required: false }),
    count: Property.Checkbox({ displayName: 'Include Count', required: false, defaultValue: false }),
    top: Property.Number({ displayName: 'Top', required: false, defaultValue: 25 }),
    nextLink: Property.LongText({ displayName: 'Next Link', description: 'Optional @odata.nextLink from a previous Microsoft Graph response.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      select?: string; filter?: string; search?: string; orderBy?: string; count?: boolean; top?: number; nextLink?: string
    }
    if (props.nextLink) return graphRequest(tokenFromContext(context), props.nextLink)
    const { query, consistency } = listQuery(props)
    return graphRequest(tokenFromContext(context), '/users', 'GET', undefined, query, consistency)
  },
})

const getUserAction = createAction({
  name: 'get_user',
  displayName: 'Get User',
  description: 'Retrieve one Entra ID user by ID or user principal name.',
  requireAuth: true,
  props: {
    userId: Property.ShortText({ displayName: 'User ID or UPN', required: true }),
    select: Property.ShortText({ displayName: '$select', required: false }),
  },
  async run(context) {
    const { userId, select } = context.propsValue as unknown as { userId: string; select?: string }
    return graphRequest(tokenFromContext(context), `/users/${encodeURIComponent(userId)}`, 'GET', undefined, cleanBody({ $select: select }))
  },
})

const createUserAction = createAction({
  name: 'create_user',
  displayName: 'Create User',
  description: 'Create a Microsoft Entra ID user. Requires exact confirmation because a password profile is supplied.',
  requireAuth: true,
  props: {
    userPrincipalName: Property.ShortText({ displayName: 'User Principal Name', required: true }),
    displayName: Property.ShortText({ displayName: 'Display Name', required: true }),
    mailNickname: Property.ShortText({ displayName: 'Mail Nickname', required: true }),
    password: Property.ShortText({ displayName: 'Temporary Password', required: true }),
    forceChangePasswordNextSignIn: Property.Checkbox({ displayName: 'Force Password Change Next Sign-In', required: false, defaultValue: true }),
    accountEnabled: Property.Checkbox({ displayName: 'Account Enabled', required: false, defaultValue: true }),
    givenName: Property.ShortText({ displayName: 'Given Name', required: false }),
    surname: Property.ShortText({ displayName: 'Surname', required: false }),
    usageLocation: Property.ShortText({ displayName: 'Usage Location', description: 'Two-letter country code, for example US.', required: false }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: `Type ${CREATE_USER_CONFIRMATION} to create the user.`, required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      userPrincipalName: string
      displayName: string
      mailNickname: string
      password: string
      forceChangePasswordNextSignIn?: boolean
      accountEnabled?: boolean
      givenName?: string
      surname?: string
      usageLocation?: string
      confirmation: string
    }
    if (props.confirmation !== CREATE_USER_CONFIRMATION) throw new Error(`Type ${CREATE_USER_CONFIRMATION} to create this Entra ID user.`)
    return graphRequest(tokenFromContext(context), '/users', 'POST', cleanBody({
      accountEnabled: props.accountEnabled !== false,
      displayName: props.displayName,
      mailNickname: props.mailNickname,
      userPrincipalName: props.userPrincipalName,
      givenName: props.givenName,
      surname: props.surname,
      usageLocation: props.usageLocation,
      passwordProfile: {
        forceChangePasswordNextSignIn: props.forceChangePasswordNextSignIn !== false,
        password: props.password,
      },
    }))
  },
})

const updateUserAction = createAction({
  name: 'update_user',
  displayName: 'Update User',
  description: 'Update common Microsoft Entra ID user profile fields.',
  requireAuth: true,
  props: {
    userId: Property.ShortText({ displayName: 'User ID or UPN', required: true }),
    displayName: Property.ShortText({ displayName: 'Display Name', required: false }),
    givenName: Property.ShortText({ displayName: 'Given Name', required: false }),
    surname: Property.ShortText({ displayName: 'Surname', required: false }),
    jobTitle: Property.ShortText({ displayName: 'Job Title', required: false }),
    department: Property.ShortText({ displayName: 'Department', required: false }),
    officeLocation: Property.ShortText({ displayName: 'Office Location', required: false }),
    mobilePhone: Property.ShortText({ displayName: 'Mobile Phone', required: false }),
    businessPhones: Property.LongText({ displayName: 'Business Phones', description: 'Comma- or newline-separated phone numbers.', required: false }),
    usageLocation: Property.ShortText({ displayName: 'Usage Location', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      userId: string
      displayName?: string
      givenName?: string
      surname?: string
      jobTitle?: string
      department?: string
      officeLocation?: string
      mobilePhone?: string
      businessPhones?: string
      usageLocation?: string
    }
    return graphRequest(tokenFromContext(context), `/users/${encodeURIComponent(props.userId)}`, 'PATCH', cleanBody({
      displayName: props.displayName,
      givenName: props.givenName,
      surname: props.surname,
      jobTitle: props.jobTitle,
      department: props.department,
      officeLocation: props.officeLocation,
      mobilePhone: props.mobilePhone,
      businessPhones: csvList(props.businessPhones),
      usageLocation: props.usageLocation,
    }))
  },
})

const deleteUserAction = createAction({
  name: 'delete_user',
  displayName: 'Delete User',
  description: 'Delete an Entra ID user. Requires exact confirmation.',
  requireAuth: true,
  props: {
    userId: Property.ShortText({ displayName: 'User ID or UPN', required: true }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: `Type ${DELETE_CONFIRMATION} to delete the user.`, required: true }),
  },
  async run(context) {
    const { userId, confirmation } = context.propsValue as unknown as { userId: string; confirmation: string }
    if (confirmation !== DELETE_CONFIRMATION) throw new Error(`Type ${DELETE_CONFIRMATION} to delete this Entra ID user.`)
    return graphRequest(tokenFromContext(context), `/users/${encodeURIComponent(userId)}`, 'DELETE')
  },
})

const listGroupsAction = createAction({
  name: 'list_groups',
  displayName: 'List Groups',
  description: 'List Microsoft Entra ID groups.',
  requireAuth: true,
  props: {
    select: Property.ShortText({ displayName: '$select', required: false }),
    filter: Property.ShortText({ displayName: '$filter', required: false }),
    search: Property.ShortText({ displayName: '$search', required: false }),
    orderBy: Property.ShortText({ displayName: '$orderby', required: false }),
    count: Property.Checkbox({ displayName: 'Include Count', required: false, defaultValue: false }),
    top: Property.Number({ displayName: 'Top', required: false, defaultValue: 25 }),
    nextLink: Property.LongText({ displayName: 'Next Link', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      select?: string; filter?: string; search?: string; orderBy?: string; count?: boolean; top?: number; nextLink?: string
    }
    if (props.nextLink) return graphRequest(tokenFromContext(context), props.nextLink)
    const { query, consistency } = listQuery(props)
    return graphRequest(tokenFromContext(context), '/groups', 'GET', undefined, query, consistency)
  },
})

const getGroupAction = createAction({
  name: 'get_group',
  displayName: 'Get Group',
  description: 'Retrieve one Entra ID group by ID.',
  requireAuth: true,
  props: {
    groupId: Property.ShortText({ displayName: 'Group ID', required: true }),
    select: Property.ShortText({ displayName: '$select', required: false }),
  },
  async run(context) {
    const { groupId, select } = context.propsValue as unknown as { groupId: string; select?: string }
    return graphRequest(tokenFromContext(context), `/groups/${encodeURIComponent(groupId)}`, 'GET', undefined, cleanBody({ $select: select }))
  },
})

const createSecurityGroupAction = createAction({
  name: 'create_security_group',
  displayName: 'Create Security Group',
  description: 'Create a mail-disabled Microsoft Entra ID security group.',
  requireAuth: true,
  props: {
    displayName: Property.ShortText({ displayName: 'Display Name', required: true }),
    mailNickname: Property.ShortText({ displayName: 'Mail Nickname', required: true }),
    description: Property.LongText({ displayName: 'Description', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { displayName: string; mailNickname: string; description?: string }
    return graphRequest(tokenFromContext(context), '/groups', 'POST', cleanBody({
      displayName: props.displayName,
      mailNickname: props.mailNickname,
      description: props.description,
      mailEnabled: false,
      securityEnabled: true,
      groupTypes: [],
    }))
  },
})

const updateGroupAction = createAction({
  name: 'update_group',
  displayName: 'Update Group',
  description: 'Update common Microsoft Entra ID group fields.',
  requireAuth: true,
  props: {
    groupId: Property.ShortText({ displayName: 'Group ID', required: true }),
    displayName: Property.ShortText({ displayName: 'Display Name', required: false }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    mailNickname: Property.ShortText({ displayName: 'Mail Nickname', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { groupId: string; displayName?: string; description?: string; mailNickname?: string }
    return graphRequest(tokenFromContext(context), `/groups/${encodeURIComponent(props.groupId)}`, 'PATCH', cleanBody({
      displayName: props.displayName,
      description: props.description,
      mailNickname: props.mailNickname,
    }))
  },
})

const deleteGroupAction = createAction({
  name: 'delete_group',
  displayName: 'Delete Group',
  description: 'Delete an Entra ID group. Requires exact confirmation.',
  requireAuth: true,
  props: {
    groupId: Property.ShortText({ displayName: 'Group ID', required: true }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: `Type ${DELETE_CONFIRMATION} to delete the group.`, required: true }),
  },
  async run(context) {
    const { groupId, confirmation } = context.propsValue as unknown as { groupId: string; confirmation: string }
    if (confirmation !== DELETE_CONFIRMATION) throw new Error(`Type ${DELETE_CONFIRMATION} to delete this Entra ID group.`)
    return graphRequest(tokenFromContext(context), `/groups/${encodeURIComponent(groupId)}`, 'DELETE')
  },
})

const listGroupMembersAction = createAction({
  name: 'list_group_members',
  displayName: 'List Group Members',
  description: 'List members of an Entra ID group.',
  requireAuth: true,
  props: {
    groupId: Property.ShortText({ displayName: 'Group ID', required: true }),
    select: Property.ShortText({ displayName: '$select', required: false }),
    top: Property.Number({ displayName: 'Top', required: false, defaultValue: 25 }),
    nextLink: Property.LongText({ displayName: 'Next Link', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { groupId: string; select?: string; top?: number; nextLink?: string }
    if (props.nextLink) return graphRequest(tokenFromContext(context), props.nextLink)
    return graphRequest(tokenFromContext(context), `/groups/${encodeURIComponent(props.groupId)}/members`, 'GET', undefined, cleanBody({
      $select: props.select,
      $top: Math.min(Math.max(props.top ?? 25, 1), 999),
    }))
  },
})

const addGroupMemberAction = createAction({
  name: 'add_group_member',
  displayName: 'Add Group Member',
  description: 'Add a user, group, service principal, or device directory object to an Entra ID group.',
  requireAuth: true,
  props: {
    groupId: Property.ShortText({ displayName: 'Group ID', required: true }),
    directoryObjectId: Property.ShortText({ displayName: 'Directory Object ID', required: true }),
  },
  async run(context) {
    const { groupId, directoryObjectId } = context.propsValue as unknown as { groupId: string; directoryObjectId: string }
    return graphRequest(tokenFromContext(context), `/groups/${encodeURIComponent(groupId)}/members/$ref`, 'POST', {
      '@odata.id': `${GRAPH_BASE}/directoryObjects/${directoryObjectId}`,
    })
  },
})

const removeGroupMemberAction = createAction({
  name: 'remove_group_member',
  displayName: 'Remove Group Member',
  description: 'Remove a directory object from an Entra ID group. Requires exact confirmation.',
  requireAuth: true,
  props: {
    groupId: Property.ShortText({ displayName: 'Group ID', required: true }),
    directoryObjectId: Property.ShortText({ displayName: 'Directory Object ID', required: true }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: `Type ${DELETE_CONFIRMATION} to remove the group member.`, required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { groupId: string; directoryObjectId: string; confirmation: string }
    if (props.confirmation !== DELETE_CONFIRMATION) throw new Error(`Type ${DELETE_CONFIRMATION} to remove this group member.`)
    return graphRequest(tokenFromContext(context), `/groups/${encodeURIComponent(props.groupId)}/members/${encodeURIComponent(props.directoryObjectId)}/$ref`, 'DELETE')
  },
})

const listApplicationsAction = createAction({
  name: 'list_applications',
  displayName: 'List Applications',
  description: 'List Microsoft Entra application registrations.',
  requireAuth: true,
  props: {
    select: Property.ShortText({ displayName: '$select', required: false }),
    filter: Property.ShortText({ displayName: '$filter', required: false }),
    search: Property.ShortText({ displayName: '$search', required: false }),
    orderBy: Property.ShortText({ displayName: '$orderby', required: false }),
    count: Property.Checkbox({ displayName: 'Include Count', required: false, defaultValue: false }),
    top: Property.Number({ displayName: 'Top', required: false, defaultValue: 25 }),
    nextLink: Property.LongText({ displayName: 'Next Link', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      select?: string; filter?: string; search?: string; orderBy?: string; count?: boolean; top?: number; nextLink?: string
    }
    if (props.nextLink) return graphRequest(tokenFromContext(context), props.nextLink)
    const { query, consistency } = listQuery(props)
    return graphRequest(tokenFromContext(context), '/applications', 'GET', undefined, query, consistency)
  },
})

const getApplicationAction = createAction({
  name: 'get_application',
  displayName: 'Get Application',
  description: 'Retrieve one Microsoft Entra application registration by object ID.',
  requireAuth: true,
  props: {
    applicationObjectId: Property.ShortText({ displayName: 'Application Object ID', required: true }),
    select: Property.ShortText({ displayName: '$select', required: false }),
  },
  async run(context) {
    const { applicationObjectId, select } = context.propsValue as unknown as { applicationObjectId: string; select?: string }
    return graphRequest(tokenFromContext(context), `/applications/${encodeURIComponent(applicationObjectId)}`, 'GET', undefined, cleanBody({ $select: select }))
  },
})

const listServicePrincipalsAction = createAction({
  name: 'list_service_principals',
  displayName: 'List Service Principals',
  description: 'List Microsoft Entra service principals.',
  requireAuth: true,
  props: {
    select: Property.ShortText({ displayName: '$select', required: false }),
    filter: Property.ShortText({ displayName: '$filter', required: false }),
    search: Property.ShortText({ displayName: '$search', required: false }),
    orderBy: Property.ShortText({ displayName: '$orderby', required: false }),
    count: Property.Checkbox({ displayName: 'Include Count', required: false, defaultValue: false }),
    top: Property.Number({ displayName: 'Top', required: false, defaultValue: 25 }),
    nextLink: Property.LongText({ displayName: 'Next Link', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      select?: string; filter?: string; search?: string; orderBy?: string; count?: boolean; top?: number; nextLink?: string
    }
    if (props.nextLink) return graphRequest(tokenFromContext(context), props.nextLink)
    const { query, consistency } = listQuery(props)
    return graphRequest(tokenFromContext(context), '/servicePrincipals', 'GET', undefined, query, consistency)
  },
})

const getServicePrincipalAction = createAction({
  name: 'get_service_principal',
  displayName: 'Get Service Principal',
  description: 'Retrieve one Microsoft Entra service principal by object ID.',
  requireAuth: true,
  props: {
    servicePrincipalObjectId: Property.ShortText({ displayName: 'Service Principal Object ID', required: true }),
    select: Property.ShortText({ displayName: '$select', required: false }),
  },
  async run(context) {
    const { servicePrincipalObjectId, select } = context.propsValue as unknown as { servicePrincipalObjectId: string; select?: string }
    return graphRequest(tokenFromContext(context), `/servicePrincipals/${encodeURIComponent(servicePrincipalObjectId)}`, 'GET', undefined, cleanBody({ $select: select }))
  },
})

export const microsoftEntraId = createPiece({
  displayName: 'Microsoft Entra ID',
  description: 'Manage Microsoft Entra ID users, groups, applications, and service principals through Microsoft Graph.',
  logoUrl: 'https://www.microsoft.com/security/business/microsoft-entra',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: microsoftEntraIdAuth,
  actions: [
    listUsersAction,
    getUserAction,
    createUserAction,
    updateUserAction,
    deleteUserAction,
    listGroupsAction,
    getGroupAction,
    createSecurityGroupAction,
    updateGroupAction,
    deleteGroupAction,
    listGroupMembersAction,
    addGroupMemberAction,
    removeGroupMemberAction,
    listApplicationsAction,
    getApplicationAction,
    listServicePrincipalsAction,
    getServicePrincipalAction,
  ],
  triggers: [],
})
