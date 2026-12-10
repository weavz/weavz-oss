import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

// ============================================================================
// GitLab — DevOps lifecycle platform
// ============================================================================

const DEFAULT_INSTANCE = 'https://gitlab.com'

async function gitlabRequest(token: string, instanceUrl: string, path: string, method = 'GET', body?: Record<string, unknown>): Promise<any> {
  const base = (instanceUrl || DEFAULT_INSTANCE).replace(/\/$/, '') + '/api/v4'
  const response = await fetch(`${base}${path}`, {
    method,
    headers: {
      'PRIVATE-TOKEN': token,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await response.json()
  if (!response.ok) throw new Error(`GitLab API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

const instanceUrlProp = Property.ShortText({
  displayName: 'Instance URL',
  description: 'GitLab instance URL (default: https://gitlab.com)',
  required: false,
  defaultValue: DEFAULT_INSTANCE,
})

// --- Actions ---

const createIssueAction = createAction({
  name: 'create_issue',
  displayName: 'Create Issue',
  description: 'Create a new issue in a GitLab project',
  requireAuth: true,
  props: {
    instanceUrl: instanceUrlProp,
    projectId: Property.ShortText({ displayName: 'Project ID', description: 'Project ID or URL-encoded path', required: true }),
    title: Property.ShortText({ displayName: 'Title', required: true }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    labels: Property.ShortText({ displayName: 'Labels', description: 'Comma-separated labels', required: false }),
    assignee_ids: Property.ShortText({ displayName: 'Assignee IDs', description: 'Comma-separated user IDs', required: false }),
    milestone_id: Property.ShortText({ displayName: 'Milestone ID', required: false }),
  },
  async run(context) {
    const { instanceUrl, projectId, title, description, labels, assignee_ids, milestone_id } = context.propsValue as any
    const token = context.auth as unknown as string
    const body: Record<string, unknown> = { title }
    if (description) body.description = description
    if (labels) body.labels = labels
    if (assignee_ids) body.assignee_ids = assignee_ids.split(',').map((id: string) => Number(id.trim()))
    if (milestone_id) body.milestone_id = Number(milestone_id)
    return gitlabRequest(token, instanceUrl, `/projects/${encodeURIComponent(projectId)}/issues`, 'POST', body)
  },
})

const listIssuesAction = createAction({
  name: 'list_issues',
  displayName: 'List Issues',
  description: 'List issues in a GitLab project',
  requireAuth: true,
  props: {
    instanceUrl: instanceUrlProp,
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
    state: Property.StaticDropdown({
      displayName: 'State', required: false, defaultValue: 'opened',
      options: { options: [
        { label: 'Opened', value: 'opened' },
        { label: 'Closed', value: 'closed' },
        { label: 'All', value: 'all' },
      ]},
    }),
    labels: Property.ShortText({ displayName: 'Labels', description: 'Comma-separated labels to filter by', required: false }),
    per_page: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 20 }),
  },
  async run(context) {
    const { instanceUrl, projectId, state, labels, per_page } = context.propsValue as any
    const token = context.auth as unknown as string
    const params = new URLSearchParams()
    if (state) params.set('state', state)
    if (labels) params.set('labels', labels)
    if (per_page) params.set('per_page', String(per_page))
    return gitlabRequest(token, instanceUrl, `/projects/${encodeURIComponent(projectId)}/issues?${params}`)
  },
})

const updateIssueAction = createAction({
  name: 'update_issue',
  displayName: 'Update Issue',
  description: 'Update an existing issue',
  requireAuth: true,
  props: {
    instanceUrl: instanceUrlProp,
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
    issueIid: Property.Number({ displayName: 'Issue IID', description: 'Internal issue ID', required: true }),
    title: Property.ShortText({ displayName: 'Title', required: false }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    state_event: Property.StaticDropdown({
      displayName: 'State Event', required: false,
      options: { options: [
        { label: 'Close', value: 'close' },
        { label: 'Reopen', value: 'reopen' },
      ]},
    }),
    labels: Property.ShortText({ displayName: 'Labels', description: 'Comma-separated labels', required: false }),
  },
  async run(context) {
    const { instanceUrl, projectId, issueIid, title, description, state_event, labels } = context.propsValue as any
    const token = context.auth as unknown as string
    const body: Record<string, unknown> = {}
    if (title !== undefined && title !== '') body.title = title
    if (description !== undefined && description !== '') body.description = description
    if (state_event) body.state_event = state_event
    if (labels !== undefined && labels !== '') body.labels = labels
    return gitlabRequest(token, instanceUrl, `/projects/${encodeURIComponent(projectId)}/issues/${issueIid}`, 'PUT', body)
  },
})

const createMergeRequestAction = createAction({
  name: 'create_merge_request',
  displayName: 'Create Merge Request',
  description: 'Create a new merge request',
  requireAuth: true,
  props: {
    instanceUrl: instanceUrlProp,
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
    source_branch: Property.ShortText({ displayName: 'Source Branch', required: true }),
    target_branch: Property.ShortText({ displayName: 'Target Branch', required: true, defaultValue: 'main' }),
    title: Property.ShortText({ displayName: 'Title', required: true }),
    description: Property.LongText({ displayName: 'Description', required: false }),
  },
  async run(context) {
    const { instanceUrl, projectId, source_branch, target_branch, title, description } = context.propsValue as any
    const token = context.auth as unknown as string
    const body: Record<string, unknown> = { source_branch, target_branch, title }
    if (description) body.description = description
    return gitlabRequest(token, instanceUrl, `/projects/${encodeURIComponent(projectId)}/merge_requests`, 'POST', body)
  },
})

const listMergeRequestsAction = createAction({
  name: 'list_merge_requests',
  displayName: 'List Merge Requests',
  description: 'List merge requests in a project',
  requireAuth: true,
  props: {
    instanceUrl: instanceUrlProp,
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
    state: Property.StaticDropdown({
      displayName: 'State', required: false, defaultValue: 'opened',
      options: { options: [
        { label: 'Opened', value: 'opened' },
        { label: 'Closed', value: 'closed' },
        { label: 'Merged', value: 'merged' },
        { label: 'All', value: 'all' },
      ]},
    }),
    per_page: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 20 }),
  },
  async run(context) {
    const { instanceUrl, projectId, state, per_page } = context.propsValue as any
    const token = context.auth as unknown as string
    const params = new URLSearchParams()
    if (state) params.set('state', state)
    if (per_page) params.set('per_page', String(per_page))
    return gitlabRequest(token, instanceUrl, `/projects/${encodeURIComponent(projectId)}/merge_requests?${params}`)
  },
})

const triggerPipelineAction = createAction({
  name: 'trigger_pipeline',
  displayName: 'Trigger Pipeline',
  description: 'Trigger a new pipeline run',
  requireAuth: true,
  props: {
    instanceUrl: instanceUrlProp,
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
    ref: Property.ShortText({ displayName: 'Ref', description: 'Branch or tag to run the pipeline on', required: true }),
    variables: Property.Json({ displayName: 'Variables', description: 'Pipeline variables as JSON array of {key, value} objects', required: false }),
  },
  async run(context) {
    const { instanceUrl, projectId, ref, variables } = context.propsValue as any
    const token = context.auth as unknown as string
    const body: Record<string, unknown> = { ref }
    if (variables) body.variables = variables
    return gitlabRequest(token, instanceUrl, `/projects/${encodeURIComponent(projectId)}/pipeline`, 'POST', body)
  },
})

const listProjectsAction = createAction({
  name: 'list_projects',
  displayName: 'List Projects',
  description: 'List GitLab projects',
  requireAuth: true,
  props: {
    instanceUrl: instanceUrlProp,
    membership: Property.Checkbox({ displayName: 'Only My Projects', required: false, defaultValue: true }),
    per_page: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 20 }),
    search: Property.ShortText({ displayName: 'Search', description: 'Search projects by name', required: false }),
  },
  async run(context) {
    const { instanceUrl, membership, per_page, search } = context.propsValue as any
    const token = context.auth as unknown as string
    const params = new URLSearchParams()
    if (membership !== undefined) params.set('membership', String(membership))
    if (per_page) params.set('per_page', String(per_page))
    if (search) params.set('search', search)
    return gitlabRequest(token, instanceUrl, `/projects?${params}`)
  },
})

const createBranchAction = createAction({
  name: 'create_branch',
  displayName: 'Create Branch',
  description: 'Create a new branch in a project',
  requireAuth: true,
  props: {
    instanceUrl: instanceUrlProp,
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
    branch: Property.ShortText({ displayName: 'Branch Name', required: true }),
    ref: Property.ShortText({ displayName: 'Source Ref', description: 'Branch or commit to create from', required: true, defaultValue: 'main' }),
  },
  async run(context) {
    const { instanceUrl, projectId, branch, ref } = context.propsValue as any
    const token = context.auth as unknown as string
    return gitlabRequest(token, instanceUrl, `/projects/${encodeURIComponent(projectId)}/repository/branches`, 'POST', { branch, ref })
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the GitLab API',
  requireAuth: true,
  props: {
    instanceUrl: instanceUrlProp,
    method: Property.StaticDropdown({
      displayName: 'Method', required: true, defaultValue: 'GET',
      options: { options: [
        { label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' },
        { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' },
        { label: 'DELETE', value: 'DELETE' },
      ]},
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'API path (e.g. /projects/1/issues)', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
    queryParams: Property.Object({ displayName: 'Query Parameters', required: false }),
  },
  async run(context) {
    const { instanceUrl, method, path, body, queryParams } = context.propsValue as any
    const token = context.auth as unknown as string
    const params = queryParams ? '?' + new URLSearchParams(queryParams).toString() : ''
    return gitlabRequest(token, instanceUrl, `${path}${params}`, method, body ?? undefined)
  },
})

// --- Triggers ---

const newIssueTrigger = createTrigger({
  name: 'new_issue',
  displayName: 'New Issue',
  description: 'Triggers when a new issue is created in a project (via webhook)',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {
    instanceUrl: instanceUrlProp,
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
  },
  sampleData: {
    object_kind: 'issue',
    object_attributes: { id: 1, iid: 1, title: 'Sample Issue', state: 'opened', created_at: '2025-01-01T00:00:00Z' },
  },
  async onEnable(context) {
    const { instanceUrl, projectId } = context.propsValue as any
    const token = context.auth as unknown as string
    const hook = await gitlabRequest(token, instanceUrl, `/projects/${encodeURIComponent(projectId)}/hooks`, 'POST', {
      url: context.webhookUrl,
      issues_events: true,
      push_events: false,
    })
    await context.store.put('hookId', String(hook.id))
  },
  async onDisable(context) {
    const { instanceUrl, projectId } = context.propsValue as any
    const token = context.auth as unknown as string
    const hookId = await context.store.get('hookId') as string | null
    if (hookId) {
      try {
        await gitlabRequest(token, instanceUrl, `/projects/${encodeURIComponent(projectId)}/hooks/${hookId}`, 'DELETE')
      } catch {
        // Hook may already be deleted
      }
    }
  },
  async run(context) {
    return [context.payload.body]
  },
})

const mrCreatedTrigger = createTrigger({
  name: 'mr_created',
  displayName: 'Merge Request Created',
  description: 'Triggers when a merge request is created (via webhook)',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {
    instanceUrl: instanceUrlProp,
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
  },
  sampleData: {
    object_kind: 'merge_request',
    object_attributes: { id: 1, iid: 1, title: 'Sample MR', state: 'opened', source_branch: 'feature', target_branch: 'main' },
  },
  async onEnable(context) {
    const { instanceUrl, projectId } = context.propsValue as any
    const token = context.auth as unknown as string
    const hook = await gitlabRequest(token, instanceUrl, `/projects/${encodeURIComponent(projectId)}/hooks`, 'POST', {
      url: context.webhookUrl,
      merge_requests_events: true,
      push_events: false,
    })
    await context.store.put('hookId', String(hook.id))
  },
  async onDisable(context) {
    const { instanceUrl, projectId } = context.propsValue as any
    const token = context.auth as unknown as string
    const hookId = await context.store.get('hookId') as string | null
    if (hookId) {
      try {
        await gitlabRequest(token, instanceUrl, `/projects/${encodeURIComponent(projectId)}/hooks/${hookId}`, 'DELETE')
      } catch {
        // Hook may already be deleted
      }
    }
  },
  async run(context) {
    return [context.payload.body]
  },
})

const pipelineCompletedTrigger = createTrigger({
  name: 'pipeline_completed',
  displayName: 'Pipeline Completed',
  description: 'Triggers when a pipeline completes (via webhook)',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {
    instanceUrl: instanceUrlProp,
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
  },
  sampleData: {
    object_kind: 'pipeline',
    object_attributes: { id: 1, ref: 'main', status: 'success', created_at: '2025-01-01T00:00:00Z', finished_at: '2025-01-01T00:05:00Z' },
  },
  async onEnable(context) {
    const { instanceUrl, projectId } = context.propsValue as any
    const token = context.auth as unknown as string
    const hook = await gitlabRequest(token, instanceUrl, `/projects/${encodeURIComponent(projectId)}/hooks`, 'POST', {
      url: context.webhookUrl,
      pipeline_events: true,
      push_events: false,
    })
    await context.store.put('hookId', String(hook.id))
  },
  async onDisable(context) {
    const { instanceUrl, projectId } = context.propsValue as any
    const token = context.auth as unknown as string
    const hookId = await context.store.get('hookId') as string | null
    if (hookId) {
      try {
        await gitlabRequest(token, instanceUrl, `/projects/${encodeURIComponent(projectId)}/hooks/${hookId}`, 'DELETE')
      } catch {
        // Hook may already be deleted
      }
    }
  },
  async run(context) {
    return [context.payload.body]
  },
})

// --- Piece ---

export const gitlab = createPiece({
  displayName: 'GitLab',
  description: 'DevOps lifecycle platform for source code management, CI/CD, and project planning',
  logoUrl: 'https://weavz.io/integrations/gitlab.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.SecretText({
    displayName: 'Personal Access Token',
    description: 'Your GitLab personal access token',
    required: true,
  }),
  actions: [
    createIssueAction, listIssuesAction, updateIssueAction,
    createMergeRequestAction, listMergeRequestsAction,
    triggerPipelineAction, listProjectsAction, createBranchAction,
    customApiCallAction,
  ],
  triggers: [newIssueTrigger, mrCreatedTrigger, pipelineCompletedTrigger],
})
