import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type WhimsicalAuth = {
  accessToken: string
  apiBaseUrl?: string
  mcpUrl?: string
}

type WhimsicalContext = {
  auth?: unknown
  propsValue: Record<string, unknown>
  store?: {
    get(key: string): Promise<unknown>
    put(key: string, value: unknown): Promise<void>
    delete(key: string): Promise<void>
  }
}

const API_BASE_URL = 'https://api.whimsical.com/v1'
const MCP_URL = 'https://mcp.whimsical.com/mcp'

const authMarkdown = `
## Whimsical setup

Whimsical's REST API beta uses OAuth 2.1 bearer tokens issued to approved beta workspaces.

Whimsical's official Remote MCP server also uses OAuth. Paste a bearer token here and optionally override the MCP URL if you are connecting to a desktop/local MCP server.
`

export const whimsicalAuth = PieceAuth.CustomAuth({
  required: true,
  description: authMarkdown,
  props: {
    accessToken: PieceAuth.SecretText({
      displayName: 'Access Token',
      description: 'Whimsical OAuth bearer token for REST API beta and Remote MCP calls.',
      required: true,
    }),
    apiBaseUrl: Property.ShortText({
      displayName: 'REST API Base URL',
      description: 'Defaults to https://api.whimsical.com/v1.',
      required: false,
    }),
    mcpUrl: Property.ShortText({
      displayName: 'MCP URL',
      description: 'Defaults to https://mcp.whimsical.com/mcp. Use http://localhost:21190/mcp for desktop MCP when available.',
      required: false,
    }),
  },
  validate: async ({ auth }) => {
    try {
      await whimsicalRestRequest(getAuth(auth), '/teams.list', {})
      return { valid: true }
    } catch (error) {
      return {
        valid: false,
        error: `Failed to validate Whimsical credentials: ${error instanceof Error ? error.message : 'Unknown error'}`,
      }
    }
  },
})

function getAuth(auth: unknown): WhimsicalAuth {
  if (typeof auth === 'string') return { accessToken: auth }
  const value = auth && typeof auth === 'object' && 'props' in auth
    ? (auth as { props?: WhimsicalAuth }).props
    : auth as WhimsicalAuth | undefined
  if (!value?.accessToken) throw new Error('Whimsical access token is required.')
  return value
}

function apiBaseUrl(auth: WhimsicalAuth): string {
  return (auth.apiBaseUrl || API_BASE_URL).replace(/\/+$/, '')
}

function mcpUrl(auth: WhimsicalAuth): string {
  return auth.mcpUrl || MCP_URL
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function objectValue(value: unknown): Record<string, unknown> | undefined {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
  return undefined
}

function cleanBody(body: Record<string, unknown>): Record<string, unknown> {
  const cleaned: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(body)) {
    if (!hasValue(value)) continue
    if (Array.isArray(value) && value.length === 0) continue
    cleaned[key] = value
  }
  return cleaned
}

