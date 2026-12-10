import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { getFileOutline, getNodeDesignContext } from './design-context'

type JsonObject = Record<string, unknown>

type FigmaAuthShape = {
  access_token?: string
  accessToken?: string
  secret_text?: string
  props?: {
    access_token?: string
    accessToken?: string
    secret_text?: string
  }
}

type PollingStore = {
  get(key: string): Promise<unknown>
  put(key: string, value: unknown): Promise<unknown>
  delete(key: string): Promise<unknown>
}

const API_BASE_URL = 'https://api.figma.com'
const CUSTOM_API_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const
const WEBHOOK_EVENTS = [
  'PING',
  'FILE_UPDATE',
  'FILE_DELETE',
  'FILE_VERSION_UPDATE',
  'LIBRARY_PUBLISH',
  'FILE_COMMENT',
  'DEV_MODE_STATUS_UPDATE',
]

const figmaAuth = PieceAuth.OAuth2({
  displayName: 'Figma OAuth2',
  required: true,
  authUrl: 'https://www.figma.com/oauth',
  tokenUrl: 'https://api.figma.com/v1/oauth/token',
  scope: [
    'current_user:read',
    'file_content:read',
    'file_metadata:read',
    'file_comments:read',
    'file_comments:write',
    'file_versions:read',
    'library_content:read',
    'file_variables:read',
    'file_variables:write',
    'file_dev_resources:read',
    'file_dev_resources:write',
    'project_metadata:read',
    'webhooks:read',
    'webhooks:write',
  ],
})

function figmaToken(auth: unknown): string {
  if (typeof auth === 'string') return auth
  const value = auth as FigmaAuthShape | undefined
  const token = value?.props?.access_token
    ?? value?.props?.accessToken
    ?? value?.props?.secret_text
    ?? value?.access_token
    ?? value?.accessToken
    ?? value?.secret_text
  if (!token) throw new Error('Figma access token is missing.')
  return token
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function objectValue(value: unknown): JsonObject | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as JsonObject : undefined
}

function cleanBody(body: JsonObject): JsonObject {
  const cleaned: JsonObject = {}
  for (const [key, value] of Object.entries(body)) {
    if (!hasValue(value)) continue
    if (Array.isArray(value) && value.length === 0) continue
    cleaned[key] = value
  }
  return cleaned
}

function encodeSegment(value: string): string {
  return encodeURIComponent(value)
}

function commaList(value: unknown): string | undefined {
  if (!hasValue(value)) return undefined
  if (Array.isArray(value)) return value.map(item => String(item).trim()).filter(Boolean).join(',')
  return String(value)
}

function valueToQueryParam(value: unknown): string | undefined {
  if (!hasValue(value)) return undefined
  if (typeof value === 'object') return JSON.stringify(value)
  return String(value)
}

function appendQuery(url: URL, queryParams?: JsonObject): void {
  for (const [key, value] of Object.entries(queryParams ?? {})) {
    if (Array.isArray(value)) {
      for (const item of value) {
        const serialized = valueToQueryParam(item)
        if (serialized !== undefined) url.searchParams.append(key, serialized)
      }
      continue
    }
    const serialized = valueToQueryParam(value)
    if (serialized !== undefined) url.searchParams.set(key, serialized)
  }
}

function figmaUrl(path: string, queryParams?: JsonObject): URL {
  const normalized = path.startsWith('http')
    ? path
    : `${API_BASE_URL}/${path.replace(/^\/+/, '')}`
  const url = new URL(normalized)
  if (url.protocol !== 'https:' || url.hostname !== 'api.figma.com' || (url.port && url.port !== '443') || url.username || url.password) {
    throw new Error('Figma API calls must target https://api.figma.com without credentials or a custom port.')
  }
  appendQuery(url, queryParams)
  return url
}

async function readBody(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return { success: true, status: response.status }
  const contentType = response.headers.get('content-type') ?? ''
  if (contentType.includes('application/json') || contentType.includes('+json')) {
    try {
      return JSON.parse(text)
    } catch {
      return text
    }
  }
  return text
}

