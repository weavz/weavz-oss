import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://api.clarify.ai/v1'
const MAX_LIMIT = 100

// Official Clarify API docs checked 2026-06-21:
// https://docs.clarify.ai/en/
// https://api.getclarify.ai/swagger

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

function boundedNumber(value: unknown, fallback: number, min = 1, max = MAX_LIMIT): number {
  const parsed = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(max, Math.max(min, Math.trunc(parsed)))
}

function parseJsonObject(value: unknown, label: string): JsonObject | undefined {
  if (!hasValue(value)) return undefined
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) return value as JsonObject
  throw new Error(`${label} must be a JSON object.`)
}

function parseJsonArray(value: unknown, label: string): unknown[] | undefined {
  if (!hasValue(value)) return undefined
  if (Array.isArray(value)) return value
  throw new Error(`${label} must be a JSON array.`)
}

function authHeader(auth: unknown): string {
  const key = secretTextValue(auth, 'Clarify API key')
  return key.includes(' ') ? key : `api-key ${key}`
}

function segment(value: string): string {
  return encodeURIComponent(value)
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

async function clarifyRequest(auth: unknown, path: string, method = 'GET', body?: unknown): Promise<unknown> {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      Authorization: authHeader(auth),
      Accept: 'application/json',
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  })
  const data = await readResponse(response)
  if (!response.ok) {
    throw new Error(`Clarify API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  }
  return data
}

const workspaceProp = Property.ShortText({
  displayName: 'Workspace',
  description: 'Clarify workspace slug or ID from the API URL.',
  required: true,
})

const objectProp = Property.ShortText({
  displayName: 'Object',
  description: 'Clarify object API name, such as contacts, companies, or deals.',
  required: true,
})

const getRecordAction = createAction({
  name: 'get_record',
  displayName: 'Get Record',
  description: 'Get a Clarify CRM record by workspace, object, and record ID.',
  requireAuth: true,
  props: {
    workspace: workspaceProp,
    object: objectProp,
    recordId: Property.ShortText({ displayName: 'Record ID', required: true }),
  },
  async run(context) {
    const { workspace, object, recordId } = context.propsValue as { workspace: string; object: string; recordId: string }
    return clarifyRequest(context.auth, `/workspaces/${segment(workspace)}/objects/${segment(object)}/records/${segment(recordId)}`)
  },
})

const createRecordAction = createAction({
  name: 'create_record',
  displayName: 'Create Record',
  description: 'Create a Clarify CRM record for any object type.',
  requireAuth: true,
  props: {
    workspace: workspaceProp,
    object: objectProp,
    attributes: Property.Json({ displayName: 'Attributes', description: 'Clarify record attributes.', required: true }),
    meta: Property.Json({ displayName: 'Meta', description: 'Optional request meta object from the API schema.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return clarifyRequest(context.auth, `/workspaces/${segment(String(props.workspace))}/objects/${segment(String(props.object))}/records`, 'POST', compact({
      data: {
        type: props.object,
        attributes: parseJsonObject(props.attributes, 'Attributes') ?? {},
      },
      meta: parseJsonObject(props.meta, 'Meta'),
    }))
  },
})

const updateRecordAction = createAction({
  name: 'update_record',
  displayName: 'Update Record',
  description: 'Patch a Clarify CRM record by ID.',
  requireAuth: true,
  props: {
    workspace: workspaceProp,
    object: objectProp,
    recordId: Property.ShortText({ displayName: 'Record ID', required: true }),
    attributes: Property.Json({ displayName: 'Attributes', description: 'Clarify record attributes to update.', required: true }),
    meta: Property.Json({ displayName: 'Meta', description: 'Optional request meta object from the API schema.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return clarifyRequest(context.auth, `/workspaces/${segment(String(props.workspace))}/objects/${segment(String(props.object))}/records/${segment(String(props.recordId))}`, 'PATCH', compact({
      data: {
        type: props.object,
        id: props.recordId,
        attributes: parseJsonObject(props.attributes, 'Attributes') ?? {},
      },
      meta: parseJsonObject(props.meta, 'Meta'),
    }))
  },
})

const bulkCreateRecordsAction = createAction({
  name: 'bulk_create_records',
  displayName: 'Bulk Create Records',
  description: 'Create multiple Clarify records for one object with the official bulk endpoint.',
  requireAuth: true,
  props: {
    workspace: workspaceProp,
    object: objectProp,
    records: Property.Json({ displayName: 'Records', description: 'Array of record payloads from the Clarify bulk API schema.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return clarifyRequest(context.auth, `/workspaces/${segment(String(props.workspace))}/objects/${segment(String(props.object))}/records/bulk`, 'POST', {
      data: parseJsonArray(props.records, 'Records') ?? [],
    })
  },
})

const listRecordActivitiesAction = createAction({
  name: 'list_record_activities',
  displayName: 'List Record Activities',
  description: 'List activities attached to a Clarify record.',
  requireAuth: true,
  props: {
    workspace: workspaceProp,
    object: objectProp,
    recordId: Property.ShortText({ displayName: 'Record ID', required: true }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    sortColumn: Property.ShortText({ displayName: 'Sort Column', required: false }),
    sortDirection: Property.StaticDropdown({
      displayName: 'Sort Direction',
      required: false,
      options: { options: [
        { label: 'Ascending', value: 'asc' },
        { label: 'Descending', value: 'desc' },
      ] },
    }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return clarifyRequest(context.auth, appendQuery(`/workspaces/${segment(String(props.workspace))}/objects/${segment(String(props.object))}/records/${segment(String(props.recordId))}/activities`, {
      'page[offset]': props.offset,
      'page[limit]': boundedNumber(props.limit, 50),
      'sortOrder[column]': props.sortColumn,
      'sortOrder[dir]': props.sortDirection,
    }))
  },
})

const listWorkspaceListsAction = createAction({
  name: 'list_workspace_lists',
  displayName: 'List Workspace Lists',
  description: 'List Clarify lists across the workspace.',
  requireAuth: true,
  props: {
    workspace: workspaceProp,
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return clarifyRequest(context.auth, appendQuery(`/workspaces/${segment(String(props.workspace))}/lists`, {
      'page[offset]': props.offset,
      'page[limit]': boundedNumber(props.limit, 50),
    }))
  },
})

const listObjectListsAction = createAction({
  name: 'list_object_lists',
  displayName: 'List Object Lists',
  description: 'List Clarify saved lists for one object type.',
  requireAuth: true,
  props: {
    workspace: workspaceProp,
    object: objectProp,
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return clarifyRequest(context.auth, appendQuery(`/workspaces/${segment(String(props.workspace))}/objects/${segment(String(props.object))}/lists`, {
      'page[offset]': props.offset,
      'page[limit]': boundedNumber(props.limit, 50),
    }))
  },
})

const getListAction = createAction({
  name: 'get_list',
  displayName: 'Get List',
  description: 'Get one Clarify saved list for an object.',
  requireAuth: true,
  props: {
    workspace: workspaceProp,
    object: objectProp,
    listId: Property.ShortText({ displayName: 'List ID', required: true }),
  },
  async run(context) {
    const { workspace, object, listId } = context.propsValue as { workspace: string; object: string; listId: string }
    return clarifyRequest(context.auth, `/workspaces/${segment(workspace)}/objects/${segment(object)}/lists/${segment(listId)}`)
  },
})

const createCommentAction = createAction({
  name: 'create_comment',
  displayName: 'Create Comment',
  description: 'Create a Clarify comment using the official comments payload.',
  requireAuth: true,
  props: {
    workspace: workspaceProp,
    message: Property.LongText({ displayName: 'Message', required: true }),
    ownerId: Property.ShortText({ displayName: 'Owner ID', required: true }),
    entity: Property.Json({ displayName: 'Entity', description: 'Clarify entity object for the comment target.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return clarifyRequest(context.auth, `/workspaces/${segment(String(props.workspace))}/comments`, 'POST', {
      message: props.message,
      owner_id: props.ownerId,
      entity: parseJsonObject(props.entity, 'Entity') ?? {},
    })
  },
})

const getCommentAction = createAction({
  name: 'get_comment',
  displayName: 'Get Comment',
  description: 'Get a Clarify comment by ID.',
  requireAuth: true,
  props: {
    workspace: workspaceProp,
    commentId: Property.ShortText({ displayName: 'Comment ID', required: true }),
  },
  async run(context) {
    const { workspace, commentId } = context.propsValue as { workspace: string; commentId: string }
    return clarifyRequest(context.auth, `/workspaces/${segment(workspace)}/comments/${segment(commentId)}`)
  },
})

export const clarify = createPiece({
  displayName: 'Clarify',
  description: 'Manage Clarify CRM records, lists, comments, and activity context.',
  logoUrl: 'https://weavz.io/integrations/clarify.svg',
  authors: [],
  categories: [PieceCategory.SALES_AND_CRM, PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Clarify API key. Weavz sends it as Authorization: api-key <key> unless you include a scheme.',
    required: true,
  }),
  actions: [
    getRecordAction,
    createRecordAction,
    updateRecordAction,
    bulkCreateRecordsAction,
    listRecordActivitiesAction,
    listWorkspaceListsAction,
    listObjectListsAction,
    getListAction,
    createCommentAction,
    getCommentAction,
  ],
  triggers: [],
})
