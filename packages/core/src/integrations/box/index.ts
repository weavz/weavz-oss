import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type BoxBody = Record<string, unknown> | unknown[]

type BoxAuthShape = {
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
  put(key: string, value: unknown): Promise<void>
  delete(key: string): Promise<void>
}

const BASE_URL = 'https://api.box.com/2.0'
const UPLOAD_URL = 'https://upload.box.com/api/2.0'

const fileWebhookTriggers = [
  'FILE.UPLOADED',
  'FILE.DOWNLOADED',
  'FILE.PREVIEWED',
  'FILE.COPIED',
  'FILE.MOVED',
  'FILE.TRASHED',
  'FILE.RESTORED',
  'FILE.DELETED',
  'FILE.VERSION_UPLOADED',
  'COMMENT.CREATED',
  'COMMENT.UPDATED',
  'COMMENT.DELETED',
]

const folderWebhookTriggers = [
  'FOLDER.CREATED',
  'FOLDER.COPIED',
  'FOLDER.MOVED',
  'FOLDER.TRASHED',
  'FOLDER.RESTORED',
  'FOLDER.DELETED',
  'COLLABORATION.CREATED',
  'COLLABORATION.UPDATED',
  'COLLABORATION.REMOVED',
  'METADATA_INSTANCE.CREATED',
  'METADATA_INSTANCE.UPDATED',
  'METADATA_INSTANCE.DELETED',
]

