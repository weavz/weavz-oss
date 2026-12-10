import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type JsonObject = Record<string, unknown>

const CLERK_BASE_URL = 'https://api.clerk.com/v1'
const CLERK_API_VERSION = '2026-05-12'
const DELETE_CONFIRMATION = 'DELETE'
const REVOKE_CONFIRMATION = 'REVOKE'

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function parseJsonObject(value: unknown, fieldName: string): JsonObject | undefined {
  if (!hasValue(value)) return undefined
  const parsed = typeof value === 'string' ? parseJson(value, fieldName) : value
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`${fieldName} must be a JSON object.`)
  }
  return parsed as JsonObject
}

function parseJson(value: string, fieldName: string): unknown {
  try {
    return JSON.parse(value)
  } catch {
    throw new Error(`${fieldName} must be valid JSON.`)
  }
}

function csvList(value: unknown): string[] | undefined {
  if (!hasValue(value)) return undefined
  return String(value)
    .split(/[\n,]/)
    .map(item => item.trim())
    .filter(Boolean)
}

function appendQuery(path: string, values: JsonObject): string {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(values)) {
    if (!hasValue(value)) continue
    if (Array.isArray(value)) {
      for (const item of value) query.append(key, String(item))
    } else {
      query.set(key, String(value))
    }
  }
  const qs = query.toString()
  return qs ? `${path}?${qs}` : path
}

function cleanBody(values: JsonObject): JsonObject {
  const body: JsonObject = {}
  for (const [key, value] of Object.entries(values)) {
    if (!hasValue(value)) continue
    if (Array.isArray(value) && value.length === 0) continue
    body[key] = value
  }
  return body
}

function authToken(auth: unknown): string {
  if (typeof auth === 'string') return auth
  const value = auth as { secret_text?: string; apiKey?: string; props?: { secret_text?: string; apiKey?: string } } | undefined
  const token = value?.props?.secret_text ?? value?.props?.apiKey ?? value?.secret_text ?? value?.apiKey
  if (!token) throw new Error('Clerk secret key is missing.')
  return token
}

async function clerkRequest(token: string, path: string, method = 'GET', body?: JsonObject): Promise<unknown> {
  const response = await fetch(`${CLERK_BASE_URL}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })

  const text = await response.text()
  const contentType = response.headers.get('content-type') ?? ''
  const data = text && (contentType.includes('json') || text.trim().startsWith('{') || text.trim().startsWith('['))
    ? parseJson(text, 'Clerk API response')
    : text

  if (!response.ok) {
    throw new Error(`Clerk API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  }

  return data || { success: true, status: response.status }
}

function tokenFromContext(context: { auth: unknown }): string {
  return authToken(context.auth)
}

const listUsersAction = createAction({
  name: 'list_users',
  displayName: 'List Users',
  description: 'List or search Clerk users with bounded pagination.',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Query', description: 'Search by user ID, name, email, or phone.', required: false }),
    emailAddress: Property.LongText({ displayName: 'Email Addresses', description: 'Optional comma- or newline-separated exact email addresses.', required: false }),
    organizationId: Property.LongText({ displayName: 'Organization IDs', description: 'Optional comma- or newline-separated organization IDs.', required: false }),
    banned: Property.Checkbox({ displayName: 'Banned Only', required: false }),
    orderBy: Property.StaticDropdown({
      displayName: 'Order By',
      required: false,
      defaultValue: '-created_at',
      options: {
        disabled: false,
        options: [
          { label: 'Created At Descending', value: '-created_at' },
          { label: 'Created At Ascending', value: 'created_at' },
          { label: 'Updated At Descending', value: '-updated_at' },
          { label: 'Updated At Ascending', value: 'updated_at' },
          { label: 'Email Address Ascending', value: 'email_address' },
          { label: 'Email Address Descending', value: '-email_address' },
        ],
      },
    }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      query?: string
      emailAddress?: string
      organizationId?: string
      banned?: boolean
      orderBy?: string
      limit?: number
      offset?: number
    }
    return clerkRequest(tokenFromContext(context), appendQuery('/users', {
      query: props.query,
      email_address: csvList(props.emailAddress),
      organization_id: csvList(props.organizationId),
      banned: props.banned === true ? true : undefined,
      order_by: props.orderBy,
      limit: Math.min(Math.max(props.limit ?? 25, 1), 100),
      offset: Math.max(props.offset ?? 0, 0),
    }))
  },
})

