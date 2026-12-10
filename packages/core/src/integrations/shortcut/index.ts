import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://api.app.shortcut.com/api/v3'

// Official Shortcut REST API v3 docs checked 2026-06-21:
// https://developer.shortcut.com/api/rest/v3 and https://developer.shortcut.com/api/webhook/v1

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

function parseNumberArray(value: unknown, label: string): number[] | undefined {
  if (!hasValue(value)) return undefined
  if (!Array.isArray(value)) throw new Error(`${label} must be an array.`)
  return value.map(item => Number(item)).filter(Number.isFinite)
}

function appendQuery(path: string, query?: JsonObject): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query ?? {})) {
    if (!hasValue(value)) continue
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

async function shortcutRequest(auth: unknown, path: string, method = 'GET', body?: unknown): Promise<unknown> {
  const token = secretTextValue(auth, 'Shortcut API token')
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Shortcut-Token': token,
      Accept: 'application/json',
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  })
  const data = await readResponse(response)
  if (!response.ok) {
    throw new Error(`Shortcut API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  }
  return data
}

const listStoriesAction = createAction({
  name: 'list_stories',
  displayName: 'List Stories',
  description: 'List Shortcut stories in reverse chronological order.',
  requireAuth: true,
  props: {
    includesDescription: Property.Checkbox({ displayName: 'Include Description', required: false }),
  },
  async run(context) {
    const { includesDescription } = context.propsValue as { includesDescription?: boolean }
    return shortcutRequest(context.auth, appendQuery('/stories', { includes_description: includesDescription }))
  },
})

const searchStoriesAction = createAction({
  name: 'search_stories',
  displayName: 'Search Stories',
  description: 'Search Shortcut stories using Shortcut query syntax.',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Query', description: 'Example: state:started owner:me text.', required: true }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 25 }),
    next: Property.ShortText({ displayName: 'Next Cursor', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return shortcutRequest(context.auth, '/search/stories', 'POST', compact({
      query: props.query,
      page_size: props.pageSize,
      next: props.next,
    }))
  },
})

const getStoryAction = createAction({
  name: 'get_story',
  displayName: 'Get Story',
  description: 'Get a Shortcut story by numeric ID.',
  requireAuth: true,
  props: {
    storyId: Property.Number({ displayName: 'Story ID', required: true }),
  },
  async run(context) {
    const { storyId } = context.propsValue as { storyId: number }
    return shortcutRequest(context.auth, `/stories/${storyId}`)
  },
})

const createStoryAction = createAction({
  name: 'create_story',
  displayName: 'Create Story',
  description: 'Create a Shortcut story in a project.',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Name', required: true }),
    projectId: Property.Number({ displayName: 'Project ID', required: true }),
    storyType: Property.StaticDropdown({
      displayName: 'Story Type',
      required: false,
      defaultValue: 'feature',
      options: { options: [
        { label: 'Feature', value: 'feature' },
        { label: 'Bug', value: 'bug' },
        { label: 'Chore', value: 'chore' },
      ] },
    }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    workflowStateId: Property.Number({ displayName: 'Workflow State ID', required: false }),
    epicId: Property.Number({ displayName: 'Epic ID', required: false }),
    estimate: Property.Number({ displayName: 'Estimate', required: false }),
    ownerIds: Property.Json({ displayName: 'Owner IDs', description: 'JSON array of member UUIDs.', required: false }),
    labelIds: Property.Json({ displayName: 'Label IDs', description: 'JSON array of numeric label IDs.', required: false }),
    additionalFields: Property.Json({ displayName: 'Additional Story Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return shortcutRequest(context.auth, '/stories', 'POST', compact({
      ...parseJsonObject(props.additionalFields, 'Additional Story Fields'),
      name: props.name,
      project_id: props.projectId,
      story_type: props.storyType,
      description: props.description,
      workflow_state_id: props.workflowStateId,
      epic_id: props.epicId,
      estimate: props.estimate,
      owner_ids: Array.isArray(props.ownerIds) ? props.ownerIds : undefined,
      label_ids: parseNumberArray(props.labelIds, 'Label IDs'),
    }))
  },
})

const updateStoryAction = createAction({
  name: 'update_story',
  displayName: 'Update Story',
  description: 'Update a Shortcut story by numeric ID.',
  requireAuth: true,
  props: {
    storyId: Property.Number({ displayName: 'Story ID', required: true }),
    name: Property.ShortText({ displayName: 'Name', required: false }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    workflowStateId: Property.Number({ displayName: 'Workflow State ID', required: false }),
    epicId: Property.Number({ displayName: 'Epic ID', required: false }),
    estimate: Property.Number({ displayName: 'Estimate', required: false }),
    archived: Property.Checkbox({ displayName: 'Archived', required: false }),
    additionalFields: Property.Json({ displayName: 'Additional Story Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return shortcutRequest(context.auth, `/stories/${props.storyId}`, 'PUT', compact({
      ...parseJsonObject(props.additionalFields, 'Additional Story Fields'),
      name: props.name,
      description: props.description,
      workflow_state_id: props.workflowStateId,
      epic_id: props.epicId,
      estimate: props.estimate,
      archived: props.archived,
    }))
  },
})

const deleteStoryAction = createAction({
  name: 'delete_story',
  displayName: 'Delete Story',
  description: 'Delete a Shortcut story by numeric ID.',
  requireAuth: true,
  props: {
    storyId: Property.Number({ displayName: 'Story ID', required: true }),
  },
  async run(context) {
    const { storyId } = context.propsValue as { storyId: number }
    return shortcutRequest(context.auth, `/stories/${storyId}`, 'DELETE')
  },
})

const addStoryCommentAction = createAction({
  name: 'add_story_comment',
  displayName: 'Add Story Comment',
  description: 'Add a comment to a Shortcut story.',
  requireAuth: true,
  props: {
    storyId: Property.Number({ displayName: 'Story ID', required: true }),
    text: Property.LongText({ displayName: 'Comment Text', required: true }),
  },
  async run(context) {
    const { storyId, text } = context.propsValue as { storyId: number; text: string }
    return shortcutRequest(context.auth, `/stories/${storyId}/comments`, 'POST', { text })
  },
})

const listEpicsAction = createAction({
  name: 'list_epics',
  displayName: 'List Epics',
  description: 'List Shortcut epics.',
  requireAuth: true,
  props: {},
  async run(context) {
    return shortcutRequest(context.auth, '/epics')
  },
})

const createEpicAction = createAction({
  name: 'create_epic',
  displayName: 'Create Epic',
  description: 'Create a Shortcut epic.',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Name', required: true }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    state: Property.StaticDropdown({
      displayName: 'State',
      required: false,
      options: { options: [
        { label: 'To Do', value: 'to do' },
        { label: 'In Progress', value: 'in progress' },
        { label: 'Done', value: 'done' },
      ] },
    }),
    plannedStartDate: Property.ShortText({ displayName: 'Planned Start Date', description: 'YYYY-MM-DD.', required: false }),
    deadline: Property.ShortText({ displayName: 'Deadline', description: 'YYYY-MM-DD.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return shortcutRequest(context.auth, '/epics', 'POST', compact({
      name: props.name,
      description: props.description,
      state: props.state,
      planned_start_date: props.plannedStartDate,
      deadline: props.deadline,
    }))
  },
})

const listProjectsAction = createAction({
  name: 'list_projects',
  displayName: 'List Projects',
  description: 'List Shortcut projects.',
  requireAuth: true,
  props: {},
  async run(context) {
    return shortcutRequest(context.auth, '/projects')
  },
})

const listWorkflowsAction = createAction({
  name: 'list_workflows',
  displayName: 'List Workflows',
  description: 'List Shortcut workflows and workflow states.',
  requireAuth: true,
  props: {},
  async run(context) {
    return shortcutRequest(context.auth, '/workflows')
  },
})

const listIterationsAction = createAction({
  name: 'list_iterations',
  displayName: 'List Iterations',
  description: 'List Shortcut iterations.',
  requireAuth: true,
  props: {},
  async run(context) {
    return shortcutRequest(context.auth, '/iterations')
  },
})

const listWebhooksAction = createAction({
  name: 'list_webhooks',
  displayName: 'List Webhooks',
  description: 'List registered Shortcut outgoing webhook integrations.',
  requireAuth: true,
  props: {},
  async run(context) {
    return shortcutRequest(context.auth, '/integrations/webhook')
  },
})

const workspaceEventTrigger = createTrigger({
  name: 'workspace_event',
  displayName: 'Workspace Event',
  description: 'Triggers when Shortcut sends an outgoing workspace webhook event.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {
    secret: Property.ShortText({
      displayName: 'Webhook Secret',
      description: 'Optional Shortcut webhook secret. Shortcut signs deliveries, but this trigger returns payloads without raw-body signature verification.',
      required: false,
    }),
  },
  sampleData: {
    actions: [
      {
        id: 123,
        entity_type: 'story',
        action: 'create',
        name: 'Create story',
      },
    ],
    changed_at: '2026-06-21T10:00:00Z',
  },
  async onEnable(context) {
    const { secret } = context.propsValue as { secret?: string }
    const response = await shortcutRequest(context.auth, '/integrations/webhook', 'POST', compact({
      webhook_url: context.webhookUrl,
      secret,
    })) as { id?: number | string }
    await context.store.put('webhookId', response.id ?? null)
  },
  async onDisable(context) {
    const webhookId = await context.store.get('webhookId') as string | number | null
    if (webhookId) {
      try {
        await shortcutRequest(context.auth, `/integrations/webhook/${webhookId}`, 'DELETE')
      } catch {
        // Ignore cleanup errors for removed or inaccessible webhooks.
      }
    }
  },
  async run(context) {
    return [context.payload.body]
  },
})

export const shortcut = createPiece({
  displayName: 'Shortcut',
  description: 'Manage Shortcut stories, epics, workflows, iterations, comments, and outgoing webhooks',
  logoUrl: 'https://weavz.io/integrations/shortcut.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.SecretText({
    displayName: 'API Token',
    description: 'Shortcut API token from account settings.',
    required: true,
  }),
  actions: [
    listStoriesAction,
    searchStoriesAction,
    getStoryAction,
    createStoryAction,
    updateStoryAction,
    deleteStoryAction,
    addStoryCommentAction,
    listEpicsAction,
    createEpicAction,
    listProjectsAction,
    listWorkflowsAction,
    listIterationsAction,
    listWebhooksAction,
  ],
  triggers: [workspaceEventTrigger],
})
