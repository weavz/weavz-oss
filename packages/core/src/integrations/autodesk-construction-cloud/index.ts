import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://developer.api.autodesk.com'

function accessToken(auth: unknown): string {
  const token = (auth as { access_token?: string } | undefined)?.access_token
  if (!token) throw new Error('Autodesk OAuth access token is required')
  return token
}

function parseBody(value: unknown): Record<string, unknown> {
  if (value == null || value === '') return {}
  if (typeof value === 'string') return JSON.parse(value) as Record<string, unknown>
  return value as Record<string, unknown>
}

async function autodeskRequest(
  token: string,
  path: string,
  method = 'GET',
  body?: Record<string, unknown>,
  headers?: Record<string, string>,
) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
      'Content-Type': 'application/json',
      ...headers,
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`Autodesk API error (${response.status}): ${text}`)
  return data
}

function projectPath(projectId: string): string {
  return encodeURIComponent(projectId)
}

const listHubsAction = createAction({
  name: 'list_hubs',
  displayName: 'List Hubs',
  description: 'List Autodesk hubs accessible to the connected user.',
  requireAuth: true,
  props: {},
  async run(context) {
    return autodeskRequest(accessToken(context.auth), '/project/v1/hubs')
  },
})

const listProjectsAction = createAction({
  name: 'list_projects',
  displayName: 'List Projects',
  description: 'List projects in an Autodesk hub.',
  requireAuth: true,
  props: {
    hubId: Property.ShortText({ displayName: 'Hub ID', required: true }),
  },
  async run(context) {
    const { hubId } = context.propsValue as unknown as { hubId: string }
    return autodeskRequest(accessToken(context.auth), `/project/v1/hubs/${encodeURIComponent(hubId)}/projects`)
  },
})

const listTopFoldersAction = createAction({
  name: 'list_top_folders',
  displayName: 'List Top Folders',
  description: 'List the top folders the user can access in an Autodesk project.',
  requireAuth: true,
  props: {
    hubId: Property.ShortText({ displayName: 'Hub ID', required: true }),
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
  },
  async run(context) {
    const { hubId, projectId } = context.propsValue as unknown as { hubId: string; projectId: string }
    return autodeskRequest(accessToken(context.auth), `/project/v1/hubs/${encodeURIComponent(hubId)}/projects/${projectPath(projectId)}/topFolders`)
  },
})

const listFolderContentsAction = createAction({
  name: 'list_folder_contents',
  displayName: 'List Folder Contents',
  description: 'List files and folders inside an Autodesk Docs folder.',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
    folderId: Property.ShortText({ displayName: 'Folder ID', required: true }),
  },
  async run(context) {
    const { projectId, folderId } = context.propsValue as unknown as { projectId: string; folderId: string }
    return autodeskRequest(accessToken(context.auth), `/data/v1/projects/${projectPath(projectId)}/folders/${encodeURIComponent(folderId)}/contents`)
  },
})

const listIssuesAction = createAction({
  name: 'list_issues',
  displayName: 'List Issues',
  description: 'List ACC/Forma issues in a project.',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
    offset: Property.Number({ displayName: 'Offset', required: false }),
    status: Property.ShortText({ displayName: 'Status Filter', required: false }),
  },
  async run(context) {
    const { projectId, limit, offset, status } = context.propsValue as unknown as {
      projectId: string
      limit?: number
      offset?: number
      status?: string
    }
    const params = new URLSearchParams()
    params.set('limit', String(limit ?? 100))
    if (offset !== undefined) params.set('offset', String(offset))
    if (status) params.set('filter[status]', status)
    return autodeskRequest(accessToken(context.auth), `/construction/issues/v1/projects/${projectPath(projectId)}/issues?${params}`)
  },
})