const getUserAction = createAction({
  name: 'get_user',
  displayName: 'Get User',
  description: 'Retrieve one Clerk user by ID.',
  requireAuth: true,
  props: {
    userId: Property.ShortText({ displayName: 'User ID', required: true }),
  },
  async run(context) {
    const { userId } = context.propsValue as unknown as { userId: string }
    return clerkRequest(tokenFromContext(context), `/users/${encodeURIComponent(userId)}`)
  },
})

const createUserAction = createAction({
  name: 'create_user',
  displayName: 'Create User',
  description: 'Create a Clerk user. Identification values are comma- or newline-separated.',
  requireAuth: true,
  props: {
    emailAddress: Property.LongText({ displayName: 'Email Addresses', required: false }),
    phoneNumber: Property.LongText({ displayName: 'Phone Numbers', required: false }),
    username: Property.ShortText({ displayName: 'Username', required: false }),
    password: Property.ShortText({ displayName: 'Password', description: 'Optional plaintext password to set on the new user.', required: false }),
    externalId: Property.ShortText({ displayName: 'External ID', required: false }),
    firstName: Property.ShortText({ displayName: 'First Name', required: false }),
    lastName: Property.ShortText({ displayName: 'Last Name', required: false }),
    publicMetadata: Property.LongText({ displayName: 'Public Metadata JSON', required: false }),
    privateMetadata: Property.LongText({ displayName: 'Private Metadata JSON', required: false }),
    skipPasswordRequirement: Property.Checkbox({ displayName: 'Skip Password Requirement', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      emailAddress?: string
      phoneNumber?: string
      username?: string
      password?: string
      externalId?: string
      firstName?: string
      lastName?: string
      publicMetadata?: string
      privateMetadata?: string
      skipPasswordRequirement?: boolean
    }
    const body = cleanBody({
      email_address: csvList(props.emailAddress),
      phone_number: csvList(props.phoneNumber),
      username: props.username,
      password: props.password,
      external_id: props.externalId,
      first_name: props.firstName,
      last_name: props.lastName,
      public_metadata: parseJsonObject(props.publicMetadata, 'Public Metadata JSON'),
      private_metadata: parseJsonObject(props.privateMetadata, 'Private Metadata JSON'),
      skip_password_requirement: props.skipPasswordRequirement === true ? true : undefined,
    })
    return clerkRequest(tokenFromContext(context), '/users', 'POST', body)
  },
})

const updateUserAction = createAction({
  name: 'update_user',
  displayName: 'Update User',
  description: 'Update common Clerk user profile fields and metadata.',
  requireAuth: true,
  props: {
    userId: Property.ShortText({ displayName: 'User ID', required: true }),
    firstName: Property.ShortText({ displayName: 'First Name', required: false }),
    lastName: Property.ShortText({ displayName: 'Last Name', required: false }),
    username: Property.ShortText({ displayName: 'Username', required: false }),
    externalId: Property.ShortText({ displayName: 'External ID', required: false }),
    publicMetadata: Property.LongText({ displayName: 'Public Metadata JSON', required: false }),
    privateMetadata: Property.LongText({ displayName: 'Private Metadata JSON', required: false }),
    unsafeMetadata: Property.LongText({ displayName: 'Unsafe Metadata JSON', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      userId: string
      firstName?: string
      lastName?: string
      username?: string
      externalId?: string
      publicMetadata?: string
      privateMetadata?: string
      unsafeMetadata?: string
    }
    const body = cleanBody({
      first_name: props.firstName,
      last_name: props.lastName,
      username: props.username,
      external_id: props.externalId,
      public_metadata: parseJsonObject(props.publicMetadata, 'Public Metadata JSON'),
      private_metadata: parseJsonObject(props.privateMetadata, 'Private Metadata JSON'),
      unsafe_metadata: parseJsonObject(props.unsafeMetadata, 'Unsafe Metadata JSON'),
    })
    return clerkRequest(tokenFromContext(context), `/users/${encodeURIComponent(props.userId)}`, 'PATCH', body)
  },
})

const deleteUserAction = createAction({
  name: 'delete_user',
  displayName: 'Delete User',
  description: 'Delete a Clerk user by ID. Requires exact confirmation.',
  requireAuth: true,
  props: {
    userId: Property.ShortText({ displayName: 'User ID', required: true }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: `Type ${DELETE_CONFIRMATION} to delete the user.`, required: true }),
  },
  async run(context) {
    const { userId, confirmation } = context.propsValue as unknown as { userId: string; confirmation: string }
    if (confirmation !== DELETE_CONFIRMATION) throw new Error(`Type ${DELETE_CONFIRMATION} to delete this Clerk user.`)
    return clerkRequest(tokenFromContext(context), `/users/${encodeURIComponent(userId)}`, 'DELETE')
  },
})

const listOrganizationsAction = createAction({
  name: 'list_organizations',
  displayName: 'List Organizations',
  description: 'List or search Clerk organizations.',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Query', required: false }),
    userId: Property.LongText({ displayName: 'User IDs', description: 'Optional comma- or newline-separated user IDs.', required: false }),
    includeMembersCount: Property.Checkbox({ displayName: 'Include Members Count', required: false, defaultValue: false }),
    orderBy: Property.StaticDropdown({
      displayName: 'Order By',
      required: false,
      defaultValue: '-created_at',
      options: {
        disabled: false,
        options: [
          { label: 'Created At Descending', value: '-created_at' },
          { label: 'Created At Ascending', value: 'created_at' },
          { label: 'Name Ascending', value: 'name' },
          { label: 'Name Descending', value: '-name' },
        ],
      },
    }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      query?: string
      userId?: string
      includeMembersCount?: boolean
      orderBy?: string
      limit?: number
      offset?: number
    }
    return clerkRequest(tokenFromContext(context), appendQuery('/organizations', {
      query: props.query,
      user_id: csvList(props.userId),
      include_members_count: props.includeMembersCount === true ? true : undefined,
      order_by: props.orderBy,
      limit: Math.min(Math.max(props.limit ?? 25, 1), 100),
      offset: Math.max(props.offset ?? 0, 0),
    }))
  },
})

