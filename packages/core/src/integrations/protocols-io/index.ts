import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type ProtocolsIoAuth = {
  accessToken: string
  apiBaseUrl?: string
}

type RequestBody = Record<string, unknown> | unknown[] | string
type BodyFormat = 'json' | 'form'
type ProtocolsContext = {
  auth?: unknown
  propsValue: Record<string, unknown>
  store?: {
    get(key: string): Promise<unknown>
    put(key: string, value: unknown): Promise<void>
    delete(key: string): Promise<void>
  }
}

const BASE_URL = 'https://www.protocols.io'

const authMarkdown = `
## protocols.io API setup

Create either a protocols.io client access token for public data or an OAuth access token for user/private data.

The API uses OAuth 2.0-style bearer tokens. OAuth application setup is documented at https://www.protocols.io/developers.
`

export const protocolsIoAuth = PieceAuth.CustomAuth({
  required: true,
  description: authMarkdown,
  props: {
    accessToken: PieceAuth.SecretText({
      displayName: 'Access Token',
      description: 'Client access token or OAuth user access token from protocols.io.',
      required: true,
    }),
    apiBaseUrl: Property.ShortText({
      displayName: 'API Base URL',
      description: 'Optional base URL override. Defaults to https://www.protocols.io.',
      required: false,
    }),
  },
  validate: async ({ auth }) => {
    try {
      await protocolsRequest(getAuth(auth), '/api/v3/protocols', 'GET', undefined, { page_size: 1 })
      return { valid: true }
    } catch (error) {
      return {
        valid: false,
        error: `Failed to validate protocols.io token: ${error instanceof Error ? error.message : 'Unknown error'}`,
      }
    }
  },
})

function getAuth(auth: unknown): ProtocolsIoAuth {
  if (typeof auth === 'string') return { accessToken: auth }
  const value = auth && typeof auth === 'object' && 'props' in auth
    ? (auth as { props?: ProtocolsIoAuth }).props
    : auth as ProtocolsIoAuth | undefined
  if (!value?.accessToken) throw new Error('protocols.io access token is required.')
  return value
}