const getIssueAction = createAction({
  name: 'get_issue',
  displayName: 'Get Issue',
  description: 'Get one ACC/Forma issue by ID.',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
    issueId: Property.ShortText({ displayName: 'Issue ID', required: true }),
  },
  async run(context) {
    const { projectId, issueId } = context.propsValue as unknown as { projectId: string; issueId: string }
    return autodeskRequest(accessToken(context.auth), `/construction/issues/v1/projects/${projectPath(projectId)}/issues/${encodeURIComponent(issueId)}`)
  },
})

const createIssueAction = createAction({
  name: 'create_issue',
  displayName: 'Create Issue',
  description: 'Create an ACC/Forma issue. Additional JSON fields are merged into the request body.',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
    title: Property.ShortText({ displayName: 'Title', required: true }),
    issueSubtypeId: Property.ShortText({ displayName: 'Issue Subtype ID', required: true }),
    status: Property.ShortText({ displayName: 'Status', required: false, defaultValue: 'open' }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    additionalFields: Property.Json({ displayName: 'Additional Fields', required: false }),
  },
  async run(context) {
    const { projectId, title, issueSubtypeId, status, description, additionalFields } = context.propsValue as unknown as {
      projectId: string
      title: string
      issueSubtypeId: string
      status?: string
      description?: string
      additionalFields?: unknown
    }
    return autodeskRequest(accessToken(context.auth), `/construction/issues/v1/projects/${projectPath(projectId)}/issues`, 'POST', {
      title,
      issueSubtypeId,
      status: status ?? 'open',
      ...(description ? { description } : {}),
      ...parseBody(additionalFields),
    })
  },
})

const updateIssueAction = createAction({
  name: 'update_issue',
  displayName: 'Update Issue',
  description: 'Update fields on an ACC/Forma issue.',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
    issueId: Property.ShortText({ displayName: 'Issue ID', required: true }),
    fields: Property.Json({ displayName: 'Fields', description: 'Issue fields to patch, for example status, title, dueDate, or assignedTo.', required: true }),
  },
  async run(context) {
    const { projectId, issueId, fields } = context.propsValue as unknown as { projectId: string; issueId: string; fields: unknown }
    return autodeskRequest(accessToken(context.auth), `/construction/issues/v1/projects/${projectPath(projectId)}/issues/${encodeURIComponent(issueId)}`, 'PATCH', parseBody(fields))
  },
})

const getRfiAction = createAction({
  name: 'get_rfi',
  displayName: 'Get RFI',
  description: 'Get one Autodesk Build/Forma RFI by ID.',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
    rfiId: Property.ShortText({ displayName: 'RFI ID', required: true }),
  },
  async run(context) {
    const { projectId, rfiId } = context.propsValue as unknown as { projectId: string; rfiId: string }
    return autodeskRequest(accessToken(context.auth), `/construction/rfis/v3/projects/${projectPath(projectId)}/rfis/${encodeURIComponent(rfiId)}`)
  },
})

const searchRfisAction = createAction({
  name: 'search_rfis',
  displayName: 'Search RFIs',
  description: 'Search RFIs in an Autodesk Build/Forma project.',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
    body: Property.Json({ displayName: 'Search Body', description: 'RFI search request body from Autodesk RFI API.', required: false }),
  },
  async run(context) {
    const { projectId, body } = context.propsValue as unknown as { projectId: string; body?: unknown }
    return autodeskRequest(accessToken(context.auth), `/construction/rfis/v3/projects/${projectPath(projectId)}/rfi-search`, 'POST', parseBody(body))
  },
})

const createRfiAction = createAction({
  name: 'create_rfi',
  displayName: 'Create RFI',
  description: 'Create an Autodesk Build/Forma RFI using the RFI v3 API.',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
    body: Property.Json({ displayName: 'RFI Body', description: 'RFI request body from Autodesk RFI v3 API.', required: true }),
  },
  async run(context) {
    const { projectId, body } = context.propsValue as unknown as { projectId: string; body: unknown }
    return autodeskRequest(accessToken(context.auth), `/construction/rfis/v3/projects/${projectPath(projectId)}/rfis`, 'POST', parseBody(body))
  },
})