const getOrganizationAction = createAction({
  name: 'get_organization',
  displayName: 'Get Organization',
  description: 'Retrieve one Clerk organization by ID.',
  requireAuth: true,
  props: {
    organizationId: Property.ShortText({ displayName: 'Organization ID', required: true }),
  },
  async run(context) {
    const { organizationId } = context.propsValue as unknown as { organizationId: string }
    return clerkRequest(tokenFromContext(context), `/organizations/${encodeURIComponent(organizationId)}`)
  },
})

const createOrganizationAction = createAction({
  name: 'create_organization',
  displayName: 'Create Organization',
  description: 'Create a Clerk organization.',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Name', required: true }),
    slug: Property.ShortText({ displayName: 'Slug', required: false }),
    createdBy: Property.ShortText({ displayName: 'Created By User ID', required: false }),
    publicMetadata: Property.LongText({ displayName: 'Public Metadata JSON', required: false }),
    privateMetadata: Property.LongText({ displayName: 'Private Metadata JSON', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      name: string
      slug?: string
      createdBy?: string
      publicMetadata?: string
      privateMetadata?: string
    }
    return clerkRequest(tokenFromContext(context), '/organizations', 'POST', cleanBody({
      name: props.name,
      slug: props.slug,
      created_by: props.createdBy,
      public_metadata: parseJsonObject(props.publicMetadata, 'Public Metadata JSON'),
      private_metadata: parseJsonObject(props.privateMetadata, 'Private Metadata JSON'),
    }))
  },
})