function boxToken(auth: unknown): string {
  if (typeof auth === 'string') return auth
  const value = auth as BoxAuthShape | undefined
  const token = value?.props?.access_token
    ?? value?.props?.accessToken
    ?? value?.props?.secret_text
    ?? value?.access_token
    ?? value?.accessToken
    ?? value?.secret_text
  if (!token) throw new Error('Box access token is missing.')
  return token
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

async function boxRequest(
  accessToken: string,
  path: string,
  method = 'GET',
  body?: BoxBody,
  queryParams?: Record<string, unknown>,
  options?: { baseUrl?: string; manualRedirect?: boolean },
) {
  if (!path.startsWith('/')) throw new Error('Box API path must start with /')
  const hasBody = body !== undefined && method !== 'GET'
  const init: RequestInit = {
    method,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: 'application/json',
      ...(hasBody ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(hasBody ? { body: JSON.stringify(body) } : {}),
  }
  if (options?.manualRedirect) {
    (init as { redirect?: string }).redirect = 'manual'
  }
  const response = await fetch(`${options?.baseUrl ?? BASE_URL}${appendQuery(path, queryParams)}`, init)
  if (options?.manualRedirect && response.status >= 300 && response.status < 400) {
    return { downloadUrl: response.headers.get('location'), status: response.status }
  }
  const text = await response.text()
  if (!response.ok) throw new Error(`Box API error (${response.status}): ${text}`)
  if (!text) return { success: true }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

function headerValue(headers: Record<string, unknown> | undefined, name: string): string | undefined {
  const lower = name.toLowerCase()
  for (const [key, value] of Object.entries(headers ?? {})) {
    if (key.toLowerCase() === lower && hasValue(value)) return String(value)
  }
  return undefined
}

function webhookBody(context: any): Record<string, unknown> {
  return objectValue(context.payload?.body) ?? objectValue(context.payload) ?? {}
}

function rawWebhookBody(context: any, body: Record<string, unknown>): string {
  const raw = context.payload?.rawBody ?? context.payload?.raw
  if (typeof raw === 'string') return raw
  return JSON.stringify(body)
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

async function hmacSha256Base64(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message))
  return bytesToBase64(new Uint8Array(signature))
}

async function verifyBoxSignature(
  primaryKey: string | undefined,
  secondaryKey: string | undefined,
  headers: Record<string, unknown> | undefined,
  rawBody: string,
): Promise<boolean | undefined> {
  if (!primaryKey && !secondaryKey) return undefined
  const timestamp = headerValue(headers, 'BOX-DELIVERY-TIMESTAMP')
  if (!timestamp) return false
  const primarySignature = headerValue(headers, 'BOX-SIGNATURE-PRIMARY')
  const secondarySignature = headerValue(headers, 'BOX-SIGNATURE-SECONDARY')
  const message = `${rawBody}${timestamp}`
  const primaryValid = primaryKey ? await hmacSha256Base64(primaryKey, message) === primarySignature : false
  const secondaryValid = secondaryKey ? await hmacSha256Base64(secondaryKey, message) === secondarySignature : false
  return primaryValid || secondaryValid
}

function webhookDedupeKey(body: Record<string, unknown>, headers?: Record<string, unknown>): string {
  const source = objectValue(body.source)
  const trigger = String(body.trigger ?? 'box.webhook')
  return String(body.id ?? `${trigger}:${source?.id ?? headerValue(headers, 'BOX-DELIVERY-ID') ?? JSON.stringify(body).slice(0, 120)}`)
}

function matchesWebhookFilters(body: Record<string, unknown>, props: { triggers?: string[]; targetId?: string; sourceType?: string }, defaultTriggers?: string[]) {
  const trigger = String(body.trigger ?? '')
  const allowedTriggers = props.triggers?.length ? props.triggers : defaultTriggers
  if (allowedTriggers?.length && !allowedTriggers.includes(trigger)) return false
  const source = objectValue(body.source)
  if (props.targetId && String(source?.id ?? '') !== props.targetId) return false
  if (props.sourceType && String(source?.type ?? '') !== props.sourceType) return false
  return true
}

async function filteredWebhookEvents(context: any, defaultTriggers?: string[]) {
  const props = context.propsValue as {
    triggers?: string[]
    targetId?: string
    sourceType?: string
    primarySignatureKey?: string
    secondarySignatureKey?: string
    requireValidSignature?: boolean
  }
  const body = webhookBody(context)
  const headers = objectValue(context.payload?.headers)
  const rawBody = rawWebhookBody(context, body)
  const signatureVerified = await verifyBoxSignature(props.primarySignatureKey, props.secondarySignatureKey, headers, rawBody)
  if (props.requireValidSignature && signatureVerified !== true) return []
  if (!matchesWebhookFilters(body, props, defaultTriggers)) return []
  return [{
    ...body,
    _dedupe_key: webhookDedupeKey(body, headers),
    _delivery_id: headerValue(headers, 'BOX-DELIVERY-ID'),
    _signature_header_present: Boolean(headerValue(headers, 'BOX-SIGNATURE-PRIMARY') || headerValue(headers, 'BOX-SIGNATURE-SECONDARY')),
    ...(signatureVerified !== undefined ? { _signature_verified: signatureVerified } : {}),
  }]
}

function folderEntries(data: unknown): Record<string, unknown>[] {
  const entries = objectValue(data)?.entries
  return Array.isArray(entries) ? entries.filter((item): item is Record<string, unknown> => Boolean(objectValue(item))) : []
}

function recordVersion(record: Record<string, unknown>): string {
  const value = record.modified_at ?? record.created_at ?? record.sequence_id ?? record.etag ?? record.name ?? record.size
  return String(value ?? JSON.stringify(record))
}

async function pollingChanges(store: PollingStore, storeKey: string, records: Record<string, unknown>[], typeFilter?: string) {
  const previous = objectValue(await store.get(storeKey)) ?? {}
  const nextState: Record<string, string> = { ...(previous as Record<string, string>) }
  const changed: Record<string, unknown>[] = []
  const filtered = typeFilter ? records.filter(record => record.type === typeFilter) : records
  filtered.forEach((record, index) => {
    const id = String(record.id ?? index)
    const version = recordVersion(record)
    const prior = previous[id]
    nextState[id] = version
    if (!hasValue(prior) || prior !== version) {
      changed.push({
        ...record,
        _change_type: hasValue(prior) ? 'updated' : 'created',
        _dedupe_key: `box:item:${id}:${version}`,
      })
    }
  })
  await store.put(storeKey, nextState)
  if (!Object.keys(previous).length) return []
  return changed
}

const listFolderItemsAction = createAction({
  name: 'list_folder_items',
  displayName: 'List Folder Items',
  description: 'List files and folders inside a Box folder',
  requireAuth: true,
  props: {
    folderId: Property.ShortText({ displayName: 'Folder ID', description: 'Use 0 for the root folder.', required: false, defaultValue: '0' }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
    fields: Property.ShortText({ displayName: 'Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { folderId?: string; limit?: number; offset?: number; fields?: string }
    return boxRequest(boxToken(context.auth), `/folders/${encodeSegment(props.folderId || '0')}/items`, 'GET', undefined, {
      limit: props.limit ?? 100,
      offset: props.offset ?? 0,
      fields: props.fields,
    })
  },
})

const getFolderInfoAction = createAction({
  name: 'get_folder_info',
  displayName: 'Get Folder Info',
  description: 'Get information about a Box folder',
  requireAuth: true,
  props: {
    folderId: Property.ShortText({ displayName: 'Folder ID', required: true }),
    fields: Property.ShortText({ displayName: 'Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { folderId: string; fields?: string }
    return boxRequest(boxToken(context.auth), `/folders/${encodeSegment(props.folderId)}`, 'GET', undefined, { fields: props.fields })
  },
})

const getFileInfoAction = createAction({
  name: 'get_file_info',
  displayName: 'Get File Info',
  description: 'Get information about a specific Box file',
  requireAuth: true,
  props: {
    fileId: Property.ShortText({ displayName: 'File ID', required: true }),
    fields: Property.ShortText({ displayName: 'Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { fileId: string; fields?: string }
    return boxRequest(boxToken(context.auth), `/files/${encodeSegment(props.fileId)}`, 'GET', undefined, { fields: props.fields })
  },
})

const createFolderAction = createAction({
  name: 'create_folder',
  displayName: 'Create Folder',
  description: 'Create a new Box folder inside a parent folder',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Folder Name', required: true }),
    parentId: Property.ShortText({ displayName: 'Parent Folder ID', required: false, defaultValue: '0' }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { name: string; parentId?: string }
    return boxRequest(boxToken(context.auth), '/folders', 'POST', {
      name: props.name,
      parent: { id: props.parentId || '0' },
    })
  },
})

function fileOrFolderAction(name: string, displayName: string, description: string, method: string, pathPrefix: 'files' | 'folders') {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      itemId: Property.ShortText({ displayName: pathPrefix === 'files' ? 'File ID' : 'Folder ID', required: true }),
      payload: Property.Json({ displayName: 'Payload', required: method !== 'DELETE' }),
    },
    async run(context) {
      const props = context.propsValue as unknown as { itemId: string; payload?: Record<string, unknown> }
      return boxRequest(boxToken(context.auth), `/${pathPrefix}/${encodeSegment(props.itemId)}`, method, method === 'DELETE' ? undefined : objectValue(props.payload) ?? {})
    },
  })
}

const updateFileInfoAction = fileOrFolderAction('update_file_info', 'Update File Info', 'Update file metadata such as name, parent, shared link, or tags', 'PUT', 'files')
const updateFolderInfoAction = fileOrFolderAction('update_folder_info', 'Update Folder Info', 'Update folder metadata such as name, parent, shared link, or sync state', 'PUT', 'folders')
const deleteFileAction = fileOrFolderAction('delete_file', 'Delete File', 'Delete a file from Box', 'DELETE', 'files')
const deleteFolderAction = fileOrFolderAction('delete_folder', 'Delete Folder', 'Delete a Box folder', 'DELETE', 'folders')

const uploadTextFileAction = createAction({
  name: 'upload_text_file',
  displayName: 'Upload Text File',
  description: 'Upload text or JSON content as a file using Box multipart upload',
  requireAuth: true,
  props: {
    fileName: Property.ShortText({ displayName: 'File Name', required: true }),
    parentFolderId: Property.ShortText({ displayName: 'Parent Folder ID', required: false, defaultValue: '0' }),
    content: Property.LongText({ displayName: 'Content', required: true }),
    contentType: Property.ShortText({ displayName: 'Content Type', required: false, defaultValue: 'text/plain' }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { fileName: string; parentFolderId?: string; content: string; contentType?: string }
    const form = new FormData()
    form.append('attributes', JSON.stringify({ name: props.fileName, parent: { id: props.parentFolderId || '0' } }))
    form.append('file', new Blob([props.content], { type: props.contentType || 'text/plain' }), props.fileName)
    const response = await fetch(`${UPLOAD_URL}/files/content`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${boxToken(context.auth)}` },
      body: form,
    })
    const text = await response.text()
    if (!response.ok) throw new Error(`Box upload error (${response.status}): ${text}`)
    return text ? JSON.parse(text) : { success: true }
  },
})

const getFileDownloadUrlAction = createAction({
  name: 'get_file_download_url',
  displayName: 'Get File Download URL',
  description: 'Get the redirect URL for downloading a Box file without downloading it in the connector',
  requireAuth: true,
  props: {
    fileId: Property.ShortText({ displayName: 'File ID', required: true }),
  },
  async run(context) {
    const { fileId } = context.propsValue as unknown as { fileId: string }
    return boxRequest(boxToken(context.auth), `/files/${encodeSegment(fileId)}/content`, 'GET', undefined, undefined, { manualRedirect: true })
  },
})

const copyFileAction = createAction({
  name: 'copy_file',
  displayName: 'Copy File',
  description: 'Copy a Box file into another folder',
  requireAuth: true,
  props: {
    fileId: Property.ShortText({ displayName: 'File ID', required: true }),
    parentFolderId: Property.ShortText({ displayName: 'Destination Folder ID', required: true }),
    name: Property.ShortText({ displayName: 'New Name', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { fileId: string; parentFolderId: string; name?: string }
    return boxRequest(boxToken(context.auth), `/files/${encodeSegment(props.fileId)}/copy`, 'POST', cleanBody({
      parent: { id: props.parentFolderId },
      name: props.name,
    }))
  },
})

const copyFolderAction = createAction({
  name: 'copy_folder',
  displayName: 'Copy Folder',
  description: 'Copy a Box folder into another folder',
  requireAuth: true,
  props: {
    folderId: Property.ShortText({ displayName: 'Folder ID', required: true }),
    parentFolderId: Property.ShortText({ displayName: 'Destination Folder ID', required: true }),
    name: Property.ShortText({ displayName: 'New Name', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { folderId: string; parentFolderId: string; name?: string }
    return boxRequest(boxToken(context.auth), `/folders/${encodeSegment(props.folderId)}/copy`, 'POST', cleanBody({
      parent: { id: props.parentFolderId },
      name: props.name,
    }))
  },
})

const searchAction = createAction({
  name: 'search',
  displayName: 'Search',
  description: 'Search for files, folders, web links, comments, or tasks in Box',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Search Query', required: true }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 30 }),
    offset: Property.Number({ displayName: 'Offset', required: false }),
    type: Property.ShortText({ displayName: 'Type', description: 'Example: file, folder, web_link, comment, task.', required: false }),
    fields: Property.ShortText({ displayName: 'Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { query: string; limit?: number; offset?: number; type?: string; fields?: string }
    return boxRequest(boxToken(context.auth), '/search', 'GET', undefined, {
      query: props.query,
      limit: props.limit ?? 30,
      offset: props.offset,
      type: props.type,
      fields: props.fields,
    })
  },
})

const createCollaborationAction = createAction({
  name: 'create_collaboration',
  displayName: 'Create Collaboration',
  description: 'Create a file or folder collaboration',
  requireAuth: true,
  props: {
    itemId: Property.ShortText({ displayName: 'Item ID', required: true }),
    itemType: Property.StaticDropdown({ displayName: 'Item Type', required: true, options: { options: [{ label: 'File', value: 'file' }, { label: 'Folder', value: 'folder' }] } }),
    accessibleBy: Property.Json({ displayName: 'Accessible By', description: 'User, group, or login object accepted by Box.', required: true }),
    role: Property.ShortText({ displayName: 'Role', description: 'Example: viewer, editor, co-owner, previewer.', required: true }),
    notify: Property.Checkbox({ displayName: 'Notify User', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { itemId: string; itemType: string; accessibleBy: Record<string, unknown>; role: string; notify?: boolean }
    return boxRequest(boxToken(context.auth), '/collaborations', 'POST', cleanBody({
      item: { id: props.itemId, type: props.itemType },
      accessible_by: objectValue(props.accessibleBy),
      role: props.role,
      notify: props.notify,
    }))
  },
})

const listCollaborationsAction = createAction({
  name: 'list_collaborations',
  displayName: 'List Collaborations',
  description: 'List collaborations on a Box file or folder',
  requireAuth: true,
  props: {
    itemId: Property.ShortText({ displayName: 'Item ID', required: true }),
    itemType: Property.StaticDropdown({ displayName: 'Item Type', required: true, options: { options: [{ label: 'File', value: 'file' }, { label: 'Folder', value: 'folder' }] } }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
    marker: Property.ShortText({ displayName: 'Marker', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { itemId: string; itemType: string; limit?: number; marker?: string }
    const prefix = props.itemType === 'file' ? 'files' : 'folders'
    return boxRequest(boxToken(context.auth), `/${prefix}/${encodeSegment(props.itemId)}/collaborations`, 'GET', undefined, {
      limit: props.limit ?? 100,
      marker: props.marker,
    })
  },
})

const createCommentAction = createAction({
  name: 'create_comment',
  displayName: 'Create Comment',
  description: 'Create a comment on a Box file',
  requireAuth: true,
  props: {
    fileId: Property.ShortText({ displayName: 'File ID', required: true }),
    message: Property.LongText({ displayName: 'Message', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { fileId: string; message: string }
    return boxRequest(boxToken(context.auth), '/comments', 'POST', {
      item: { type: 'file', id: props.fileId },
      message: props.message,
    })
  },
})

const listFileCommentsAction = createAction({
  name: 'list_file_comments',
  displayName: 'List File Comments',
  description: 'List comments on a Box file',
  requireAuth: true,
  props: {
    fileId: Property.ShortText({ displayName: 'File ID', required: true }),
  },
  async run(context) {
    const { fileId } = context.propsValue as unknown as { fileId: string }
    return boxRequest(boxToken(context.auth), `/files/${encodeSegment(fileId)}/comments`)
  },
})

const createWebhookAction = createAction({
  name: 'create_webhook',
  displayName: 'Create Webhook',
  description: 'Create a Box V2 webhook for a file or folder target',
  requireAuth: true,
  props: {
    targetId: Property.ShortText({ displayName: 'Target ID', required: true }),
    targetType: Property.StaticDropdown({ displayName: 'Target Type', required: true, options: { options: [{ label: 'File', value: 'file' }, { label: 'Folder', value: 'folder' }] } }),
    address: Property.ShortText({ displayName: 'Webhook URL', required: true }),
    triggers: Property.Array({ displayName: 'Triggers', description: 'Box V2 trigger names such as FILE.UPLOADED.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { targetId: string; targetType: string; address: string; triggers: string[] }
    return boxRequest(boxToken(context.auth), '/webhooks', 'POST', {
      target: { id: props.targetId, type: props.targetType },
      address: props.address,
      triggers: props.triggers,
    })
  },
})

const listWebhooksAction = createAction({
  name: 'list_webhooks',
  displayName: 'List Webhooks',
  description: 'List Box V2 webhooks for the authenticated user',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
    marker: Property.ShortText({ displayName: 'Marker', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { limit?: number; marker?: string }
    return boxRequest(boxToken(context.auth), '/webhooks', 'GET', undefined, {
      limit: props.limit ?? 100,
      marker: props.marker,
    })
  },
})

const deleteWebhookAction = createAction({
  name: 'delete_webhook',
  displayName: 'Delete Webhook',
  description: 'Delete a Box V2 webhook',
  requireAuth: true,
  props: {
    webhookId: Property.ShortText({ displayName: 'Webhook ID', required: true }),
  },
  async run(context) {
    const { webhookId } = context.propsValue as unknown as { webhookId: string }
    return boxRequest(boxToken(context.auth), `/webhooks/${encodeSegment(webhookId)}`, 'DELETE')
  },
})

const createTaskAction = createAction({
  name: 'create_task',
  displayName: 'Create Task',
  description: 'Create a Box task on a file',
  requireAuth: true,
  props: {
    fileId: Property.ShortText({ displayName: 'File ID', required: true }),
    action: Property.ShortText({ displayName: 'Action', description: 'Example: review.', required: false, defaultValue: 'review' }),
    message: Property.LongText({ displayName: 'Message', required: false }),
    dueAt: Property.ShortText({ displayName: 'Due At', description: 'RFC3339 timestamp.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { fileId: string; action?: string; message?: string; dueAt?: string }
    return boxRequest(boxToken(context.auth), '/tasks', 'POST', cleanBody({
      item: { type: 'file', id: props.fileId },
      action: props.action || 'review',
      message: props.message,
      due_at: props.dueAt,
    }))
  },
})

const getMetadataInstancesAction = createAction({
  name: 'get_metadata_instances',
  displayName: 'Get Metadata Instances',
  description: 'List metadata instances on a Box file',
  requireAuth: true,
  props: {
    fileId: Property.ShortText({ displayName: 'File ID', required: true }),
  },
  async run(context) {
    const { fileId } = context.propsValue as unknown as { fileId: string }
    return boxRequest(boxToken(context.auth), `/files/${encodeSegment(fileId)}/metadata`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Box API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'GET',
      options: { options: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map(value => ({ label: value, value })) },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'API path such as /files/123. Must start with /.', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
    queryParams: Property.Json({ displayName: 'Query Parameters', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { method: string; path: string; body?: BoxBody; queryParams?: Record<string, unknown> }
    return boxRequest(boxToken(context.auth), props.path, props.method, props.body, objectValue(props.queryParams))
  },
})

const folderItemChangedTrigger = createTrigger({
  name: 'folder_item_changed',
  displayName: 'Folder Item Changed',
  description: 'Poll a Box folder and emit created or changed files/folders after the initial baseline',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    folderId: Property.ShortText({ displayName: 'Folder ID', required: false, defaultValue: '0' }),
    itemType: Property.StaticDropdown({ displayName: 'Item Type', required: false, options: { options: [{ label: 'Any', value: '' }, { label: 'File', value: 'file' }, { label: 'Folder', value: 'folder' }] } }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
  },
  sampleData: { id: 'file-1', type: 'file', name: 'example.pdf', modified_at: '2026-06-08T10:00:00Z' },
  async onEnable(context) {
    await context.store.put('folderItemState', {})
  },
  async onDisable(context) {
    await context.store.delete('folderItemState')
  },
  async run(context) {
    const ctx = context as unknown as { auth: unknown; propsValue: { folderId?: string; itemType?: string; limit?: number }; store: PollingStore }
    const folderId = ctx.propsValue.folderId || '0'
    const data = await boxRequest(boxToken(ctx.auth), `/folders/${encodeSegment(folderId)}/items`, 'GET', undefined, {
      limit: ctx.propsValue.limit ?? 100,
      fields: 'id,type,name,created_at,modified_at,size,parent,etag,sequence_id',
      sort: 'date',
      direction: 'DESC',
    })
    return pollingChanges(ctx.store, `folderItemState:${folderId}:${ctx.propsValue.itemType || 'all'}`, folderEntries(data), ctx.propsValue.itemType || undefined)
  },
})

function webhookTrigger(name: string, displayName: string, description: string, defaultTriggers: string[]) {
  return createTrigger({
    name,
    displayName,
    description,
    type: TriggerStrategy.WEBHOOK,
    requireAuth: false,
    props: {
      triggers: Property.Array({ displayName: 'Triggers', required: false }),
      targetId: Property.ShortText({ displayName: 'Target ID', required: false }),
      sourceType: Property.StaticDropdown({ displayName: 'Source Type', required: false, options: { options: [{ label: 'File', value: 'file' }, { label: 'Folder', value: 'folder' }] } }),
      primarySignatureKey: Property.ShortText({ displayName: 'Primary Signature Key', required: false }),
      secondarySignatureKey: Property.ShortText({ displayName: 'Secondary Signature Key', required: false }),
      requireValidSignature: Property.Checkbox({ displayName: 'Require Valid Signature', required: false }),
    },
    sampleData: { type: 'webhook_event', trigger: defaultTriggers[0], source: { type: 'file', id: 'file-1' } },
    async onEnable(context) {
      await context.store.put('webhookUrl', context.webhookUrl)
    },
    async onDisable(context) {
      await context.store.delete('webhookUrl')
    },
    async run(context) {
      return filteredWebhookEvents(context, defaultTriggers)
    },
  })
}

export const box = createPiece({
  displayName: 'Box',
  description: 'Cloud content management, file sharing, comments, tasks, metadata, and Webhooks V2',
  logoUrl: 'https://weavz.io/integrations/box.svg',
  authors: [],
  categories: [PieceCategory.CONTENT_AND_FILES],
  auth: PieceAuth.OAuth2({
    displayName: 'Authentication',
    description: 'Connect your Box account',
    required: true,
    authUrl: 'https://account.box.com/api/oauth2/authorize',
    tokenUrl: 'https://api.box.com/oauth2/token',
    scope: ['root_readonly', 'root_readwrite', 'manage_webhook'],
  }),
  actions: [
    listFolderItemsAction,
    getFolderInfoAction,
    getFileInfoAction,
    createFolderAction,
    updateFileInfoAction,
    updateFolderInfoAction,
    uploadTextFileAction,
    getFileDownloadUrlAction,
    copyFileAction,
    copyFolderAction,
    searchAction,
    createCollaborationAction,
    listCollaborationsAction,
    createCommentAction,
    listFileCommentsAction,
    createTaskAction,
    getMetadataInstancesAction,
    createWebhookAction,
    listWebhooksAction,
    deleteWebhookAction,
    deleteFileAction,
    deleteFolderAction,
    customApiCallAction,
  ],
  triggers: [
    folderItemChangedTrigger,
    webhookTrigger('webhook_event_received', 'Webhook Event Received', 'Receive any Box V2 webhook event', [...fileWebhookTriggers, ...folderWebhookTriggers]),
    webhookTrigger('file_webhook_event_received', 'File Webhook Event Received', 'Receive Box V2 file webhook events', fileWebhookTriggers),
    webhookTrigger('folder_webhook_event_received', 'Folder Webhook Event Received', 'Receive Box V2 folder webhook events', folderWebhookTriggers),
  ],
})