function baseUrl(auth: ProtocolsIoAuth): string {
  return (auth.apiBaseUrl || BASE_URL).replace(/\/+$/, '')
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function objectValue(value: unknown): Record<string, unknown> | undefined {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
  return undefined
}

function encodeSegment(value: string): string {
  return encodeURIComponent(value)
}

function appendQuery(path: string, queryParams?: Record<string, unknown>): string {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(queryParams ?? {})) {
    if (!hasValue(value)) continue
    if (Array.isArray(value)) {
      for (const item of value) {
        if (hasValue(item)) query.append(key, String(item))
      }
    } else {
      query.set(key, String(value))
    }
  }
  const qs = query.toString()
  if (!qs) return path
  return `${path}${path.includes('?') ? '&' : '?'}${qs}`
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

function formBody(body: RequestBody): URLSearchParams {
  const form = new URLSearchParams()
  const object = objectValue(body)
  if (!object) {
    form.set('body', String(body))
    return form
  }
  for (const [key, value] of Object.entries(object)) {
    if (!hasValue(value)) continue
    if (Array.isArray(value)) {
      for (const item of value) form.append(`${key}[]`, typeof item === 'object' ? JSON.stringify(item) : String(item))
    } else {
      form.set(key, typeof value === 'object' ? JSON.stringify(value) : String(value))
    }
  }
  return form
}

async function protocolsRequest(
  auth: ProtocolsIoAuth,
  path: string,
  method = 'GET',
  body?: RequestBody,
  queryParams?: Record<string, unknown>,
  options?: { bodyFormat?: BodyFormat; absoluteUrl?: boolean },
) {
  if (!path.startsWith('/') && !options?.absoluteUrl) throw new Error('protocols.io API path must start with /')
  const hasBody = body !== undefined && method !== 'GET'
  const bodyFormat = options?.bodyFormat || 'json'
  const response = await fetch(`${options?.absoluteUrl ? '' : baseUrl(auth)}${appendQuery(path, queryParams)}`, {
    method,
    headers: {
      Authorization: `Bearer ${auth.accessToken}`,
      Accept: 'application/json',
      ...(hasBody ? { 'Content-Type': bodyFormat === 'form' ? 'application/x-www-form-urlencoded' : 'application/json' } : {}),
    },
    ...(hasBody ? { body: bodyFormat === 'form' ? formBody(body) : typeof body === 'string' ? body : JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`protocols.io API error (${response.status}): ${text}`)
  if (!text) return { success: true }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

function queryProps(extra: Record<string, any> = {}) {
  return {
    ...extra,
    queryParams: Property.Json({ displayName: 'Additional Query Parameters', required: false }),
  }
}

function bodyFormatProp(defaultValue: BodyFormat = 'form') {
  return Property.StaticDropdown({
    displayName: 'Body Format',
    required: false,
    defaultValue,
    options: {
      options: [
        { label: 'Form URL Encoded', value: 'form' },
        { label: 'JSON', value: 'json' },
      ],
    },
  })
}

function bodyProp(required = true) {
  return Property.Json({
    displayName: 'Body',
    description: 'Request body accepted by the official protocols.io API.',
    required,
  })
}

function apiAction(
  name: string,
  displayName: string,
  description: string,
  method: string,
  pathBuilder: (props: Record<string, unknown>) => string,
  props: Record<string, any>,
  bodyBuilder?: (props: Record<string, unknown>) => RequestBody | undefined,
  queryBuilder?: (props: Record<string, unknown>) => Record<string, unknown> | undefined,
  defaultBodyFormat: BodyFormat = 'form',
) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props,
    async run(context) {
      const values = context.propsValue as Record<string, unknown>
      return protocolsRequest(
        getAuth(context.auth),
        pathBuilder(values),
        method,
        bodyBuilder?.(values),
        queryBuilder ? queryBuilder(values) : objectValue(values.queryParams),
        { bodyFormat: (values.bodyFormat as BodyFormat | undefined) || defaultBodyFormat },
      )
    },
  })
}

function idProp(displayName = 'ID') {
  return Property.ShortText({ displayName, required: true })
}

const getProfileAction = apiAction('get_profile', 'Get Profile', 'Get the authenticated protocols.io profile', 'GET', () => '/api/v3/session/profile', {})
const updateProfileAction = apiAction('update_profile', 'Update Profile', 'Update the authenticated protocols.io profile', 'PUT', () => '/api/v3/session/profile', {
  firstName: Property.ShortText({ displayName: 'First Name', required: false }),
  lastName: Property.ShortText({ displayName: 'Last Name', required: false }),
  email: Property.ShortText({ displayName: 'Email', required: false }),
  bio: Property.LongText({ displayName: 'Bio', required: false }),
  affiliation: Property.ShortText({ displayName: 'Affiliation', required: false }),
  link: Property.ShortText({ displayName: 'Link', required: false }),
  body: bodyProp(false),
  bodyFormat: bodyFormatProp(),
}, (props) => cleanBody({ first_name: props.firstName, last_name: props.lastName, email: props.email, bio: props.bio, affiliation: props.affiliation, link: props.link, ...objectValue(props.body) }))

const listProtocolsAction = apiAction('list_protocols', 'List Protocols', 'List protocols separated by pages', 'GET', () => '/api/v3/protocols', queryProps({
  page_size: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 20 }),
  page_id: Property.Number({ displayName: 'Page ID', required: false, defaultValue: 1 }),
}), undefined, (props) => ({ ...objectValue(props.queryParams), page_size: props.page_size, page_id: props.page_id }))
const getProtocolAction = apiAction('get_protocol', 'Get Protocol', 'Get a protocols.io protocol by ID or URI', 'GET', (props) => `/api/v4/protocols/${encodeSegment(String(props.id))}`, queryProps({
  id: idProp('Protocol ID or URI'),
}))
const getProtocolStepsAction = apiAction('get_protocol_steps', 'Get Protocol Steps', 'Get steps for a protocol', 'GET', (props) => `/api/v4/protocols/${encodeSegment(String(props.id))}/steps`, queryProps({
  id: idProp('Protocol ID or URI'),
}))
const getProtocolMaterialsAction = apiAction('get_protocol_materials', 'Get Protocol Materials', 'Get protocol materials', 'GET', (props) => `/api/v3/protocols/${encodeSegment(String(props.id))}/materials`, {
  id: idProp('Protocol ID or URI'),
})
const getProtocolPdfUrlAction = createAction({
  name: 'get_protocol_pdf_url',
  displayName: 'Get Protocol PDF URL',
  description: 'Build the public protocols.io PDF URL for a protocol',
  requireAuth: false,
  props: {
    id: idProp('Protocol ID or URI'),
  },
  async run(context) {
    const { id } = context.propsValue as { id: string }
    return { url: `${BASE_URL}/view/${encodeSegment(id)}.pdf` }
  },
})
const listResearcherProtocolsAction = apiAction('list_researcher_protocols', 'List Researcher Protocols', 'List public protocols for a researcher', 'GET', (props) => `/api/v3/researchers/${encodeSegment(String(props.username))}/protocols`, queryProps({
  username: Property.ShortText({ displayName: 'Username', required: true }),
  page_size: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 20 }),
  page_id: Property.Number({ displayName: 'Page ID', required: false, defaultValue: 1 }),
}), undefined, (props) => ({ ...objectValue(props.queryParams), page_size: props.page_size, page_id: props.page_id }))
const listWorkspaceProtocolsAction = apiAction('list_workspace_protocols', 'List Workspace Protocols', 'List protocols in a workspace', 'GET', (props) => `/api/v3/workspaces/${encodeSegment(String(props.workspaceUri))}/protocols`, queryProps({
  workspaceUri: Property.ShortText({ displayName: 'Workspace URI', required: true }),
  page_size: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 20 }),
  page_id: Property.Number({ displayName: 'Page ID', required: false, defaultValue: 1 }),
}), undefined, (props) => ({ ...objectValue(props.queryParams), page_size: props.page_size, page_id: props.page_id }))
const createProtocolAction = apiAction('create_protocol', 'Create Protocol', 'Create a protocol using a documented source GUID workflow', 'POST', (props) => `/api/v3/protocols/${encodeSegment(String(props.guid))}`, {
  guid: Property.ShortText({ displayName: 'Source GUID', required: true }),
  body: bodyProp(true),
  bodyFormat: bodyFormatProp(),
}, (props) => props.body as RequestBody)
const updateProtocolAction = apiAction('update_protocol', 'Update Protocol', 'Update a protocol', 'PUT', (props) => `/api/v4/protocols/${encodeSegment(String(props.id))}`, {
  id: idProp('Protocol ID or URI'),
  body: bodyProp(true),
  bodyFormat: bodyFormatProp(),
}, (props) => props.body as RequestBody)
const publishProtocolAction = apiAction('publish_protocol', 'Publish Protocol', 'Publish a protocol', 'POST', (props) => `/api/v3/protocols/${encodeSegment(String(props.protocolUri))}/publish`, {
  protocolUri: Property.ShortText({ displayName: 'Protocol URI', required: true }),
  body: bodyProp(false),
  bodyFormat: bodyFormatProp(),
}, (props) => props.body as RequestBody | undefined)
const bookmarkProtocolAction = apiAction('bookmark_protocol', 'Bookmark Protocol', 'Bookmark a protocol', 'POST', (props) => `/api/v3/protocols/${encodeSegment(String(props.protocolUri))}/bookmarks`, {
  protocolUri: Property.ShortText({ displayName: 'Protocol URI', required: true }),
})
const unbookmarkProtocolAction = apiAction('unbookmark_protocol', 'Unbookmark Protocol', 'Remove a protocol bookmark', 'DELETE', (props) => `/api/v3/protocols/${encodeSegment(String(props.protocolUri))}/bookmarks`, {
  protocolUri: Property.ShortText({ displayName: 'Protocol URI', required: true }),
})
const upsertProtocolStepsAction = apiAction('upsert_protocol_steps', 'Upsert Protocol Steps', 'Create or update protocol steps', 'POST', (props) => `/api/v4/protocols/${encodeSegment(String(props.id))}/steps`, {
  id: idProp('Protocol ID or URI'),
  body: bodyProp(true),
  bodyFormat: bodyFormatProp('json'),
}, (props) => props.body as RequestBody, undefined, 'json')
const deleteProtocolStepsAction = apiAction('delete_protocol_steps', 'Delete Protocol Steps', 'Delete protocol steps', 'DELETE', (props) => `/api/v4/protocols/${encodeSegment(String(props.id))}/steps`, {
  id: idProp('Protocol ID or URI'),
  body: bodyProp(false),
  bodyFormat: bodyFormatProp('json'),
}, (props) => props.body as RequestBody | undefined, undefined, 'json')