const updateRfiAction = createAction({
  name: 'update_rfi',
  displayName: 'Update RFI',
  description: 'Update an Autodesk Build/Forma RFI by ID.',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
    rfiId: Property.ShortText({ displayName: 'RFI ID', required: true }),
    fields: Property.Json({ displayName: 'RFI Fields', required: true }),
  },
  async run(context) {
    const { projectId, rfiId, fields } = context.propsValue as unknown as {
      projectId: string
      rfiId: string
      fields: unknown
    }
    return autodeskRequest(accessToken(context.auth), `/construction/rfis/v3/projects/${projectPath(projectId)}/rfis/${encodeURIComponent(rfiId)}`, 'PATCH', parseBody(fields))
  },
})

const getRfiWorkflowAction = createAction({
  name: 'get_rfi_workflow',
  displayName: 'Get RFI Workflow',
  description: 'Get the active Autodesk Build/Forma RFI workflow for a project.',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
  },
  async run(context) {
    const { projectId } = context.propsValue as unknown as { projectId: string }
    return autodeskRequest(accessToken(context.auth), `/construction/rfis/v3/projects/${projectPath(projectId)}/workflow`)
  },
})

const listSubmittalsAction = createAction({
  name: 'list_submittals',
  displayName: 'List Submittals',
  description: 'List Autodesk Build/Forma submittal items in a project.',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
    limit: Property.Number({ displayName: 'Limit', required: false }),
    offset: Property.Number({ displayName: 'Offset', required: false }),
  },
  async run(context) {
    const { projectId, limit, offset } = context.propsValue as unknown as {
      projectId: string
      limit?: number
      offset?: number
    }
    const params = new URLSearchParams()
    if (limit !== undefined) params.set('limit', String(limit))
    if (offset !== undefined) params.set('offset', String(offset))
    const query = params.toString() ? `?${params}` : ''
    return autodeskRequest(accessToken(context.auth), `/construction/submittals/v1/projects/${projectPath(projectId)}/items${query}`)
  },
})

const getSubmittalAction = createAction({
  name: 'get_submittal',
  displayName: 'Get Submittal',
  description: 'Get one Autodesk Build/Forma submittal item by ID.',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
    itemId: Property.ShortText({ displayName: 'Submittal Item ID', required: true }),
  },
  async run(context) {
    const { projectId, itemId } = context.propsValue as unknown as { projectId: string; itemId: string }
    return autodeskRequest(accessToken(context.auth), `/construction/submittals/v1/projects/${projectPath(projectId)}/items/${encodeURIComponent(itemId)}`)
  },
})

const createSubmittalAction = createAction({
  name: 'create_submittal',
  displayName: 'Create Submittal',
  description: 'Create an Autodesk Build/Forma submittal item.',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
    body: Property.Json({ displayName: 'Submittal Body', description: 'Submittal item request body from Autodesk Submittals API.', required: true }),
  },
  async run(context) {
    const { projectId, body } = context.propsValue as unknown as { projectId: string; body: unknown }
    return autodeskRequest(accessToken(context.auth), `/construction/submittals/v1/projects/${projectPath(projectId)}/items`, 'POST', parseBody(body))
  },
})

const updateSubmittalAction = createAction({
  name: 'update_submittal',
  displayName: 'Update Submittal',
  description: 'Update permitted fields on an Autodesk Build/Forma submittal item.',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
    itemId: Property.ShortText({ displayName: 'Submittal Item ID', required: true }),
    fields: Property.Json({ displayName: 'Submittal Fields', required: true }),
  },
  async run(context) {
    const { projectId, itemId, fields } = context.propsValue as unknown as {
      projectId: string
      itemId: string
      fields: unknown
    }
    return autodeskRequest(accessToken(context.auth), `/construction/submittals/v1/projects/${projectPath(projectId)}/items/${encodeURIComponent(itemId)}`, 'PATCH', parseBody(fields))
  },
})