async function figmaRequest(
  token: string,
  path: string,
  method = 'GET',
  body?: unknown,
  queryParams?: JsonObject,
): Promise<unknown> {
  const hasBody = body !== undefined && !['GET', 'HEAD'].includes(method)
  const response = await fetch(figmaUrl(path, queryParams).toString(), {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
      ...(hasBody ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(hasBody ? { body: JSON.stringify(body) } : {}),
  })
  const data = await readBody(response)
  if (!response.ok) throw new Error(`Figma API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  return data
}

function pickQuery(props: JsonObject, keys: string[]): JsonObject {
  const query: JsonObject = {}
  for (const key of keys) {
    const value = props[key]
    if (key === 'ids' || key === 'node_ids' || key === 'plugin_data') {
      const list = commaList(value)
      if (list) query[key] = list
      continue
    }
    if (hasValue(value)) query[key] = value
  }
  return query
}

function createGetAction(name: string, displayName: string, description: string, props: any, path: (props: JsonObject) => string, queryKeys: string[] = []) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props,
    async run(context) {
      const values = context.propsValue as unknown as JsonObject
      return figmaRequest(figmaToken(context.auth), path(values), 'GET', undefined, pickQuery(values, queryKeys))
    },
  })
}

const getMeAction = createGetAction(
  'get_me',
  'Get Me',
  'Get the authenticated Figma user.',
  {},
  () => '/v1/me',
)

const getFileAction = createGetAction(
  'get_file',
  'Get File',
  'Get a Figma file document tree and metadata.',
  {
    fileKey: Property.ShortText({ displayName: 'File Key', required: true }),
    version: Property.ShortText({ displayName: 'Version ID', required: false }),
    ids: Property.LongText({ displayName: 'Node IDs', description: 'Comma-separated node IDs to include.', required: false }),
    depth: Property.Number({ displayName: 'Depth', required: false }),
    geometry: Property.StaticDropdown({
      displayName: 'Geometry',
      required: false,
      options: { options: [{ label: 'Paths', value: 'paths' }] },
    }),
    plugin_data: Property.ShortText({ displayName: 'Plugin Data', required: false }),
    branch_data: Property.Checkbox({ displayName: 'Include Branch Data', required: false }),
  },
  props => `/v1/files/${encodeSegment(String(props.fileKey))}`,
  ['version', 'ids', 'depth', 'geometry', 'plugin_data', 'branch_data'],
)

const getFileOutlineAction = createAction({
  name: 'get_file_outline',
  displayName: 'Get File Outline',
  description: 'Map a Figma file with a compact node outline, then expand a returned node ID with parentNodeId. Figma may return ancestors or dependencies; expansion is caller-directed, not API pagination. Accepts a file key or HTTPS Figma file URL. Use render_images or list_image_fills separately for expiring asset URLs.',
  requireAuth: true,
  props: {
    fileKey: Property.ShortText({ displayName: 'File Key or Figma URL', required: true }),
    version: Property.ShortText({ displayName: 'Version ID', required: false }),
    parentNodeId: Property.ShortText({ displayName: 'Parent Node ID', description: 'Expand a returned node ID. A validated node-id in the file URL is used when this is blank.', required: false }),
    depth: Property.Number({ displayName: 'Expansion Depth', description: 'Selected-node expansion only. Integer 1 or 2; the initial file outline always requests depth 2.', required: false, defaultValue: 1 }),
    maxNodes: Property.Number({ displayName: 'Maximum Outline Nodes', description: 'Maximum 1 to 200 compact node records. Defaults to 100.', required: false, defaultValue: 100 }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { fileKey: string; version?: string; parentNodeId?: string; depth?: number; maxNodes?: number }
    return getFileOutline(figmaToken(context.auth), props)
  },
})

const getNodeDesignContextAction = createAction({
  name: 'get_node_design_context',
  displayName: 'Get Node Design Context',
  description: 'Read bounded layout, typography, paint, effect, component, style, and variable-reference details for 1 to 10 selected nodes. Accepts a file key or HTTPS Figma file URL with one validated node-id. Keeps reference IDs without resolving whole libraries or variable values. Use render_images or list_image_fills separately for expiring asset URLs. Returns REST data, not Code Connect mappings or generated code.',
  requireAuth: true,
  props: {
    fileKey: Property.ShortText({ displayName: 'File Key or Figma URL', required: true }),
    nodeIds: Property.LongText({ displayName: 'Node IDs', description: 'Comma-separated node IDs, such as 1:2 or an instance path returned by Figma. Optional only when fileKey is a Figma URL containing a valid node-id.', required: false }),
    version: Property.ShortText({ displayName: 'Version ID', required: false }),
    depth: Property.Number({ displayName: 'Depth', description: 'Positive integer 1 or 2; always sent so Figma does not return an unbounded tree.', required: false, defaultValue: 1 }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { fileKey: string; nodeIds?: string; version?: string; depth?: number }
    return getNodeDesignContext(figmaToken(context.auth), props)
  },
})

const getFileMetadataAction = createGetAction(
  'get_file_metadata',
  'Get File Metadata',
  'Get high-level metadata for a Figma file.',
  { fileKey: Property.ShortText({ displayName: 'File Key', required: true }) },
  props => `/v1/files/${encodeSegment(String(props.fileKey))}/meta`,
)

const getFileNodesAction = createGetAction(
  'get_file_nodes',
  'Get File Nodes',
  'Get selected Figma file nodes.',
  {
    fileKey: Property.ShortText({ displayName: 'File Key', required: true }),
    ids: Property.LongText({ displayName: 'Node IDs', required: true }),
    version: Property.ShortText({ displayName: 'Version ID', required: false }),
    depth: Property.Number({ displayName: 'Depth', required: false }),
    geometry: Property.StaticDropdown({
      displayName: 'Geometry',
      required: false,
      options: { options: [{ label: 'Paths', value: 'paths' }] },
    }),
    plugin_data: Property.ShortText({ displayName: 'Plugin Data', required: false }),
  },
  props => `/v1/files/${encodeSegment(String(props.fileKey))}/nodes`,
  ['ids', 'version', 'depth', 'geometry', 'plugin_data'],
)

const renderImagesAction = createGetAction(
  'render_images',
  'Render Images',
  'Create expiring image URLs for Figma nodes.',
  {
    fileKey: Property.ShortText({ displayName: 'File Key', required: true }),
    ids: Property.LongText({ displayName: 'Node IDs', required: true }),
    scale: Property.Number({ displayName: 'Scale', required: false }),
    format: Property.StaticDropdown({
      displayName: 'Format',
      required: false,
      defaultValue: 'png',
      options: { options: ['jpg', 'png', 'svg', 'pdf'].map(value => ({ label: value.toUpperCase(), value })) },
    }),
    svg_outline_text: Property.Checkbox({ displayName: 'SVG Outline Text', required: false }),
    svg_include_id: Property.Checkbox({ displayName: 'SVG Include IDs', required: false }),
    svg_include_node_id: Property.Checkbox({ displayName: 'SVG Include Node IDs', required: false }),
  },
  props => `/v1/images/${encodeSegment(String(props.fileKey))}`,
  ['ids', 'scale', 'format', 'svg_outline_text', 'svg_include_id', 'svg_include_node_id'],
)

const listImageFillsAction = createGetAction(
  'list_image_fills',
  'List Image Fills',
  'Get expiring download URLs for images used as fills in a Figma file.',
  { fileKey: Property.ShortText({ displayName: 'File Key', required: true }) },
  props => `/v1/files/${encodeSegment(String(props.fileKey))}/images`,
)

const listCommentsAction = createGetAction(
  'list_comments',
  'List Comments',
  'List comments on a Figma file.',
  {
    fileKey: Property.ShortText({ displayName: 'File Key', required: true }),
    as_md: Property.Checkbox({ displayName: 'Return Markdown', required: false }),
  },
  props => `/v1/files/${encodeSegment(String(props.fileKey))}/comments`,
  ['as_md'],
)

const postCommentAction = createAction({
  name: 'post_comment',
  displayName: 'Post Comment',
  description: 'Post a comment or reply to a Figma file.',
  requireAuth: true,
  props: {
    fileKey: Property.ShortText({ displayName: 'File Key', required: true }),
    message: Property.LongText({ displayName: 'Message', required: true }),
    clientMeta: Property.Json({ displayName: 'Client Meta', description: 'Optional Figma client_meta location payload.', required: false }),
    commentId: Property.ShortText({ displayName: 'Parent Comment ID', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { fileKey: string; message: string; clientMeta?: JsonObject; commentId?: string }
    return figmaRequest(figmaToken(context.auth), `/v1/files/${encodeSegment(props.fileKey)}/comments`, 'POST', cleanBody({
      message: props.message,
      client_meta: props.clientMeta,
      comment_id: props.commentId,
    }))
  },
})

const deleteCommentAction = createAction({
  name: 'delete_comment',
  displayName: 'Delete Comment',
  description: 'Delete a Figma file comment.',
  requireAuth: true,
  props: {
    fileKey: Property.ShortText({ displayName: 'File Key', required: true }),
    commentId: Property.ShortText({ displayName: 'Comment ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { fileKey: string; commentId: string }
    return figmaRequest(figmaToken(context.auth), `/v1/files/${encodeSegment(props.fileKey)}/comments/${encodeSegment(props.commentId)}`, 'DELETE')
  },
})

const listCommentReactionsAction = createGetAction(
  'list_comment_reactions',
  'List Comment Reactions',
  'List reactions on a Figma comment.',
  {
    fileKey: Property.ShortText({ displayName: 'File Key', required: true }),
    commentId: Property.ShortText({ displayName: 'Comment ID', required: true }),
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
  },
  props => `/v1/files/${encodeSegment(String(props.fileKey))}/comments/${encodeSegment(String(props.commentId))}/reactions`,
  ['cursor'],
)

const addCommentReactionAction = createAction({
  name: 'add_comment_reaction',
  displayName: 'Add Comment Reaction',
  description: 'Add an emoji reaction to a Figma comment.',
  requireAuth: true,
  props: {
    fileKey: Property.ShortText({ displayName: 'File Key', required: true }),
    commentId: Property.ShortText({ displayName: 'Comment ID', required: true }),
    emoji: Property.ShortText({ displayName: 'Emoji', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { fileKey: string; commentId: string; emoji: string }
    return figmaRequest(figmaToken(context.auth), `/v1/files/${encodeSegment(props.fileKey)}/comments/${encodeSegment(props.commentId)}/reactions`, 'POST', { emoji: props.emoji })
  },
})

const deleteCommentReactionAction = createAction({
  name: 'delete_comment_reaction',
  displayName: 'Delete Comment Reaction',
  description: 'Delete an emoji reaction from a Figma comment.',
  requireAuth: true,
  props: {
    fileKey: Property.ShortText({ displayName: 'File Key', required: true }),
    commentId: Property.ShortText({ displayName: 'Comment ID', required: true }),
    emoji: Property.ShortText({ displayName: 'Emoji', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { fileKey: string; commentId: string; emoji: string }
    return figmaRequest(figmaToken(context.auth), `/v1/files/${encodeSegment(props.fileKey)}/comments/${encodeSegment(props.commentId)}/reactions`, 'DELETE', { emoji: props.emoji })
  },
})

const listVersionsAction = createGetAction(
  'list_versions',
  'List File Versions',
  'List named versions in a Figma file.',
  {
    fileKey: Property.ShortText({ displayName: 'File Key', required: true }),
    page_size: Property.Number({ displayName: 'Page Size', required: false }),
    after: Property.ShortText({ displayName: 'After Cursor', required: false }),
    before: Property.ShortText({ displayName: 'Before Cursor', required: false }),
  },
  props => `/v1/files/${encodeSegment(String(props.fileKey))}/versions`,
  ['page_size', 'after', 'before'],
)

const listFileComponentsAction = createGetAction(
  'list_file_components',
  'List File Components',
  'List published components in a Figma file library.',
  { fileKey: Property.ShortText({ displayName: 'File Key', required: true }) },
  props => `/v1/files/${encodeSegment(String(props.fileKey))}/components`,
)

const listFileComponentSetsAction = createGetAction(
  'list_file_component_sets',
  'List File Component Sets',
  'List published component sets in a Figma file library.',
  { fileKey: Property.ShortText({ displayName: 'File Key', required: true }) },
  props => `/v1/files/${encodeSegment(String(props.fileKey))}/component_sets`,
)

const listFileStylesAction = createGetAction(
  'list_file_styles',
  'List File Styles',
  'List published styles in a Figma file library.',
  { fileKey: Property.ShortText({ displayName: 'File Key', required: true }) },
  props => `/v1/files/${encodeSegment(String(props.fileKey))}/styles`,
)

const getComponentAction = createGetAction(
  'get_component',
  'Get Component',
  'Get a published component by key.',
  { key: Property.ShortText({ displayName: 'Component Key', required: true }) },
  props => `/v1/components/${encodeSegment(String(props.key))}`,
)

const getComponentSetAction = createGetAction(
  'get_component_set',
  'Get Component Set',
  'Get a published component set by key.',
  { key: Property.ShortText({ displayName: 'Component Set Key', required: true }) },
  props => `/v1/component_sets/${encodeSegment(String(props.key))}`,
)

const getStyleAction = createGetAction(
  'get_style',
  'Get Style',
  'Get a published style by key.',
  { key: Property.ShortText({ displayName: 'Style Key', required: true }) },
  props => `/v1/styles/${encodeSegment(String(props.key))}`,
)

const listTeamProjectsAction = createGetAction(
  'list_team_projects',
  'List Team Projects',
  'List Figma projects for a team.',
  { teamId: Property.ShortText({ displayName: 'Team ID', required: true }) },
  props => `/v1/teams/${encodeSegment(String(props.teamId))}/projects`,
)

const listProjectFilesAction = createGetAction(
  'list_project_files',
  'List Project Files',
  'List files in a Figma project.',
  {
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
    branch_data: Property.Checkbox({ displayName: 'Include Branch Data', required: false }),
  },
  props => `/v1/projects/${encodeSegment(String(props.projectId))}/files`,
  ['branch_data'],
)

const listTeamComponentsAction = createGetAction(
  'list_team_components',
  'List Team Components',
  'List published components in a team library.',
  {
    teamId: Property.ShortText({ displayName: 'Team ID', required: true }),
    page_size: Property.Number({ displayName: 'Page Size', required: false }),
    after: Property.ShortText({ displayName: 'After Cursor', required: false }),
    before: Property.ShortText({ displayName: 'Before Cursor', required: false }),
  },
  props => `/v1/teams/${encodeSegment(String(props.teamId))}/components`,
  ['page_size', 'after', 'before'],
)

const listTeamComponentSetsAction = createGetAction(
  'list_team_component_sets',
  'List Team Component Sets',
  'List published component sets in a team library.',
  {
    teamId: Property.ShortText({ displayName: 'Team ID', required: true }),
    page_size: Property.Number({ displayName: 'Page Size', required: false }),
    after: Property.ShortText({ displayName: 'After Cursor', required: false }),
    before: Property.ShortText({ displayName: 'Before Cursor', required: false }),
  },
  props => `/v1/teams/${encodeSegment(String(props.teamId))}/component_sets`,
  ['page_size', 'after', 'before'],
)

const listTeamStylesAction = createGetAction(
  'list_team_styles',
  'List Team Styles',
  'List published styles in a team library.',
  {
    teamId: Property.ShortText({ displayName: 'Team ID', required: true }),
    page_size: Property.Number({ displayName: 'Page Size', required: false }),
    after: Property.ShortText({ displayName: 'After Cursor', required: false }),
    before: Property.ShortText({ displayName: 'Before Cursor', required: false }),
  },
  props => `/v1/teams/${encodeSegment(String(props.teamId))}/styles`,
  ['page_size', 'after', 'before'],
)

const getLocalVariablesAction = createGetAction(
  'get_local_variables',
  'Get Local Variables',
  'Get local and subscribed variables used in a Figma file.',
  { fileKey: Property.ShortText({ displayName: 'File Key', required: true }) },
  props => `/v1/files/${encodeSegment(String(props.fileKey))}/variables/local`,
)

const getPublishedVariablesAction = createGetAction(
  'get_published_variables',
  'Get Published Variables',
  'Get published variables from a Figma file.',
  { fileKey: Property.ShortText({ displayName: 'File Key', required: true }) },
  props => `/v1/files/${encodeSegment(String(props.fileKey))}/variables/published`,
)

const updateVariablesAction = createAction({
  name: 'update_variables',
  displayName: 'Update Variables',
  description: 'Bulk create, update, and delete variables, modes, values, and collections in a Figma file.',
  requireAuth: true,
  props: {
    fileKey: Property.ShortText({ displayName: 'File Key', required: true }),
    payload: Property.Json({ displayName: 'Variables Payload', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { fileKey: string; payload: JsonObject }
    return figmaRequest(figmaToken(context.auth), `/v1/files/${encodeSegment(props.fileKey)}/variables`, 'POST', props.payload)
  },
})

const listDevResourcesAction = createGetAction(
  'list_dev_resources',
  'List Dev Resources',
  'List Dev Mode resources attached to Figma file nodes.',
  {
    fileKey: Property.ShortText({ displayName: 'File Key', required: true }),
    node_ids: Property.LongText({ displayName: 'Node IDs', required: false }),
  },
  props => `/v1/files/${encodeSegment(String(props.fileKey))}/dev_resources`,
  ['node_ids'],
)

const createDevResourcesAction = createAction({
  name: 'create_dev_resources',
  displayName: 'Create Dev Resources',
  description: 'Bulk create Dev Mode resources across Figma files.',
  requireAuth: true,
  props: {
    devResources: Property.Json({ displayName: 'Dev Resources', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { devResources: unknown }
    const devResources = Array.isArray(props.devResources) ? props.devResources : objectValue(props.devResources)?.dev_resources ?? props.devResources
    return figmaRequest(figmaToken(context.auth), '/v1/dev_resources', 'POST', { dev_resources: devResources })
  },
})

const updateDevResourcesAction = createAction({
  name: 'update_dev_resources',
  displayName: 'Update Dev Resources',
  description: 'Bulk update Dev Mode resources across Figma files.',
  requireAuth: true,
  props: {
    devResources: Property.Json({ displayName: 'Dev Resources', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { devResources: unknown }
    const devResources = Array.isArray(props.devResources) ? props.devResources : objectValue(props.devResources)?.dev_resources ?? props.devResources
    return figmaRequest(figmaToken(context.auth), '/v1/dev_resources', 'PUT', { dev_resources: devResources })
  },
})

const deleteDevResourceAction = createAction({
  name: 'delete_dev_resource',
  displayName: 'Delete Dev Resource',
  description: 'Delete one Dev Mode resource from a Figma file.',
  requireAuth: true,
  props: {
    fileKey: Property.ShortText({ displayName: 'File Key', required: true }),
    devResourceId: Property.ShortText({ displayName: 'Dev Resource ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { fileKey: string; devResourceId: string }
    return figmaRequest(figmaToken(context.auth), `/v1/files/${encodeSegment(props.fileKey)}/dev_resources/${encodeSegment(props.devResourceId)}`, 'DELETE')
  },
})

const listWebhooksAction = createGetAction(
  'list_webhooks',
  'List Webhooks',
  'List Figma Webhooks V2 by context or plan.',
  {
    context: Property.StaticDropdown({
      displayName: 'Context',
      required: false,
      options: { options: ['team', 'project', 'file'].map(value => ({ label: value, value })) },
    }),
    context_id: Property.ShortText({ displayName: 'Context ID', required: false }),
    plan_api_id: Property.ShortText({ displayName: 'Plan API ID', required: false }),
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
  },
  () => '/v2/webhooks',
  ['context', 'context_id', 'plan_api_id', 'cursor'],
)

const getWebhookAction = createGetAction(
  'get_webhook',
  'Get Webhook',
  'Get a Figma Webhook V2 by ID.',
  { webhookId: Property.ShortText({ displayName: 'Webhook ID', required: true }) },
  props => `/v2/webhooks/${encodeSegment(String(props.webhookId))}`,
)

const createWebhookAction = createAction({
  name: 'create_webhook',
  displayName: 'Create Webhook',
  description: 'Create a Figma Webhook V2 for a team, project, or file context.',
  requireAuth: true,
  props: {
    event_type: Property.StaticDropdown({
      displayName: 'Event Type',
      required: true,
      options: { options: WEBHOOK_EVENTS.map(value => ({ label: value, value })) },
    }),
    context: Property.StaticDropdown({
      displayName: 'Context',
      required: true,
      options: { options: ['team', 'project', 'file'].map(value => ({ label: value, value })) },
    }),
    context_id: Property.ShortText({ displayName: 'Context ID', required: true }),
    endpoint: Property.ShortText({ displayName: 'Endpoint URL', required: true }),
    passcode: Property.ShortText({ displayName: 'Passcode', required: true }),
    status: Property.StaticDropdown({
      displayName: 'Status',
      required: false,
      options: { options: ['ACTIVE', 'PAUSED'].map(value => ({ label: value, value })) },
    }),
    description: Property.ShortText({ displayName: 'Description', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as JsonObject
    return figmaRequest(figmaToken(context.auth), '/v2/webhooks', 'POST', cleanBody(props))
  },
})

const updateWebhookAction = createAction({
  name: 'update_webhook',
  displayName: 'Update Webhook',
  description: 'Update a Figma Webhook V2.',
  requireAuth: true,
  props: {
    webhookId: Property.ShortText({ displayName: 'Webhook ID', required: true }),
    event_type: Property.StaticDropdown({
      displayName: 'Event Type',
      required: false,
      options: { options: WEBHOOK_EVENTS.map(value => ({ label: value, value })) },
    }),
    endpoint: Property.ShortText({ displayName: 'Endpoint URL', required: false }),
    passcode: Property.ShortText({ displayName: 'Passcode', required: false }),
    status: Property.StaticDropdown({
      displayName: 'Status',
      required: false,
      options: { options: ['ACTIVE', 'PAUSED'].map(value => ({ label: value, value })) },
    }),
    description: Property.ShortText({ displayName: 'Description', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as JsonObject & { webhookId: string }
    return figmaRequest(figmaToken(context.auth), `/v2/webhooks/${encodeSegment(props.webhookId)}`, 'PUT', cleanBody({
      event_type: props.event_type,
      endpoint: props.endpoint,
      passcode: props.passcode,
      status: props.status,
      description: props.description,
    }))
  },
})

const deleteWebhookAction = createAction({
  name: 'delete_webhook',
  displayName: 'Delete Webhook',
  description: 'Delete a Figma Webhook V2.',
  requireAuth: true,
  props: {
    webhookId: Property.ShortText({ displayName: 'Webhook ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { webhookId: string }
    return figmaRequest(figmaToken(context.auth), `/v2/webhooks/${encodeSegment(props.webhookId)}`, 'DELETE')
  },
})

const listWebhookRequestsAction = createGetAction(
  'list_webhook_requests',
  'List Webhook Requests',
  'List recent delivery attempts for a Figma webhook.',
  { webhookId: Property.ShortText({ displayName: 'Webhook ID', required: true }) },
  props => `/v2/webhooks/${encodeSegment(String(props.webhookId))}/requests`,
)

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom Figma REST API call against api.figma.com.',
  requireAuth: true,
  props: {
    path: Property.ShortText({ displayName: 'Path', description: 'Relative /v1 or /v2 path.', required: true }),
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'GET',
      options: { options: CUSTOM_API_METHODS.map(method => ({ label: method, value: method })) },
    }),
    queryParams: Property.Object({ displayName: 'Query Parameters', required: false }),
    body: Property.Json({ displayName: 'Body', required: false }),
    failsafe: Property.Checkbox({ displayName: 'No Error on Failure', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { path: string; method: string; queryParams?: JsonObject; body?: unknown; failsafe?: boolean }
    const method = String(props.method || 'GET').toUpperCase()
    if (!CUSTOM_API_METHODS.includes(method as typeof CUSTOM_API_METHODS[number])) throw new Error(`Unsupported Figma HTTP method: ${method}`)
    if (!/^\/?v[12]\//.test(props.path)) throw new Error('Figma custom API path must begin with /v1/ or /v2/.')
    try {
      return await figmaRequest(figmaToken(context.auth), props.path, method, props.body, props.queryParams)
    } catch (error) {
      if (props.failsafe) return error instanceof Error ? error.message : String(error)
      throw error
    }
  },
})

function webhookBody(context: any): JsonObject {
  return objectValue(context.payload?.body) ?? objectValue(context.payload) ?? {}
}

function webhookPasscodeMatches(body: JsonObject, passcode?: string): boolean | undefined {
  if (!passcode) return undefined
  return body.passcode === passcode
}

function webhookDedupeKey(body: JsonObject): string {
  return String(body.webhook_id ?? body.event_type ?? 'figma')
    + `:${body.file_key ?? body.node_id ?? body.comment_id ?? body.version_id ?? 'unknown'}`
    + `:${body.timestamp ?? body.created_at ?? ''}`
}

function filterWebhookEvent(body: JsonObject, props: { eventTypes?: string[]; fileKey?: string; requirePasscode?: boolean; passcode?: string }) {
  const eventType = typeof body.event_type === 'string' ? body.event_type : ''
  if (props.eventTypes?.length && !props.eventTypes.includes(eventType)) return undefined
  if (props.fileKey && body.file_key !== props.fileKey) return undefined
  const passcodeVerified = webhookPasscodeMatches(body, props.passcode)
  if (props.requirePasscode && passcodeVerified !== true) return undefined
  return {
    ...body,
    _dedupe_key: webhookDedupeKey(body),
    ...(passcodeVerified !== undefined ? { _passcode_verified: passcodeVerified } : {}),
  }
}

async function maybeCreateWebhook(context: any, eventTypes: string[]) {
  const props = context.propsValue as {
    autoCreateWebhook?: boolean
    context?: string
    contextId?: string
    passcode?: string
    description?: string
  }
  await context.store.put('webhookUrl', context.webhookUrl)
  if (!props.autoCreateWebhook) return
  if (!props.context || !props.contextId || !props.passcode) throw new Error('Context, Context ID, and Passcode are required when auto-creating Figma webhooks.')
  const created = []
  for (const eventType of eventTypes) {
    const webhook = await figmaRequest(figmaToken(context.auth), '/v2/webhooks', 'POST', cleanBody({
      event_type: eventType,
      context: props.context,
      context_id: props.contextId,
      endpoint: context.webhookUrl,
      passcode: props.passcode,
      description: props.description || `Weavz ${eventType}`,
    }))
    const id = objectValue(webhook)?.id ?? objectValue(webhook)?.webhook_id
    if (id) created.push(String(id))
  }
  await context.store.put('figmaWebhookIds', created)
}

async function maybeDeleteWebhooks(context: any) {
  const ids = await context.store.get('figmaWebhookIds')
  await context.store.delete('webhookUrl')
  await context.store.delete('figmaWebhookIds')
  if (!Array.isArray(ids)) return
  for (const id of ids) {
    await figmaRequest(figmaToken(context.auth), `/v2/webhooks/${encodeSegment(String(id))}`, 'DELETE')
  }
}

const webhookSetupProps = {
  instructions: Property.MarkDown({
    value: `## Setup Instructions

Create a Figma Webhook V2 with this endpoint:

\`{{webhookUrl}}\`

Figma verifies callbacks with the \`passcode\` field in the JSON payload. Use the same passcode in this trigger to reject spoofed events.`,
  }),
  autoCreateWebhook: Property.Checkbox({ displayName: 'Auto-create Webhook', required: false }),
  context: Property.StaticDropdown({
    displayName: 'Webhook Context',
    required: false,
    options: { options: ['team', 'project', 'file'].map(value => ({ label: value, value })) },
  }),
  contextId: Property.ShortText({ displayName: 'Context ID', required: false }),
  passcode: Property.ShortText({ displayName: 'Passcode', required: false }),
  requirePasscode: Property.Checkbox({ displayName: 'Require Passcode', required: false, defaultValue: true }),
  fileKey: Property.ShortText({ displayName: 'Filter File Key', required: false }),
  description: Property.ShortText({ displayName: 'Webhook Description', required: false }),
}