const listPublicationsAction = apiAction('list_publications', 'List Publications', 'List protocols.io publications by date range or query parameters', 'GET', () => '/api/v3/publications', queryProps({
  latest: Property.Checkbox({ displayName: 'Latest', required: false }),
  from: Property.Number({ displayName: 'From Unix Timestamp', required: false }),
  to: Property.Number({ displayName: 'To Unix Timestamp', required: false }),
}), undefined, (props) => ({ ...objectValue(props.queryParams), latest: props.latest ? 1 : undefined, from: props.from, to: props.to }))
const listLatestPublicationsAction = apiAction('list_latest_publications', 'List Latest Publications', 'List latest protocols.io publications', 'GET', () => '/api/v3/publications', queryProps(), undefined, (props) => ({ ...objectValue(props.queryParams), latest: 1 }))

const listProtocolCommentsAction = apiAction('list_protocol_comments', 'List Protocol Comments', 'List comments on a protocol', 'GET', (props) => `/api/v3/protocols/${encodeSegment(String(props.protocolUri))}/comments`, {
  protocolUri: Property.ShortText({ displayName: 'Protocol URI', required: true }),
})
const addProtocolCommentAction = apiAction('add_protocol_comment', 'Add Protocol Comment', 'Add a comment to a protocol', 'POST', (props) => `/api/v3/protocols/${encodeSegment(String(props.protocolUri))}/comments`, {
  protocolUri: Property.ShortText({ displayName: 'Protocol URI', required: true }),
  text: Property.LongText({ displayName: 'Text', required: true }),
  body: bodyProp(false),
  bodyFormat: bodyFormatProp(),
}, (props) => ({ ...objectValue(props.body), text: props.text }))
const replyProtocolCommentAction = apiAction('reply_protocol_comment', 'Reply To Protocol Comment', 'Reply to a protocol comment', 'POST', (props) => `/api/v3/protocols/${encodeSegment(String(props.protocolUri))}/comments/${encodeSegment(String(props.parentCommentId))}`, {
  protocolUri: Property.ShortText({ displayName: 'Protocol URI', required: true }),
  parentCommentId: Property.ShortText({ displayName: 'Parent Comment ID', required: true }),
  text: Property.LongText({ displayName: 'Text', required: true }),
  body: bodyProp(false),
  bodyFormat: bodyFormatProp(),
}, (props) => ({ ...objectValue(props.body), text: props.text }))
const addStepDiscussionAction = apiAction('add_step_discussion', 'Add Step Discussion', 'Add a discussion to a protocol step', 'POST', (props) => `/api/v3/steps/${encodeSegment(String(props.stepId))}/discussions`, {
  stepId: Property.ShortText({ displayName: 'Step ID', required: true }),
  body: bodyProp(true),
  bodyFormat: bodyFormatProp(),
}, (props) => props.body as RequestBody)
const addStepDiscussionCommentAction = apiAction('add_step_discussion_comment', 'Add Step Discussion Comment', 'Add a comment to a step discussion', 'POST', (props) => `/api/v3/steps/${encodeSegment(String(props.stepId))}/discussions/${encodeSegment(String(props.discussionId))}/comments`, {
  stepId: Property.ShortText({ displayName: 'Step ID', required: true }),
  discussionId: Property.ShortText({ displayName: 'Discussion ID', required: true }),
  body: bodyProp(true),
  bodyFormat: bodyFormatProp(),
}, (props) => props.body as RequestBody)
const replyStepCommentAction = apiAction('reply_step_comment', 'Reply To Step Comment', 'Reply to a step discussion comment', 'POST', (props) => `/api/v3/steps/${encodeSegment(String(props.stepId))}/discussions/${encodeSegment(String(props.discussionId))}/comments/${encodeSegment(String(props.parentId))}`, {
  stepId: Property.ShortText({ displayName: 'Step ID', required: true }),
  discussionId: Property.ShortText({ displayName: 'Discussion ID', required: true }),
  parentId: Property.ShortText({ displayName: 'Parent Comment ID', required: true }),
  body: bodyProp(true),
  bodyFormat: bodyFormatProp(),
}, (props) => props.body as RequestBody)
const editCommentAction = apiAction('edit_comment', 'Edit Comment', 'Edit a discussion comment', 'PUT', (props) => `/api/v3/discussions/comments/${encodeSegment(String(props.commentId))}`, {
  commentId: Property.ShortText({ displayName: 'Comment ID', required: true }),
  body: bodyProp(true),
  bodyFormat: bodyFormatProp(),
}, (props) => props.body as RequestBody)
const editDiscussionAction = apiAction('edit_discussion', 'Edit Discussion', 'Edit a discussion', 'PUT', (props) => `/api/v3/discussions/${encodeSegment(String(props.discussionId))}`, {
  discussionId: Property.ShortText({ displayName: 'Discussion ID', required: true }),
  body: bodyProp(true),
  bodyFormat: bodyFormatProp(),
}, (props) => props.body as RequestBody)
const deleteCommentAction = apiAction('delete_comment', 'Delete Comment', 'Delete a discussion comment', 'DELETE', (props) => `/api/v3/discussions/comments/${encodeSegment(String(props.commentId))}`, {
  commentId: Property.ShortText({ displayName: 'Comment ID', required: true }),
})
const deleteDiscussionAction = apiAction('delete_discussion', 'Delete Discussion', 'Delete a discussion', 'DELETE', (props) => `/api/v3/discussions/${encodeSegment(String(props.discussionId))}`, {
  discussionId: Property.ShortText({ displayName: 'Discussion ID', required: true }),
})

