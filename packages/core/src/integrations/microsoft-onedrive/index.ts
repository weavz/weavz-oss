import { createPiece, PieceAuth, createAction, createTrigger, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const BASE_URL = 'https://graph.microsoft.com/v1.0'

async function graphRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>): Promise<any> {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  if (method === 'DELETE' && response.status === 204) return { success: true }
  const data = await response.json()
  if (!response.ok) throw new Error(`Microsoft Graph API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

// --- Actions ---

const listFilesAction = createAction({
  name: 'list_files',
  displayName: 'List Files',
  description: 'List files and folders in a OneDrive directory',
  requireAuth: true,
  props: {
    path: Property.ShortText({ displayName: 'Folder Path', description: 'Path from root, e.g. /Documents. Leave empty for root', required: false }),
    top: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
  },
  async run(context) {
    const { path, top } = context.propsValue as any
    const basePath = path ? `/me/drive/root:${path}:/children` : '/me/drive/root/children'
    const params = new URLSearchParams()
    if (top) params.set('$top', String(top))
    return graphRequest((context.auth as any).access_token, `${basePath}?${params}`)
  },
})

const getFileAction = createAction({
  name: 'get_file',
  displayName: 'Get File',
  description: 'Get metadata for a file or folder by ID',
  requireAuth: true,
  props: {
    itemId: Property.ShortText({ displayName: 'Item ID', required: true }),
  },
  async run(context) {
    const { itemId } = context.propsValue as any
    return graphRequest((context.auth as any).access_token, `/me/drive/items/${itemId}`)
  },
})

const uploadFileAction = createAction({
  name: 'upload_file',
  displayName: 'Upload File',
  description: 'Upload a small file (up to 4 MB) to OneDrive',
  requireAuth: true,
  props: {
    fileName: Property.ShortText({ displayName: 'File Name', required: true }),
    parentPath: Property.ShortText({ displayName: 'Parent Path', description: 'e.g. /Documents. Leave empty for root', required: false }),
    content: Property.LongText({ displayName: 'File Content', description: 'Text content for the file', required: true }),
    contentType: Property.ShortText({ displayName: 'Content Type', required: false, defaultValue: 'text/plain' }),
  },
  async run(context) {
    const { fileName, parentPath, content, contentType } = context.propsValue as any
    const token = (context.auth as any).access_token
    const path = parentPath
      ? `/me/drive/root:${parentPath}/${fileName}:/content`
      : `/me/drive/root:/${fileName}:/content`
    const response = await fetch(`${BASE_URL}${path}`, {
      method: 'PUT',
      headers: {
        'Authorization': `Bearer ${token}`,
        'Content-Type': contentType || 'text/plain',
      },
      body: content,
    })
    const data = await response.json()
    if (!response.ok) throw new Error(`Microsoft Graph API error (${response.status}): ${JSON.stringify(data)}`)
    return data
  },
})

const createFolderAction = createAction({
  name: 'create_folder',
  displayName: 'Create Folder',
  description: 'Create a new folder in OneDrive',
  requireAuth: true,
  props: {
    folderName: Property.ShortText({ displayName: 'Folder Name', required: true }),
    parentPath: Property.ShortText({ displayName: 'Parent Path', description: 'e.g. /Documents. Leave empty for root', required: false }),
  },
  async run(context) {
    const { folderName, parentPath } = context.propsValue as any
    const basePath = parentPath ? `/me/drive/root:${parentPath}:/children` : '/me/drive/root/children'
    return graphRequest((context.auth as any).access_token, basePath, 'POST', {
      name: folderName,
      folder: {},
      '@microsoft.graph.conflictBehavior': 'rename',
    })
  },
})

const searchFilesAction = createAction({
  name: 'search_files',
  displayName: 'Search Files',
  description: 'Search for files in OneDrive',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Search Query', required: true }),
    top: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
  },
  async run(context) {
    const { query, top } = context.propsValue as any
    const params = new URLSearchParams()
    if (top) params.set('$top', String(top))
    return graphRequest((context.auth as any).access_token, `/me/drive/root/search(q='${encodeURIComponent(query)}')?${params}`)
  },
})

const shareFileAction = createAction({
  name: 'share_file',
  displayName: 'Share File',
  description: 'Create a sharing link for a file',
  requireAuth: true,
  props: {
    itemId: Property.ShortText({ displayName: 'Item ID', required: true }),
    type: Property.StaticDropdown({
      displayName: 'Link Type', required: false, defaultValue: 'view',
      options: { options: [
        { label: 'View', value: 'view' },
        { label: 'Edit', value: 'edit' },
      ]},
    }),
    scope: Property.StaticDropdown({
      displayName: 'Scope', required: false, defaultValue: 'anonymous',
      options: { options: [
        { label: 'Anyone', value: 'anonymous' },
        { label: 'Organization', value: 'organization' },
      ]},
    }),
  },
  async run(context) {
    const { itemId, type, scope } = context.propsValue as any
    return graphRequest((context.auth as any).access_token, `/me/drive/items/${itemId}/createLink`, 'POST', {
      type: type || 'view',
      scope: scope || 'anonymous',
    })
  },
})

const deleteFileAction = createAction({
  name: 'delete_file',
  displayName: 'Delete File',
  description: 'Delete a file or folder from OneDrive',
  requireAuth: true,
  props: {
    itemId: Property.ShortText({ displayName: 'Item ID', required: true }),
  },
  async run(context) {
    const { itemId } = context.propsValue as any
    return graphRequest((context.auth as any).access_token, `/me/drive/items/${itemId}`, 'DELETE')
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Microsoft Graph API',
  requireAuth: true,
  props: {
    url: Property.ShortText({ displayName: 'URL', required: true }),
    method: Property.StaticDropdown({
      displayName: 'Method', required: true, defaultValue: 'GET',
      options: { options: [
        { label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' },
        { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' },
        { label: 'DELETE', value: 'DELETE' },
      ]},
    }),
    headers: Property.Object({ displayName: 'Headers', required: false }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { url, method, headers, body } = context.propsValue as any
    const token = (context.auth as any).access_token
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

// --- Triggers ---

const newFileTrigger = createTrigger({
  name: 'new_file',
  displayName: 'New File',
  description: 'Triggers when a new file is added to OneDrive',
  props: {},
  type: TriggerStrategy.POLLING,
  sampleData: { id: 'item-1', name: 'document.pdf', createdDateTime: '2024-01-01T00:00:00Z', file: { mimeType: 'application/pdf' } },
  async onEnable(context) {
    const token = (context.auth as any).access_token
    const result = await graphRequest(token, '/me/drive/root/delta')
    const deltaLink = result['@odata.deltaLink'] || null
    await context.store.put('lastPoll', JSON.stringify({ deltaLink, knownIds: (result.value || []).map((i: any) => i.id) }))
  },
  async onDisable() {},
  async run(context) {
    const token = (context.auth as any).access_token
    const stored = await context.store.get('lastPoll')
    const { deltaLink, knownIds } = stored ? JSON.parse(stored as string) : { deltaLink: null, knownIds: [] }
    const url = deltaLink || '/me/drive/root/delta'
    const isFullUrl = url.startsWith('http')

    let result: any
    if (isFullUrl) {
      const response = await fetch(url, { headers: { Authorization: `Bearer ${token}` } })
      result = await response.json()
      if (!response.ok) throw new Error(`Microsoft Graph API error (${response.status}): ${JSON.stringify(result)}`)
    } else {
      result = await graphRequest(token, url)
    }

    const items = result.value || []
    const newFiles = items.filter((i: any) => i.file && !knownIds.includes(i.id) && !i.deleted)
    const idSet = new Set(knownIds)
    for (const i of items) { if (!i.deleted) idSet.add(i.id) }
    const allIds = Array.from(idSet)
    const newDeltaLink = result['@odata.deltaLink'] || deltaLink
    await context.store.put('lastPoll', JSON.stringify({ deltaLink: newDeltaLink, knownIds: allIds }))
    return newFiles.map((f: Record<string, unknown>) => ({ ...f, _triggerEvent: 'new_file' }))
  },
})

const fileUpdatedTrigger = createTrigger({
  name: 'file_updated',
  displayName: 'File Updated',
  description: 'Triggers when a file is modified in OneDrive',
  props: {},
  type: TriggerStrategy.POLLING,
  sampleData: { id: 'item-1', name: 'document.pdf', lastModifiedDateTime: '2024-01-01T00:00:00Z', file: { mimeType: 'application/pdf' } },
  async onEnable(context) {
    const token = (context.auth as any).access_token
    const result = await graphRequest(token, '/me/drive/root/delta')
    const deltaLink = result['@odata.deltaLink'] || null
    const snapshot: Record<string, string> = {}
    for (const item of result.value || []) {
      if (item.file && item.lastModifiedDateTime) {
        snapshot[item.id] = item.lastModifiedDateTime
      }
    }
    await context.store.put('lastPoll', JSON.stringify({ deltaLink, snapshot }))
  },
  async onDisable() {},
  async run(context) {
    const token = (context.auth as any).access_token
    const stored = await context.store.get('lastPoll')
    const { deltaLink, snapshot } = stored ? JSON.parse(stored as string) : { deltaLink: null, snapshot: {} }
    const url = deltaLink || '/me/drive/root/delta'
    const isFullUrl = url.startsWith('http')

    let result: any
    if (isFullUrl) {
      const response = await fetch(url, { headers: { Authorization: `Bearer ${token}` } })
      result = await response.json()
      if (!response.ok) throw new Error(`Microsoft Graph API error (${response.status}): ${JSON.stringify(result)}`)
    } else {
      result = await graphRequest(token, url)
    }

    const items = result.value || []
    const updatedFiles = items.filter((i: any) =>
      i.file && !i.deleted && snapshot[i.id] && i.lastModifiedDateTime !== snapshot[i.id]
    )
    const newSnapshot = { ...snapshot }
    for (const item of items) {
      if (item.file && !item.deleted && item.lastModifiedDateTime) {
        newSnapshot[item.id] = item.lastModifiedDateTime
      }
      if (item.deleted && newSnapshot[item.id]) {
        delete newSnapshot[item.id]
      }
    }
    const newDeltaLink = result['@odata.deltaLink'] || deltaLink
    await context.store.put('lastPoll', JSON.stringify({ deltaLink: newDeltaLink, snapshot: newSnapshot }))
    return updatedFiles.map((f: Record<string, unknown>) => ({ ...f, _triggerEvent: 'file_updated' }))
  },
})

// --- Piece ---

export const microsoftOnedrive = createPiece({
  displayName: 'Microsoft OneDrive',
  description: 'Cloud file storage and sharing',
  logoUrl: 'https://weavz.io/integrations/microsoft-onedrive.svg',
  authors: [],
  categories: [PieceCategory.CONTENT_AND_FILES],
  auth: PieceAuth.OAuth2({
    displayName: 'Microsoft OneDrive OAuth2',
    required: true,
    authUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize',
    tokenUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/token',
    scope: ['Files.ReadWrite.All', 'User.Read'],
  }),
  actions: [
    listFilesAction, getFileAction, uploadFileAction, createFolderAction,
    searchFilesAction, shareFileAction, deleteFileAction,
    customApiCallAction,
  ],
  triggers: [newFileTrigger, fileUpdatedTrigger],
})
