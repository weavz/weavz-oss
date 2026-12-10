import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

async function oktaRequest(auth: { domain: string; apiToken: string }, path: string) {
  const domain = auth.domain.replace(/\/$/, '')
  const response = await fetch(`https://${domain}/api/v1${path}`, {
    headers: {
      'Authorization': `SSWS ${auth.apiToken}`,
      'Content-Type': 'application/json',
    },
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Okta API error (${response.status}): ${error}`)
  }
  return response.json()
}

const listUsersAction = createAction({
  name: 'list_users',
  displayName: 'List Users',
  description: 'List users in your Okta organization',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 200 }),
  },
  async run(context) {
    const { limit } = context.propsValue as unknown as { limit?: number }
    const auth = context.auth as unknown as { domain: string; apiToken: string }
    return oktaRequest(auth, `/users?limit=${limit ?? 200}`)
  },
})

const getUserAction = createAction({
  name: 'get_user',
  displayName: 'Get User',
  description: 'Get a specific user by ID or login',
  requireAuth: true,
  props: {
    userId: Property.ShortText({ displayName: 'User ID or Login', required: true }),
  },
  async run(context) {
    const { userId } = context.propsValue as unknown as { userId: string }
    const auth = context.auth as unknown as { domain: string; apiToken: string }
    return oktaRequest(auth, `/users/${userId}`)
  },
})

const listGroupsAction = createAction({
  name: 'list_groups',
  displayName: 'List Groups',
  description: 'List groups in your Okta organization',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 200 }),
  },
  async run(context) {
    const { limit } = context.propsValue as unknown as { limit?: number }
    const auth = context.auth as unknown as { domain: string; apiToken: string }
    return oktaRequest(auth, `/groups?limit=${limit ?? 200}`)
  },
})

const listApplicationsAction = createAction({
  name: 'list_applications',
  displayName: 'List Applications',
  description: 'List applications in your Okta organization',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 200 }),
  },
  async run(context) {
    const { limit } = context.propsValue as unknown as { limit?: number }
    const auth = context.auth as unknown as { domain: string; apiToken: string }
    return oktaRequest(auth, `/apps?limit=${limit ?? 200}`)
  },
})

export const okta = createPiece({
  displayName: 'Okta',
  description: 'Enterprise identity and access management platform',
  logoUrl: 'https://cdn.activepieces.com/pieces/okta.png',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'Your Okta API credentials',
    required: true,
    props: {
      domain: Property.ShortText({ displayName: 'Domain', description: 'Your Okta domain (e.g., mycompany.okta.com)', required: true }),
      apiToken: PieceAuth.SecretText({ displayName: 'API Token', description: 'Your Okta API token', required: true }),
    },
  }),
  actions: [listUsersAction, getUserAction, listGroupsAction, listApplicationsAction],
  triggers: [],
})