const listRecordsAction = apiAction('list_records', 'List Records', 'List experiment records', 'GET', () => '/api/v3/records', queryProps({
  active: Property.Checkbox({ displayName: 'Active Only', required: false }),
  page_size: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 20 }),
  page_id: Property.Number({ displayName: 'Page ID', required: false, defaultValue: 1 }),
}), undefined, (props) => ({ ...objectValue(props.queryParams), active: props.active ? 1 : undefined, page_size: props.page_size, page_id: props.page_id }))
const getRecordAction = apiAction('get_record', 'Get Record', 'Get an experiment record', 'GET', () => '/api/v4/records', queryProps({
  guid: Property.ShortText({ displayName: 'Record GUID', required: true }),
}), undefined, (props) => ({ ...objectValue(props.queryParams), guid: props.guid }))
const createRecordAction = apiAction('create_record', 'Create Record', 'Create an experiment record', 'POST', () => '/api/v3/records', {
  body: bodyProp(true),
  bodyFormat: bodyFormatProp(),
}, (props) => props.body as RequestBody)
const updateRecordAction = apiAction('update_record', 'Update Record', 'Update an experiment record', 'PUT', (props) => `/api/v3/records/${encodeSegment(String(props.guid))}`, {
  guid: Property.ShortText({ displayName: 'Record GUID', required: true }),
  body: bodyProp(true),
  bodyFormat: bodyFormatProp(),
}, (props) => props.body as RequestBody)