function createWebhookTrigger(name: string, displayName: string, description: string, eventTypes: string[], sampleData: JsonObject) {
  return createTrigger({
    name,
    displayName,
    description,
    type: TriggerStrategy.WEBHOOK,
    requireAuth: false,
    props: webhookSetupProps,
    sampleData,
    async onEnable(context) {
      await maybeCreateWebhook(context, eventTypes)
    },
    async onDisable(context) {
      await maybeDeleteWebhooks(context)
    },
    async run(context) {
      const props = context.propsValue as { passcode?: string; requirePasscode?: boolean; fileKey?: string }
      const event = filterWebhookEvent(webhookBody(context), { ...props, eventTypes })
      return event ? [event] : []
    },
  })
}

const webhookReceivedTrigger = createTrigger({
  name: 'webhook_received',
  displayName: 'Webhook Received',
  description: 'Receive any Figma Webhooks V2 event.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {
    ...webhookSetupProps,
    eventTypes: Property.StaticMultiSelectDropdown({
      displayName: 'Event Types',
      required: false,
      options: { options: WEBHOOK_EVENTS.map(value => ({ label: value, value })) },
    }),
  },
  sampleData: { event_type: 'FILE_UPDATE', file_key: 'file-1', passcode: 'secretpasscode', timestamp: '2026-06-08T10:00:00Z' },
  async onEnable(context) {
    const props = context.propsValue as { eventTypes?: string[] }
    await maybeCreateWebhook(context, props.eventTypes?.length ? props.eventTypes : ['FILE_UPDATE'])
  },
  async onDisable(context) {
    await maybeDeleteWebhooks(context)
  },
  async run(context) {
    const props = context.propsValue as { passcode?: string; requirePasscode?: boolean; fileKey?: string; eventTypes?: string[] }
    const event = filterWebhookEvent(webhookBody(context), props)
    return event ? [event] : []
  },
})