async function whimsicalRestRequest(auth: WhimsicalAuth, path: string, body?: Record<string, unknown>) {
  if (!path.startsWith('/')) throw new Error('Whimsical API path must start with /')
  const response = await fetch(`${apiBaseUrl(auth)}${path}`, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${auth.accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body ?? {}),
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`Whimsical API error (${response.status}): ${text}`)
  if (!text) return { success: true }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

function sseJson(text: string): Record<string, unknown> {
  const dataLines = text
    .split(/\r?\n/)
    .filter((line) => line.startsWith('data:'))
    .map((line) => line.slice('data:'.length).trim())
  const data = dataLines.join('\n').trim()
  if (!data) throw new Error('Whimsical MCP response did not include a data event.')
  const parsed = JSON.parse(data)
  if (!objectValue(parsed)) throw new Error('Whimsical MCP response was not a JSON object.')
  return parsed as Record<string, unknown>
}

function unwrapMcpResult(message: Record<string, unknown>) {
  const error = objectValue(message.error)
  if (error) throw new Error(`Whimsical MCP error: ${String(error.message ?? JSON.stringify(error))}`)
  const result = objectValue(message.result)
  const content = Array.isArray(result?.content) ? result.content : undefined
  if (content?.length === 1) {
    const item = objectValue(content[0])
    if (item?.type === 'text' && typeof item.text === 'string') {
      try {
        return JSON.parse(item.text)
      } catch {
        return { text: item.text }
      }
    }
  }
  return result ?? message
}

async function mcpRequest(auth: WhimsicalAuth, payload: Record<string, unknown>) {
  const response = await fetch(mcpUrl(auth), {
    method: 'POST',
    headers: {
      Accept: 'application/json, text/event-stream',
      Authorization: `Bearer ${auth.accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`Whimsical MCP error (${response.status}): ${text}`)
  const contentType = response.headers.get('content-type') ?? ''
  const message = contentType.includes('text/event-stream') ? sseJson(text) : objectValue(JSON.parse(text)) ?? {}
  return unwrapMcpResult(message)
}

async function callMcpTool(auth: WhimsicalAuth, name: string, args: Record<string, unknown>) {
  return mcpRequest(auth, {
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/call',
    params: {
      name,
      arguments: args,
    },
  })
}

function restAction(name: string, displayName: string, description: string, path: string, props: Record<string, any>, bodyBuilder: (props: Record<string, unknown>) => Record<string, unknown>) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props,
    async run(context) {
      return whimsicalRestRequest(getAuth(context.auth), path, bodyBuilder(context.propsValue as Record<string, unknown>))
    },
  })
}

const getUserAction = restAction('get_user', 'Get User', 'Get Whimsical user information by user ID', '/users.get', {
  userId: Property.ShortText({ displayName: 'User ID', required: true }),
}, (props) => ({ user_id: props.userId }))

const listTeamsAction = restAction('list_teams', 'List Teams', 'List Whimsical teams in the workspace', '/teams.list', {
  body: Property.Json({ displayName: 'Body', required: false }),
}, (props) => objectValue(props.body) ?? {})

const listCommentsAction = restAction('list_comments', 'List Comments', 'List comments on a Whimsical item', '/comments.list', {
  itemId: Property.ShortText({ displayName: 'Item ID', required: true }),
  body: Property.Json({ displayName: 'Additional Body Fields', required: false }),
}, (props) => cleanBody({ ...objectValue(props.body), item_id: props.itemId }))

const listFilesAction = restAction('list_files', 'List Files', 'List files within a Whimsical file, folder, section, or team', '/files.list', {
  parentId: Property.ShortText({ displayName: 'Parent Item ID', required: true }),
  body: Property.Json({ displayName: 'Additional Body Fields', required: false }),
}, (props) => cleanBody({ ...objectValue(props.body), parent_id: props.parentId }))

const getFileAction = restAction('get_file', 'Get File', 'Get Whimsical file information and optional doc content', '/files.get', {
  fileId: Property.ShortText({ displayName: 'File ID', required: true }),
  contentFormat: Property.StaticDropdown({
    displayName: 'Content Format',
    required: false,
    options: { options: [{ label: 'Markdown', value: 'markdown' }, { label: 'HTML', value: 'html' }] },
  }),
  body: Property.Json({ displayName: 'Additional Body Fields', required: false }),
}, (props) => cleanBody({ ...objectValue(props.body), file_id: props.fileId, content_format: props.contentFormat }))

const listMcpToolsAction = createAction({
  name: 'list_mcp_tools',
  displayName: 'List MCP Tools',
  description: 'List tools exposed by the official Whimsical MCP server',
  requireAuth: true,
  props: {},
  async run(context) {
    return mcpRequest(getAuth(context.auth), { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} })
  },
})

const callMcpToolAction = createAction({
  name: 'call_mcp_tool',
  displayName: 'Call MCP Tool',
  description: 'Call any official Whimsical MCP tool with JSON arguments',
  requireAuth: true,
  props: {
    toolName: Property.ShortText({ displayName: 'Tool Name', required: true }),
    arguments: Property.Json({ displayName: 'Arguments', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { toolName: string; arguments?: Record<string, unknown> }
    return callMcpTool(getAuth(context.auth), props.toolName, objectValue(props.arguments) ?? {})
  },
})

function mcpToolAction(name: string, displayName: string, toolName: string, description: string, props: Record<string, any>, argsBuilder: (props: Record<string, unknown>) => Record<string, unknown>) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props,
    async run(context) {
      return callMcpTool(getAuth(context.auth), toolName, argsBuilder(context.propsValue as Record<string, unknown>))
    },
  })
}

const searchMcpAction = mcpToolAction('mcp_search', 'MCP Search', 'search', 'Search across Whimsical files, folders, sections, and board content', {
  query: Property.ShortText({ displayName: 'Query', required: true }),
  arguments: Property.Json({ displayName: 'Additional Arguments', required: false }),
}, (props) => cleanBody({ ...objectValue(props.arguments), query: props.query }))

const fetchMcpAction = mcpToolAction('mcp_fetch', 'MCP Fetch', 'fetch', 'Read a Whimsical board, doc, or folder by ID', {
  id: Property.ShortText({ displayName: 'File or Folder ID', required: true }),
  includeImage: Property.Checkbox({ displayName: 'Include Image Snapshot', required: false }),
  arguments: Property.Json({ displayName: 'Additional Arguments', required: false }),
}, (props) => cleanBody({ ...objectValue(props.arguments), id: props.id, include_image: props.includeImage }))

const createMcpAction = mcpToolAction('mcp_create', 'MCP Create', 'create', 'Create a Whimsical board, diagram, wireframe, sticky note set, table, or stamp', {
  fileType: Property.StaticDropdown({
    displayName: 'File Type',
    required: true,
    options: {
      options: [
        { label: 'Flowchart', value: 'flowchart' },
        { label: 'Mind Map', value: 'mindmap' },
        { label: 'Sequence Diagram', value: 'sequence_diagram' },
        { label: 'Wireframe', value: 'wireframe' },
        { label: 'Board', value: 'board' },
        { label: 'Sticky Notes', value: 'sticky_notes' },
        { label: 'Table', value: 'table' },
        { label: 'Stamp', value: 'stamp' },
      ],
    },
  }),
  prompt: Property.LongText({ displayName: 'Prompt or Content', required: true }),
  parentId: Property.ShortText({ displayName: 'Parent Folder ID', required: false }),
  arguments: Property.Json({ displayName: 'Additional Arguments', required: false }),
}, (props) => cleanBody({ ...objectValue(props.arguments), file_type: props.fileType, prompt: props.prompt, parent_id: props.parentId }))

const createDocMcpAction = mcpToolAction('mcp_create_doc', 'MCP Create Doc', 'doc_create', 'Create a Whimsical doc with markdown content', {
  title: Property.ShortText({ displayName: 'Title', required: true }),
  markdown: Property.LongText({ displayName: 'Markdown', required: true }),
  parentId: Property.ShortText({ displayName: 'Parent Folder ID', required: false }),
  arguments: Property.Json({ displayName: 'Additional Arguments', required: false }),
}, (props) => cleanBody({ ...objectValue(props.arguments), title: props.title, markdown: props.markdown, parent_id: props.parentId }))

const editMcpAction = mcpToolAction('mcp_edit', 'MCP Edit', 'edit', 'Add, update, or delete objects on an existing Whimsical board or doc', {
  fileId: Property.ShortText({ displayName: 'File ID', required: true }),
  instructions: Property.LongText({ displayName: 'Instructions', required: true }),
  arguments: Property.Json({ displayName: 'Additional Arguments', required: false }),
}, (props) => cleanBody({ ...objectValue(props.arguments), file_id: props.fileId, instructions: props.instructions }))

const wireframeEditMcpAction = mcpToolAction('mcp_wireframe_edit', 'MCP Wireframe Edit', 'wireframe_edit', 'Reflow or edit elements of an existing Whimsical wireframe', {
  fileId: Property.ShortText({ displayName: 'File ID', required: true }),
  instructions: Property.LongText({ displayName: 'Instructions', required: true }),
  arguments: Property.Json({ displayName: 'Additional Arguments', required: false }),
}, (props) => cleanBody({ ...objectValue(props.arguments), file_id: props.fileId, instructions: props.instructions }))

const autoLayoutMcpAction = mcpToolAction('mcp_auto_layout', 'MCP Auto Layout', 'auto_layout', 'Re-arrange a Whimsical flowchart using automatic layout', {
  fileId: Property.ShortText({ displayName: 'File ID', required: true }),
  arguments: Property.Json({ displayName: 'Additional Arguments', required: false }),
}, (props) => cleanBody({ ...objectValue(props.arguments), file_id: props.fileId }))

const fileTreeMcpAction = mcpToolAction('mcp_file_tree', 'MCP File Tree', 'file_tree', 'Browse the Whimsical workspace folder hierarchy', {
  parentId: Property.ShortText({ displayName: 'Parent Folder ID', required: false }),
  arguments: Property.Json({ displayName: 'Additional Arguments', required: false }),
}, (props) => cleanBody({ ...objectValue(props.arguments), parent_id: props.parentId }))

const listWorkspacesMcpAction = mcpToolAction('mcp_list_workspaces', 'MCP List Workspaces', 'list_workspaces', 'List Whimsical workspaces available to the connected account', {
  arguments: Property.Json({ displayName: 'Additional Arguments', required: false }),
}, (props) => objectValue(props.arguments) ?? {})

const readCommentsMcpAction = mcpToolAction('mcp_read_comments', 'MCP Read Comments', 'comment_read', 'Read Whimsical comment threads on a board or doc', {
  fileId: Property.ShortText({ displayName: 'File ID', required: true }),
  objectId: Property.ShortText({ displayName: 'Object or Block ID', required: false }),
  arguments: Property.Json({ displayName: 'Additional Arguments', required: false }),
}, (props) => cleanBody({ ...objectValue(props.arguments), file_id: props.fileId, object_id: props.objectId }))

const editCommentsMcpAction = mcpToolAction('mcp_edit_comment', 'MCP Edit Comment', 'comment_edit', 'Create, reply to, edit, resolve, reopen, or delete a Whimsical comment thread', {
  fileId: Property.ShortText({ displayName: 'File ID', required: true }),
  operation: Property.StaticDropdown({
    displayName: 'Operation',
    required: true,
    options: {
      options: [
        { label: 'Create', value: 'create' },
        { label: 'Reply', value: 'reply' },
        { label: 'Edit', value: 'edit' },
        { label: 'Resolve', value: 'resolve' },
        { label: 'Reopen', value: 'reopen' },
        { label: 'Delete', value: 'delete' },
      ],
    },
  }),
  text: Property.LongText({ displayName: 'Text', required: false }),
  commentId: Property.ShortText({ displayName: 'Comment ID', required: false }),
  arguments: Property.Json({ displayName: 'Additional Arguments', required: false }),
}, (props) => cleanBody({ ...objectValue(props.arguments), file_id: props.fileId, operation: props.operation, text: props.text, comment_id: props.commentId }))

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Call any Whimsical REST API beta endpoint',
  requireAuth: true,
  props: {
    path: Property.ShortText({ displayName: 'Path', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { path: string; body?: Record<string, unknown> }
    return whimsicalRestRequest(getAuth(context.auth), props.path, objectValue(props.body) ?? {})
  },
})

function recordsFrom(data: unknown): Record<string, unknown>[] {
  if (Array.isArray(data)) return data.filter((item): item is Record<string, unknown> => Boolean(objectValue(item)))
  const object = objectValue(data)
  for (const key of ['files', 'items', 'comments', 'threads', 'data', 'results']) {
    const candidate = object?.[key]
    if (Array.isArray(candidate)) return candidate.filter((item): item is Record<string, unknown> => Boolean(objectValue(item)))
  }
  return []
}

function recordId(record: Record<string, unknown>, fallback: string): string {
  return String(record.id ?? record.file_id ?? record.item_id ?? record.thread_id ?? record.title ?? fallback)
}

function recordVersion(record: Record<string, unknown>): string {
  const timestamp = record.updated_at ?? record.updatedAt ?? record.modified_at ?? record.created_at ?? record.createdAt
  const marker = record.title ?? record.text ?? record.status
  return [timestamp, marker].filter(hasValue).map(String).join(':') || JSON.stringify(record)
}

async function pollResource(context: WhimsicalContext, storeKey: string, path: string, body: Record<string, unknown>) {
  if (!context.store) throw new Error('Polling store is unavailable.')
  const data = await whimsicalRestRequest(getAuth(context.auth), path, body)
  const records = recordsFrom(data)
  const previous = objectValue(await context.store.get(storeKey)) ?? {}
  const nextState: Record<string, string> = { ...(previous as Record<string, string>) }
  const changed: Record<string, unknown>[] = []
  for (const [index, record] of records.entries()) {
    const id = recordId(record, String(index))
    const version = recordVersion(record)
    const prior = previous[id]
    nextState[id] = version
    if (!hasValue(prior) || prior !== version) {
      changed.push({
        ...record,
        _change_type: hasValue(prior) ? 'updated' : 'created',
        _dedupe_key: `whimsical:${storeKey}:${id}:${version || 'unknown'}`,
      })
    }
  }
  await context.store.put(storeKey, nextState)
  if (!Object.keys(previous).length) return []
  return changed
}

const fileChangedTrigger = createTrigger({
  name: 'file_changed',
  displayName: 'File Changed',
  description: 'Poll files under a Whimsical parent item and emit new or changed files after the initial baseline',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    parentId: Property.ShortText({ displayName: 'Parent Item ID', required: true }),
    body: Property.Json({ displayName: 'Additional Body Fields', required: false }),
  },
  sampleData: { id: 'file_123', title: 'Architecture Board', updated_at: '2026-06-08T10:00:00Z', _change_type: 'updated' },
  async onEnable(context) {
    await context.store.put('fileState', {})
  },
  async onDisable(context) {
    await context.store.delete('fileState')
  },
  async run(context) {
    const values = (context as unknown as WhimsicalContext).propsValue
    return pollResource(context as unknown as WhimsicalContext, 'fileState', '/files.list', cleanBody({ ...objectValue(values.body), parent_id: values.parentId }))
  },
})

const commentChangedTrigger = createTrigger({
  name: 'comment_changed',
  displayName: 'Comment Changed',
  description: 'Poll comments on a Whimsical item and emit new or changed comments after the initial baseline',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    itemId: Property.ShortText({ displayName: 'Item ID', required: true }),
    body: Property.Json({ displayName: 'Additional Body Fields', required: false }),
  },
  sampleData: { id: 'comment_123', text: 'Looks good', updated_at: '2026-06-08T10:00:00Z', _change_type: 'created' },
  async onEnable(context) {
    await context.store.put('commentState', {})
  },
  async onDisable(context) {
    await context.store.delete('commentState')
  },
  async run(context) {
    const values = (context as unknown as WhimsicalContext).propsValue
    return pollResource(context as unknown as WhimsicalContext, 'commentState', '/comments.list', cleanBody({ ...objectValue(values.body), item_id: values.itemId }))
  },
})

export const whimsical = createPiece({
  displayName: 'Whimsical',
  description: 'Read Whimsical workspace content through the REST API beta and create/edit/search visual files through the official Whimsical MCP server',
  logoUrl: 'https://cdn.activepieces.com/pieces/whimsical.png',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY, PieceCategory.CONTENT_AND_FILES],
  auth: whimsicalAuth,
  actions: [
    getUserAction,
    listTeamsAction,
    listCommentsAction,
    listFilesAction,
    getFileAction,
    listMcpToolsAction,
    callMcpToolAction,
    searchMcpAction,
    fetchMcpAction,
    createMcpAction,
    createDocMcpAction,
    editMcpAction,
    wireframeEditMcpAction,
    autoLayoutMcpAction,
    fileTreeMcpAction,
    listWorkspacesMcpAction,
    readCommentsMcpAction,
    editCommentsMcpAction,
    customApiCallAction,
  ],
  triggers: [
    fileChangedTrigger,
    commentChangedTrigger,
  ],
})
