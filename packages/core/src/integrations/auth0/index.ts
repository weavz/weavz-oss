import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

async function getManagementToken(auth: { domain: string; clientId: string; clientSecret: string }): Promise<string> {
  const domain = auth.domain.replace(/\/$/, '')
  const response = await fetch(`https://${domain}/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      grant_type: 'client_credentials',
      client_id: auth.clientId,
      client_secret: auth.clientSecret,
      audience: `https://${domain}/api/v2/`,
    }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Auth0 token error (${response.status}): ${error}`)
  }
  const data = await response.json() as { access_token: string }
  return data.access_token
}

async function auth0Request(
  auth: { domain: string; clientId: string; clientSecret: string },
  path: string,
  method = 'GET',
  body?: Record<string, unknown>,
) {
  const token = await getManagementToken(auth)
  const domain = auth.domain.replace(/\/$/, '')
  const response = await fetch(`https://${domain}/api/v2${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body && { body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Auth0 API error (${response.status}): ${error}`)
  }
  return response.json()
}

const listUsersAction = createAction({
  name: 'list_users',
  displayName: 'List Users',
  description: 'List or search users in your Auth0 tenant',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 0 }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 50 }),
    searchEngine: Property.ShortText({ displayName: 'Search Engine', description: 'v3 (default) or v2', required: false }),
    q: Property.ShortText({ displayName: 'Query', description: 'Lucene query string to search users', required: false }),
  },
  async run(context) {
    const { page, perPage, searchEngine, q } = context.propsValue as unknown as {
      page?: number; perPage?: number; searchEngine?: string; q?: string
    }
    const auth = context.auth as unknown as { domain: string; clientId: string; clientSecret: string }
    const params = new URLSearchParams()
    params.set('page', String(page ?? 0))
    params.set('per_page', String(perPage ?? 50))
    params.set('search_engine', searchEngine || 'v3')
    if (q) params.set('q', q)
    return auth0Request(auth, `/users?${params}`)
  },
})

const getUserAction = createAction({
  name: 'get_user',
  displayName: 'Get User',
  description: 'Get a specific user by their user ID',
  requireAuth: true,
  props: {
    userId: Property.ShortText({ displayName: 'User ID', description: 'The Auth0 user ID (e.g., auth0|123456)', required: true }),
  },
  async run(context) {
    const { userId } = context.propsValue as unknown as { userId: string }
    const auth = context.auth as unknown as { domain: string; clientId: string; clientSecret: string }
    return auth0Request(auth, `/users/${encodeURIComponent(userId)}`)
  },
})

const createUserAction = createAction({
  name: 'create_user',
  displayName: 'Create User',
  description: 'Create a new user in your Auth0 tenant',
  requireAuth: true,
  props: {
    email: Property.ShortText({ displayName: 'Email', required: true }),
    password: Property.ShortText({ displayName: 'Password', required: true }),
    connection: Property.ShortText({ displayName: 'Connection', description: 'The name of the database connection (e.g., Username-Password-Authentication)', required: true }),
    name: Property.ShortText({ displayName: 'Name', required: false }),
    emailVerified: Property.Checkbox({ displayName: 'Email Verified', required: false, defaultValue: false }),
  },
  async run(context) {
    const { email, password, connection, name, emailVerified } = context.propsValue as unknown as {
      email: string; password: string; connection: string; name?: string; emailVerified?: boolean
    }
    const auth = context.auth as unknown as { domain: string; clientId: string; clientSecret: string }
    const body: Record<string, unknown> = { email, password, connection }
    if (name) body.name = name
    if (emailVerified !== undefined) body.email_verified = emailVerified
    return auth0Request(auth, '/users', 'POST', body)
  },
})

const listRolesAction = createAction({
  name: 'list_roles',
  displayName: 'List Roles',
  description: 'List all roles defined in your Auth0 tenant',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 0 }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const { page, perPage } = context.propsValue as unknown as { page?: number; perPage?: number }
    const auth = context.auth as unknown as { domain: string; clientId: string; clientSecret: string }
    const params = new URLSearchParams()
    params.set('page', String(page ?? 0))
    params.set('per_page', String(perPage ?? 50))
    return auth0Request(auth, `/roles?${params}`)
  },
})

const listConnectionsAction = createAction({
  name: 'list_connections',
  displayName: 'List Connections',
  description: 'List all connections configured in your Auth0 tenant',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 0 }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const { page, perPage } = context.propsValue as unknown as { page?: number; perPage?: number }
    const auth = context.auth as unknown as { domain: string; clientId: string; clientSecret: string }
    const params = new URLSearchParams()
    params.set('page', String(page ?? 0))
    params.set('per_page', String(perPage ?? 50))
    return auth0Request(auth, `/connections?${params}`)
  },
})

export const auth0 = createPiece({
  displayName: 'Auth0',
  description: 'Identity platform for authentication and authorization',
  logoUrl: 'https://cdn.activepieces.com/pieces/auth0.png',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'Auth0 Machine-to-Machine application credentials',
    required: true,
    props: {
      domain: Property.ShortText({ displayName: 'Domain', description: 'Your Auth0 tenant domain (e.g., mycompany.us.auth0.com)', required: true }),
      clientId: Property.ShortText({ displayName: 'Client ID', description: 'M2M application Client ID', required: true }),
      clientSecret: PieceAuth.SecretText({ displayName: 'Client Secret', description: 'M2M application Client Secret', required: true }),
    },
  }),
  actions: [listUsersAction, getUserAction, createUserAction, listRolesAction, listConnectionsAction],
  triggers: [],
})