const fileUpdatedTrigger = createWebhookTrigger(
  'file_updated',
  'File Updated',
  'Receive FILE_UPDATE and FILE_DELETE Figma webhook events.',
  ['FILE_UPDATE', 'FILE_DELETE'],
  { event_type: 'FILE_UPDATE', file_key: 'file-1', file_name: 'Design System', timestamp: '2026-06-08T10:00:00Z' },
)

const fileCommentedTrigger = createWebhookTrigger(
  'file_commented',
  'File Commented',
  'Receive FILE_COMMENT Figma webhook events.',
  ['FILE_COMMENT'],
  { event_type: 'FILE_COMMENT', file_key: 'file-1', comment_id: '32', timestamp: '2026-06-08T10:00:00Z' },
)

const libraryPublishedTrigger = createWebhookTrigger(
  'library_published',
  'Library Published',
  'Receive LIBRARY_PUBLISH Figma webhook events.',
  ['LIBRARY_PUBLISH'],
  { event_type: 'LIBRARY_PUBLISH', file_key: 'file-1', modified_components: [], timestamp: '2026-06-08T10:00:00Z' },
)

const devModeStatusChangedTrigger = createWebhookTrigger(
  'dev_mode_status_changed',
  'Dev Mode Status Changed',
  'Receive DEV_MODE_STATUS_UPDATE Figma webhook events.',
  ['DEV_MODE_STATUS_UPDATE'],
  { event_type: 'DEV_MODE_STATUS_UPDATE', file_key: 'file-1', node_id: '43:2', status: 'READY_FOR_DEV', timestamp: '2026-06-08T10:00:00Z' },
)