const listWorkspacesAction = apiAction('list_workspaces', 'List Workspaces', 'List protocols.io workspaces', 'GET', () => '/api/v3/workspaces', queryProps())
const listResearcherWorkspacesAction = apiAction('list_researcher_workspaces', 'List Researcher Workspaces', 'List workspaces for a researcher', 'GET', (props) => `/api/v3/researchers/${encodeSegment(String(props.username))}/workspaces`, queryProps({
  username: Property.ShortText({ displayName: 'Username', required: true }),
}))
const getWorkspaceAction = apiAction('get_workspace', 'Get Workspace', 'Get a protocols.io workspace', 'GET', (props) => `/api/v3/workspaces/${encodeSegment(String(props.workspaceUri))}`, {
  workspaceUri: Property.ShortText({ displayName: 'Workspace URI', required: true }),
})
const requestJoinWorkspaceAction = apiAction('request_join_workspace', 'Request To Join Workspace', 'Request membership in a workspace', 'POST', (props) => `/api/v3/workspaces/${encodeSegment(String(props.workspaceUri))}/members`, {
  workspaceUri: Property.ShortText({ displayName: 'Workspace URI', required: true }),
})
const confirmWorkspaceInviteAction = apiAction('confirm_workspace_invite', 'Confirm Workspace Invite', 'Confirm a workspace invite', 'PUT', (props) => `/api/v3/workspaces/${encodeSegment(String(props.workspaceUri))}/members`, {
  workspaceUri: Property.ShortText({ displayName: 'Workspace URI', required: true }),
})
const leaveWorkspaceAction = apiAction('leave_workspace', 'Leave Workspace', 'Leave or reject invite for a workspace', 'DELETE', (props) => `/api/v3/workspaces/${encodeSegment(String(props.workspaceUri))}/members`, {
  workspaceUri: Property.ShortText({ displayName: 'Workspace URI', required: true }),
})

const listConversationsAction = apiAction('list_conversations', 'List Conversations', 'List researcher conversations', 'GET', () => '/api/v3/conversations', queryProps())
const listConversationMessagesAction = apiAction('list_conversation_messages', 'List Conversation Messages', 'List messages in a conversation', 'GET', (props) => `/api/v3/conversations/${encodeSegment(String(props.conversationGuid))}/messages`, {
  conversationGuid: Property.ShortText({ displayName: 'Conversation GUID', required: true }),
})
const listNewConversationsAction = apiAction('list_new_conversations', 'List New Conversations', 'List new conversations', 'GET', () => '/api/v3/conversations', queryProps(), undefined, (props) => ({ ...objectValue(props.queryParams), new: 1 }))
const markMessageReadAction = apiAction('mark_message_read', 'Mark Message Read', 'Mark a conversation message read', 'PUT', (props) => `/api/v3/conversations/messages/${encodeSegment(String(props.messageGuid))}`, {
  messageGuid: Property.ShortText({ displayName: 'Message GUID', required: true }),
})
const sendConversationMessageAction = apiAction('send_conversation_message', 'Send Conversation Message', 'Send a message to a conversation', 'POST', (props) => `/api/v3/conversations/${encodeSegment(String(props.conversationGuid))}/messages`, {
  conversationGuid: Property.ShortText({ displayName: 'Conversation GUID', required: true }),
  body: bodyProp(true),
  bodyFormat: bodyFormatProp(),
}, (props) => props.body as RequestBody)
const deleteConversationAction = apiAction('delete_conversation', 'Delete Conversation', 'Delete a conversation', 'DELETE', (props) => `/api/v3/conversations/${encodeSegment(String(props.conversationGuid))}`, {
  conversationGuid: Property.ShortText({ displayName: 'Conversation GUID', required: true }),
})

