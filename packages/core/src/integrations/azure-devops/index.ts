import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

// ============================================================================
// Azure DevOps — Developer collaboration platform for CI/CD, repos, and work tracking
// ============================================================================

async function azureDevopsRequest(
  token: string,
  organization: string,
  path: string,
  method = 'GET',
  body?: unknown,
  contentType = 'application/json',
) {
  const baseUrl = `https://dev.azure.com/${organization}`
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      'Authorization': `Basic ${btoa(':' + token)}`,
      'Content-Type': contentType,
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data: any = await response.json()
  if (!response.ok) throw new Error(`Azure DevOps API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

// --- Actions ---

const createWorkItemAction = createAction({
  name: 'create_work_item',
  displayName: 'Create Work Item',
  description: 'Create a new work item in Azure DevOps',
  requireAuth: true,
  props: {
    organization: Property.ShortText({ displayName: 'Organization', required: true }),
    project: Property.ShortText({ displayName: 'Project', required: true }),
    type: Property.StaticDropdown({
      displayName: 'Work Item Type', required: true, defaultValue: 'Task',
      options: { options: [
        { label: 'Task', value: 'Task' },
        { label: 'Bug', value: 'Bug' },
        { label: 'User Story', value: 'User Story' },
        { label: 'Feature', value: 'Feature' },
      ]},
    }),
    title: Property.ShortText({ displayName: 'Title', required: true }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    assignedTo: Property.ShortText({ displayName: 'Assigned To', description: 'Display name or email', required: false }),
  },
  async run(context) {
    const { organization, project, type, title, description, assignedTo } = context.propsValue as any
    const token = context.auth as unknown as string
    const patchDoc: Array<{ op: string; path: string; value: string }> = [
      { op: 'add', path: '/fields/System.Title', value: title },
    ]
    if (description) patchDoc.push({ op: 'add', path: '/fields/System.Description', value: description })
    if (assignedTo) patchDoc.push({ op: 'add', path: '/fields/System.AssignedTo', value: assignedTo })
    return azureDevopsRequest(
      token,
      organization,
      `/${project}/_apis/wit/workitems/$${type}?api-version=7.1`,
      'POST',
      patchDoc,
      'application/json-patch+json',
    )
  },
})

const listWorkItemsAction = createAction({
  name: 'list_work_items',
  displayName: 'List Work Items',
  description: 'Query work items using WIQL',
  requireAuth: true,
  props: {
    organization: Property.ShortText({ displayName: 'Organization', required: true }),
    project: Property.ShortText({ displayName: 'Project', required: true }),
    query: Property.LongText({
      displayName: 'WIQL Query', required: true,
      defaultValue: 'SELECT [System.Id], [System.Title], [System.State] FROM WorkItems WHERE [System.State] != \'Closed\' ORDER BY [System.CreatedDate] DESC',
    }),
  },
  async run(context) {
    const { organization, project, query } = context.propsValue as any
    const token = context.auth as unknown as string
    return azureDevopsRequest(token, organization, `/${project}/_apis/wit/wiql?api-version=7.1`, 'POST', { query })
  },
})

const createBuildAction = createAction({
  name: 'create_build',
  displayName: 'Queue Build',
  description: 'Queue a new build in Azure DevOps',
  requireAuth: true,
  props: {
    organization: Property.ShortText({ displayName: 'Organization', required: true }),
    project: Property.ShortText({ displayName: 'Project', required: true }),
    definitionId: Property.Number({ displayName: 'Definition ID', required: true }),
  },
  async run(context) {
    const { organization, project, definitionId } = context.propsValue as any
    const token = context.auth as unknown as string
    return azureDevopsRequest(token, organization, `/${project}/_apis/build/builds?api-version=7.1`, 'POST', {
      definition: { id: definitionId },
    })
  },
})

const getBuildStatusAction = createAction({
  name: 'get_build_status',
  displayName: 'Get Build Status',
  description: 'Get the status of a build',
  requireAuth: true,
  props: {
    organization: Property.ShortText({ displayName: 'Organization', required: true }),
    project: Property.ShortText({ displayName: 'Project', required: true }),
    buildId: Property.Number({ displayName: 'Build ID', required: true }),
  },
  async run(context) {
    const { organization, project, buildId } = context.propsValue as any
    const token = context.auth as unknown as string
    return azureDevopsRequest(token, organization, `/${project}/_apis/build/builds/${buildId}?api-version=7.1`)
  },
})

const createPullRequestAction = createAction({
  name: 'create_pull_request',
  displayName: 'Create Pull Request',
  description: 'Create a new pull request in a Git repository',
  requireAuth: true,
  props: {
    organization: Property.ShortText({ displayName: 'Organization', required: true }),
    project: Property.ShortText({ displayName: 'Project', required: true }),
    repositoryId: Property.ShortText({ displayName: 'Repository ID', required: true }),
    sourceRefName: Property.ShortText({ displayName: 'Source Branch', description: 'e.g. refs/heads/feature-branch', required: true }),
    targetRefName: Property.ShortText({ displayName: 'Target Branch', required: true, defaultValue: 'refs/heads/main' }),
    title: Property.ShortText({ displayName: 'Title', required: true }),
    description: Property.LongText({ displayName: 'Description', required: false }),
  },
  async run(context) {
    const { organization, project, repositoryId, sourceRefName, targetRefName, title, description } = context.propsValue as any
    const token = context.auth as unknown as string
    const body: Record<string, unknown> = { sourceRefName, targetRefName, title }
    if (description) body.description = description
    return azureDevopsRequest(token, organization, `/${project}/_apis/git/repositories/${repositoryId}/pullrequests?api-version=7.1`, 'POST', body)
  },
})

const listProjectsAction = createAction({
  name: 'list_projects',
  displayName: 'List Projects',
  description: 'List all projects in an Azure DevOps organization',
  requireAuth: true,
  props: {
    organization: Property.ShortText({ displayName: 'Organization', required: true }),
  },
  async run(context) {
    const { organization } = context.propsValue as any
    const token = context.auth as unknown as string
    return azureDevopsRequest(token, organization, '/_apis/projects?api-version=7.1')
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Azure DevOps API',
  requireAuth: true,
  props: {
    organization: Property.ShortText({ displayName: 'Organization', required: true }),
    method: Property.StaticDropdown({
      displayName: 'Method', required: true, defaultValue: 'GET',
      options: { options: [
        { label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' },
        { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' },
        { label: 'DELETE', value: 'DELETE' },
      ]},
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'API path (e.g. /myproject/_apis/wit/workitems/123)', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
    queryParams: Property.Object({ displayName: 'Query Parameters', required: false }),
  },
  async run(context) {
    const { organization, method, path, body, queryParams } = context.propsValue as any
    const token = context.auth as unknown as string
    const params = queryParams ? '?' + new URLSearchParams(queryParams).toString() : ''
    return azureDevopsRequest(token, organization, `${path}${params}`, method, body ?? undefined)
  },
})

// --- Triggers ---

const newWorkItemTrigger = createTrigger({
  name: 'new_work_item',
  displayName: 'New Work Item',
  description: 'Triggers when a new work item is created',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {
    organization: Property.ShortText({ displayName: 'Organization', required: true }),
    project: Property.ShortText({ displayName: 'Project', required: true }),
  },
  sampleData: { eventType: 'workitem.created', resource: { id: 1, fields: { 'System.Title': 'Sample Work Item' } } },
  async onEnable(context) {
    const token = context.auth as unknown as string
    const { organization, project } = context.propsValue as any
    const res = await azureDevopsRequest(token, organization, '/_apis/hooks/subscriptions?api-version=7.1', 'POST', {
      publisherId: 'tfs',
      eventType: 'workitem.created',
      consumerId: 'webHooks',
      consumerActionId: 'httpRequest',
      publisherInputs: { projectId: project },
      consumerInputs: { url: context.webhookUrl },
    })
    await context.store.put('webhookId', res.id)
  },
  async onDisable(context) {
    const token = context.auth as unknown as string
    const { organization } = context.propsValue as any
    const id = await context.store.get('webhookId')
    if (id) await azureDevopsRequest(token, organization, `/_apis/hooks/subscriptions/${id}?api-version=7.1`, 'DELETE')
  },
  async run(context) {
    return [context.payload.body]
  },
})

const buildCompletedTrigger = createTrigger({
  name: 'build_completed',
  displayName: 'Build Completed',
  description: 'Triggers when a build completes',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {
    organization: Property.ShortText({ displayName: 'Organization', required: true }),
    project: Property.ShortText({ displayName: 'Project', required: true }),
  },
  sampleData: { eventType: 'build.complete', resource: { id: 123, status: 'completed', result: 'succeeded' } },
  async onEnable(context) {
    const token = context.auth as unknown as string
    const { organization, project } = context.propsValue as any
    const res = await azureDevopsRequest(token, organization, '/_apis/hooks/subscriptions?api-version=7.1', 'POST', {
      publisherId: 'tfs',
      eventType: 'build.complete',
      consumerId: 'webHooks',
      consumerActionId: 'httpRequest',
      publisherInputs: { projectId: project },
      consumerInputs: { url: context.webhookUrl },
    })
    await context.store.put('webhookId', res.id)
  },
  async onDisable(context) {
    const token = context.auth as unknown as string
    const { organization } = context.propsValue as any
    const id = await context.store.get('webhookId')
    if (id) await azureDevopsRequest(token, organization, `/_apis/hooks/subscriptions/${id}?api-version=7.1`, 'DELETE')
  },
  async run(context) {
    return [context.payload.body]
  },
})

const prCreatedTrigger = createTrigger({
  name: 'pr_created',
  displayName: 'Pull Request Created',
  description: 'Triggers when a new pull request is created',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {
    organization: Property.ShortText({ displayName: 'Organization', required: true }),
    project: Property.ShortText({ displayName: 'Project', required: true }),
  },
  sampleData: { eventType: 'git.pullrequest.created', resource: { pullRequestId: 1, title: 'Sample PR', status: 'active' } },
  async onEnable(context) {
    const token = context.auth as unknown as string
    const { organization, project } = context.propsValue as any
    const res = await azureDevopsRequest(token, organization, '/_apis/hooks/subscriptions?api-version=7.1', 'POST', {
      publisherId: 'tfs',
      eventType: 'git.pullrequest.created',
      consumerId: 'webHooks',
      consumerActionId: 'httpRequest',
      publisherInputs: { projectId: project },
      consumerInputs: { url: context.webhookUrl },
    })
    await context.store.put('webhookId', res.id)
  },
  async onDisable(context) {
    const token = context.auth as unknown as string
    const { organization } = context.propsValue as any
    const id = await context.store.get('webhookId')
    if (id) await azureDevopsRequest(token, organization, `/_apis/hooks/subscriptions/${id}?api-version=7.1`, 'DELETE')
  },
  async run(context) {
    return [context.payload.body]
  },
})

// --- Piece ---

export const azureDevops = createPiece({
  displayName: 'Azure DevOps',
  description: 'Developer collaboration platform for CI/CD, repos, and work tracking',
  logoUrl: 'https://weavz.io/integrations/azure-devops.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.SecretText({
    displayName: 'Personal Access Token',
    description: 'Azure DevOps Personal Access Token (PAT)',
    required: true,
  }),
  actions: [
    createWorkItemAction, listWorkItemsAction, createBuildAction,
    getBuildStatusAction, createPullRequestAction, listProjectsAction,
    customApiCallAction,
  ],
  triggers: [newWorkItemTrigger, buildCompletedTrigger, prCreatedTrigger],
})
