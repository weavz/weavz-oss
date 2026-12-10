import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

const BASE_URL = 'https://console.neon.tech/api/v2'

type NeonRequestOptions = {
  method?: string
  body?: unknown
  query?: Record<string, unknown>
}

function addQuery(params: URLSearchParams, key: string, value: unknown) {
  if (value === undefined || value === null || value === '') return
  params.set(key, String(value))
}

function appendQuery(path: string, query?: Record<string, unknown>): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query ?? {})) {
    addQuery(params, key, value)
  }
  const queryString = params.toString()
  return queryString ? `${path}${path.includes('?') ? '&' : '?'}${queryString}` : path
}

function clamp(value: number | undefined, fallback: number, min: number, max: number): number {
  const candidate = Number.isFinite(value) ? Number(value) : fallback
  return Math.max(min, Math.min(candidate, max))
}

async function neonRequest(token: string, path: string, options: NeonRequestOptions = {}) {
  const response = await fetch(`${BASE_URL}${appendQuery(path, options.query)}`, {
    method: options.method ?? 'GET',
    headers: {
      Accept: 'application/json',
      ...(options.body === undefined ? {} : { 'Content-Type': 'application/json' }),
      Authorization: `Bearer ${token}`,
    },
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
  })
  const text = await response.text()
  let data: unknown = null
  if (text) {
    try {
      data = JSON.parse(text)
    } catch {
      data = text
    }
  }
  if (!response.ok) {
    throw new Error(`Neon API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  }
  return data
}

function requireConfirmation(value: string, expected: string, label: string) {
  if (value !== expected) throw new Error(`${label} confirmation must exactly match.`)
}

function responseItems(response: unknown, key: string): Record<string, unknown>[] {
  if (!response || typeof response !== 'object') return []
  const value = response as Record<string, unknown>
  const items = value[key]
  return Array.isArray(items) ? items as Record<string, unknown>[] : []
}

const listProjectsAction = createAction({
  name: 'list_projects',
  displayName: 'List Projects',
  description: 'List Neon projects for the authenticated account or organization.',
  requireAuth: true,
  props: {
    limit: Property.Number({
      displayName: 'Limit',
      description: 'Maximum projects to return, from 1 to 400.',
      required: false,
      defaultValue: 10,
    }),
    cursor: Property.ShortText({
      displayName: 'Cursor',
      description: 'Pagination cursor from the previous response.',
      required: false,
    }),
    search: Property.ShortText({
      displayName: 'Search',
      description: 'Search by project name or ID.',
      required: false,
    }),
    orgId: Property.ShortText({
      displayName: 'Organization ID',
      description: 'Optional Neon organization ID.',
      required: false,
    }),
  },
  async run(context) {
    const { limit, cursor, search, orgId } = context.propsValue as {
      limit?: number
      cursor?: string
      search?: string
      orgId?: string
    }
    return neonRequest(secretTextValue(context.auth, 'Neon API key'), '/projects', {
      query: {
        limit: clamp(limit, 10, 1, 400),
        cursor,
        search,
        org_id: orgId,
      },
    })
  },
})

const createProjectAction = createAction({
  name: 'create_project',
  displayName: 'Create Project',
  description: 'Create a Neon project with the requested name and region.',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Project Name', required: true }),
    region_id: Property.ShortText({
      displayName: 'Region ID',
      description: 'Neon region ID, for example aws-us-east-2.',
      required: false,
      defaultValue: 'aws-us-east-2',
    }),
  },
  async run(context) {
    const { name, region_id } = context.propsValue as { name: string; region_id?: string }
    return neonRequest(secretTextValue(context.auth, 'Neon API key'), '/projects', {
      method: 'POST',
      body: {
        project: {
          name,
          region_id: region_id ?? 'aws-us-east-2',
        },
      },
    })
  },
})

const deleteProjectAction = createAction({
  name: 'delete_project',
  displayName: 'Delete Project',
  description: 'Delete a Neon project and all endpoints, branches, databases, and users. Recoverable projects can be restored by Neon for a limited window.',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
    confirmProjectId: Property.ShortText({ displayName: 'Confirm Project ID', description: 'Must exactly match Project ID.', required: true }),
  },
  async run(context) {
    const { projectId, confirmProjectId } = context.propsValue as { projectId: string; confirmProjectId: string }
    requireConfirmation(confirmProjectId, projectId, 'Project ID')
    return neonRequest(secretTextValue(context.auth, 'Neon API key'), `/projects/${encodeURIComponent(projectId)}`, { method: 'DELETE' })
  },
})

const recoverProjectAction = createAction({
  name: 'recover_project',
  displayName: 'Recover Project',
  description: 'Recover a recently deleted Neon project when the API key has access and Neon still lists it as recoverable.',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
  },
  async run(context) {
    const { projectId } = context.propsValue as { projectId: string }
    return neonRequest(secretTextValue(context.auth, 'Neon API key'), `/projects/${encodeURIComponent(projectId)}/recover`, { method: 'POST' })
  },
})

const getProjectAction = createAction({
  name: 'get_project',
  displayName: 'Get Project',
  description: 'Get details for a Neon project.',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
  },
  async run(context) {
    const { projectId } = context.propsValue as { projectId: string }
    return neonRequest(secretTextValue(context.auth, 'Neon API key'), `/projects/${encodeURIComponent(projectId)}`)
  },
})

const listBranchesAction = createAction({
  name: 'list_branches',
  displayName: 'List Branches',
  description: 'List branches for a Neon project.',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
    limit: Property.Number({
      displayName: 'Limit',
      description: 'Maximum branches to return, from 1 to 10000.',
      required: false,
      defaultValue: 100,
    }),
    cursor: Property.ShortText({ displayName: 'Cursor', description: 'Pagination cursor from the previous response.', required: false }),
    search: Property.ShortText({ displayName: 'Search', description: 'Search by branch name or ID.', required: false }),
    sortBy: Property.StaticDropdown({
      displayName: 'Sort By',
      required: false,
      defaultValue: 'updated_at',
      options: {
        options: [
          { label: 'Updated at', value: 'updated_at' },
          { label: 'Created at', value: 'created_at' },
          { label: 'Name', value: 'name' },
        ],
      },
    }),
    sortOrder: Property.StaticDropdown({
      displayName: 'Sort Order',
      required: false,
      defaultValue: 'desc',
      options: {
        options: [
          { label: 'Descending', value: 'desc' },
          { label: 'Ascending', value: 'asc' },
        ],
      },
    }),
  },
  async run(context) {
    const { projectId, limit, cursor, search, sortBy, sortOrder } = context.propsValue as {
      projectId: string
      limit?: number
      cursor?: string
      search?: string
      sortBy?: string
      sortOrder?: string
    }
    return neonRequest(secretTextValue(context.auth, 'Neon API key'), `/projects/${encodeURIComponent(projectId)}/branches`, {
      query: {
        limit: clamp(limit, 100, 1, 10000),
        cursor,
        search,
        sort_by: sortBy,
        sort_order: sortOrder,
      },
    })
  },
})

const getBranchAction = createAction({
  name: 'get_branch',
  displayName: 'Get Branch',
  description: 'Retrieve details for one Neon branch.',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
    branchId: Property.ShortText({ displayName: 'Branch ID', required: true }),
  },
  async run(context) {
    const { projectId, branchId } = context.propsValue as { projectId: string; branchId: string }
    return neonRequest(secretTextValue(context.auth, 'Neon API key'), `/projects/${encodeURIComponent(projectId)}/branches/${encodeURIComponent(branchId)}`)
  },
})

const createBranchAction = createAction({
  name: 'create_branch',
  displayName: 'Create Branch',
  description: 'Create a branch in a Neon project for development, testing, or migration work.',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
    name: Property.ShortText({ displayName: 'Branch Name', required: true }),
    parent_id: Property.ShortText({
      displayName: 'Parent Branch ID',
      description: 'Optional parent branch ID. Neon uses the project default branch when omitted.',
      required: false,
    }),
  },
  async run(context) {
    const { projectId, name, parent_id } = context.propsValue as {
      projectId: string
      name: string
      parent_id?: string
    }
    return neonRequest(secretTextValue(context.auth, 'Neon API key'), `/projects/${encodeURIComponent(projectId)}/branches`, {
      method: 'POST',
      body: {
        branch: {
          name,
          ...(parent_id ? { parent_id } : {}),
        },
      },
    })
  },
})

const deleteBranchAction = createAction({
  name: 'delete_branch',
  displayName: 'Delete Branch',
  description: 'Delete a Neon branch. Neon does not allow deleting root/default branches or branches with children.',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
    branchId: Property.ShortText({ displayName: 'Branch ID', required: true }),
    confirmBranchId: Property.ShortText({ displayName: 'Confirm Branch ID', description: 'Must exactly match Branch ID.', required: true }),
  },
  async run(context) {
    const { projectId, branchId, confirmBranchId } = context.propsValue as {
      projectId: string
      branchId: string
      confirmBranchId: string
    }
    requireConfirmation(confirmBranchId, branchId, 'Branch ID')
    return neonRequest(secretTextValue(context.auth, 'Neon API key'), `/projects/${encodeURIComponent(projectId)}/branches/${encodeURIComponent(branchId)}`, { method: 'DELETE' })
  },
})

const listDatabasesAction = createAction({
  name: 'list_databases',
  displayName: 'List Databases',
  description: 'List databases for a Neon branch.',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
    branchId: Property.ShortText({ displayName: 'Branch ID', required: true }),
  },
  async run(context) {
    const { projectId, branchId } = context.propsValue as { projectId: string; branchId: string }
    return neonRequest(secretTextValue(context.auth, 'Neon API key'), `/projects/${encodeURIComponent(projectId)}/branches/${encodeURIComponent(branchId)}/databases`)
  },
})

const getDatabaseAction = createAction({
  name: 'get_database',
  displayName: 'Get Database',
  description: 'Retrieve details for one database on a Neon branch.',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
    branchId: Property.ShortText({ displayName: 'Branch ID', required: true }),
    databaseName: Property.ShortText({ displayName: 'Database Name', required: true }),
  },
  async run(context) {
    const { projectId, branchId, databaseName } = context.propsValue as {
      projectId: string
      branchId: string
      databaseName: string
    }
    return neonRequest(secretTextValue(context.auth, 'Neon API key'), `/projects/${encodeURIComponent(projectId)}/branches/${encodeURIComponent(branchId)}/databases/${encodeURIComponent(databaseName)}`)
  },
})

const listBranchEndpointsAction = createAction({
  name: 'list_branch_endpoints',
  displayName: 'List Branch Endpoints',
  description: 'List compute endpoints for a Neon branch.',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
    branchId: Property.ShortText({ displayName: 'Branch ID', required: true }),
  },
  async run(context) {
    const { projectId, branchId } = context.propsValue as { projectId: string; branchId: string }
    return neonRequest(secretTextValue(context.auth, 'Neon API key'), `/projects/${encodeURIComponent(projectId)}/branches/${encodeURIComponent(branchId)}/endpoints`)
  },
})

const listProjectEndpointsAction = createAction({
  name: 'list_project_endpoints',
  displayName: 'List Project Endpoints',
  description: 'List compute endpoints for a Neon project.',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
  },
  async run(context) {
    const { projectId } = context.propsValue as { projectId: string }
    return neonRequest(secretTextValue(context.auth, 'Neon API key'), `/projects/${encodeURIComponent(projectId)}/endpoints`)
  },
})

const getEndpointAction = createAction({
  name: 'get_endpoint',
  displayName: 'Get Endpoint',
  description: 'Retrieve one Neon compute endpoint.',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
    endpointId: Property.ShortText({ displayName: 'Endpoint ID', required: true }),
  },
  async run(context) {
    const { projectId, endpointId } = context.propsValue as { projectId: string; endpointId: string }
    return neonRequest(secretTextValue(context.auth, 'Neon API key'), `/projects/${encodeURIComponent(projectId)}/endpoints/${encodeURIComponent(endpointId)}`)
  },
})

const createEndpointAction = createAction({
  name: 'create_endpoint',
  displayName: 'Create Endpoint',
  description: 'Create a Neon compute endpoint for a branch.',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
    branchId: Property.ShortText({ displayName: 'Branch ID', required: true }),
    type: Property.StaticDropdown({
      displayName: 'Endpoint Type',
      required: true,
      defaultValue: 'read_write',
      options: { options: [{ label: 'Read/write', value: 'read_write' }, { label: 'Read only', value: 'read_only' }] },
    }),
    autoscalingLimitMinCu: Property.Number({ displayName: 'Autoscaling Min CU', required: false }),
    autoscalingLimitMaxCu: Property.Number({ displayName: 'Autoscaling Max CU', required: false }),
    suspendTimeoutSeconds: Property.Number({ displayName: 'Suspend Timeout Seconds', required: false }),
  },
  async run(context) {
    const props = context.propsValue as {
      projectId: string
      branchId: string
      type: string
      autoscalingLimitMinCu?: number
      autoscalingLimitMaxCu?: number
      suspendTimeoutSeconds?: number
    }
    return neonRequest(secretTextValue(context.auth, 'Neon API key'), `/projects/${encodeURIComponent(props.projectId)}/endpoints`, {
      method: 'POST',
      body: {
        endpoint: {
          branch_id: props.branchId,
          type: props.type,
          autoscaling_limit_min_cu: props.autoscalingLimitMinCu,
          autoscaling_limit_max_cu: props.autoscalingLimitMaxCu,
          suspend_timeout_seconds: props.suspendTimeoutSeconds,
        },
      },
    })
  },
})

function endpointLifecycleAction(name: string, displayName: string, suffix: string) {
  return createAction({
    name,
    displayName,
    description: `${displayName} a Neon compute endpoint.`,
    requireAuth: true,
    props: {
      projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
      endpointId: Property.ShortText({ displayName: 'Endpoint ID', required: true }),
    },
    async run(context) {
      const { projectId, endpointId } = context.propsValue as { projectId: string; endpointId: string }
      return neonRequest(secretTextValue(context.auth, 'Neon API key'), `/projects/${encodeURIComponent(projectId)}/endpoints/${encodeURIComponent(endpointId)}/${suffix}`, { method: 'POST' })
    },
  })
}

const startEndpointAction = endpointLifecycleAction('start_endpoint', 'Start Endpoint', 'start')
const suspendEndpointAction = endpointLifecycleAction('suspend_endpoint', 'Suspend Endpoint', 'suspend')

const deleteEndpointAction = createAction({
  name: 'delete_endpoint',
  displayName: 'Delete Endpoint',
  description: 'Delete a Neon compute endpoint by exact ID. Existing network connections are dropped.',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
    endpointId: Property.ShortText({ displayName: 'Endpoint ID', required: true }),
    confirmEndpointId: Property.ShortText({ displayName: 'Confirm Endpoint ID', description: 'Must exactly match Endpoint ID.', required: true }),
  },
  async run(context) {
    const { projectId, endpointId, confirmEndpointId } = context.propsValue as {
      projectId: string
      endpointId: string
      confirmEndpointId: string
    }
    requireConfirmation(confirmEndpointId, endpointId, 'Endpoint ID')
    return neonRequest(secretTextValue(context.auth, 'Neon API key'), `/projects/${encodeURIComponent(projectId)}/endpoints/${encodeURIComponent(endpointId)}`, { method: 'DELETE' })
  },
})

const listOperationsAction = createAction({
  name: 'list_operations',
  displayName: 'List Operations',
  description: 'List recent Neon operations for a project with cursor pagination.',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
  },
  async run(context) {
    const { projectId, limit, cursor } = context.propsValue as { projectId: string; limit?: number; cursor?: string }
    return neonRequest(secretTextValue(context.auth, 'Neon API key'), `/projects/${encodeURIComponent(projectId)}/operations`, {
      query: { limit: clamp(limit, 50, 1, 1000), cursor },
    })
  },
})

const getOperationAction = createAction({
  name: 'get_operation',
  displayName: 'Get Operation',
  description: 'Get one Neon asynchronous operation by ID.',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
    operationId: Property.ShortText({ displayName: 'Operation ID', required: true }),
  },
  async run(context) {
    const { projectId, operationId } = context.propsValue as { projectId: string; operationId: string }
    return neonRequest(secretTextValue(context.auth, 'Neon API key'), `/projects/${encodeURIComponent(projectId)}/operations/${encodeURIComponent(operationId)}`)
  },
})

const getConnectionUriAction = createAction({
  name: 'get_connection_uri',
  displayName: 'Get Connection URI',
  description: 'Retrieve a Postgres connection URI for a Neon database and role.',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
    databaseName: Property.ShortText({ displayName: 'Database Name', required: true }),
    roleName: Property.ShortText({ displayName: 'Role Name', required: true }),
    branchId: Property.ShortText({
      displayName: 'Branch ID',
      description: 'Optional branch ID. Defaults to the project default branch.',
      required: false,
    }),
    endpointId: Property.ShortText({
      displayName: 'Endpoint ID',
      description: 'Optional compute endpoint ID. Defaults to the branch read-write endpoint.',
      required: false,
    }),
    pooled: Property.Checkbox({
      displayName: 'Pooled',
      description: 'Return a pooled connection URI when available.',
      required: false,
      defaultValue: false,
    }),
  },
  async run(context) {
    const { projectId, databaseName, roleName, branchId, endpointId, pooled } = context.propsValue as {
      projectId: string
      databaseName: string
      roleName: string
      branchId?: string
      endpointId?: string
      pooled?: boolean
    }
    return neonRequest(secretTextValue(context.auth, 'Neon API key'), `/projects/${encodeURIComponent(projectId)}/connection_uri`, {
      query: {
        database_name: databaseName,
        role_name: roleName,
        branch_id: branchId,
        endpoint_id: endpointId,
        pooled: pooled ? 'true' : undefined,
      },
    })
  },
})

const newOperationTrigger = createTrigger({
  name: 'new_operation',
  displayName: 'New Operation',
  description: 'Poll Neon project operations and emit operations not seen after the first baseline run.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
  },
  sampleData: {
    id: '22acbb37-209b-4b90-a39c-8460090e1329',
    action: 'create_branch',
    status: 'running',
  },
  async onEnable(context) {
    const { projectId, limit } = context.propsValue as { projectId: string; limit?: number }
    const response = await neonRequest(secretTextValue(context.auth, 'Neon API key'), `/projects/${encodeURIComponent(projectId)}/operations`, {
      query: { limit: clamp(limit, 50, 1, 1000) },
    })
    await context.store.put('operationIds', JSON.stringify(responseItems(response, 'operations').map((operation) => String(operation.id))))
  },
  async onDisable(context) {
    await context.store.delete('operationIds')
  },
  async run(context) {
    const { projectId, limit } = context.propsValue as { projectId: string; limit?: number }
    const response = await neonRequest(secretTextValue(context.auth, 'Neon API key'), `/projects/${encodeURIComponent(projectId)}/operations`, {
      query: { limit: clamp(limit, 50, 1, 1000) },
    })
    const operations = responseItems(response, 'operations')
    const previous = new Set(JSON.parse(((await context.store.get('operationIds')) as string | null) ?? '[]') as string[])
    await context.store.put('operationIds', JSON.stringify(operations.map((operation) => String(operation.id))))
    return operations.filter((operation) => !previous.has(String(operation.id)))
  },
})

export const neonDb = createPiece({
  displayName: 'Neon',
  description: 'Serverless Postgres with branching, databases, compute endpoints, and connection URI lookup.',
  logoUrl: 'https://weavz.io/integrations/neon-db.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your Neon API key. Personal, organization, and project-scoped keys are supported by Neon.',
    required: true,
  }),
  actions: [
    listProjectsAction,
    getProjectAction,
    createProjectAction,
    deleteProjectAction,
    recoverProjectAction,
    listBranchesAction,
    getBranchAction,
    createBranchAction,
    deleteBranchAction,
    listDatabasesAction,
    getDatabaseAction,
    listBranchEndpointsAction,
    listProjectEndpointsAction,
    getEndpointAction,
    createEndpointAction,
    startEndpointAction,
    suspendEndpointAction,
    deleteEndpointAction,
    listOperationsAction,
    getOperationAction,
    getConnectionUriAction,
  ],
  triggers: [newOperationTrigger],
})