const searchFolderItemsAction = apiAction('search_folder_items', 'Search Folder Items', 'Search file manager items in a folder', 'GET', (props) => `/api/v4/filemanager/folders/${encodeSegment(String(props.folderGuid))}/search`, queryProps({
  folderGuid: Property.ShortText({ displayName: 'Folder GUID', required: true }),
  query: Property.ShortText({ displayName: 'Query', required: false }),
}), undefined, (props) => ({ ...objectValue(props.queryParams), query: props.query }))
const searchWorkspaceItemsAction = apiAction('search_workspace_items', 'Search Workspace Items', 'Search file manager items in a workspace', 'GET', (props) => `/api/v4/filemanager/workspaces/${encodeSegment(String(props.workspaceUri))}/search`, queryProps({
  workspaceUri: Property.ShortText({ displayName: 'Workspace URI', required: true }),
  query: Property.ShortText({ displayName: 'Query', required: false }),
}), undefined, (props) => ({ ...objectValue(props.queryParams), query: props.query }))
const searchAllWorkspaceItemsAction = apiAction('search_all_workspace_items', 'Search All Workspace Items', 'Search file manager items across workspaces', 'GET', () => '/api/v4/filemanager/search', queryProps({
  query: Property.ShortText({ displayName: 'Query', required: false }),
}), undefined, (props) => ({ ...objectValue(props.queryParams), query: props.query }))
const moveItemsToTrashAction = apiAction('move_items_to_trash', 'Move Items To Trash', 'Move file manager items to trash', 'PUT', () => '/api/v3/filemanager/trash', {
  body: bodyProp(true),
  bodyFormat: bodyFormatProp('json'),
}, (props) => props.body as RequestBody, undefined, 'json')
const restoreItemsFromTrashAction = apiAction('restore_items_from_trash', 'Restore Items From Trash', 'Restore file manager items from trash', 'DELETE', () => '/api/v3/filemanager/trash', {
  body: bodyProp(true),
  bodyFormat: bodyFormatProp('json'),
}, (props) => props.body as RequestBody, undefined, 'json')
const prepareFileUploadAction = apiAction('prepare_file_upload', 'Prepare File Upload', 'Prepare a protocols.io file upload', 'POST', () => '/api/v3/files', {
  body: bodyProp(true),
  bodyFormat: bodyFormatProp(),
}, (props) => props.body as RequestBody)
const verifyFileUploadAction = apiAction('verify_file_upload', 'Verify File Upload', 'Verify a protocols.io file upload', 'PUT', (props) => `/api/v3/files/${encodeSegment(String(props.fileId))}`, {
  fileId: Property.ShortText({ displayName: 'File ID', required: true }),
  body: bodyProp(false),
  bodyFormat: bodyFormatProp(),
}, (props) => props.body as RequestBody | undefined)

const listNotificationsAction = apiAction('list_notifications', 'List Notifications', 'List researcher notifications', 'GET', () => '/api/v3/researchers/notifications', queryProps())
function organizationExportPath(subdomain: string | undefined, path: string): { path: string; absoluteUrl?: boolean } {
  if (!subdomain) return { path }
  return { path: `https://${subdomain.replace(/[^a-z0-9-]/gi, '')}.protocols.io${path}`, absoluteUrl: true }
}

const initiateContentExportAction = createAction({
  name: 'initiate_content_export',
  displayName: 'Initiate Content Export',
  description: 'Start an organization content export',
  requireAuth: true,
  props: {
    organizationUri: Property.ShortText({ displayName: 'Organization URI', required: true }),
    subdomain: Property.ShortText({ displayName: 'Organization Subdomain', description: 'Organization subdomain for enterprise hosts.', required: false }),
    body: bodyProp(true),
    bodyFormat: bodyFormatProp('json'),
  },
  async run(context) {
    const props = context.propsValue as unknown as { organizationUri: string; subdomain?: string; body: RequestBody; bodyFormat?: BodyFormat }
    const target = organizationExportPath(props.subdomain, `/api/v4/organizations/${encodeSegment(props.organizationUri)}/content/exports`)
    return protocolsRequest(getAuth(context.auth), target.path, 'POST', props.body, undefined, { absoluteUrl: target.absoluteUrl, bodyFormat: props.bodyFormat || 'json' })
  },
})
const getContentExportAction = createAction({
  name: 'get_content_export',
  displayName: 'Get Content Export',
  description: 'Get an organization content export',
  requireAuth: true,
  props: {
    organizationUri: Property.ShortText({ displayName: 'Organization URI', required: true }),
    subdomain: Property.ShortText({ displayName: 'Organization Subdomain', description: 'Organization subdomain for enterprise hosts.', required: false }),
    guid: Property.ShortText({ displayName: 'Export GUID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { organizationUri: string; subdomain?: string; guid: string }
    const target = organizationExportPath(props.subdomain, `/api/v4/organizations/${encodeSegment(props.organizationUri)}/content/exports/${encodeSegment(props.guid)}`)
    return protocolsRequest(getAuth(context.auth), target.path, 'GET', undefined, undefined, { absoluteUrl: target.absoluteUrl })
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Call any protocols.io API endpoint with the connected token',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'GET',
      options: {
        options: [
          { label: 'GET', value: 'GET' },
          { label: 'POST', value: 'POST' },
          { label: 'PUT', value: 'PUT' },
          { label: 'PATCH', value: 'PATCH' },
          { label: 'DELETE', value: 'DELETE' },
        ],
      },
    }),
    path: Property.ShortText({ displayName: 'Path', required: true }),
    queryParams: Property.Json({ displayName: 'Query Parameters', required: false }),
    body: Property.Json({ displayName: 'Body', required: false }),
    bodyFormat: bodyFormatProp('json'),
  },
  async run(context) {
    const props = context.propsValue as unknown as { method: string; path: string; queryParams?: Record<string, unknown>; body?: RequestBody; bodyFormat?: BodyFormat }
    return protocolsRequest(getAuth(context.auth), props.path, props.method || 'GET', props.body, objectValue(props.queryParams), { bodyFormat: props.bodyFormat || 'json' })
  },
})