const transitionSubmittalAction = createAction({
  name: 'transition_submittal',
  displayName: 'Transition Submittal',
  description: 'Transition an Autodesk Build/Forma submittal item, such as submit for review or close according to permitted workflow actions.',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
    itemId: Property.ShortText({ displayName: 'Submittal Item ID', required: true }),
    body: Property.Json({ displayName: 'Transition Body', required: true }),
  },
  async run(context) {
    const { projectId, itemId, body } = context.propsValue as unknown as {
      projectId: string
      itemId: string
      body: unknown
    }
    return autodeskRequest(accessToken(context.auth), `/construction/submittals/v1/projects/${projectPath(projectId)}/items/${encodeURIComponent(itemId)}:transition`, 'POST', parseBody(body))
  },
})

const issueWebhookTrigger = createTrigger({
  name: 'issue_event',
  displayName: 'Issue Event',
  description: 'Triggers when Autodesk sends a selected issue event for a project.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
    eventName: Property.StaticDropdown({
      displayName: 'Event',
      required: true,
      defaultValue: 'issue.created-1.0',
      options: { options: [
        { label: 'Issue Created', value: 'issue.created-1.0' },
        { label: 'Issue Updated', value: 'issue.updated-1.0' },
        { label: 'Issue Deleted', value: 'issue.deleted-1.0' },
        { label: 'Issue Restored', value: 'issue.restored-1.0' },
      ] },
    }),
    region: Property.ShortText({ displayName: 'Region', description: 'Optional Forma region header, such as US, EMEA, or AUS.', required: false }),
  },
  sampleData: { event: 'issue.created-1.0', payload: { issueId: 'issue-id' } },
  async onEnable(context) {
    const { projectId, eventName, region } = context.propsValue as unknown as {
      projectId: string
      eventName: string
      region?: string
    }
    const result = await autodeskRequest(
      accessToken(context.auth),
      `/webhooks/v1/systems/autodesk.construction.issues/events/${encodeURIComponent(eventName)}/hooks`,
      'POST',
      { callbackUrl: context.webhookUrl, scope: { project: projectId } },
      region ? { region } : undefined,
    ) as { hookId?: string; id?: string }
    await context.store.put('hookId', result.hookId ?? result.id)
  },
  async onDisable(context) {
    const hookId = await context.store.get('hookId') as string | undefined
    if (hookId) {
      const { eventName } = context.propsValue as unknown as { eventName: string }
      await autodeskRequest(accessToken(context.auth), `/webhooks/v1/systems/autodesk.construction.issues/events/${encodeURIComponent(eventName)}/hooks/${encodeURIComponent(hookId)}`, 'DELETE')
      await context.store.delete('hookId')
    }
  },
  async run(context) {
    return [context.payload.body]
  },
})

export const autodeskConstructionCloud = createPiece({
  displayName: 'Autodesk Construction Cloud',
  description: 'Autodesk Docs, Build issues, RFIs, and construction project collaboration APIs.',
  logoUrl: 'https://weavz.io/integrations/autodesk-construction-cloud.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.OAuth2({
    displayName: 'Autodesk OAuth',
    description: 'Connect Autodesk Platform Services with Autodesk Construction Cloud access enabled.',
    required: true,
    authUrl: 'https://developer.api.autodesk.com/authentication/v2/authorize',
    tokenUrl: 'https://developer.api.autodesk.com/authentication/v2/token',
    scope: ['data:read', 'data:write', 'account:read', 'account:write', 'user-profile:read'],
  }),
  actions: [
    listHubsAction,
    listProjectsAction,
    listTopFoldersAction,
    listFolderContentsAction,
    listIssuesAction,
    getIssueAction,
    createIssueAction,
    updateIssueAction,
    getRfiAction,
    searchRfisAction,
    createRfiAction,
    updateRfiAction,
    getRfiWorkflowAction,
    listSubmittalsAction,
    getSubmittalAction,
    createSubmittalAction,
    updateSubmittalAction,
    transitionSubmittalAction,
  ],
  triggers: [issueWebhookTrigger],
})
