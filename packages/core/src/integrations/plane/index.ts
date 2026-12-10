import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://api.plane.so/api/v1'

async function planeRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await response.json()
  if (!response.ok) throw new Error(`Plane API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

// --- Actions ---

const createIssueAction = createAction({
  name: 'create_issue',
  displayName: 'Create Issue',
  description: 'Create a new issue in a Plane project',
  requireAuth: true,
  props: {
    workspaceSlug: Property.ShortText({ displayName: 'Workspace Slug', required: true }),
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
    name: Property.ShortText({ displayName: 'Name', required: true }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    priority: Property.StaticDropdown({
      displayName: 'Priority',
      required: false,
      options: {
        options: [
          { label: 'Urgent', value: 'urgent' },
          { label: 'High', value: 'high' },
          { label: 'Medium', value: 'medium' },
          { label: 'Low', value: 'low' },
          { label: 'None', value: 'none' },
        ],
      },
    }),
    assignees: Property.Json({ displayName: 'Assignees', description: 'JSON array of user IDs', required: false }),
  },
  async run(context) {
    const { workspaceSlug, projectId, name, description, priority, assignees } = context.propsValue as unknown as {
      workspaceSlug: string; projectId: string; name: string; description?: string; priority?: string; assignees?: string[]
    }
    return planeRequest(context.auth as unknown as string, `/workspaces/${workspaceSlug}/projects/${projectId}/issues`, 'POST', {
      name,
      ...(description && { description_html: `<p>${description}</p>` }),
      ...(priority && { priority }),
      ...(assignees && { assignees }),
    })
  },
})

const listIssuesAction = createAction({
  name: 'list_issues',
  displayName: 'List Issues',
  description: 'List issues in a Plane project',
  requireAuth: true,
  props: {
    workspaceSlug: Property.ShortText({ displayName: 'Workspace Slug', required: true }),
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const { workspaceSlug, projectId, limit } = context.propsValue as unknown as {
      workspaceSlug: string; projectId: string; limit?: number
    }
    const params = limit ? `?limit=${limit}` : ''
    return planeRequest(context.auth as unknown as string, `/workspaces/${workspaceSlug}/projects/${projectId}/issues${params}`)
  },
})

const getIssueAction = createAction({
  name: 'get_issue',
  displayName: 'Get Issue',
  description: 'Get a specific issue by ID',
  requireAuth: true,
  props: {
    workspaceSlug: Property.ShortText({ displayName: 'Workspace Slug', required: true }),
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
    id: Property.ShortText({ displayName: 'Issue ID', required: true }),
  },
  async run(context) {
    const { workspaceSlug, projectId, id } = context.propsValue as unknown as {
      workspaceSlug: string; projectId: string; id: string
    }
    return planeRequest(context.auth as unknown as string, `/workspaces/${workspaceSlug}/projects/${projectId}/issues/${id}`)
  },
})

const listProjectsAction = createAction({
  name: 'list_projects',
  displayName: 'List Projects',
  description: 'List all projects in a workspace',
  requireAuth: true,
  props: {
    workspaceSlug: Property.ShortText({ displayName: 'Workspace Slug', required: true }),
  },
  async run(context) {
    const { workspaceSlug } = context.propsValue as unknown as { workspaceSlug: string }
    return planeRequest(context.auth as unknown as string, `/workspaces/${workspaceSlug}/projects`)
  },
})

const createCommentAction = createAction({
  name: 'create_comment',
  displayName: 'Create Comment',
  description: 'Add a comment to an issue',
  requireAuth: true,
  props: {
    workspaceSlug: Property.ShortText({ displayName: 'Workspace Slug', required: true }),
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
    issueId: Property.ShortText({ displayName: 'Issue ID', required: true }),
    comment_html: Property.LongText({ displayName: 'Comment (HTML)', required: true }),
  },
  async run(context) {
    const { workspaceSlug, projectId, issueId, comment_html } = context.propsValue as unknown as {
      workspaceSlug: string; projectId: string; issueId: string; comment_html: string
    }
    return planeRequest(
      context.auth as unknown as string,
      `/workspaces/${workspaceSlug}/projects/${projectId}/issues/${issueId}/comments`,
      'POST',
      { comment_html },
    )
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Plane API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method', required: true,
      options: { options: [{ label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' }, { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' }, { label: 'DELETE', value: 'DELETE' }] },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'API path (e.g. /workspaces/{slug}/projects)', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    return planeRequest(context.auth as unknown as string, path, method, body ?? undefined)
  },
})

// --- Triggers ---

const issueCreatedTrigger = createTrigger({
  name: 'issue_created',
  displayName: 'Issue Created',
  description: 'Triggers when a new issue is created',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {
    workspaceSlug: Property.ShortText({ displayName: 'Workspace Slug', required: true }),
  },
  sampleData: {
    event: 'issue.created',
    issue: { id: 'issue_123', name: 'Bug report', priority: 'high', state: 'backlog' },
    created_at: '2025-01-15T10:00:00.000Z',
  },
  async onEnable(context) {
    const { workspaceSlug } = context.propsValue as unknown as { workspaceSlug: string }
    const res = await planeRequest(context.auth as unknown as string, `/workspaces/${workspaceSlug}/webhooks`, 'POST', {
      url: context.webhookUrl,
      is_active: true,
      issue: true,
    })
    await context.store.put('webhookId', (res as { id: string }).id)
  },
  async onDisable(context) {
    const { workspaceSlug } = context.propsValue as unknown as { workspaceSlug: string }
    const webhookId = (await context.store.get('webhookId')) as string | null
    if (webhookId) {
      try { await planeRequest(context.auth as unknown as string, `/workspaces/${workspaceSlug}/webhooks/${webhookId}`, 'DELETE') } catch {}
    }
  },
  async run(context) {
    const body = context.payload.body as Record<string, unknown>
    if (body.event === 'issue' && body.action === 'created') {
      return [body]
    }
    return []
  },
})

const issueUpdatedTrigger = createTrigger({
  name: 'issue_updated',
  displayName: 'Issue Updated',
  description: 'Triggers when an issue is updated',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {
    workspaceSlug: Property.ShortText({ displayName: 'Workspace Slug', required: true }),
  },
  sampleData: {
    event: 'issue.updated',
    issue: { id: 'issue_123', name: 'Bug report', priority: 'medium', state: 'in_progress' },
    updated_at: '2025-01-15T10:00:00.000Z',
  },
  async onEnable(context) {
    const { workspaceSlug } = context.propsValue as unknown as { workspaceSlug: string }
    const res = await planeRequest(context.auth as unknown as string, `/workspaces/${workspaceSlug}/webhooks`, 'POST', {
      url: context.webhookUrl,
      is_active: true,
      issue: true,
    })
    await context.store.put('webhookId', (res as { id: string }).id)
  },
  async onDisable(context) {
    const { workspaceSlug } = context.propsValue as unknown as { workspaceSlug: string }
    const webhookId = (await context.store.get('webhookId')) as string | null
    if (webhookId) {
      try { await planeRequest(context.auth as unknown as string, `/workspaces/${workspaceSlug}/webhooks/${webhookId}`, 'DELETE') } catch {}
    }
  },
  async run(context) {
    const body = context.payload.body as Record<string, unknown>
    if (body.event === 'issue' && body.action === 'updated') {
      return [body]
    }
    return []
  },
})

export const plane = createPiece({
  displayName: 'Plane',
  description: 'Open-source project management for software teams',
  logoUrl: 'https://weavz.io/integrations/plane.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your Plane API key',
    required: true,
  }),
  actions: [createIssueAction, listIssuesAction, getIssueAction, listProjectsAction, createCommentAction, customApiCallAction],
  triggers: [issueCreatedTrigger, issueUpdatedTrigger],
})