const updateOrganizationAction = createAction({
  name: 'update_organization',
  displayName: 'Update Organization',
  description: 'Update a Clerk organization name, slug, limits, or metadata.',
  requireAuth: true,
  props: {
    organizationId: Property.ShortText({ displayName: 'Organization ID', required: true }),
    name: Property.ShortText({ displayName: 'Name', required: false }),
    slug: Property.ShortText({ displayName: 'Slug', required: false }),
    maxAllowedMemberships: Property.Number({ displayName: 'Max Allowed Memberships', required: false }),
    publicMetadata: Property.LongText({ displayName: 'Public Metadata JSON', required: false }),
    privateMetadata: Property.LongText({ displayName: 'Private Metadata JSON', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      organizationId: string
      name?: string
      slug?: string
      maxAllowedMemberships?: number
      publicMetadata?: string
      privateMetadata?: string
    }
    if (props.publicMetadata || props.privateMetadata) {
      const metadataBody = cleanBody({
        public_metadata: parseJsonObject(props.publicMetadata, 'Public Metadata JSON'),
        private_metadata: parseJsonObject(props.privateMetadata, 'Private Metadata JSON'),
      })
      await clerkRequest(tokenFromContext(context), `/organizations/${encodeURIComponent(props.organizationId)}/metadata`, 'PATCH', metadataBody)
    }
    const body = cleanBody({
      name: props.name,
      slug: props.slug,
      max_allowed_memberships: props.maxAllowedMemberships,
    })
    if (Object.keys(body).length === 0) return { success: true, metadataUpdated: Boolean(props.publicMetadata || props.privateMetadata) }
    return clerkRequest(tokenFromContext(context), `/organizations/${encodeURIComponent(props.organizationId)}`, 'PATCH', body)
  },
})

const deleteOrganizationAction = createAction({
  name: 'delete_organization',
  displayName: 'Delete Organization',
  description: 'Delete a Clerk organization by ID. Requires exact confirmation.',
  requireAuth: true,
  props: {
    organizationId: Property.ShortText({ displayName: 'Organization ID', required: true }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: `Type ${DELETE_CONFIRMATION} to delete the organization.`, required: true }),
  },
  async run(context) {
    const { organizationId, confirmation } = context.propsValue as unknown as { organizationId: string; confirmation: string }
    if (confirmation !== DELETE_CONFIRMATION) throw new Error(`Type ${DELETE_CONFIRMATION} to delete this Clerk organization.`)
    return clerkRequest(tokenFromContext(context), `/organizations/${encodeURIComponent(organizationId)}`, 'DELETE')
  },
})

