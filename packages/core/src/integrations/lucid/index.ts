import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type LucidConnection = {
  accessToken: string
  environment?: 'commercial' | 'fedramp'
  apiBaseUrl?: string
}

type RequestBody = Record<string, unknown> | unknown[]

const COMMERCIAL_BASE_URL = 'https://api.lucid.co'
const FEDRAMP_BASE_URL = 'https://api.lucidgov.app'

const authMarkdown = `
## Lucid API Setup

Use either a Lucid OAuth access token or a Lucid API key. Lucid accepts both as a Bearer token for supported endpoints.

For FedRAMP accounts, select the FedRAMP environment or provide the FedRAMP API base URL.
`

export const lucidAuth = PieceAuth.CustomAuth({
  required: true,
  description: authMarkdown,
  props: {
    accessToken: PieceAuth.SecretText({
      displayName: 'Access Token or API Key',
      description: 'Lucid OAuth access token or API key. Sent as Authorization: Bearer <token>.',
      required: true,
    }),
    environment: Property.StaticDropdown({
      displayName: 'Environment',
      required: false,
      defaultValue: 'commercial',
      options: {
        options: [
          { label: 'Commercial', value: 'commercial' },
          { label: 'FedRAMP', value: 'fedramp' },
        ],
      },
    }),
    apiBaseUrl: Property.ShortText({
      displayName: 'Custom API Base URL',
      description: 'Optional override, for example https://api.lucidgov.app',
      required: false,
    }),
  },
  validate: async ({ auth }) => {
    try {
      const connection = getAuth(auth)
      const response = await fetch(`${baseUrl(connection)}/v1/users/me/profile`, {
        method: 'GET',
        headers: requestHeaders(connection),
      })
      if (response.ok) return { valid: true }
      return { valid: false, error: `Lucid API returned HTTP ${response.status}: ${await response.text()}` }
    } catch (error) {
      return {
        valid: false,
        error: `Failed to validate Lucid credentials: ${error instanceof Error ? error.message : 'Unknown error'}`,
      }
    }
  },
})

function getAuth(auth: unknown): LucidConnection {
  if (typeof auth === 'string') return { accessToken: auth, environment: 'commercial' }
  const value = auth && typeof auth === 'object' && 'props' in auth
    ? (auth as { props?: LucidConnection }).props
    : auth as LucidConnection | undefined
  if (!value?.accessToken) throw new Error('Lucid access token or API key is required.')
  return value
}

function baseUrl(auth: LucidConnection): string {
  if (auth.apiBaseUrl) return auth.apiBaseUrl.replace(/\/+$/, '')
  return auth.environment === 'fedramp' ? FEDRAMP_BASE_URL : COMMERCIAL_BASE_URL
}

function requestHeaders(auth: LucidConnection, options?: { hasBody?: boolean; accept?: string; requestAs?: string }) {
  return {
    Authorization: `Bearer ${auth.accessToken}`,
    'Lucid-Api-Version': '1',
    Accept: options?.accept ?? 'application/json',
    ...(options?.hasBody ? { 'Content-Type': 'application/json' } : {}),
    ...(options?.requestAs ? { 'Lucid-Request-As': options.requestAs } : {}),
  }
}

function appendQuery(path: string, queryParams?: Record<string, unknown>): string {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(queryParams ?? {})) {
    if (value === undefined || value === null || value === '') continue
    if (Array.isArray(value)) {
      for (const item of value) {
        if (item !== undefined && item !== null && item !== '') query.append(key, String(item))
      }
    } else {
      query.set(key, String(value))
    }
  }
  const qs = query.toString()
  if (!qs) return path
  return `${path}${path.includes('?') ? '&' : '?'}${qs}`
}

function encodeSegment(value: string | number): string {
  return encodeURIComponent(String(value))
}

function cleanBody(body: Record<string, unknown>): Record<string, unknown> {
  const cleaned: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(body)) {
    if (value === undefined || value === '') continue
    if (Array.isArray(value) && value.length === 0) continue
    cleaned[key] = value
  }
  return cleaned
}

function objectValue(value: unknown): Record<string, unknown> | undefined {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
  return undefined
}

function stringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined
  return value.map((item) => String(item)).filter(Boolean)
}

