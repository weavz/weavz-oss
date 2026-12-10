import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://productlane.com/api/v2'

// Official Productlane v2 docs checked 2026-06-21:
// https://productlane.com/docs/integrations/api and https://productlane.mintlify.dev/docs/openapi-v2.json

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function compact(values: JsonObject): JsonObject {
  const output: JsonObject = {}
  for (const [key, value] of Object.entries(values)) {
    if (!hasValue(value)) continue
    if (Array.isArray(value) && value.length === 0) continue
    output[key] = value
  }
  return output
}

function parseJsonObject(value: unknown, label: string): JsonObject | undefined {
  if (!hasValue(value)) return undefined
  if (typeof value === 'object' && !Array.isArray(value)) return value as JsonObject
  throw new Error(`${label} must be a JSON object.`)
}

function parseJsonArray(value: unknown, label: string): unknown[] | undefined {
  if (!hasValue(value)) return undefined
  if (Array.isArray(value)) return value
  throw new Error(`${label} must be a JSON array.`)
}

function appendQuery(path: string, query?: JsonObject): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query ?? {})) {
    if (!hasValue(value)) continue
    if (Array.isArray(value)) {
      for (const item of value) if (hasValue(item)) params.append(key, String(item))
      continue
    }
    params.set(key, String(value))
  }
  const search = params.toString()
  return search ? `${path}?${search}` : path
}

