import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type PlanetScaleAuth = {
  serviceTokenId: string
  serviceToken: string
}

const BASE_URL = 'https://api.planetscale.com/v1'

async function planetscaleRequest(auth: PlanetScaleAuth, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `${auth.serviceTokenId}:${auth.serviceToken}`,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await response.json()
  if (!response.ok) throw new Error(`PlanetScale API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

function requireConfirmation(value: string, expected: string, label: string) {
  if (value !== expected) throw new Error(`${label} confirmation must exactly match.`)
}

// --- Actions ---

const validateConnectionAction = createAction({
  name: 'validate_connection',
  displayName: 'Validate Connection',
  description: 'Validate PlanetScale service token access by listing organization databases.',
  requireAuth: true,
  props: {
    organization: Property.ShortText({ displayName: 'Organization', required: true }),
  },
  async run(context) {
    const { organization } = context.propsValue as unknown as { organization: string }
    return planetscaleRequest(context.auth as unknown as PlanetScaleAuth, `/organizations/${encodeURIComponent(organization)}/databases`)
  },
})

const createDatabaseAction = createAction({
  name: 'create_database',
  displayName: 'Create Database',
  description: 'Create a new PlanetScale database',
  requireAuth: true,
  props: {
    organization: Property.ShortText({ displayName: 'Organization', required: true }),
    name: Property.ShortText({ displayName: 'Database Name', required: true }),
    cluster_size: Property.ShortText({ displayName: 'Cluster Size', required: false, defaultValue: 'PS-10' }),
  },
  async run(context) {
    const { organization, name, cluster_size } = context.propsValue as unknown as {
      organization: string; name: string; cluster_size?: string
    }
    const auth = context.auth as unknown as PlanetScaleAuth
    return planetscaleRequest(auth, `/organizations/${encodeURIComponent(organization)}/databases`, 'POST', {
      name,
      cluster_size: cluster_size ?? 'PS-10',
    })
  },
})

const listDatabasesAction = createAction({
  name: 'list_databases',
  displayName: 'List Databases',
  description: 'List all databases in an organization',
  requireAuth: true,
  props: {
    organization: Property.ShortText({ displayName: 'Organization', required: true }),
  },
  async run(context) {
    const { organization } = context.propsValue as unknown as { organization: string }
    const auth = context.auth as unknown as PlanetScaleAuth
    return planetscaleRequest(auth, `/organizations/${encodeURIComponent(organization)}/databases`)
  },
})

const getDatabaseAction = createAction({
  name: 'get_database',
  displayName: 'Get Database',
  description: 'Get one PlanetScale database by organization and database name.',
  requireAuth: true,
  props: {
    organization: Property.ShortText({ displayName: 'Organization', required: true }),
    database: Property.ShortText({ displayName: 'Database', required: true }),
  },
  async run(context) {
    const { organization, database } = context.propsValue as unknown as { organization: string; database: string }
    return planetscaleRequest(context.auth as unknown as PlanetScaleAuth, `/organizations/${encodeURIComponent(organization)}/databases/${encodeURIComponent(database)}`)
  },
})

const deleteDatabaseAction = createAction({
  name: 'delete_database',
  displayName: 'Delete Database',
  description: 'Delete one PlanetScale database by exact organization and database name.',
  requireAuth: true,
  props: {
    organization: Property.ShortText({ displayName: 'Organization', required: true }),
    database: Property.ShortText({ displayName: 'Database', required: true }),
    confirmDatabase: Property.ShortText({ displayName: 'Confirm Database', description: 'Must exactly match Database.', required: true }),
  },
  async run(context) {
    const { organization, database, confirmDatabase } = context.propsValue as unknown as {
      organization: string
      database: string
      confirmDatabase: string
    }
    requireConfirmation(confirmDatabase, database, 'Database')
    return planetscaleRequest(context.auth as unknown as PlanetScaleAuth, `/organizations/${encodeURIComponent(organization)}/databases/${encodeURIComponent(database)}`, 'DELETE')
  },
})

const createBranchAction = createAction({
  name: 'create_branch',
  displayName: 'Create Branch',
  description: 'Create a new database branch',
  requireAuth: true,
  props: {
    organization: Property.ShortText({ displayName: 'Organization', required: true }),
    database: Property.ShortText({ displayName: 'Database', required: true }),
    name: Property.ShortText({ displayName: 'Branch Name', required: true }),
    parentBranch: Property.ShortText({ displayName: 'Parent Branch', required: false, defaultValue: 'main' }),
  },
  async run(context) {
    const { organization, database, name, parentBranch } = context.propsValue as unknown as {
      organization: string; database: string; name: string; parentBranch?: string
    }
    const auth = context.auth as unknown as PlanetScaleAuth
    return planetscaleRequest(auth, `/organizations/${encodeURIComponent(organization)}/databases/${encodeURIComponent(database)}/branches`, 'POST', {
      name,
      parent_branch: parentBranch ?? 'main',
    })
  },
})

const listBranchesAction = createAction({
  name: 'list_branches',
  displayName: 'List Branches',
  description: 'List PlanetScale branches for a database.',
  requireAuth: true,
  props: {
    organization: Property.ShortText({ displayName: 'Organization', required: true }),
    database: Property.ShortText({ displayName: 'Database', required: true }),
    page: Property.Number({ displayName: 'Page', required: false }),
    perPage: Property.Number({ displayName: 'Per Page', required: false }),
  },
  async run(context) {
    const { organization, database, page, perPage } = context.propsValue as unknown as {
      organization: string
      database: string
      page?: number
      perPage?: number
    }
    const params = new URLSearchParams()
    if (page) params.set('page', String(page))
    if (perPage) params.set('per_page', String(perPage))
    const query = params.toString()
    return planetscaleRequest(context.auth as unknown as PlanetScaleAuth, `/organizations/${encodeURIComponent(organization)}/databases/${encodeURIComponent(database)}/branches${query ? `?${query}` : ''}`)
  },
})

const getBranchAction = createAction({
  name: 'get_branch',
  displayName: 'Get Branch',
  description: 'Get one PlanetScale branch.',
  requireAuth: true,
  props: {
    organization: Property.ShortText({ displayName: 'Organization', required: true }),
    database: Property.ShortText({ displayName: 'Database', required: true }),
    branch: Property.ShortText({ displayName: 'Branch', required: true }),
  },
  async run(context) {
    const { organization, database, branch } = context.propsValue as unknown as { organization: string; database: string; branch: string }
    return planetscaleRequest(context.auth as unknown as PlanetScaleAuth, `/organizations/${encodeURIComponent(organization)}/databases/${encodeURIComponent(database)}/branches/${encodeURIComponent(branch)}`)
  },
})

const deleteBranchAction = createAction({
  name: 'delete_branch',
  displayName: 'Delete Branch',
  description: 'Delete one PlanetScale branch by exact name.',
  requireAuth: true,
  props: {
    organization: Property.ShortText({ displayName: 'Organization', required: true }),
    database: Property.ShortText({ displayName: 'Database', required: true }),
    branch: Property.ShortText({ displayName: 'Branch', required: true }),
    confirmBranch: Property.ShortText({ displayName: 'Confirm Branch', description: 'Must exactly match Branch.', required: true }),
  },
  async run(context) {
    const { organization, database, branch, confirmBranch } = context.propsValue as unknown as {
      organization: string
      database: string
      branch: string
      confirmBranch: string
    }
    requireConfirmation(confirmBranch, branch, 'Branch')
    return planetscaleRequest(context.auth as unknown as PlanetScaleAuth, `/organizations/${encodeURIComponent(organization)}/databases/${encodeURIComponent(database)}/branches/${encodeURIComponent(branch)}`, 'DELETE')
  },
})

const createDeployRequestAction = createAction({
  name: 'create_deploy_request',
  displayName: 'Create Deploy Request',
  description: 'Create a deploy request to merge a branch',
  requireAuth: true,
  props: {
    organization: Property.ShortText({ displayName: 'Organization', required: true }),
    database: Property.ShortText({ displayName: 'Database', required: true }),
    branch: Property.ShortText({ displayName: 'Branch', description: 'Branch to deploy', required: true }),
    notes: Property.ShortText({ displayName: 'Notes', required: false }),
  },
  async run(context) {
    const { organization, database, branch, notes } = context.propsValue as unknown as {
      organization: string; database: string; branch: string; notes?: string
    }
    const auth = context.auth as unknown as PlanetScaleAuth
    const body: Record<string, unknown> = { branch }
    if (notes) body.notes = notes
    return planetscaleRequest(auth, `/organizations/${encodeURIComponent(organization)}/databases/${encodeURIComponent(database)}/deploy-requests`, 'POST', body)
  },
})

const listDeployRequestsAction = createAction({
  name: 'list_deploy_requests',
  displayName: 'List Deploy Requests',
  description: 'List PlanetScale deploy requests for a database.',
  requireAuth: true,
  props: {
    organization: Property.ShortText({ displayName: 'Organization', required: true }),
    database: Property.ShortText({ displayName: 'Database', required: true }),
    state: Property.ShortText({ displayName: 'State', description: 'Optional deploy request state filter.', required: false }),
  },
  async run(context) {
    const { organization, database, state } = context.propsValue as unknown as { organization: string; database: string; state?: string }
    const query = state ? `?state=${encodeURIComponent(state)}` : ''
    return planetscaleRequest(context.auth as unknown as PlanetScaleAuth, `/organizations/${encodeURIComponent(organization)}/databases/${encodeURIComponent(database)}/deploy-requests${query}`)
  },
})

const getDeployRequestAction = createAction({
  name: 'get_deploy_request',
  displayName: 'Get Deploy Request',
  description: 'Get one PlanetScale deploy request by number.',
  requireAuth: true,
  props: {
    organization: Property.ShortText({ displayName: 'Organization', required: true }),
    database: Property.ShortText({ displayName: 'Database', required: true }),
    number: Property.Number({ displayName: 'Deploy Request Number', required: true }),
  },
  async run(context) {
    const { organization, database, number } = context.propsValue as unknown as { organization: string; database: string; number: number }
    return planetscaleRequest(context.auth as unknown as PlanetScaleAuth, `/organizations/${encodeURIComponent(organization)}/databases/${encodeURIComponent(database)}/deploy-requests/${encodeURIComponent(String(number))}`)
  },
})

const listDeployOperationsAction = createAction({
  name: 'list_deploy_operations',
  displayName: 'List Deploy Operations',
  description: 'List online schema change operations for a PlanetScale deploy request.',
  requireAuth: true,
  props: {
    organization: Property.ShortText({ displayName: 'Organization', required: true }),
    database: Property.ShortText({ displayName: 'Database', required: true }),
    number: Property.Number({ displayName: 'Deploy Request Number', required: true }),
  },
  async run(context) {
    const { organization, database, number } = context.propsValue as unknown as { organization: string; database: string; number: number }
    return planetscaleRequest(context.auth as unknown as PlanetScaleAuth, `/organizations/${encodeURIComponent(organization)}/databases/${encodeURIComponent(database)}/deploy-requests/${encodeURIComponent(String(number))}/operations`)
  },
})

// --- Triggers ---

const deployCompletedTrigger = createTrigger({
  name: 'deploy_completed',
  displayName: 'Deploy Completed',
  description: 'Triggers when a deploy request completes',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    organization: Property.ShortText({ displayName: 'Organization', required: true }),
    database: Property.ShortText({ displayName: 'Database', required: true }),
  },
  sampleData: {
    id: 'dr_123',
    branch: 'feature-branch',
    state: 'complete',
    created_at: '2025-01-01T00:00:00.000Z',
    deployed_at: '2025-01-01T00:05:00.000Z',
  },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable() {},
  async run(context) {
    const lastPoll = (await context.store.get('lastPoll')) as string | null
    const { organization, database } = context.propsValue as unknown as { organization: string; database: string }
    const auth = context.auth as unknown as PlanetScaleAuth
    const data = await planetscaleRequest(auth, `/organizations/${encodeURIComponent(organization)}/databases/${encodeURIComponent(database)}/deploy-requests?state=complete`) as {
      data?: Array<{ id: string; deployed_at: string; [key: string]: unknown }>
    }
    const deployRequests = data?.data ?? []
    const newDeploys = deployRequests.filter((dr) => {
      if (lastPoll && new Date(dr.deployed_at) <= new Date(lastPoll)) return false
      return true
    })
    await context.store.put('lastPoll', new Date().toISOString())
    return newDeploys
  },
})

export const planetscale = createPiece({
  displayName: 'PlanetScale',
  description: 'Serverless MySQL database platform with branching',
  logoUrl: 'https://weavz.io/integrations/planetscale.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.CustomAuth({
    displayName: 'PlanetScale Authentication',
    description: 'Your PlanetScale service token credentials',
    required: true,
    props: {
      serviceTokenId: Property.ShortText({ displayName: 'Service Token ID', required: true }),
      serviceToken: PieceAuth.SecretText({ displayName: 'Service Token', required: true }),
    },
  }),
  actions: [
    validateConnectionAction,
    listDatabasesAction,
    getDatabaseAction,
    createDatabaseAction,
    deleteDatabaseAction,
    listBranchesAction,
    getBranchAction,
    createBranchAction,
    deleteBranchAction,
    listDeployRequestsAction,
    getDeployRequestAction,
    createDeployRequestAction,
    listDeployOperationsAction,
  ],
  triggers: [deployCompletedTrigger],
})
