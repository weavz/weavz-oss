import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type IManageAuth = { baseUrl: string; accessToken: string }

async function imanageRequest(auth: IManageAuth, path: string, method = 'GET', body?: Record<string, unknown>) {
  const baseUrl = auth.baseUrl.replace(/\/$/, '')
  const response = await fetch(`${baseUrl}/api/v2${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${auth.accessToken}`,
      'Content-Type': 'application/json',
    },
    ...(body && { body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`iManage API error (${response.status}): ${error}`)
  }
  return response.json()
}

const searchDocumentsAction = createAction({
  name: 'search_documents',
  displayName: 'Search Documents',
  description: 'Search for documents in iManage Work',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Search Query', description: 'Search term for document name or content', required: true }),
    libraryId: Property.ShortText({ displayName: 'Library ID', description: 'Library to search within', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
  },
  async run(context) {
    const auth = context.auth as unknown as IManageAuth
    const { query, libraryId, limit } = context.propsValue as unknown as { query: string; libraryId?: string; limit?: number }
    const params = new URLSearchParams()
    params.set('search_query', query)
    params.set('limit', String(limit ?? 25))
    if (libraryId) {
      return imanageRequest(auth, `/customers/1/libraries/${libraryId}/documents?${params}`)
    }
    return imanageRequest(auth, `/customers/1/documents/search?${params}`)
  },
})

const getDocumentAction = createAction({
  name: 'get_document',
  displayName: 'Get Document',
  description: 'Get metadata for a specific document by ID',
  requireAuth: true,
  props: {
    libraryId: Property.ShortText({ displayName: 'Library ID', required: true }),
    documentId: Property.ShortText({ displayName: 'Document ID', required: true }),
  },
  async run(context) {
    const auth = context.auth as unknown as IManageAuth
    const { libraryId, documentId } = context.propsValue as unknown as { libraryId: string; documentId: string }
    return imanageRequest(auth, `/customers/1/libraries/${libraryId}/documents/${documentId}`)
  },
})

const uploadDocumentAction = createAction({
  name: 'upload_document',
  displayName: 'Upload Document',
  description: 'Upload a new document to iManage Work',
  requireAuth: true,
  props: {
    libraryId: Property.ShortText({ displayName: 'Library ID', required: true }),
    folderId: Property.ShortText({ displayName: 'Folder ID', required: true }),
    name: Property.ShortText({ displayName: 'Document Name', required: true }),
    extension: Property.ShortText({ displayName: 'File Extension', description: 'e.g. docx, pdf, xlsx', required: true }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    documentClass: Property.ShortText({ displayName: 'Document Class', description: 'iManage document class', required: false }),
  },
  async run(context) {
    const auth = context.auth as unknown as IManageAuth
    const { libraryId, folderId, name, extension, description, documentClass } = context.propsValue as unknown as {
      libraryId: string; folderId: string; name: string; extension: string; description?: string; documentClass?: string
    }
    const docData: Record<string, unknown> = {
      doc_profile: {
        name,
        extension,
        database: libraryId,
        default_security: 'public',
        ...(description && { description }),
        ...(documentClass && { class: documentClass }),
      },
    }
    return imanageRequest(auth, `/customers/1/libraries/${libraryId}/folders/${folderId}/documents`, 'POST', docData)
  },
})

const listWorkspacesAction = createAction({
  name: 'list_workspaces',
  displayName: 'List Workspaces',
  description: 'List all workspaces in iManage Work',
  requireAuth: true,
  props: {
    libraryId: Property.ShortText({ displayName: 'Library ID', required: true }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
  },
  async run(context) {
    const auth = context.auth as unknown as IManageAuth
    const { libraryId, limit } = context.propsValue as unknown as { libraryId: string; limit?: number }
    return imanageRequest(auth, `/customers/1/libraries/${libraryId}/workspaces?limit=${limit ?? 25}`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the iManage API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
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
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const auth = context.auth as unknown as IManageAuth
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    return imanageRequest(auth, path, method, body ?? undefined)
  },
})

export const imanage = createPiece({
  displayName: 'iManage',
  description: 'Document and email management platform for legal and professional services',
  logoUrl: 'https://weavz.io/integrations/imanage.svg',
  authors: [],
  categories: [PieceCategory.CONTENT_AND_FILES],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'Your iManage Work connection details',
    required: true,
    props: {
      baseUrl: Property.ShortText({
        displayName: 'Base URL',
        description: 'Your iManage Work server URL (e.g. https://cloudimanage.com)',
        required: true,
      }),
      accessToken: PieceAuth.SecretText({
        displayName: 'Access Token',
        description: 'Your iManage Work access token',
        required: true,
      }),
    },
  }),
  actions: [searchDocumentsAction, getDocumentAction, uploadDocumentAction, listWorkspacesAction, customApiCallAction],
  triggers: [],
})