async function readResponse(response: Response): Promise<unknown> {
  if (response.status === 204) return { success: true }
  const text = await response.text()
  if (!text) return { success: true, status: response.status }
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

async function productlaneRequest(auth: unknown, path: string, method = 'GET', body?: unknown): Promise<unknown> {
  const token = secretTextValue(auth, 'Productlane v2 API key')
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  })
  const data = await readResponse(response)
  if (!response.ok) {
    throw new Error(`Productlane API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  }
  return data
}

const getMeAction = createAction({
  name: 'get_authenticated_identity',
  displayName: 'Get Authenticated Identity',
  description: 'Return the Productlane workspace, key, scopes, and Linear team selection for the API key.',
  requireAuth: true,
  props: {},
  async run(context) {
    return productlaneRequest(context.auth, '/me')
  },
})

const listThreadsAction = createAction({
  name: 'list_threads',
  displayName: 'List Threads',
  description: 'List Productlane threads with cursor pagination and optional filters.',
  requireAuth: true,
  props: {
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    status: Property.StaticDropdown({
      displayName: 'Status',
      required: false,
      options: { options: [
        { label: 'Open', value: 'open' },
        { label: 'Snoozed', value: 'snoozed' },
        { label: 'Done', value: 'done' },
      ] },
    }),
    contactEmail: Property.ShortText({ displayName: 'Contact Email', required: false }),
    projectId: Property.ShortText({ displayName: 'Project ID', required: false }),
    issueId: Property.ShortText({ displayName: 'Issue ID', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return productlaneRequest(context.auth, appendQuery('/threads', {
      cursor: props.cursor,
      limit: props.limit ?? 50,
      status: props.status,
      contact_email: props.contactEmail,
      project_id: props.projectId,
      issue_id: props.issueId,
    }))
  },
})

const createThreadAction = createAction({
  name: 'create_thread',
  displayName: 'Create Thread',
  description: 'Create a Productlane thread and upsert its contact by email.',
  requireAuth: true,
  props: {
    title: Property.ShortText({ displayName: 'Title', required: false }),
    text: Property.LongText({ displayName: 'Text', description: 'Thread body; Productlane accepts HTML.', required: true }),
    contactEmail: Property.ShortText({ displayName: 'Contact Email', required: true }),
    contactName: Property.ShortText({ displayName: 'Contact Name', required: false }),
    painLevel: Property.StaticDropdown({
      displayName: 'Pain Level',
      required: false,
      options: { options: [
        { label: 'Unknown', value: 'UNKNOWN' },
        { label: 'Low', value: 'LOW' },
        { label: 'Medium', value: 'MEDIUM' },
        { label: 'High', value: 'HIGH' },
      ] },
    }),
    status: Property.StaticDropdown({
      displayName: 'Status',
      required: false,
      defaultValue: 'open',
      options: { options: [
        { label: 'Open', value: 'open' },
        { label: 'Snoozed', value: 'snoozed' },
        { label: 'Done', value: 'done' },
      ] },
    }),
    origin: Property.ShortText({ displayName: 'Origin', description: 'Defaults to api.', required: false, defaultValue: 'api' }),
    projectId: Property.ShortText({ displayName: 'Project ID', required: false }),
    issueId: Property.ShortText({ displayName: 'Issue ID', required: false }),
    additionalFields: Property.Json({ displayName: 'Additional Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return productlaneRequest(context.auth, '/threads', 'POST', compact({
      ...parseJsonObject(props.additionalFields, 'Additional Fields'),
      title: props.title,
      text: props.text,
      contact_email: props.contactEmail,
      contact_name: props.contactName,
      pain_level: props.painLevel,
      status: props.status,
      origin: props.origin,
      project_id: props.projectId,
      issue_id: props.issueId,
    }))
  },
})

const updateThreadAction = createAction({
  name: 'update_thread',
  displayName: 'Update Thread',
  description: 'Update a Productlane thread status, assignment, metadata, or links.',
  requireAuth: true,
  props: {
    threadId: Property.ShortText({ displayName: 'Thread ID', required: true }),
    title: Property.ShortText({ displayName: 'Title', required: false }),
    status: Property.StaticDropdown({
      displayName: 'Status',
      required: false,
      options: { options: [
        { label: 'Open', value: 'open' },
        { label: 'Snoozed', value: 'snoozed' },
        { label: 'Done', value: 'done' },
      ] },
    }),
    assigneeId: Property.ShortText({ displayName: 'Assignee ID', required: false }),
    painLevel: Property.StaticDropdown({
      displayName: 'Pain Level',
      required: false,
      options: { options: [
        { label: 'Unknown', value: 'UNKNOWN' },
        { label: 'Low', value: 'LOW' },
        { label: 'Medium', value: 'MEDIUM' },
        { label: 'High', value: 'HIGH' },
      ] },
    }),
    additionalFields: Property.Json({ displayName: 'Additional Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return productlaneRequest(context.auth, `/threads/${encodeURIComponent(String(props.threadId))}`, 'PATCH', compact({
      ...parseJsonObject(props.additionalFields, 'Additional Fields'),
      title: props.title,
      status: props.status,
      assignee_id: props.assigneeId,
      pain_level: props.painLevel,
    }))
  },
})

const postInternalCommentAction = createAction({
  name: 'post_internal_comment',
  displayName: 'Post Internal Comment',
  description: 'Post a teammate-only internal comment on a Productlane thread.',
  requireAuth: true,
  props: {
    threadId: Property.ShortText({ displayName: 'Thread ID', required: true }),
    content: Property.LongText({ displayName: 'Content', required: true }),
    attachments: Property.Json({ displayName: 'Attachments', description: 'Optional attachment array.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return productlaneRequest(context.auth, `/threads/${encodeURIComponent(String(props.threadId))}/comments`, 'POST', compact({
      content: props.content,
      attachments: parseJsonArray(props.attachments, 'Attachments'),
    }))
  },
})

const listProjectsAction = createAction({
  name: 'list_projects',
  displayName: 'List Projects',
  description: 'List Productlane roadmap projects with cursor pagination.',
  requireAuth: true,
  props: {
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    state: Property.ShortText({ displayName: 'State', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return productlaneRequest(context.auth, appendQuery('/projects', {
      cursor: props.cursor,
      limit: props.limit ?? 50,
      state: props.state,
    }))
  },
})

const createProjectAction = createAction({
  name: 'create_project',
  displayName: 'Create Project',
  description: 'Create a Productlane project synced to Linear.',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Name', required: true }),
    teamId: Property.ShortText({ displayName: 'Linear Team ID', required: true }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    state: Property.StaticDropdown({
      displayName: 'State',
      required: false,
      options: { options: [
        { label: 'Backlog', value: 'backlog' },
        { label: 'Planned', value: 'planned' },
        { label: 'Started', value: 'started' },
        { label: 'Completed', value: 'completed' },
        { label: 'Canceled', value: 'canceled' },
      ] },
    }),
    linearStatusId: Property.ShortText({ displayName: 'Linear Status ID', required: false }),
    color: Property.ShortText({ displayName: 'Color', description: 'Hex color.', required: false }),
    icon: Property.ShortText({ displayName: 'Icon', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return productlaneRequest(context.auth, '/projects', 'POST', compact({
      name: props.name,
      team_id: props.teamId,
      description: props.description,
      state: props.state,
      linear_status_id: props.linearStatusId,
      color: props.color,
      icon: props.icon,
    }))
  },
})

const listIssuesAction = createAction({
  name: 'list_issues',
  displayName: 'List Issues',
  description: 'List Productlane roadmap issues with cursor pagination.',
  requireAuth: true,
  props: {
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    projectId: Property.ShortText({ displayName: 'Project ID', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return productlaneRequest(context.auth, appendQuery('/issues', {
      cursor: props.cursor,
      limit: props.limit ?? 50,
      project_id: props.projectId,
    }))
  },
})

const createIssueAction = createAction({
  name: 'create_issue',
  displayName: 'Create Issue',
  description: 'Create a Productlane issue filed in Linear.',
  requireAuth: true,
  props: {
    title: Property.ShortText({ displayName: 'Title', required: true }),
    teamId: Property.ShortText({ displayName: 'Linear Team ID', required: true }),
    stateId: Property.ShortText({ displayName: 'Linear Workflow State ID', required: true }),
    priority: Property.StaticDropdown({
      displayName: 'Priority',
      required: true,
      defaultValue: 3,
      options: { options: [
        { label: 'No priority', value: 0 },
        { label: 'Urgent', value: 1 },
        { label: 'High', value: 2 },
        { label: 'Normal', value: 3 },
        { label: 'Low', value: 4 },
      ] },
    }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    projectId: Property.ShortText({ displayName: 'Project ID', required: false }),
    assigneeId: Property.ShortText({ displayName: 'Assignee ID', required: false }),
    labelIds: Property.Json({ displayName: 'Label IDs', description: 'Array of Linear label IDs.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return productlaneRequest(context.auth, '/issues', 'POST', compact({
      title: props.title,
      team_id: props.teamId,
      state_id: props.stateId,
      priority: props.priority,
      description: props.description,
      project_id: props.projectId,
      assignee_id: props.assigneeId,
      label_ids: parseJsonArray(props.labelIds, 'Label IDs'),
    }))
  },
})

const listChangelogsAction = createAction({
  name: 'list_changelogs',
  displayName: 'List Changelogs',
  description: 'List Productlane changelog entries.',
  requireAuth: true,
  props: {
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    published: Property.Checkbox({ displayName: 'Published', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return productlaneRequest(context.auth, appendQuery('/changelogs', {
      cursor: props.cursor,
      limit: props.limit ?? 50,
      published: props.published,
    }))
  },
})

const createChangelogAction = createAction({
  name: 'create_changelog',
  displayName: 'Create Changelog',
  description: 'Create a Productlane changelog entry.',
  requireAuth: true,
  props: {
    title: Property.ShortText({ displayName: 'Title', required: true }),
    content: Property.LongText({ displayName: 'Content', description: 'Markdown body.', required: true }),
    date: Property.ShortText({ displayName: 'Date', description: 'ISO 8601 date-time.', required: false }),
    published: Property.Checkbox({ displayName: 'Published', required: false }),
    imageUrl: Property.ShortText({ displayName: 'Image URL', required: false }),
    language: Property.ShortText({ displayName: 'Language', description: 'Optional BCP-47 language code.', required: false }),
    tagIds: Property.Json({ displayName: 'Tag IDs', description: 'Array of changelog tag IDs.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return productlaneRequest(context.auth, '/changelogs', 'POST', compact({
      title: props.title,
      content: props.content,
      date: props.date,
      published: props.published,
      image_url: props.imageUrl,
      language: props.language,
      tag_ids: parseJsonArray(props.tagIds, 'Tag IDs'),
    }))
  },
})

function manualWebhookTrigger(name: string, displayName: string, resourcePrefix?: string) {
  return createTrigger({
    name,
    displayName,
    description: 'Receives Productlane webhook events. Configure this trigger URL in Productlane; signature verification is not performed because raw request bodies are not available here.',
    type: TriggerStrategy.WEBHOOK,
    requireAuth: false,
    props: {},
    sampleData: {
      id: 'evt_3727ca7b4f0fff3c',
      type: resourcePrefix ? `${resourcePrefix}.created` : 'thread.created',
      created_at: '2026-05-12T10:23:45.123Z',
      data: {},
    },
    async onEnable(context) {
      await context.store.put('webhookUrl', context.webhookUrl)
    },
    async onDisable(context) {
      await context.store.delete('webhookUrl')
    },
    async run(context) {
      const body = context.payload.body as { type?: string }
      if (resourcePrefix && !body?.type?.startsWith(`${resourcePrefix}.`)) return []
      return [body]
    },
  })
}

export const productlane = createPiece({
  displayName: 'Productlane',
  description: 'Manage Productlane threads, projects, issues, changelogs, and webhook events',
  logoUrl: 'https://weavz.io/integrations/productlane.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.SecretText({
    displayName: 'v2 API Key',
    description: 'Productlane v2 API key used as a Bearer token.',
    required: true,
  }),
  actions: [
    getMeAction,
    listThreadsAction,
    createThreadAction,
    updateThreadAction,
    postInternalCommentAction,
    listProjectsAction,
    createProjectAction,
    listIssuesAction,
    createIssueAction,
    listChangelogsAction,
    createChangelogAction,
  ],
  triggers: [
    manualWebhookTrigger('thread_event', 'Thread Event', 'thread'),
    manualWebhookTrigger('project_event', 'Project Event', 'project'),
    manualWebhookTrigger('issue_event', 'Issue Event', 'issue'),
    manualWebhookTrigger('webhook_event', 'Webhook Event'),
  ],
})
