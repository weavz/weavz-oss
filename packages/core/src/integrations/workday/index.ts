import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

async function getWorkdayToken(tenantHostname: string, clientId: string, clientSecret: string, refreshToken: string): Promise<string> {
  const response = await fetch(`https://${tenantHostname}/ccx/oauth2/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
    }).toString(),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Workday auth error (${response.status}): ${error}`)
  }
  const data = await response.json() as { access_token: string }
  return data.access_token
}

async function workdayRequest(
  auth: { tenantHostname: string; clientId: string; clientSecret: string; refreshToken: string },
  path: string,
) {
  const token = await getWorkdayToken(auth.tenantHostname, auth.clientId, auth.clientSecret, auth.refreshToken)
  const response = await fetch(`https://${auth.tenantHostname}${path}`, {
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Workday API error (${response.status}): ${error}`)
  }
  return response.json()
}

const listWorkersAction = createAction({
  name: 'list_workers',
  displayName: 'List Workers',
  description: 'List all workers in the tenant',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 20 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const { limit, offset } = context.propsValue as unknown as { limit?: number; offset?: number }
    const auth = context.auth as unknown as { tenantHostname: string; clientId: string; clientSecret: string; refreshToken: string }
    return workdayRequest(auth, `/api/v1/workers?limit=${limit ?? 20}&offset=${offset ?? 0}`)
  },
})

const getWorkerAction = createAction({
  name: 'get_worker',
  displayName: 'Get Worker',
  description: 'Get a specific worker by ID',
  requireAuth: true,
  props: {
    workerId: Property.ShortText({ displayName: 'Worker ID', required: true }),
  },
  async run(context) {
    const { workerId } = context.propsValue as unknown as { workerId: string }
    const auth = context.auth as unknown as { tenantHostname: string; clientId: string; clientSecret: string; refreshToken: string }
    return workdayRequest(auth, `/api/v1/workers/${workerId}`)
  },
})

export const workday = createPiece({
  displayName: 'Workday',
  description: 'Enterprise cloud platform for finance, HR, and planning',
  logoUrl: 'https://cdn.activepieces.com/pieces/workday.png',
  authors: [],
  categories: [PieceCategory.HUMAN_RESOURCES],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'Your Workday API credentials',
    required: true,
    props: {
      tenantHostname: Property.ShortText({ displayName: 'Tenant Hostname', description: 'e.g., wd2-impl-services1.workday.com', required: true }),
      clientId: Property.ShortText({ displayName: 'Client ID', required: true }),
      clientSecret: PieceAuth.SecretText({ displayName: 'Client Secret', description: 'Your Workday API client secret', required: true }),
      refreshToken: PieceAuth.SecretText({ displayName: 'Refresh Token', description: 'Your Workday API refresh token', required: true }),
    },
  }),
  actions: [listWorkersAction, getWorkerAction],
  triggers: [],
})
