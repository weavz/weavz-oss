import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://api.bugsnag.com'

async function bugsnagRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `token ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body && { body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Bugsnag API error (${response.status}): ${error}`)
  }
  return response.json()
}

const listOrganizationsAction = createAction({
  name: 'list_organizations',
  displayName: 'List Organizations',
  description: 'List all organizations accessible to the authenticated user',
  requireAuth: true,
  props: {
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 30 }),
  },
  async run(context) {
    const { perPage } = context.propsValue as unknown as { perPage?: number }
    const params = new URLSearchParams()
    if (perPage) params.set('per_page', String(perPage))
    const query = params.toString() ? `?${params}` : ''
    return bugsnagRequest(context.auth as unknown as string, `/user/organizations${query}`)
  },
})

const listProjectsAction = createAction({
  name: 'list_projects',
  displayName: 'List Projects',
  description: 'List all projects in an organization',
  requireAuth: true,
  props: {
    organizationId: Property.ShortText({ displayName: 'Organization ID', required: true }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 30 }),
  },
  async run(context) {
    const { organizationId, perPage } = context.propsValue as unknown as { organizationId: string; perPage?: number }
    const params = new URLSearchParams()
    if (perPage) params.set('per_page', String(perPage))
    const query = params.toString() ? `?${params}` : ''
    return bugsnagRequest(context.auth as unknown as string, `/organizations/${encodeURIComponent(organizationId)}/projects${query}`)
  },
})

const listErrorsAction = createAction({
  name: 'list_errors',
  displayName: 'List Errors',
  description: 'List errors for a project',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
    sort: Property.StaticDropdown({
      displayName: 'Sort By', required: false,
      options: { options: [
        { label: 'Last Seen', value: 'last_seen' },
        { label: 'First Seen', value: 'first_seen' },
        { label: 'Users', value: 'users' },
        { label: 'Events', value: 'events' },
      ] },
    }),
    direction: Property.StaticDropdown({
      displayName: 'Direction', required: false,
      options: { options: [
        { label: 'Descending', value: 'desc' },
        { label: 'Ascending', value: 'asc' },
      ] },
    }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 30 }),
  },
  async run(context) {
    const { projectId, sort, direction, perPage } = context.propsValue as unknown as {
      projectId: string; sort?: string; direction?: string; perPage?: number
    }
    const params = new URLSearchParams()
    if (sort) params.set('sort', sort)
    if (direction) params.set('direction', direction)
    if (perPage) params.set('per_page', String(perPage))
    const query = params.toString() ? `?${params}` : ''
    return bugsnagRequest(context.auth as unknown as string, `/projects/${encodeURIComponent(projectId)}/errors${query}`)
  },
})

const getErrorAction = createAction({
  name: 'get_error',
  displayName: 'Get Error',
  description: 'Get details of a specific error',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
    errorId: Property.ShortText({ displayName: 'Error ID', required: true }),
  },
  async run(context) {
    const { projectId, errorId } = context.propsValue as unknown as { projectId: string; errorId: string }
    return bugsnagRequest(
      context.auth as unknown as string,
      `/projects/${encodeURIComponent(projectId)}/errors/${encodeURIComponent(errorId)}`,
    )
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Bugsnag API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method', required: true,
      options: { options: [
        { label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' },
        { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' },
        { label: 'DELETE', value: 'DELETE' },
      ] },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'API path (e.g., /projects/{project_id}/errors)', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    return bugsnagRequest(context.auth as unknown as string, path, method, body ?? undefined)
  },
})

const newErrorTrigger = createTrigger({
  name: 'new_error',
  displayName: 'New Error',
  description: 'Triggers when a new error is reported to Bugsnag via webhook',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
  },
  sampleData: {
    error: {
      id: 'error-id-123',
      errorClass: 'TypeError',
      message: 'Cannot read property of undefined',
      context: 'app/controllers/main.js',
      severity: 'error',
      url: 'https://app.bugsnag.com/myorg/myproject/errors/abc123',
    },
    project: {
      id: 'project-id-123',
      name: 'My Project',
    },
    trigger: {
      type: 'firstException',
      message: 'New error',
    },
  },
  async onEnable(context) {
    const { projectId } = context.propsValue as unknown as { projectId: string }
    const result = await bugsnagRequest(
      context.auth as unknown as string,
      `/projects/${encodeURIComponent(projectId)}/data_forwarding/webhook`,
      'POST',
      {
        type: 'webhook',
        enabled: true,
        url: context.webhookUrl,
      },
    ) as { id: string }
    await context.store.put('webhookId', result.id)
  },
  async onDisable(context) {
    const { projectId } = context.propsValue as unknown as { projectId: string }
    const webhookId = (await context.store.get('webhookId')) as string | null
    if (webhookId) {
      try {
        await bugsnagRequest(
          context.auth as unknown as string,
          `/projects/${encodeURIComponent(projectId)}/data_forwarding/webhook/${webhookId}`,
          'DELETE',
        )
      } catch {
        // Ignore cleanup errors
      }
    }
  },
  async run(context) {
    return [context.payload.body]
  },
})

export const bugsnag = createPiece({
  displayName: 'Bugsnag',
  description: 'Application stability monitoring and error tracking platform',
  logoUrl: 'https://weavz.io/integrations/bugsnag.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.SecretText({
    displayName: 'Personal Auth Token',
    description: 'Your Bugsnag personal authentication token (used as Authorization: token header)',
    required: true,
  }),
  actions: [listErrorsAction, getErrorAction, listProjectsAction, listOrganizationsAction, customApiCallAction],
  triggers: [newErrorTrigger],
})
