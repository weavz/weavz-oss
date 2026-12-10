import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const GRAPHQL_URL = 'https://backboard.railway.com/graphql/v2'

async function railwayRequest(token: string, query: string, variables?: Record<string, unknown>) {
  const response = await fetch(GRAPHQL_URL, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ query, variables }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Railway API error (${response.status}): ${error}`)
  }
  const result = await response.json() as { data?: unknown; errors?: Array<{ message: string }> }
  if (result.errors && Array.isArray(result.errors) && result.errors.length > 0) {
    throw new Error(`Railway GraphQL error: ${result.errors.map((e: { message: string }) => e.message).join(', ')}`)
  }
  return result.data
}

const listProjectsAction = createAction({
  name: 'list_projects',
  displayName: 'List Projects',
  description: 'List all projects accessible to the authenticated user',
  requireAuth: true,
  props: {},
  async run(context) {
    const query = `query {
      projects {
        edges {
          node {
            id
            name
            description
            createdAt
            updatedAt
          }
        }
      }
    }`
    return railwayRequest(context.auth as unknown as string, query)
  },
})

const listServicesAction = createAction({
  name: 'list_services',
  displayName: 'List Services',
  description: 'List all services in a project',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
  },
  async run(context) {
    const { projectId } = context.propsValue as unknown as { projectId: string }
    const query = `query project($id: String!) {
      project(id: $id) {
        id
        name
        services {
          edges {
            node {
              id
              name
              createdAt
              updatedAt
            }
          }
        }
        environments {
          edges {
            node {
              id
              name
            }
          }
        }
      }
    }`
    return railwayRequest(context.auth as unknown as string, query, { id: projectId })
  },
})

const getDeploymentsAction = createAction({
  name: 'get_deployments',
  displayName: 'Get Deployments',
  description: 'List recent deployments for a service in a project',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
    serviceId: Property.ShortText({ displayName: 'Service ID', required: true }),
    environmentId: Property.ShortText({ displayName: 'Environment ID', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 10 }),
  },
  async run(context) {
    const { projectId, serviceId, environmentId, limit } = context.propsValue as unknown as {
      projectId: string; serviceId: string; environmentId?: string; limit?: number
    }
    const input: Record<string, unknown> = { projectId, serviceId }
    if (environmentId) input.environmentId = environmentId
    const query = `query deployments($input: DeploymentListInput!, $first: Int) {
      deployments(input: $input, first: $first) {
        edges {
          node {
            id
            status
            createdAt
            updatedAt
          }
        }
      }
    }`
    return railwayRequest(context.auth as unknown as string, query, { input, first: limit ?? 10 })
  },
})

const redeployAction = createAction({
  name: 'redeploy',
  displayName: 'Redeploy Service',
  description: 'Trigger a redeployment of a service in a specific environment',
  requireAuth: true,
  props: {
    serviceId: Property.ShortText({ displayName: 'Service ID', required: true }),
    environmentId: Property.ShortText({ displayName: 'Environment ID', required: true }),
  },
  async run(context) {
    const { serviceId, environmentId } = context.propsValue as unknown as { serviceId: string; environmentId: string }
    const query = `mutation serviceInstanceRedeploy($serviceId: String!, $environmentId: String!) {
      serviceInstanceRedeploy(serviceId: $serviceId, environmentId: $environmentId)
    }`
    return railwayRequest(context.auth as unknown as string, query, { serviceId, environmentId })
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Execute a custom GraphQL query or mutation against the Railway API',
  requireAuth: true,
  props: {
    query: Property.LongText({ displayName: 'GraphQL Query', description: 'The GraphQL query or mutation string', required: true }),
    variables: Property.Json({ displayName: 'Variables', description: 'Variables for the GraphQL query', required: false }),
  },
  async run(context) {
    const { query, variables } = context.propsValue as unknown as { query: string; variables?: Record<string, unknown> }
    return railwayRequest(context.auth as unknown as string, query, variables ?? undefined)
  },
})

const deploymentCompletedTrigger = createTrigger({
  name: 'deployment_completed',
  displayName: 'Deployment Completed',
  description: 'Triggers when a deployment reaches a terminal status (SUCCESS, FAILED, CRASHED, etc.)',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
    serviceId: Property.ShortText({ displayName: 'Service ID', required: true }),
  },
  sampleData: {
    id: 'dep_abc123',
    status: 'SUCCESS',
    createdAt: '2025-01-01T00:00:00.000Z',
  },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable() {},
  async run(context) {
    const lastPoll = (await context.store.get('lastPoll')) as string | null
    const { projectId, serviceId } = context.propsValue as unknown as { projectId: string; serviceId: string }
    const query = `query deployments($input: DeploymentListInput!, $first: Int) {
      deployments(input: $input, first: $first) {
        edges {
          node {
            id
            status
            createdAt
            updatedAt
          }
        }
      }
    }`
    const data = await railwayRequest(context.auth as unknown as string, query, {
      input: { projectId, serviceId },
      first: 20,
    }) as { deployments?: { edges?: Array<{ node: { id: string; status: string; createdAt: string; updatedAt: string } }> } }
    const terminalStatuses = ['SUCCESS', 'FAILED', 'CRASHED', 'REMOVED', 'SKIPPED']
    const deployments = data?.deployments?.edges?.map((e) => e.node) ?? []
    const completedDeployments = deployments.filter((d) => {
      if (!terminalStatuses.includes(d.status)) return false
      if (lastPoll && new Date(d.updatedAt) <= new Date(lastPoll)) return false
      return true
    })
    await context.store.put('lastPoll', new Date().toISOString())
    return completedDeployments
  },
})

export const railway = createPiece({
  displayName: 'Railway',
  description: 'Cloud infrastructure platform for deploying and managing applications',
  logoUrl: 'https://weavz.io/integrations/railway.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.SecretText({
    displayName: 'API Token',
    description: 'Your Railway personal API token',
    required: true,
  }),
  actions: [listProjectsAction, listServicesAction, getDeploymentsAction, redeployAction, customApiCallAction],
  triggers: [deploymentCompletedTrigger],
})