const listOrganizationMembershipsAction = createAction({
  name: 'list_organization_memberships',
  displayName: 'List Organization Memberships',
  description: 'List members of a Clerk organization.',
  requireAuth: true,
  props: {
    organizationId: Property.ShortText({ displayName: 'Organization ID', required: true }),
    query: Property.ShortText({ displayName: 'Query', required: false }),
    role: Property.LongText({ displayName: 'Roles', description: 'Optional comma- or newline-separated role keys.', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { organizationId: string; query?: string; role?: string; limit?: number; offset?: number }
    return clerkRequest(tokenFromContext(context), appendQuery(`/organizations/${encodeURIComponent(props.organizationId)}/memberships`, {
      query: props.query,
      role: csvList(props.role),
      limit: Math.min(Math.max(props.limit ?? 25, 1), 100),
      offset: Math.max(props.offset ?? 0, 0),
    }))
  },
})

const createOrganizationMembershipAction = createAction({
  name: 'create_organization_membership',
  displayName: 'Create Organization Membership',
  description: 'Add an existing Clerk user to an organization with a role.',
  requireAuth: true,
  props: {
    organizationId: Property.ShortText({ displayName: 'Organization ID', required: true }),
    userId: Property.ShortText({ displayName: 'User ID', required: true }),
    role: Property.ShortText({ displayName: 'Role', description: 'Organization role key, for example org:member or org:admin.', required: true }),
    publicMetadata: Property.LongText({ displayName: 'Public Metadata JSON', required: false }),
    privateMetadata: Property.LongText({ displayName: 'Private Metadata JSON', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      organizationId: string
      userId: string
      role: string
      publicMetadata?: string
      privateMetadata?: string
    }
    return clerkRequest(tokenFromContext(context), `/organizations/${encodeURIComponent(props.organizationId)}/memberships`, 'POST', cleanBody({
      user_id: props.userId,
      role: props.role,
      public_metadata: parseJsonObject(props.publicMetadata, 'Public Metadata JSON'),
      private_metadata: parseJsonObject(props.privateMetadata, 'Private Metadata JSON'),
    }))
  },
})

const updateOrganizationMembershipAction = createAction({
  name: 'update_organization_membership',
  displayName: 'Update Organization Membership',
  description: 'Change a Clerk organization member role.',
  requireAuth: true,
  props: {
    organizationId: Property.ShortText({ displayName: 'Organization ID', required: true }),
    userId: Property.ShortText({ displayName: 'User ID', required: true }),
    role: Property.ShortText({ displayName: 'Role', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { organizationId: string; userId: string; role: string }
    return clerkRequest(
      tokenFromContext(context),
      `/organizations/${encodeURIComponent(props.organizationId)}/memberships/${encodeURIComponent(props.userId)}`,
      'PATCH',
      { role: props.role },
    )
  },
})

const removeOrganizationMembershipAction = createAction({
  name: 'remove_organization_membership',
  displayName: 'Remove Organization Membership',
  description: 'Remove a Clerk user from an organization. Requires exact confirmation.',
  requireAuth: true,
  props: {
    organizationId: Property.ShortText({ displayName: 'Organization ID', required: true }),
    userId: Property.ShortText({ displayName: 'User ID', required: true }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: `Type ${DELETE_CONFIRMATION} to remove the membership.`, required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { organizationId: string; userId: string; confirmation: string }
    if (props.confirmation !== DELETE_CONFIRMATION) throw new Error(`Type ${DELETE_CONFIRMATION} to remove this Clerk organization membership.`)
    return clerkRequest(
      tokenFromContext(context),
      `/organizations/${encodeURIComponent(props.organizationId)}/memberships/${encodeURIComponent(props.userId)}`,
      'DELETE',
    )
  },
})

const listSessionsAction = createAction({
  name: 'list_sessions',
  displayName: 'List Sessions',
  description: 'List Clerk sessions for a user, client, or status.',
  requireAuth: true,
  props: {
    userId: Property.ShortText({ displayName: 'User ID', required: false }),
    clientId: Property.ShortText({ displayName: 'Client ID', required: false }),
    status: Property.StaticDropdown({
      displayName: 'Status',
      required: false,
      options: {
        disabled: false,
        options: [
          { label: 'Active', value: 'active' },
          { label: 'Revoked', value: 'revoked' },
          { label: 'Ended', value: 'ended' },
          { label: 'Expired', value: 'expired' },
          { label: 'Removed', value: 'removed' },
          { label: 'Abandoned', value: 'abandoned' },
        ],
      },
    }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { userId?: string; clientId?: string; status?: string; limit?: number; offset?: number }
    return clerkRequest(tokenFromContext(context), appendQuery('/sessions', {
      user_id: props.userId,
      client_id: props.clientId,
      status: props.status,
      paginated: true,
      limit: Math.min(Math.max(props.limit ?? 25, 1), 100),
      offset: Math.max(props.offset ?? 0, 0),
    }))
  },
})

const getSessionAction = createAction({
  name: 'get_session',
  displayName: 'Get Session',
  description: 'Retrieve one Clerk session by ID.',
  requireAuth: true,
  props: {
    sessionId: Property.ShortText({ displayName: 'Session ID', required: true }),
  },
  async run(context) {
    const { sessionId } = context.propsValue as unknown as { sessionId: string }
    return clerkRequest(tokenFromContext(context), `/sessions/${encodeURIComponent(sessionId)}`)
  },
})

const revokeSessionAction = createAction({
  name: 'revoke_session',
  displayName: 'Revoke Session',
  description: 'Revoke a Clerk session. Requires exact confirmation.',
  requireAuth: true,
  props: {
    sessionId: Property.ShortText({ displayName: 'Session ID', required: true }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: `Type ${REVOKE_CONFIRMATION} to revoke the session.`, required: true }),
  },
  async run(context) {
    const { sessionId, confirmation } = context.propsValue as unknown as { sessionId: string; confirmation: string }
    if (confirmation !== REVOKE_CONFIRMATION) throw new Error(`Type ${REVOKE_CONFIRMATION} to revoke this Clerk session.`)
    return clerkRequest(tokenFromContext(context), `/sessions/${encodeURIComponent(sessionId)}/revoke`, 'POST', {})
  },
})

export const clerk = createPiece({
  displayName: 'Clerk',
  description: 'Manage Clerk users, organizations, memberships, and sessions.',
  logoUrl: 'https://clerk.com/images/clerk-logo.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.SecretText({
    displayName: 'Secret Key',
    description: `Clerk Backend API secret key. Backend API version checked: ${CLERK_API_VERSION}.`,
    required: true,
  }),
  actions: [
    listUsersAction,
    getUserAction,
    createUserAction,
    updateUserAction,
    deleteUserAction,
    listOrganizationsAction,
    getOrganizationAction,
    createOrganizationAction,
    updateOrganizationAction,
    deleteOrganizationAction,
    listOrganizationMembershipsAction,
    createOrganizationMembershipAction,
    updateOrganizationMembershipAction,
    removeOrganizationMembershipAction,
    listSessionsAction,
    getSessionAction,
    revokeSessionAction,
  ],
  triggers: [],
})