function markerForFileMetadata(data: unknown): string {
  const file = objectValue(objectValue(data)?.file) ?? objectValue(data) ?? {}
  return String(file.last_touched_at ?? file.lastModified ?? file.version ?? file.name ?? JSON.stringify(file))
}

function firstVersionMarker(data: unknown): string {
  const versions = objectValue(data)?.versions
  const first = Array.isArray(versions) ? objectValue(versions[0]) : undefined
  return String(first?.id ?? first?.created_at ?? JSON.stringify(data))
}

async function pollingChange(store: PollingStore, key: string, marker: string, payload: JsonObject): Promise<JsonObject[]> {
  const previous = await store.get(key)
  await store.put(key, marker)
  if (previous === undefined || previous === marker) return []
  return [{ ...payload, _dedupe_key: `figma:${key}:${marker}` }]
}

const fileMetadataChangedTrigger = createTrigger({
  name: 'file_metadata_changed',
  displayName: 'File Metadata Changed',
  description: 'Poll Figma file metadata and emit changes after the initial baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    fileKey: Property.ShortText({ displayName: 'File Key', required: true }),
  },
  sampleData: { file: { name: 'Design System', last_touched_at: '2026-06-08T10:00:00Z' } },
  async onEnable(context) {
    await context.store.delete('fileMetadataMarker')
  },
  async onDisable(context) {
    await context.store.delete('fileMetadataMarker')
  },
  async run(context) {
    const props = context.propsValue as { fileKey: string }
    const data = await figmaRequest(figmaToken(context.auth), `/v1/files/${encodeSegment(props.fileKey)}/meta`)
    return pollingChange(context.store, 'fileMetadataMarker', markerForFileMetadata(data), objectValue(data) ?? { data })
  },
})