function recordsFrom(data: unknown): Record<string, unknown>[] {
  if (Array.isArray(data)) return data.filter((item): item is Record<string, unknown> => Boolean(objectValue(item)))
  const object = objectValue(data)
  for (const key of ['items', 'protocols', 'records', 'notifications', 'conversations', 'messages']) {
    const candidate = object?.[key]
    if (Array.isArray(candidate)) return candidate.filter((item): item is Record<string, unknown> => Boolean(objectValue(item)))
  }
  return []
}

function recordId(record: Record<string, unknown>, fallback: string): string {
  return String(record.guid ?? record.id ?? record.uri ?? record.doi ?? record.title ?? fallback)
}

function recordVersion(record: Record<string, unknown>): string {
  const timestamp = record.changed_on ?? record.last_modified ?? record.published_on ?? record.created_on ?? record.updated_at
  const title = record.title ?? record.subject
  return [timestamp, title].filter(hasValue).map(String).join(':') || JSON.stringify(record)
}

async function pollResource(context: ProtocolsContext, storeKey: string, path: string, queryParams?: Record<string, unknown>) {
  if (!context.store) throw new Error('Polling store is unavailable.')
  const data = await protocolsRequest(getAuth(context.auth), path, 'GET', undefined, queryParams)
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
        _dedupe_key: `protocols-io:${storeKey}:${id}:${version || 'unknown'}`,
      })
    }
  }
  await context.store.put(storeKey, nextState)
  if (!Object.keys(previous).length) return []
  return changed
}

const newPublicationTrigger = createTrigger({
  name: 'new_publication',
  displayName: 'New Publication',
  description: 'Poll latest protocols.io publications and emit new or changed publications after the initial baseline',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    queryParams: Property.Json({ displayName: 'Additional Query Parameters', required: false }),
  },
  sampleData: { id: 872, title: 'Lysis Buffer', uri: 'lysis-buffer-20-ml-c4gytv', _change_type: 'created' },
  async onEnable(context) {
    await context.store.put('publicationState', {})
  },
  async onDisable(context) {
    await context.store.delete('publicationState')
  },
  async run(context) {
    const values = (context as unknown as ProtocolsContext).propsValue
    return pollResource(context as unknown as ProtocolsContext, 'publicationState', '/api/v3/publications', { ...objectValue(values.queryParams), latest: 1 })
  },
})

const protocolUpdatedTrigger = createTrigger({
  name: 'protocol_updated',
  displayName: 'Protocol Updated',
  description: 'Poll protocol lists and emit new or changed protocols after the initial baseline',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    workspaceUri: Property.ShortText({ displayName: 'Workspace URI', required: false }),
    researcherUsername: Property.ShortText({ displayName: 'Researcher Username', required: false }),
    page_size: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 50 }),
    page_id: Property.Number({ displayName: 'Page ID', required: false, defaultValue: 1 }),
    queryParams: Property.Json({ displayName: 'Additional Query Parameters', required: false }),
  },
  sampleData: { id: 1, uri: 'sample-protocol', changed_on: 1780920000, _change_type: 'updated' },
  async onEnable(context) {
    await context.store.put('protocolState', {})
  },
  async onDisable(context) {
    await context.store.delete('protocolState')
  },
  async run(context) {
    const values = (context as unknown as ProtocolsContext).propsValue
    const path = values.workspaceUri
      ? `/api/v3/workspaces/${encodeSegment(String(values.workspaceUri))}/protocols`
      : values.researcherUsername
        ? `/api/v3/researchers/${encodeSegment(String(values.researcherUsername))}/protocols`
        : '/api/v3/protocols'
    return pollResource(context as unknown as ProtocolsContext, 'protocolState', path, {
      ...objectValue(values.queryParams),
      page_size: values.page_size,
      page_id: values.page_id,
    })
  },
})