function numberArray(value: unknown): number[] | undefined {
  if (!Array.isArray(value)) return undefined
  return value
    .map((item) => typeof item === 'number' ? item : Number(item))
    .filter((item) => Number.isFinite(item))
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunkSize = 0x8000
  for (let index = 0; index < bytes.length; index += chunkSize) {
    const chunk = bytes.subarray(index, index + chunkSize)
    binary += String.fromCharCode(...chunk)
  }
  return btoa(binary)
}

async function lucidRequest(
  auth: LucidConnection,
  path: string,
  method = 'GET',
  body?: RequestBody,
  queryParams?: Record<string, unknown>,
  options?: { accept?: string; requestAs?: string },
) {
  if (!path.startsWith('/')) throw new Error('Lucid API path must start with /')
  const hasBody = body !== undefined && method !== 'GET'
  const response = await fetch(`${baseUrl(auth)}${appendQuery(path, queryParams)}`, {
    method,
    headers: requestHeaders(auth, { hasBody, accept: options?.accept, requestAs: options?.requestAs }),
    ...(hasBody ? { body: JSON.stringify(body) } : {}),
  })
  const contentType = response.headers.get('content-type') ?? ''
  if (!response.ok) {
    throw new Error(`Lucid API error (${response.status}): ${await response.text()}`)
  }
  if (response.status === 204) return { success: true }
  if (options?.accept && !contentType.includes('application/json')) {
    const bytes = new Uint8Array(await response.arrayBuffer())
    return {
      contentType: contentType || options.accept,
      base64: bytesToBase64(bytes),
      size: bytes.length,
    }
  }
  const text = await response.text()
  if (!text) return { success: true }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

function listDocuments(data: unknown): Record<string, unknown>[] {
  if (Array.isArray(data)) return data.filter((item): item is Record<string, unknown> => Boolean(objectValue(item)))
  const object = objectValue(data)
  if (!object) return []
  const candidates = [object.documents, object.items, object.data]
  for (const candidate of candidates) {
    if (Array.isArray(candidate)) return candidate.filter((item): item is Record<string, unknown> => Boolean(objectValue(item)))
  }
  return []
}

function documentId(document: Record<string, unknown>, fallback: string): string {
  const value = document.documentId ?? document.id ?? document.uuid ?? document.name
  return typeof value === 'string' || typeof value === 'number' ? String(value) : fallback
}

function modifiedAt(document: Record<string, unknown>): string {
  const value = document.lastModified ?? document.updatedAt ?? document.created
  if (typeof value === 'string') return value
  if (typeof value === 'number') return new Date(value).toISOString()
  return ''
}

function webhookBody(context: any): Record<string, unknown> {
  return objectValue(context.payload?.body) ?? objectValue(context.payload) ?? {}
}

function webhookDedupeKey(body: Record<string, unknown>) {
  const eventType = typeof body.eventType === 'string' ? body.eventType : 'lucid.content'
  const id = body.documentId ?? body.folderId ?? body.repositoryId ?? body.jobId ?? body.originalDocumentId ?? body.newDocumentId
  const ids = Array.isArray(body.documentIds) ? body.documentIds.join(',') : undefined
  const timestamp = body.timestamp ?? body.time ?? body.created ?? body.lastModified
  return `${eventType}:${id ?? ids ?? JSON.stringify(body).slice(0, 120)}:${timestamp ?? ''}`
}

function filterContentEvent(body: Record<string, unknown>, props: { eventTypes?: string[]; product?: string; documentId?: string }) {
  const eventType = typeof body.eventType === 'string' ? body.eventType : ''
  if (props.eventTypes?.length && !props.eventTypes.includes(eventType)) return false
  if (props.product && body.product !== props.product) return false
  if (props.documentId && body.documentId !== props.documentId) return false
  return true
}

const getProfileAction = createAction({
  name: 'get_profile',
  displayName: 'Get Profile',
  description: 'Get basic information about the authenticated Lucid user',
  requireAuth: true,
  props: {},
  async run(context) {
    return lucidRequest(getAuth(context.auth), '/v1/users/me/profile')
  },
})

const searchDocumentsAction = createAction({
  name: 'search_documents',
  displayName: 'Search Documents',
  description: 'Search Lucidchart, Lucidspark, and Lucidscale documents accessible to the authenticated user',
  requireAuth: true,
  props: {
    keywords: Property.ShortText({ displayName: 'Keywords', required: false }),
    products: Property.Array({ displayName: 'Products', description: 'lucidchart, lucidspark, and/or lucidscale', required: false }),
    lastModifiedAfter: Property.ShortText({ displayName: 'Last Modified After', description: 'RFC3339 timestamp', required: false }),
    createdStartTime: Property.ShortText({ displayName: 'Created Start Time', required: false }),
    createdEndTime: Property.ShortText({ displayName: 'Created End Time', required: false }),
    excludeTrashed: Property.Checkbox({ displayName: 'Exclude Trashed', required: false }),
    documentLocation: Property.StaticDropdown({
      displayName: 'Document Location',
      required: false,
      options: { options: [{ label: 'Repositories', value: 'repositories' }] },
    }),
    pageSize: Property.Number({ displayName: 'Page Size', description: 'Maximum 200 unless endpoint documents otherwise', required: false }),
    pageToken: Property.ShortText({ displayName: 'Page Token', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      keywords?: string
      products?: unknown[]
      lastModifiedAfter?: string
      createdStartTime?: string
      createdEndTime?: string
      excludeTrashed?: boolean
      documentLocation?: string
      pageSize?: number
      pageToken?: string
    }
    return lucidRequest(getAuth(context.auth), '/v1/documents/search', 'POST', cleanBody({
      keywords: props.keywords,
      product: stringArray(props.products),
      lastModifiedAfter: props.lastModifiedAfter,
      createdStartTime: props.createdStartTime,
      createdEndTime: props.createdEndTime,
      excludeTrashed: props.excludeTrashed,
      documentLocation: props.documentLocation,
    }), { pageSize: props.pageSize, pageToken: props.pageToken })
  },
})

const searchAccountDocumentsAction = createAction({
  name: 'search_account_documents',
  displayName: 'Search Account Documents',
  description: 'Search all account documents with Enterprise Shield document-admin access',
  requireAuth: true,
  props: {
    keywords: Property.ShortText({ displayName: 'Keywords', required: false }),
    products: Property.Array({ displayName: 'Products', required: false }),
    lastModifiedAfter: Property.ShortText({ displayName: 'Last Modified After', required: false }),
    excludeTrashed: Property.Checkbox({ displayName: 'Exclude Trashed', required: false }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false }),
    pageToken: Property.ShortText({ displayName: 'Page Token', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      keywords?: string
      products?: unknown[]
      lastModifiedAfter?: string
      excludeTrashed?: boolean
      pageSize?: number
      pageToken?: string
    }
    return lucidRequest(getAuth(context.auth), '/v1/accounts/me/documents/search', 'POST', cleanBody({
      keywords: props.keywords,
      product: stringArray(props.products),
      lastModifiedAfter: props.lastModifiedAfter,
      excludeTrashed: props.excludeTrashed,
    }), { pageSize: props.pageSize, pageToken: props.pageToken })
  },
})

const getDocumentAction = createAction({
  name: 'get_document',
  displayName: 'Get Document',
  description: 'Get metadata for a Lucid document',
  requireAuth: true,
  props: {
    documentId: Property.ShortText({ displayName: 'Document ID', required: true }),
  },
  async run(context) {
    const { documentId: id } = context.propsValue as unknown as { documentId: string }
    return lucidRequest(getAuth(context.auth), `/v1/documents/${encodeSegment(id)}`)
  },
})

const exportDocumentAction = createAction({
  name: 'export_document',
  displayName: 'Export Document',
  description: 'Export a Lucid document page as a PDF, PNG, JPEG, SVG, or GIF payload',
  requireAuth: true,
  props: {
    documentId: Property.ShortText({ displayName: 'Document ID', required: true }),
    format: Property.StaticDropdown({
      displayName: 'Format',
      required: true,
      defaultValue: 'application/pdf',
      options: {
        options: [
          { label: 'PDF', value: 'application/pdf' },
          { label: 'PNG', value: 'image/png' },
          { label: 'JPEG', value: 'image/jpeg' },
          { label: 'SVG', value: 'image/svg+xml' },
          { label: 'GIF', value: 'image/gif' },
        ],
      },
    }),
    page: Property.Number({ displayName: 'Page Number', required: false }),
    pageId: Property.ShortText({ displayName: 'Page ID', required: false }),
    crop: Property.ShortText({ displayName: 'Crop', description: 'Optional crop mode accepted by Lucid', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { documentId: string; format: string; page?: number; pageId?: string; crop?: string }
    return lucidRequest(getAuth(context.auth), `/v1/documents/${encodeSegment(props.documentId)}`, 'GET', undefined, {
      page: props.page,
      pageId: props.pageId,
      crop: props.crop,
    }, { accept: props.format })
  },
})

const getDocumentContentsAction = createAction({
  name: 'get_document_contents',
  displayName: 'Get Document Contents',
  description: 'Get structured page, shape, line, layer, text, and linked data contents for a Lucidchart or Lucidspark document',
  requireAuth: true,
  props: {
    documentId: Property.ShortText({ displayName: 'Document ID', required: true }),
  },
  async run(context) {
    const { documentId: id } = context.propsValue as unknown as { documentId: string }
    return lucidRequest(getAuth(context.auth), `/v1/documents/${encodeSegment(id)}/contents`)
  },
})

const createDocumentAction = createAction({
  name: 'create_document',
  displayName: 'Create Document',
  description: 'Create or copy a Lucid document',
  requireAuth: true,
  props: {
    title: Property.ShortText({ displayName: 'Title', required: true }),
    product: Property.StaticDropdown({
      displayName: 'Product',
      required: true,
      defaultValue: 'lucidchart',
      options: {
        options: [
          { label: 'Lucidchart', value: 'lucidchart' },
          { label: 'Lucidspark', value: 'lucidspark' },
          { label: 'Lucidscale', value: 'lucidscale' },
        ],
      },
    }),
    parent: Property.ShortText({ displayName: 'Parent Folder or Repository ID', required: false }),
    template: Property.ShortText({ displayName: 'Template Document ID', description: 'When provided, Lucid copies this document', required: false }),
    extensionBootstrapData: Property.Object({ displayName: 'Extension Bootstrap Data', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      title: string
      product: string
      parent?: string
      template?: string
      extensionBootstrapData?: Record<string, unknown>
    }
    return lucidRequest(getAuth(context.auth), '/v1/documents', 'POST', cleanBody({
      title: props.title,
      product: props.product,
      parent: props.parent,
      template: props.template,
      extensionBootstrapData: props.extensionBootstrapData,
    }))
  },
})

const updateDocumentAction = createAction({
  name: 'update_document',
  displayName: 'Update Document',
  description: 'Rename, move, or retag a Lucid document',
  requireAuth: true,
  props: {
    documentId: Property.ShortText({ displayName: 'Document ID', required: true }),
    title: Property.ShortText({ displayName: 'Title', required: false }),
    parent: Property.ShortText({ displayName: 'Parent Folder or Repository ID', description: 'Use a numeric folder ID, repo_<id>, or omit to leave unchanged', required: false }),
    moveToRoot: Property.Checkbox({ displayName: 'Move To Root', description: 'Sets parent to null', required: false }),
    customTags: Property.Array({ displayName: 'Custom Tags', description: 'Replaces all tags when provided', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      documentId: string
      title?: string
      parent?: string
      moveToRoot?: boolean
      customTags?: unknown[]
    }
    return lucidRequest(getAuth(context.auth), `/v1/documents/${encodeSegment(props.documentId)}`, 'PATCH', cleanBody({
      title: props.title,
      parent: props.moveToRoot ? null : props.parent,
      customTags: stringArray(props.customTags),
    }))
  },
})

const searchFoldersAction = createAction({
  name: 'search_folders',
  displayName: 'Search Folders',
  description: 'Search Lucid folders visible to the user or all account folders with admin permissions',
  requireAuth: true,
  props: {
    type: Property.StaticDropdown({
      displayName: 'Type',
      required: false,
      options: {
        options: [
          { label: 'Folder', value: 'folder' },
          { label: 'Team Folder', value: 'team' },
        ],
      },
    }),
    keywords: Property.ShortText({ displayName: 'Keywords', required: false }),
    userIds: Property.Array({ displayName: 'User IDs', required: false }),
    ownedByUsers: Property.Checkbox({ displayName: 'Owned By Users', required: false }),
    appFolder: Property.Checkbox({ displayName: 'App Folder', required: false }),
    requestAsAdmin: Property.Checkbox({ displayName: 'Request As Admin', description: 'Adds Lucid-Request-As: admin', required: false }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false }),
    pageToken: Property.ShortText({ displayName: 'Page Token', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      type?: string
      keywords?: string
      userIds?: unknown[]
      ownedByUsers?: boolean
      appFolder?: boolean
      requestAsAdmin?: boolean
      pageSize?: number
      pageToken?: string
    }
    return lucidRequest(getAuth(context.auth), '/v1/folders/search', 'POST', cleanBody({
      type: props.type,
      keywords: props.keywords,
      userIds: numberArray(props.userIds),
      ownedByUsers: props.ownedByUsers,
      appFolder: props.appFolder,
    }), { pageSize: props.pageSize, pageToken: props.pageToken }, { requestAs: props.requestAsAdmin ? 'admin' : undefined })
  },
})

const listFolderContentsAction = createAction({
  name: 'list_folder_contents',
  displayName: 'List Folder Contents',
  description: 'List contents of the root folder or a specific Lucid folder',
  requireAuth: true,
  props: {
    folderId: Property.ShortText({ displayName: 'Folder ID', description: 'Omit for root folder contents', required: false }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false }),
    pageToken: Property.ShortText({ displayName: 'Page Token', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { folderId?: string; pageSize?: number; pageToken?: string }
    const path = props.folderId ? `/folders/${encodeSegment(props.folderId)}/contents` : '/folders/root/contents'
    return lucidRequest(getAuth(context.auth), path, 'GET', undefined, { pageSize: props.pageSize, pageToken: props.pageToken })
  },
})

const createDocumentShareLinkAction = createAction({
  name: 'create_document_share_link',
  displayName: 'Create Document Share Link',
  description: 'Create a share link for a Lucid document',
  requireAuth: true,
  props: {
    documentId: Property.ShortText({ displayName: 'Document ID', required: true }),
    role: Property.StaticDropdown({
      displayName: 'Role',
      required: true,
      defaultValue: 'view',
      options: {
        options: [
          { label: 'Edit and Share', value: 'editandshare' },
          { label: 'Edit', value: 'edit' },
          { label: 'Comment', value: 'comment' },
          { label: 'View', value: 'view' },
        ],
      },
    }),
    restrictToAccount: Property.Checkbox({ displayName: 'Restrict To Account', required: false }),
    allowAnonymous: Property.Checkbox({ displayName: 'Allow Anonymous Guests', required: false }),
    expires: Property.ShortText({ displayName: 'Expires', description: 'RFC3339 timestamp', required: false }),
    passcode: Property.ShortText({ displayName: 'Passcode', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      documentId: string
      role: string
      restrictToAccount?: boolean
      allowAnonymous?: boolean
      expires?: string
      passcode?: string
    }
    return lucidRequest(getAuth(context.auth), `/v1/documents/${encodeSegment(props.documentId)}/shares/shareLinks`, 'POST', cleanBody({
      role: props.role,
      linkSecurity: cleanBody({
        restrictToAccount: props.restrictToAccount,
        allowAnonymous: props.allowAnonymous,
        expires: props.expires,
        passcode: props.passcode,
      }),
    }))
  },
})

const getDocumentShareLinkAction = createAction({
  name: 'get_document_share_link',
  displayName: 'Get Document Share Link',
  description: 'Get a document share link created by the same OAuth client',
  requireAuth: true,
  props: {
    documentId: Property.ShortText({ displayName: 'Document ID', required: true }),
    shareLinkId: Property.ShortText({ displayName: 'Share Link ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { documentId: string; shareLinkId: string }
    return lucidRequest(getAuth(context.auth), `/v1/documents/${encodeSegment(props.documentId)}/shares/shareLinks/${encodeSegment(props.shareLinkId)}`)
  },
})

const deleteDocumentShareLinkAction = createAction({
  name: 'delete_document_share_link',
  displayName: 'Delete Document Share Link',
  description: 'Delete a document share link created by the same OAuth client',
  requireAuth: true,
  props: {
    documentId: Property.ShortText({ displayName: 'Document ID', required: true }),
    shareLinkId: Property.ShortText({ displayName: 'Share Link ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { documentId: string; shareLinkId: string }
    return lucidRequest(getAuth(context.auth), `/v1/documents/${encodeSegment(props.documentId)}/shares/shareLinks/${encodeSegment(props.shareLinkId)}`, 'DELETE')
  },
})

const createDocumentEmbedAction = createAction({
  name: 'create_document_embed',
  displayName: 'Create Document Embed',
  description: 'Create an embed resource for a Lucid document',
  requireAuth: true,
  props: {
    documentId: Property.ShortText({ displayName: 'Document ID', required: true }),
    embedVersion: Property.StaticDropdown({
      displayName: 'Embed Version',
      required: true,
      defaultValue: 'latest-version',
      options: {
        options: [
          { label: 'Latest Version', value: 'latest-version' },
          { label: 'Snapshot Version', value: 'snapshot-version' },
        ],
      },
    }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { documentId: string; embedVersion: string }
    return lucidRequest(getAuth(context.auth), `/v1/documents/${encodeSegment(props.documentId)}/embeds`, 'POST', {
      embedVersion: props.embedVersion,
    })
  },
})

const listUsersAction = createAction({
  name: 'list_users',
  displayName: 'List Users',
  description: 'List users on a Lucid Enterprise account',
  requireAuth: true,
  props: {
    pageSize: Property.Number({ displayName: 'Page Size', required: false }),
    pageToken: Property.ShortText({ displayName: 'Page Token', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { pageSize?: number; pageToken?: string }
    return lucidRequest(getAuth(context.auth), '/v1/users', 'GET', undefined, { pageSize: props.pageSize, pageToken: props.pageToken })
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom request to the Lucid REST API',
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
          { label: 'PATCH', value: 'PATCH' },
          { label: 'PUT', value: 'PUT' },
          { label: 'DELETE', value: 'DELETE' },
        ],
      },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'Path such as /v1/documents/search', required: true }),
    queryParams: Property.Object({ displayName: 'Query Parameters', required: false }),
    body: Property.Object({ displayName: 'JSON Body', required: false }),
    accept: Property.ShortText({ displayName: 'Accept Header', required: false }),
    requestAsAdmin: Property.Checkbox({ displayName: 'Request As Admin', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      method: string
      path: string
      queryParams?: Record<string, unknown>
      body?: Record<string, unknown>
      accept?: string
      requestAsAdmin?: boolean
    }
    return lucidRequest(getAuth(context.auth), props.path, props.method || 'GET', props.body, props.queryParams, {
      accept: props.accept,
      requestAs: props.requestAsAdmin ? 'admin' : undefined,
    })
  },
})

const newOrUpdatedDocumentTrigger = createTrigger({
  name: 'new_or_updated_document',
  displayName: 'New or Updated Document',
  description: 'Poll Lucid document search and trigger when a document is created or lastModified changes',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    keywords: Property.ShortText({ displayName: 'Keywords', required: false }),
    products: Property.Array({ displayName: 'Products', required: false }),
    excludeTrashed: Property.Checkbox({ displayName: 'Exclude Trashed', required: false }),
  },
  sampleData: {
    documentId: '110808fd-4553-4316-bccf-4f25ff59a532',
    title: 'System architecture',
    lastModified: '2026-06-08T10:00:00Z',
    _dedupe_key: '110808fd-4553-4316-bccf-4f25ff59a532:2026-06-08T10:00:00Z',
  },
  async onEnable(context) {
    await context.store.delete('documentState')
  },
  async onDisable(context) {
    await context.store.delete('documentState')
  },
  async run(context) {
    const props = context.propsValue as unknown as { keywords?: string; products?: unknown[]; excludeTrashed?: boolean }
    const response = await lucidRequest(getAuth(context.auth), '/v1/documents/search', 'POST', cleanBody({
      keywords: props.keywords,
      product: stringArray(props.products),
      excludeTrashed: props.excludeTrashed,
    }))
    const documents = listDocuments(response)
    const previous = await context.store.get('documentState') as Record<string, string> | null
    const next: Record<string, string> = {}
    const events: Record<string, unknown>[] = []

    documents.forEach((document, index) => {
      const id = documentId(document, `document-${index}`)
      const timestamp = modifiedAt(document) || JSON.stringify(document)
      next[id] = timestamp
      if (previous && previous[id] !== timestamp) {
        events.push({
          ...document,
          _change_type: previous[id] ? 'updated' : 'created',
          _dedupe_key: `${id}:${timestamp}`,
        })
      }
    })

    await context.store.put('documentState', next)
    return events
  },
})

const contentEventReceivedTrigger = createTrigger({
  name: 'content_event_received',
  displayName: 'Content Event Received',
  description: 'Receive Lucid content events such as document created, duplicated, downloaded, collaborator, share-link, embed, and folder events',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {
    eventTypes: Property.Array({ displayName: 'Event Types', description: 'Optional list such as content.document.documentCreated', required: false }),
    product: Property.StaticDropdown({
      displayName: 'Product',
      required: false,
      options: {
        options: [
          { label: 'Lucidchart', value: 'lucidchart' },
          { label: 'Lucidspark', value: 'lucidspark' },
          { label: 'Lucidscale', value: 'lucidscale' },
        ],
      },
    }),
    documentId: Property.ShortText({ displayName: 'Document ID', required: false }),
  },
  sampleData: {
    eventType: 'content.document.documentCreated',
    documentId: '110808fd-4553-4316-bccf-4f25ff59a532',
    product: 'lucidchart',
    _dedupe_key: 'content.document.documentCreated:110808fd-4553-4316-bccf-4f25ff59a532:',
  },
  async onEnable(context) {
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    const props = context.propsValue as unknown as { eventTypes?: unknown[]; product?: string; documentId?: string }
    const body = webhookBody(context)
    const eventTypes = stringArray(props.eventTypes)
    if (!filterContentEvent(body, { eventTypes, product: props.product, documentId: props.documentId })) return []
    return [{ ...body, _dedupe_key: webhookDedupeKey(body) }]
  },
})

const documentCreatedTrigger = createTrigger({
  name: 'document_created',
  displayName: 'Document Created',
  description: 'Receive Lucid content.document.documentCreated events',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {
    product: Property.StaticDropdown({
      displayName: 'Product',
      required: false,
      options: {
        options: [
          { label: 'Lucidchart', value: 'lucidchart' },
          { label: 'Lucidspark', value: 'lucidspark' },
          { label: 'Lucidscale', value: 'lucidscale' },
        ],
      },
    }),
  },
  sampleData: {
    eventType: 'content.document.documentCreated',
    documentId: '110808fd-4553-4316-bccf-4f25ff59a532',
    product: 'lucidchart',
  },
  async onEnable(context) {
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    const props = context.propsValue as unknown as { product?: string }
    const body = webhookBody(context)
    if (!filterContentEvent(body, { eventTypes: ['content.document.documentCreated'], product: props.product })) return []
    return [{ ...body, _dedupe_key: webhookDedupeKey(body) }]
  },
})

const folderCreatedTrigger = createTrigger({
  name: 'folder_created',
  displayName: 'Folder Created',
  description: 'Receive Lucid content.folder.folderCreated events',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {},
  sampleData: {
    eventType: 'content.folder.folderCreated',
    folderId: '123456789',
    folderName: 'Architecture',
  },
  async onEnable(context) {
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    const body = webhookBody(context)
    if (!filterContentEvent(body, { eventTypes: ['content.folder.folderCreated'] })) return []
    return [{ ...body, _dedupe_key: webhookDedupeKey(body) }]
  },
})

export const lucid = createPiece({
  displayName: 'Lucid',
  description: 'Manage Lucidchart, Lucidspark, and Lucidscale documents, folders, sharing, embeds, and content events',
  logoUrl: 'https://cdn.activepieces.com/pieces/lucid.png',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY, PieceCategory.CONTENT_AND_FILES],
  auth: lucidAuth,
  actions: [
    getProfileAction,
    searchDocumentsAction,
    searchAccountDocumentsAction,
    getDocumentAction,
    exportDocumentAction,
    getDocumentContentsAction,
    createDocumentAction,
    updateDocumentAction,
    searchFoldersAction,
    listFolderContentsAction,
    createDocumentShareLinkAction,
    getDocumentShareLinkAction,
    deleteDocumentShareLinkAction,
    createDocumentEmbedAction,
    listUsersAction,
    customApiCallAction,
  ],
  triggers: [
    newOrUpdatedDocumentTrigger,
    contentEventReceivedTrigger,
    documentCreatedTrigger,
    folderCreatedTrigger,
  ],
})
