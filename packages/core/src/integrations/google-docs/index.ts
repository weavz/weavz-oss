import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const DOCS_BASE = 'https://docs.googleapis.com/v1'
const DRIVE_BASE = 'https://www.googleapis.com/drive/v3'

function getToken(context: { auth: unknown }): string {
  return (context.auth as { access_token: string }).access_token
}

async function docsRequest(token: string, path: string, method = 'GET', body?: unknown) {
  const response = await fetch(`${DOCS_BASE}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await response.json()
  if (!response.ok) throw new Error(`Google Docs API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

const getDocumentAction = createAction({
  name: 'get_document',
  displayName: 'Get Document',
  description: 'Get the content and metadata of a Google Doc',
  requireAuth: true,
  props: {
    documentId: Property.ShortText({ displayName: 'Document ID', required: true }),
  },
  async run(context) {
    const token = getToken(context)
    const { documentId } = context.propsValue as unknown as { documentId: string }
    return docsRequest(token, `/documents/${documentId}`)
  },
})

const createDocumentAction = createAction({
  name: 'create_document',
  displayName: 'Create Document',
  description: 'Create a new Google Doc',
  requireAuth: true,
  props: {
    title: Property.ShortText({ displayName: 'Title', required: true }),
    folderId: Property.ShortText({ displayName: 'Folder ID', description: 'Google Drive folder to create the doc in (optional)', required: false }),
  },
  async run(context) {
    const token = getToken(context)
    const { title, folderId } = context.propsValue as unknown as { title: string; folderId?: string }
    const doc = await docsRequest(token, '/documents', 'POST', { title }) as { documentId: string }
    // Move to folder if specified
    if (folderId && doc.documentId) {
      const response = await fetch(`${DRIVE_BASE}/files/${doc.documentId}?addParents=${encodeURIComponent(folderId)}&fields=id,parents`, {
        method: 'PATCH',
        headers: {
          'Authorization': `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
      })
      if (!response.ok) {
        const error = await response.text()
        throw new Error(`Failed to move doc to folder: ${error}`)
      }
    }
    return doc
  },
})

const batchUpdateAction = createAction({
  name: 'batch_update',
  displayName: 'Batch Update',
  description: 'Apply a batch of updates to a Google Doc (insert text, delete content, format, etc.)',
  requireAuth: true,
  props: {
    documentId: Property.ShortText({ displayName: 'Document ID', required: true }),
    requests: Property.Json({ displayName: 'Requests', description: 'Array of request objects (see Google Docs API batchUpdate)', required: true }),
  },
  async run(context) {
    const token = getToken(context)
    const { documentId, requests } = context.propsValue as unknown as { documentId: string; requests: unknown[] }
    return docsRequest(token, `/documents/${documentId}:batchUpdate`, 'POST', { requests })
  },
})

const insertTextAction = createAction({
  name: 'insert_text',
  displayName: 'Insert Text',
  description: 'Insert text into a Google Doc at a specified index',
  requireAuth: true,
  props: {
    documentId: Property.ShortText({ displayName: 'Document ID', required: true }),
    text: Property.LongText({ displayName: 'Text', required: true }),
    index: Property.Number({ displayName: 'Insert Index', description: 'Character index to insert at (1 = beginning of doc)', required: false, defaultValue: 1 }),
  },
  async run(context) {
    const token = getToken(context)
    const { documentId, text, index } = context.propsValue as unknown as { documentId: string; text: string; index?: number }
    return docsRequest(token, `/documents/${documentId}:batchUpdate`, 'POST', {
      requests: [{
        insertText: {
          location: { index: index ?? 1 },
          text,
        },
      }],
    })
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Google Docs API',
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

export const googleDocs = createPiece({
  displayName: 'Google Docs',
  description: 'Create and edit documents with Google Docs',
  logoUrl: 'https://weavz.io/integrations/google-docs.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.OAuth2({
    displayName: 'Google Account',
    required: true,
    authUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: 'https://oauth2.googleapis.com/token',
    scope: [
      'https://www.googleapis.com/auth/documents',
      'https://www.googleapis.com/auth/drive.readonly',
    ],
    prompt: 'consent',
    extra: { access_type: 'offline' },
  }),
  actions: [
    getDocumentAction,
    createDocumentAction,
    batchUpdateAction,
    insertTextAction,
    customApiCallAction,
  ],
  triggers: [],
})