const recordUpdatedTrigger = createTrigger({
  name: 'record_updated',
  displayName: 'Record Updated',
  description: 'Poll experiment records and emit new or changed records after the initial baseline',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    active: Property.Checkbox({ displayName: 'Active Only', required: false, defaultValue: true }),
    page_size: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 50 }),
    page_id: Property.Number({ displayName: 'Page ID', required: false, defaultValue: 1 }),
    queryParams: Property.Json({ displayName: 'Additional Query Parameters', required: false }),
  },
  sampleData: { guid: 'record-guid', title: 'Experiment run', changed_on: 1780920000, _change_type: 'updated' },
  async onEnable(context) {
    await context.store.put('recordState', {})
  },
  async onDisable(context) {
    await context.store.delete('recordState')
  },
  async run(context) {
    const values = (context as unknown as ProtocolsContext).propsValue
    return pollResource(context as unknown as ProtocolsContext, 'recordState', '/api/v3/records', {
      ...objectValue(values.queryParams),
      active: values.active === false ? undefined : 1,
      page_size: values.page_size,
      page_id: values.page_id,
    })
  },
})

const notificationReceivedTrigger = createTrigger({
  name: 'notification_received',
  displayName: 'Notification Received',
  description: 'Poll researcher notifications and emit new notifications after the initial baseline',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    queryParams: Property.Json({ displayName: 'Additional Query Parameters', required: false }),
  },
  sampleData: { id: 1, title: 'Notification', created_on: 1780920000, _change_type: 'created' },
  async onEnable(context) {
    await context.store.put('notificationState', {})
  },
  async onDisable(context) {
    await context.store.delete('notificationState')
  },
  async run(context) {
    const values = (context as unknown as ProtocolsContext).propsValue
    return pollResource(context as unknown as ProtocolsContext, 'notificationState', '/api/v3/researchers/notifications', objectValue(values.queryParams))
  },
})

const newConversationTrigger = createTrigger({
  name: 'new_conversation',
  displayName: 'New Conversation',
  description: 'Poll new conversations and emit new or changed conversations after the initial baseline',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    queryParams: Property.Json({ displayName: 'Additional Query Parameters', required: false }),
  },
  sampleData: { guid: 'conversation-guid', subject: 'Question', last_modified: 1780920000, _change_type: 'created' },
  async onEnable(context) {
    await context.store.put('conversationState', {})
  },
  async onDisable(context) {
    await context.store.delete('conversationState')
  },
  async run(context) {
    const values = (context as unknown as ProtocolsContext).propsValue
    return pollResource(context as unknown as ProtocolsContext, 'conversationState', '/api/v3/conversations', { ...objectValue(values.queryParams), new: 1 })
  },
})

export const protocolsIo = createPiece({
  displayName: 'protocols.io',
  description: 'Search, manage, publish, discuss, and export protocols.io protocols, records, workspaces, files, notifications, and messages',
  logoUrl: 'https://cdn.activepieces.com/pieces/protocols-io.png',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY, PieceCategory.CONTENT_AND_FILES],
  auth: protocolsIoAuth,
  actions: [
    getProfileAction,
    updateProfileAction,
    listProtocolsAction,
    getProtocolAction,
    getProtocolStepsAction,
    getProtocolMaterialsAction,
    getProtocolPdfUrlAction,
    listResearcherProtocolsAction,
    listWorkspaceProtocolsAction,
    createProtocolAction,
    updateProtocolAction,
    publishProtocolAction,
    bookmarkProtocolAction,
    unbookmarkProtocolAction,
    upsertProtocolStepsAction,
    deleteProtocolStepsAction,
    listPublicationsAction,
    listLatestPublicationsAction,
    listProtocolCommentsAction,
    addProtocolCommentAction,
    replyProtocolCommentAction,
    addStepDiscussionAction,
    addStepDiscussionCommentAction,
    replyStepCommentAction,
    editCommentAction,
    editDiscussionAction,
    deleteCommentAction,
    deleteDiscussionAction,
    listRecordsAction,
    getRecordAction,
    createRecordAction,
    updateRecordAction,
    listWorkspacesAction,
    listResearcherWorkspacesAction,
    getWorkspaceAction,
    requestJoinWorkspaceAction,
    confirmWorkspaceInviteAction,
    leaveWorkspaceAction,
    listConversationsAction,
    listConversationMessagesAction,
    listNewConversationsAction,
    markMessageReadAction,
    sendConversationMessageAction,
    deleteConversationAction,
    searchFolderItemsAction,
    searchWorkspaceItemsAction,
    searchAllWorkspaceItemsAction,
    moveItemsToTrashAction,
    restoreItemsFromTrashAction,
    prepareFileUploadAction,
    verifyFileUploadAction,
    listNotificationsAction,
    initiateContentExportAction,
    getContentExportAction,
    customApiCallAction,
  ],
  triggers: [
    newPublicationTrigger,
    protocolUpdatedTrigger,
    recordUpdatedTrigger,
    notificationReceivedTrigger,
    newConversationTrigger,
  ],
})
