import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://www.googleapis.com/drive/v3'

function getToken(context: { auth: unknown }): string {
  return (context.auth as { access_token: string }).access_token
}

async function driveRequest(token: string, path: string, method = 'GET', body?: unknown, extraHeaders?: Record<string, string>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...extraHeaders,
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  if (response.status === 204) return { success: true }
  const data = await response.json()
  if (!response.ok) throw new Error(`Google Drive API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

const listFilesAction = createAction({
  name: 'list_files',
  displayName: 'List Files',
  description: 'List files and folders in Google Drive',
  requireAuth: true,
  props: {
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 20 }),
    pageToken: Property.ShortText({ displayName: 'Page Token', required: false }),
    folderId: Property.ShortText({ displayName: 'Folder ID', description: 'List files in a specific folder', required: false }),
    orderBy: Property.ShortText({ displayName: 'Order By', description: 'e.g., modifiedTime desc, name', required: false, defaultValue: 'modifiedTime desc' }),
    fields: Property.ShortText({ displayName: 'Fields', required: false, defaultValue: 'nextPageToken,files(id,name,mimeType,createdTime,modifiedTime,size,webViewLink,parents)' }),
  },
  async run(context) {
    const token = getToken(context)
    const { pageSize, pageToken, folderId, orderBy, fields } = context.propsValue as unknown as {
      pageSize?: number; pageToken?: string; folderId?: string; orderBy?: string; fields?: string
    }
    const params = new URLSearchParams({ pageSize: String(pageSize ?? 20) })
    if (pageToken) params.set('pageToken', pageToken)
    if (folderId) params.set('q', `'${folderId}' in parents and trashed=false`)
    else params.set('q', 'trashed=false')
    if (orderBy) params.set('orderBy', orderBy)
    if (fields) params.set('fields', fields)
    return driveRequest(token, `/files?${params}`)
  },
})

const getFileAction = createAction({
  name: 'get_file',
  displayName: 'Get File',
  description: 'Get metadata for a specific file',
  requireAuth: true,
  props: {
    fileId: Property.ShortText({ displayName: 'File ID', required: true }),
    fields: Property.ShortText({ displayName: 'Fields', required: false, defaultValue: 'id,name,mimeType,createdTime,modifiedTime,size,webViewLink,parents,description' }),
  },
  async run(context) {
    const token = getToken(context)
    const { fileId, fields } = context.propsValue as unknown as { fileId: string; fields?: string }
    const params = new URLSearchParams()
    if (fields) params.set('fields', fields)
    return driveRequest(token, `/files/${fileId}?${params}`)
  },
})

const uploadFileAction = createAction({
  name: 'upload_file',
  displayName: 'Upload File',
  description: 'Upload a text or JSON file to Google Drive (simple upload)',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'File Name', required: true }),
    content: Property.LongText({ displayName: 'Content', description: 'Text content to upload', required: true }),
    mimeType: Property.ShortText({ displayName: 'MIME Type', required: false, defaultValue: 'text/plain' }),
    folderId: Property.ShortText({ displayName: 'Parent Folder ID', required: false }),
  },
  async run(context) {
    const token = getToken(context)
    const { name, content, mimeType, folderId } = context.propsValue as unknown as {
      name: string; content: string; mimeType?: string; folderId?: string
    }
    // Use multipart upload
    const metadata: Record<string, unknown> = { name, mimeType: mimeType || 'text/plain' }
    if (folderId) metadata.parents = [folderId]
    const boundary = '-----weavz_boundary'
    const body = [
      `--${boundary}`,
      'Content-Type: application/json; charset=UTF-8',
      '',
      JSON.stringify(metadata),
      `--${boundary}`,
      `Content-Type: ${mimeType || 'text/plain'}`,
      '',
      content,
      `--${boundary}--`,
    ].join('\r\n')

    const response = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,mimeType,webViewLink', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${token}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body,
    })
    const data = await response.json()
    if (!response.ok) throw new Error(`Google Drive upload error (${response.status}): ${JSON.stringify(data)}`)
    return data
  },
})

const createFolderAction = createAction({
  name: 'create_folder',
  displayName: 'Create Folder',
  description: 'Create a new folder in Google Drive',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Folder Name', required: true }),
    parentFolderId: Property.ShortText({ displayName: 'Parent Folder ID', required: false }),
  },
  async run(context) {
    const token = getToken(context)
    const { name, parentFolderId } = context.propsValue as unknown as { name: string; parentFolderId?: string }
    const body: Record<string, unknown> = {
      name,
      mimeType: 'application/vnd.google-apps.folder',
    }
    if (parentFolderId) body.parents = [parentFolderId]
    return driveRequest(token, '/files?fields=id,name,mimeType,webViewLink', 'POST', body)
  },
})

const searchFilesAction = createAction({
  name: 'search_files',
  displayName: 'Search Files',
  description: 'Search for files in Google Drive using a query',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Search Query', description: 'Drive search query (e.g., name contains \'report\')', required: true }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 20 }),
    pageToken: Property.ShortText({ displayName: 'Page Token', required: false }),
  },
  async run(context) {
    const token = getToken(context)
    const { query, pageSize, pageToken } = context.propsValue as unknown as { query: string; pageSize?: number; pageToken?: string }
    const params = new URLSearchParams({
      q: `${query} and trashed=false`,
      pageSize: String(pageSize ?? 20),
      fields: 'nextPageToken,files(id,name,mimeType,createdTime,modifiedTime,size,webViewLink)',
    })
    if (pageToken) params.set('pageToken', pageToken)
    return driveRequest(token, `/files?${params}`)
  },
})

const shareFileAction = createAction({
  name: 'share_file',
  displayName: 'Share File',
  description: 'Share a file or folder with a specific user',
  requireAuth: true,
  props: {
    fileId: Property.ShortText({ displayName: 'File ID', required: true }),
    email: Property.ShortText({ displayName: 'Email Address', required: true }),
    role: Property.StaticDropdown({
      displayName: 'Role',
      required: true,
      defaultValue: 'reader',
      options: { options: [
        { label: 'Viewer', value: 'reader' },
        { label: 'Commenter', value: 'commenter' },
        { label: 'Editor', value: 'writer' },
      ] },
    }),
    sendNotification: Property.Checkbox({ displayName: 'Send Notification Email', required: false, defaultValue: true }),
  },
  async run(context) {
    const token = getToken(context)
    const { fileId, email, role, sendNotification } = context.propsValue as unknown as {
      fileId: string; email: string; role: string; sendNotification?: boolean
    }
    const params = new URLSearchParams()
    if (sendNotification === false) params.set('sendNotificationEmail', 'false')
    return driveRequest(token, `/files/${fileId}/permissions?${params}`, 'POST', {
      type: 'user',
      role,
      emailAddress: email,
    })
  },
})

const deleteFileAction = createAction({
  name: 'delete_file',
  displayName: 'Delete File',
  description: 'Permanently delete a file from Google Drive',
  requireAuth: true,
  props: {
    fileId: Property.ShortText({ displayName: 'File ID', required: true }),
  },
  async run(context) {
    const token = getToken(context)
    const { fileId } = context.propsValue as unknown as { fileId: string }
    const response = await fetch(`${BASE_URL}/files/${fileId}`, {
      method: 'DELETE',
      headers: { 'Authorization': `Bearer ${token}` },
    })
    if (!response.ok) {
      const error = await response.text()
      throw new Error(`Google Drive API error (${response.status}): ${error}`)
    }
    return { success: true, deletedFileId: fileId }
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Google Drive API',
  requireAuth: true,
  props: {
    url: Property.ShortText({ displayName: 'URL', required: true }),
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'GET',
      options: { options: [
        { label: 'GET', value: 'GET' },
        { label: 'POST', value: 'POST' },
        { label: 'PUT', value: 'PUT' },
        { label: 'PATCH', value: 'PATCH' },
        { label: 'DELETE', value: 'DELETE' },
      ] },
    }),
    headers: Property.Object({ displayName: 'Headers', required: false }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { url, method, headers, body } = context.propsValue as any
    const token = getToken(context)
    const response = await fetch(url, {
      method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...headers },
      ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
    })
    const data = await response.json()
    if (!response.ok) throw new Error(`API error (${response.status}): ${JSON.stringify(data)}`)
    return data
  },
})

const newFileTrigger = createTrigger({
  name: 'new_file',
  displayName: 'New File',
  description: 'Triggers when a new file is added to Google Drive',
  props: {
    folderId: Property.ShortText({ displayName: 'Folder ID', description: 'Monitor a specific folder (optional)', required: false }),
  },
  type: TriggerStrategy.POLLING,
  sampleData: { id: 'abc123', name: 'document.pdf', mimeType: 'application/pdf', createdTime: '2024-01-01T00:00:00Z' },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable(_context) {},
  async run(context) {
    const token = getToken(context)
    const { folderId } = context.propsValue as unknown as { folderId?: string }
    const lastPoll = (await context.store.get('lastPoll') as string) || new Date().toISOString()
    let q = `trashed=false and createdTime > '${lastPoll}'`
    if (folderId) q += ` and '${folderId}' in parents`
    const params = new URLSearchParams({
      q,
      orderBy: 'createdTime desc',
      pageSize: '100',
      fields: 'files(id,name,mimeType,createdTime,modifiedTime,size,webViewLink)',
    })
    const result = await driveRequest(token, `/files?${params}`) as { files?: any[] }
    await context.store.put('lastPoll', new Date().toISOString())
    return result.files ?? []
  },
})

const fileUpdatedTrigger = createTrigger({
  name: 'file_updated',
  displayName: 'File Updated',
  description: 'Triggers when a file is modified in Google Drive',
  props: {
    folderId: Property.ShortText({ displayName: 'Folder ID', description: 'Monitor a specific folder (optional)', required: false }),
  },
  type: TriggerStrategy.POLLING,
  sampleData: { id: 'abc123', name: 'document.pdf', modifiedTime: '2024-01-01T00:00:00Z' },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable(_context) {},
  async run(context) {
    const token = getToken(context)
    const { folderId } = context.propsValue as unknown as { folderId?: string }
    const lastPoll = (await context.store.get('lastPoll') as string) || new Date().toISOString()
    let q = `trashed=false and modifiedTime > '${lastPoll}'`
    if (folderId) q += ` and '${folderId}' in parents`
    const params = new URLSearchParams({
      q,
      orderBy: 'modifiedTime desc',
      pageSize: '100',
      fields: 'files(id,name,mimeType,createdTime,modifiedTime,size,webViewLink)',
    })
    const result = await driveRequest(token, `/files?${params}`) as { files?: any[] }
    await context.store.put('lastPoll', new Date().toISOString())
    return result.files ?? []
  },
})

export const googleDrive = createPiece({
  displayName: 'Google Drive',
  description: 'Store, share, and collaborate on files with Google Drive',
  logoUrl: 'https://weavz.io/integrations/google-drive.svg',
  authors: [],
  categories: [PieceCategory.CONTENT_AND_FILES],
  auth: PieceAuth.OAuth2({
    displayName: 'Google Account',
    required: true,
    authUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: 'https://oauth2.googleapis.com/token',
    scope: ['https://www.googleapis.com/auth/drive'],
    prompt: 'consent',
    extra: { access_type: 'offline' },
  }),
  actions: [
    listFilesAction,
    getFileAction,
    uploadFileAction,
    createFolderAction,
    searchFilesAction,
    shareFileAction,
    deleteFileAction,
    customApiCallAction,
  ],
  triggers: [newFileTrigger, fileUpdatedTrigger],
})
