import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

// ============================================================================
// Filesystem Piece — scoped durable files backed by StorageProvider
// ============================================================================

const contentEncodingProp = Property.StaticDropdown({
  displayName: 'Content Encoding',
  description: 'Use Base64 for binary files downloaded from integrations.',
  required: false,
  defaultValue: 'utf8',
  options: {
    options: [
      { label: 'UTF-8 Text', value: 'utf8' },
      { label: 'Base64 Binary', value: 'base64' },
    ],
  },
})

function base64ToBytes(base64: string): Uint8Array {
  const clean = base64.startsWith('data:') && base64.includes(',') ? base64.slice(base64.indexOf(',') + 1) : base64
  const binary = atob(clean.replace(/\s/g, ''))
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

const readFileAction = createAction({
  name: 'read_file',
  displayName: 'Read File',
  description: 'Read file content from persistent storage.',
  requireAuth: false,
  props: {
    path: Property.ShortText({
      displayName: 'Path',
      description: 'File path within the storage scope (e.g. "config.json", "data/users.csv")',
      required: true,
    }),
    outputEncoding: contentEncodingProp,
  },
  async run(context) {
    const path = context.propsValue.path as string
    const storage = (context as any).__storage
    if (!storage) throw new Error('Storage provider not available')

    const outputEncoding = (context.propsValue.outputEncoding as string) || 'utf8'
    const data = await storage.read(path, outputEncoding)
    if (data === null) return { content: null, exists: false }
    return { content: data, contentEncoding: outputEncoding, exists: true }
  },
})

const writeFileAction = createAction({
  name: 'write_file',
  displayName: 'Write File',
  description: 'Write or overwrite file content in persistent storage.',
  requireAuth: false,
  props: {
    path: Property.ShortText({
      displayName: 'Path',
      description: 'File path within the storage scope',
      required: true,
    }),
    content: Property.LongText({
      displayName: 'Content',
      description: 'File content to write',
      required: true,
    }),
    contentType: Property.ShortText({
      displayName: 'Content Type',
      description: 'MIME type (e.g. "application/json", "text/plain")',
      required: false,
      defaultValue: 'text/plain',
    }),
    contentEncoding: contentEncodingProp,
  },
  async run(context) {
    const path = context.propsValue.path as string
    const content = context.propsValue.content as string
    const contentType = (context.propsValue.contentType as string) || 'text/plain'
    const contentEncoding = (context.propsValue.contentEncoding as string) || 'utf8'
    const storage = (context as any).__storage
    if (!storage) throw new Error('Storage provider not available')

    await storage.write(path, contentEncoding === 'base64' ? base64ToBytes(content) : content, contentType)
    return { success: true, path, contentEncoding }
  },
})

const deleteFileAction = createAction({
  name: 'delete_file',
  displayName: 'Delete File',
  description: 'Delete a file from persistent storage.',
  requireAuth: false,
  props: {
    path: Property.ShortText({
      displayName: 'Path',
      description: 'File path to delete',
      required: true,
    }),
  },
  async run(context) {
    const path = context.propsValue.path as string
    const storage = (context as any).__storage
    if (!storage) throw new Error('Storage provider not available')

    await storage.delete(path)
    return { success: true, path }
  },
})

const listFilesAction = createAction({
  name: 'list_files',
  displayName: 'List Files',
  description: 'List files in persistent storage under a given prefix.',
  requireAuth: false,
  props: {
    prefix: Property.ShortText({
      displayName: 'Prefix',
      description: 'Path prefix to filter files (e.g. "data/" to list all files in data folder). Leave empty for all files.',
      required: false,
      defaultValue: '',
    }),
  },
  async run(context) {
    const prefix = (context.propsValue.prefix as string) || ''
    const storage = (context as any).__storage
    if (!storage) throw new Error('Storage provider not available')

    const files = await storage.list(prefix)
    return { files, count: files.length }
  },
})

const getDownloadUrlAction = createAction({
  name: 'get_download_url',
  displayName: 'Get Download URL',
  description: 'Create a short-lived download URL for a stored file.',
  requireAuth: false,
  props: {
    path: Property.ShortText({
      displayName: 'Path',
      description: 'File path within the storage scope',
      required: true,
    }),
    expiresInSeconds: Property.Number({
      displayName: 'Expires In Seconds',
      description: 'URL lifetime from 60 to 3600 seconds.',
      required: false,
      defaultValue: 3600,
    }),
  },
  async run(context) {
    const path = context.propsValue.path as string
    const storage = (context as any).__storage
    if (!storage?.getDownloadUrl) throw new Error('Storage download URLs are not available')

    const requestedTtl = Number(context.propsValue.expiresInSeconds || 3600)
    const expiresInSeconds = Math.max(60, Math.min(3600, Number.isFinite(requestedTtl) ? Math.floor(requestedTtl) : 3600))
    const url = await storage.getDownloadUrl(path, expiresInSeconds)
    return { url, path, expiresInSeconds }
  },
})

export const storage = createPiece({
  displayName: 'Filesystem',
  description: 'Weavz-managed scoped filesystem for agents and workflows. Read, write, delete, list, and create short-lived download URLs for text or base64 binary files. Persistence scope is configured on the workspace integration.',
  logoUrl: 'https://cdn.activepieces.com/pieces/new-core/store.svg',
  authors: [],
  categories: [PieceCategory.CORE, PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.None(),
  actions: [readFileAction, writeFileAction, deleteFileAction, listFilesAction, getDownloadUrlAction],
  triggers: [],
})