const fileVersionCreatedTrigger = createTrigger({
  name: 'file_version_created',
  displayName: 'File Version Created',
  description: 'Poll Figma file versions and emit when the latest version changes after the initial baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    fileKey: Property.ShortText({ displayName: 'File Key', required: true }),
  },
  sampleData: { versions: [{ id: '443', label: 'Ready to publish', created_at: '2026-06-08T10:00:00Z' }] },
  async onEnable(context) {
    await context.store.delete('fileVersionMarker')
  },
  async onDisable(context) {
    await context.store.delete('fileVersionMarker')
  },
  async run(context) {
    const props = context.propsValue as { fileKey: string }
    const data = await figmaRequest(figmaToken(context.auth), `/v1/files/${encodeSegment(props.fileKey)}/versions`)
    return pollingChange(context.store, 'fileVersionMarker', firstVersionMarker(data), objectValue(data) ?? { data })
  },
})

export const figma = createPiece({
  displayName: 'Figma',
  description: 'Read Figma files, export nodes, manage comments, variables, dev resources, and Webhooks V2',
  logoUrl: 'https://cdn.activepieces.com/pieces/figma.png',
  authors: [],
  categories: [PieceCategory.CONTENT_AND_FILES, PieceCategory.PRODUCTIVITY],
  auth: figmaAuth,
  actions: [
    getMeAction,
    getFileAction,
    getFileOutlineAction,
    getNodeDesignContextAction,
    getFileMetadataAction,
    getFileNodesAction,
    renderImagesAction,
    listImageFillsAction,
    listCommentsAction,
    postCommentAction,
    deleteCommentAction,
    listCommentReactionsAction,
    addCommentReactionAction,
    deleteCommentReactionAction,
    listVersionsAction,
    listFileComponentsAction,
    listFileComponentSetsAction,
    listFileStylesAction,
    getComponentAction,
    getComponentSetAction,
    getStyleAction,
    listTeamProjectsAction,
    listProjectFilesAction,
    listTeamComponentsAction,
    listTeamComponentSetsAction,
    listTeamStylesAction,
    getLocalVariablesAction,
    getPublishedVariablesAction,
    updateVariablesAction,
    listDevResourcesAction,
    createDevResourcesAction,
    updateDevResourcesAction,
    deleteDevResourceAction,
    listWebhooksAction,
    getWebhookAction,
    createWebhookAction,
    updateWebhookAction,
    deleteWebhookAction,
    listWebhookRequestsAction,
    customApiCallAction,
  ],
  triggers: [
    webhookReceivedTrigger,
    fileUpdatedTrigger,
    fileCommentedTrigger,
    libraryPublishedTrigger,
    devModeStatusChangedTrigger,
    fileMetadataChangedTrigger,
    fileVersionCreatedTrigger,
  ],
})
