import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const BASE_URL = 'https://api.adp.com'

type ADPAuth = {
  clientId: string
  clientSecret: string
}

async function getAccessToken(auth: ADPAuth): Promise<string> {
  const credentials = btoa(`${auth.clientId}:${auth.clientSecret}`)
  const response = await fetch(`${BASE_URL}/auth/oauth/v2/token`, {
    method: 'POST',
    headers: {
      'Authorization': `Basic ${credentials}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({
      grant_type: 'client_credentials',
    }).toString(),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`ADP auth error (${response.status}): ${error}`)
  }
  const data = await response.json() as { access_token: string }
  return data.access_token
}

async function adpRequest(auth: ADPAuth, path: string, method = 'GET', body?: Record<string, unknown>) {
  const accessToken = await getAccessToken(auth)
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    ...(body && { body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`ADP API error (${response.status}): ${error}`)
  }
  return response.json()
}

const listWorkersAction = createAction({
  name: 'list_workers',
  displayName: 'List Workers',
  description: 'List all workers in the organization',
  requireAuth: true,
  props: {
    top: Property.Number({ displayName: 'Limit', description: 'Maximum number of workers to return', required: false, defaultValue: 100 }),
    skip: Property.Number({ displayName: 'Skip', description: 'Number of records to skip for pagination', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const auth = context.auth as unknown as ADPAuth
    const { top, skip } = context.propsValue as unknown as { top?: number; skip?: number }
    const params = new URLSearchParams()
    params.set('$top', String(top ?? 100))
    params.set('$skip', String(skip ?? 0))
    return adpRequest(auth, `/hr/v2/workers?${params}`)
  },
})

const getWorkerAction = createAction({
  name: 'get_worker',
  displayName: 'Get Worker',
  description: 'Get details of a specific worker by their associate OID',
  requireAuth: true,
  props: {
    associateOid: Property.ShortText({ displayName: 'Associate OID', description: 'The unique associate OID of the worker', required: true }),
  },
  async run(context) {
    const auth = context.auth as unknown as ADPAuth
    const { associateOid } = context.propsValue as unknown as { associateOid: string }
    return adpRequest(auth, `/hr/v2/workers/${associateOid}`)
  },
})

const listWorkAssignmentsAction = createAction({
  name: 'list_work_assignments',
  displayName: 'List Work Assignments',
  description: 'List work assignments for a specific worker',
  requireAuth: true,
  props: {
    associateOid: Property.ShortText({ displayName: 'Associate OID', description: 'The unique associate OID of the worker', required: true }),
  },
  async run(context) {
    const auth = context.auth as unknown as ADPAuth
    const { associateOid } = context.propsValue as unknown as { associateOid: string }
    const result = await adpRequest(auth, `/hr/v2/workers/${associateOid}`) as { workers?: Array<{ workAssignments?: unknown[] }> }
    const worker = result.workers?.[0]
    return { workAssignments: worker?.workAssignments ?? [] }
  },
})

const listPayStatementsAction = createAction({
  name: 'list_pay_statements',
  displayName: 'List Pay Statements',
  description: 'List pay statements for a specific worker',
  requireAuth: true,
  props: {
    associateOid: Property.ShortText({ displayName: 'Associate OID', description: 'The unique associate OID of the worker', required: true }),
  },
  async run(context) {
    const auth = context.auth as unknown as ADPAuth
    const { associateOid } = context.propsValue as unknown as { associateOid: string }
    return adpRequest(auth, `/payroll/v1/workers/${associateOid}/pay-statements`)
  },
})

export const adp = createPiece({
  displayName: 'ADP',
  description: 'Human capital management platform for payroll, HR, and workforce management',
  logoUrl: 'https://cdn.activepieces.com/pieces/adp.png',
  authors: [],
  categories: [PieceCategory.HUMAN_RESOURCES],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'Your ADP API credentials (OAuth2 client credentials)',
    required: true,
    props: {
      clientId: Property.ShortText({ displayName: 'Client ID', required: true }),
      clientSecret: PieceAuth.SecretText({ displayName: 'Client Secret', required: true }),
    },
  }),
  actions: [listWorkersAction, getWorkerAction, listWorkAssignmentsAction, listPayStatementsAction],
  triggers: [],
})
