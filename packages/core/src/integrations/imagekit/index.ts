import { imagekitCompatRequest, mainCompatActions, safeImagekitMetadata } from './main-compat'
import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthPropsWithLegacySecret } from '../auth-helpers'
import { resolveFileInput } from '../file-inputs'

type ImageKitMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
type JsonRecord = Record<string, unknown>
type ImageKitAuth = { privateKey: string; urlEndpoint?: string; publicKey?: string; webhookSecret?: string }

const API_BASE_URL = 'https://api.imagekit.io'
const UPLOAD_BASE_URL = 'https://upload.imagekit.io'
const MUTATION_METHODS = new Set<ImageKitMethod>(['POST', 'PUT', 'PATCH', 'DELETE'])

function isRecord(value: unknown): value is JsonRecord {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function cleanObject(values: JsonRecord): JsonRecord {
  const result: JsonRecord = {}
  for (const [key, value] of Object.entries(values)) {
    if (!hasValue(value)) continue
    if (Array.isArray(value) && value.length === 0) continue
    if (isRecord(value) && Object.keys(value).length === 0) continue
    result[key] = value
  }
  return result
}

function parseJson(value: unknown, label: string): unknown {
  if (!hasValue(value)) return undefined
  if (typeof value !== 'string') return value
  const text = value.trim()
  if (!text) return undefined
  try {
    return JSON.parse(text)
  } catch {
    throw new Error(`${label} must be valid JSON.`)
  }
}

function jsonObject(value: unknown, label: string): JsonRecord {
  const parsed = parseJson(value, label)
  if (parsed === undefined) return {}
  if (!isRecord(parsed)) throw new Error(`${label} must be a JSON object.`)
  return parsed
}

function stringList(value: unknown, label: string): string[] {
  if (!hasValue(value)) return []
  if (Array.isArray(value)) return value.map(item => String(item).trim()).filter(Boolean)
  if (typeof value === 'string') {
    const text = value.trim()
    if (!text) return []
    if (text.startsWith('[')) {
      const parsed = parseJson(text, label)
      if (!Array.isArray(parsed)) throw new Error(`${label} must be a JSON array or comma-separated string.`)
      return parsed.map(item => String(item).trim()).filter(Boolean)
    }
    return text.split(',').map(item => item.trim()).filter(Boolean)
  }
  throw new Error(`${label} must be a JSON array or comma-separated string.`)
}

function requiredString(value: unknown, label: string): string {
  const text = String(value ?? '').trim()
  if (!text) throw new Error(`${label} is required.`)
  return text
}

function encodeSegment(value: unknown, label: string): string {
  return encodeURIComponent(requiredString(value, label))
}

function appendQuery(path: string, query?: JsonRecord): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query ?? {})) {
    if (!hasValue(value)) continue
    if (Array.isArray(value)) {
      for (const item of value) {
        if (hasValue(item)) params.append(key, String(item))
      }
      continue
    }
    params.set(key, String(value))
  }
  const queryString = params.toString()
  return queryString ? `${path}${path.includes('?') ? '&' : '?'}${queryString}` : path
}

function getAuth(auth: unknown): ImageKitAuth {
  const value = customAuthPropsWithLegacySecret<ImageKitAuth>(
    auth,
    privateKey => ({ privateKey }),
    'ImageKit authentication',
  )
  value.privateKey = requiredString(value.privateKey, 'ImageKit private API key')
  return value
}

function basicAuthHeader(auth: unknown): string {
  return `Basic ${btoa(`${getAuth(auth).privateKey}:`)}`
}

async function readResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return { success: true, status: response.status }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text, status: response.status }
  }
}

async function imagekitRequest(
  auth: unknown,
  path: string,
  method: ImageKitMethod = 'GET',
  options: { query?: JsonRecord; body?: JsonRecord; upload?: boolean } = {},
): Promise<unknown> {
  const base = options.upload ? UPLOAD_BASE_URL : API_BASE_URL
  const headers: Record<string, string> = {
    Authorization: basicAuthHeader(auth),
    Accept: 'application/json',
  }
  let body: BodyInit | undefined
  if (options.body !== undefined && method !== 'GET') {
    headers['Content-Type'] = 'application/json'
    body = JSON.stringify(cleanObject(options.body))
  }
  const response = await fetch(`${base}${appendQuery(path, options.query)}`, {
    method,
    redirect: 'manual',
    headers,
    ...(body !== undefined ? { body } : {}),
  })
  if (!response.ok || (response.status >= 300 && response.status < 400)) throw new Error(`ImageKit API error (${response.status})`)
  return readResponse(response)
}

function appendFormValue(form: FormData, key: string, value: unknown): void {
  if (!hasValue(value)) return
  if (Array.isArray(value)) {
    for (const item of value) appendFormValue(form, key, item)
    return
  }
  if (isRecord(value)) {
    form.append(key, JSON.stringify(value))
    return
  }
  form.append(key, String(value))
}

async function uploadForm(props: JsonRecord, version: 'v1' | 'v2'): Promise<FormData> {
  const resolved = await resolveFileInput(props.file, { defaultFilename: requiredString(props.fileName, 'File Name') })
  const form = new FormData()
  form.append('file', new Blob([resolved.bytes], { type: resolved.mimeType }), requiredString(props.fileName || resolved.filename, 'File Name'))
  const fields = cleanObject({
    fileName: props.fileName || resolved.filename,
    useUniqueFileName: props.useUniqueFileName,
    folder: props.folder,
    isPrivateFile: props.isPrivateFile,
    isPublished: props.isPublished,
    customCoordinates: props.customCoordinates,
    responseFields: stringList(props.responseFields, 'Response Fields').join(','),
    extensions: jsonObject(props.extensions, 'Extensions'),
    webhookUrl: props.webhookUrl,
    overwriteFile: props.overwriteFile,
    overwriteAITags: props.overwriteAITags,
    overwriteTags: props.overwriteTags,
    overwriteCustomMetadata: props.overwriteCustomMetadata,
    customMetadata: jsonObject(props.customMetadata, 'Custom Metadata'),
    transformation: jsonObject(props.transformation, 'Transformation'),
    checks: props.checks,
    description: props.description,
  })
  if (version === 'v1') appendFormValue(form, 'tags', stringList(props.tags, 'Tags').join(','))
  else {
    for (const tag of stringList(props.tags, 'Tags')) form.append('tags', tag)
  }
  for (const [key, value] of Object.entries(fields)) appendFormValue(form, key, value)
  return form
}

async function uploadRequest(auth: unknown, path: string, form: FormData): Promise<unknown> {
  const response = await fetch(`${UPLOAD_BASE_URL}${path}`, {
    method: 'POST',
    redirect: 'manual',
    headers: {
      Authorization: basicAuthHeader(auth),
      Accept: 'application/json',
    },
    body: form,
  })
  if (!response.ok || (response.status >= 300 && response.status < 400)) throw new Error(`ImageKit Upload API error (${response.status})`)
  return readResponse(response)
}

function guardedPath(value: unknown): string {
  const raw = requiredString(value, 'API Path')
  const withoutBase = raw.startsWith(API_BASE_URL)
    ? raw.slice(API_BASE_URL.length)
    : raw.startsWith(UPLOAD_BASE_URL)
      ? raw.slice(UPLOAD_BASE_URL.length)
      : raw
  const path = withoutBase.startsWith('/') ? withoutBase : `/${withoutBase}`
  if (path.includes('://') || path.includes('..')) throw new Error('API Path must be relative to ImageKit and cannot contain traversal.')
  if (!path.startsWith('/v1/') && !path.startsWith('/api/v1/') && !path.startsWith('/api/v2/')) {
    throw new Error('API Path must start with /v1/, /api/v1/, or /api/v2/.')
  }
  return path
}

function deliveryPath(src: string, transformation?: string, position?: string): string {
  const cleanSrc = src.startsWith('/') ? src : `/${src}`
  const cleanTransformation = String(transformation ?? '').trim()
  if (!cleanTransformation || position !== 'path') return cleanSrc
  return `/tr:${encodeURIComponent(cleanTransformation).replace(/%2C/g, ',').replace(/%3A/g, ':')}${cleanSrc}`
}

function bytesToHex(bytes: Uint8Array): string {
  return [...bytes].map(byte => byte.toString(16).padStart(2, '0')).join('')
}

async function hmacSha1Hex(secret: string, value: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-1' }, false, ['sign'])
  const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(value))
  return bytesToHex(new Uint8Array(signature))
}

async function signedDeliveryUrl(auth: unknown, url: URL, urlEndpoint: string, expiresIn?: number): Promise<string> {
  const privateKey = getAuth(auth).privateKey
  const endpoint = new URL(urlEndpoint.endsWith('/') ? urlEndpoint.slice(0, -1) : urlEndpoint)
  const pathToSign = `${url.pathname}${url.search}`.slice(endpoint.pathname === '/' ? 0 : endpoint.pathname.length)
  const expires = typeof expiresIn === 'number' && Number.isFinite(expiresIn) && expiresIn > 0
    ? Math.floor(Date.now() / 1000) + Math.floor(expiresIn)
    : undefined
  if (expires) url.searchParams.set('ik-t', String(expires))
  const signatureBase = `${pathToSign}${expires ? expires : ''}`
  url.searchParams.set('ik-s', await hmacSha1Hex(privateKey, signatureBase))
  return url.toString()
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

function base64ToBytes(value: string): Uint8Array {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/')
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4)
  const binary = atob(padded)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
  return bytes
}

async function hmacSha256Base64RawKey(secretBytes: Uint8Array, message: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', secretBytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return bytesToBase64(new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message))))
}

function headerValue(headers: Record<string, unknown> | undefined, name: string): string | undefined {
  const lower = name.toLowerCase()
  for (const [key, value] of Object.entries(headers ?? {})) {
    if (key.toLowerCase() === lower && hasValue(value)) return String(value)
  }
  return undefined
}

function webhookBody(context: { payload?: unknown }): JsonRecord {
  const payload = isRecord(context.payload) ? context.payload : {}
  const body = payload.body
  return isRecord(body) ? body : payload
}

function rawWebhookBody(context: { payload?: unknown }, body: JsonRecord): string {
  const payload = isRecord(context.payload) ? context.payload : {}
  const raw = payload.rawBody ?? payload.raw
  if (typeof raw === 'string') return raw
  return JSON.stringify(body)
}

async function verifyImageKitWebhook(
  auth: unknown,
  headers: Record<string, unknown> | undefined,
  rawBody: string,
  overrideSecret?: unknown,
): Promise<boolean | undefined> {
  const authValue = getAuth(auth)
  const secret = String(overrideSecret || authValue.webhookSecret || '').trim()
  if (!secret) return undefined
  const id = headerValue(headers, 'webhook-id')
  const timestamp = headerValue(headers, 'webhook-timestamp')
  const signatureHeader = headerValue(headers, 'webhook-signature')
  if (!id || !timestamp || !signatureHeader || !rawBody) return false
  const encodedSecret = secret.startsWith('whsec_') ? secret.slice('whsec_'.length) : secret
  const expected = await hmacSha256Base64RawKey(base64ToBytes(encodedSecret), `${id}.${timestamp}.${rawBody}`)
  return signatureHeader.split(/\s+/).some(entry => {
    const signature = entry.includes(',') ? entry.slice(entry.lastIndexOf(',') + 1) : entry
    return signature === expected
  })
}

const fileTypeProp = Property.StaticDropdown({
  displayName: 'Type',
  required: false,
  defaultValue: 'file',
  options: {
    options: [
      { label: 'File', value: 'file' },
      { label: 'File Version', value: 'file-version' },
      { label: 'Folder', value: 'folder' },
      { label: 'All', value: 'all' },
    ],
  },
})

const uploadProps = {
  file: Property.File({ displayName: 'File', description: 'File URL, data URL, base64 payload, Blob, or inline file object.', required: true }),
  fileName: Property.ShortText({ displayName: 'File Name', required: true }),
  folder: Property.ShortText({ displayName: 'Folder', required: false, defaultValue: '/' }),
  useUniqueFileName: Property.Checkbox({ displayName: 'Use Unique File Name', required: false, defaultValue: true }),
  tags: Property.ShortText({ displayName: 'Tags CSV or JSON Array', required: false }),
  customCoordinates: Property.ShortText({ displayName: 'Custom Coordinates', description: 'x,y,width,height for image focus/crop workflows.', required: false }),
  isPrivateFile: Property.Checkbox({ displayName: 'Private File', required: false, defaultValue: false }),
  isPublished: Property.Checkbox({ displayName: 'Published', required: false, defaultValue: true }),
  responseFields: Property.ShortText({ displayName: 'Response Fields CSV or JSON Array', description: 'Optional fields such as tags, metadata, embeddedMetadata, customMetadata.', required: false }),
  extensions: Property.Json({ displayName: 'Extensions', description: 'ImageKit extension payload for AI/background-removal/metadata tasks.', required: false }),
  webhookUrl: Property.ShortText({ displayName: 'Extension Webhook URL', description: 'Optional ImageKit callback URL for extension completion events.', required: false }),
  overwriteFile: Property.Checkbox({ displayName: 'Overwrite File', required: false, defaultValue: true }),
  overwriteAITags: Property.Checkbox({ displayName: 'Overwrite AI Tags', required: false, defaultValue: true }),
  overwriteTags: Property.Checkbox({ displayName: 'Overwrite Tags', required: false, defaultValue: true }),
  overwriteCustomMetadata: Property.Checkbox({ displayName: 'Overwrite Custom Metadata', required: false, defaultValue: true }),
  customMetadata: Property.Json({ displayName: 'Custom Metadata', required: false }),
  transformation: Property.Json({ displayName: 'Transformation', description: 'Upload transformation object with pre/post fields.', required: false }),
  checks: Property.LongText({ displayName: 'Upload Checks', required: false }),
  description: Property.LongText({ displayName: 'Description', required: false }),
}

const listAssetsProps = {
  type: fileTypeProp,
  path: Property.ShortText({ displayName: 'Path', description: 'Folder path to limit listing.', required: false }),
  searchQuery: Property.LongText({ displayName: 'Search Query', description: 'Lucene-like ImageKit DAM query.', required: false }),
  tags: Property.ShortText({ displayName: 'Tags CSV or JSON Array', required: false }),
  includeFolder: Property.Checkbox({ displayName: 'Include Folder Details', required: false }),
  limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
  skip: Property.Number({ displayName: 'Skip', required: false }),
  sort: Property.ShortText({ displayName: 'Sort', description: 'ImageKit sort expression such as ASC_CREATED or DESC_UPDATED.', required: false }),
}

async function listAssets(auth: unknown, props: JsonRecord): Promise<unknown[]> {
  const payload = await imagekitRequest(auth, '/v1/files', 'GET', {
    query: cleanObject({
      type: props.type ?? 'file',
      path: props.path,
      searchQuery: props.searchQuery,
      tags: stringList(props.tags, 'Tags').join(','),
      includeFolder: props.includeFolder,
      limit: props.limit ?? 50,
      skip: props.skip,
      sort: props.sort,
    }),
  })
  if (!Array.isArray(payload)) throw new Error('Unexpected ImageKit asset list.')
  return payload
}

const uploadFileAction = createAction({
  name: 'upload_file',
  displayName: 'Upload File',
  description: 'Upload an image, video, audio, or raw file to the ImageKit media library using server-side Basic auth.',
  requireAuth: true,
  props: uploadProps,
  async run(context) {
    return uploadRequest(context.auth, '/api/v1/files/upload', await uploadForm(context.propsValue as JsonRecord, 'v1'))
  },
})

const uploadFileV2Action = createAction({
  name: 'upload_file_v2',
  displayName: 'Upload File V2',
  description: 'Upload a file with the newer ImageKit V2 upload API using server-side Basic auth.',
  requireAuth: true,
  props: uploadProps,
  async run(context) {
    return uploadRequest(context.auth, '/api/v2/files/upload', await uploadForm(context.propsValue as JsonRecord, 'v2'))
  },
})

const listFilesAction = createAction({
  name: 'list_files', displayName: 'List Files',
  description: 'List or search file metadata without delivery URLs.', requireAuth: true, props: listAssetsProps,
  async run(context) {
    const p = context.propsValue as JsonRecord
    if (p.limit !== undefined && (!Number.isInteger(p.limit) || Number(p.limit) < 1 || Number(p.limit) > 100)) throw new Error('Limit must be between 1 and 100.')
    if (p.skip !== undefined && (!Number.isInteger(p.skip) || Number(p.skip) < 0)) throw new Error('Offset must be nonnegative.')
    return (await listAssets(context.auth, p)).map(safeImagekitMetadata)
  },
})

const listAssetsAction = createAction({
  name: 'list_assets', displayName: 'List And Search Assets With Full Details',
  description: 'List or search assets with full provider details, which may include delivery URLs and metadata.', requireAuth: true, props: listAssetsProps,
  async run(context) { return listAssets(context.auth, context.propsValue as JsonRecord) },
})

const getFileDetailsAction = createAction({
  name: 'get_file_details',
  displayName: 'Get File Details',
  description: 'Get ImageKit asset details by file ID.',
  requireAuth: true,
  props: { fileId: Property.ShortText({ displayName: 'File ID', required: true }) },
  async run(context) {
    return imagekitRequest(context.auth, `/v1/files/${encodeSegment((context.propsValue as JsonRecord).fileId, 'File ID')}/details`)
  },
})

const updateFileDetailsAction = createAction({
  name: 'update_file_details',
  displayName: 'Update File Details',
  description: 'Update tags, coordinates, metadata, publication status, and ImageKit extensions for a file.',
  requireAuth: true,
  props: {
    fileId: Property.ShortText({ displayName: 'File ID', required: true }),
    tags: Property.ShortText({ displayName: 'Tags CSV or JSON Array', required: false }),
    customCoordinates: Property.ShortText({ displayName: 'Custom Coordinates', required: false }),
    customMetadata: Property.Json({ displayName: 'Custom Metadata', required: false }),
    isPrivateFile: Property.Checkbox({ displayName: 'Private File', required: false }),
    isPublished: Property.Checkbox({ displayName: 'Published', required: false }),
    removeAITags: Property.ShortText({ displayName: 'Remove AI Tags CSV, JSON Array, or all', required: false }),
    extensions: Property.Json({ displayName: 'Extensions', required: false }),
    webhookUrl: Property.ShortText({ displayName: 'Extension Webhook URL', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return imagekitRequest(context.auth, `/v1/files/${encodeSegment(props.fileId, 'File ID')}/details`, 'PATCH', {
      body: cleanObject({
        tags: stringList(props.tags, 'Tags'),
        customCoordinates: props.customCoordinates,
        customMetadata: jsonObject(props.customMetadata, 'Custom Metadata'),
        isPrivateFile: props.isPrivateFile,
        isPublished: props.isPublished,
        removeAITags: props.removeAITags === 'all' ? 'all' : stringList(props.removeAITags, 'Remove AI Tags'),
        extensions: jsonObject(props.extensions, 'Extensions'),
        webhookUrl: props.webhookUrl,
      }),
    })
  },
})

const deleteFileAction = createAction({
  name: 'delete_file',
  displayName: 'Delete File',
  description: 'Permanently delete a file. The fileId form requires confirmation; the legacy file_id form retains its original direct-delete behavior. Check the file before retrying an uncertain result.',
  requireAuth: true,
  props: {
    fileId: Property.ShortText({ displayName: 'File ID', required: false }),
    file_id: Property.ShortText({ displayName: 'File ID (legacy)', required: false }),
    confirmFileId: Property.ShortText({ displayName: 'Confirm File ID', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const modern = typeof props.fileId === 'string' ? props.fileId.trim() : ''
    const legacy = typeof props.file_id === 'string' ? props.file_id.trim() : ''
    if (!modern && !legacy) throw new Error('File ID is required.')
    if (modern && legacy && modern !== legacy) throw new Error('File IDs must match.')
    const fileId = modern || legacy
    if (!/^[A-Za-z0-9_-]+$/.test(fileId)) throw new Error('Invalid file ID.')
    if ((modern || props.confirmFileId) && props.confirmFileId !== fileId) throw new Error('Confirm File ID must exactly match File ID.')
    return imagekitCompatRequest(context.auth, `/files/${encodeSegment(fileId, 'File ID')}`, 'DELETE')
  },
})

const bulkDeleteFilesAction = createAction({
  name: 'bulk_delete_files',
  displayName: 'Bulk Delete Files',
  description: 'Permanently delete multiple ImageKit files by file ID. Requires an explicit confirmation phrase.',
  requireAuth: true,
  props: {
    fileIds: Property.ShortText({ displayName: 'File IDs CSV or JSON Array', required: true }),
    confirm: Property.ShortText({ displayName: 'Confirm', description: 'Type DELETE FILES to confirm.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    if (props.confirm !== 'DELETE FILES') throw new Error('Confirm must be DELETE FILES.')
    return imagekitRequest(context.auth, '/v1/files/batch/deleteByFileIds', 'POST', { body: { fileIds: stringList(props.fileIds, 'File IDs') } })
  },
})

function filePathBodyAction(name: string, displayName: string, description: string, path: string, method: ImageKitMethod, bodyKeys: string[]) {
  const props: Record<string, any> = {}
  for (const key of bodyKeys) {
    props[key] = key === 'includeFileVersions' || key === 'includeVersions' || key === 'purgeCache'
      ? Property.Checkbox({ displayName: key === 'purgeCache' ? 'Purge Cache' : 'Include Versions', required: false })
      : Property.ShortText({ displayName: key.replace(/([A-Z])/g, ' $1').replace(/^./, c => c.toUpperCase()), required: true })
  }
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props,
    async run(context) {
      return imagekitRequest(context.auth, path, method, { body: context.propsValue as JsonRecord })
    },
  })
}

const copyFileAction = filePathBodyAction('copy_file', 'Copy File', 'Copy an ImageKit file to another folder, optionally including versions.', '/v1/files/copy', 'POST', ['sourceFilePath', 'destinationPath', 'includeFileVersions'])
const moveFileAction = filePathBodyAction('move_file', 'Move File', 'Move an ImageKit file and all versions to another folder.', '/v1/files/move', 'POST', ['sourceFilePath', 'destinationPath'])
const renameFileAction = filePathBodyAction('rename_file', 'Rename File', 'Rename an ImageKit file and optionally purge old cached URLs.', '/v1/files/rename', 'PUT', ['filePath', 'newFileName', 'purgeCache'])

const listFileVersionsAction = createAction({
  name: 'list_file_versions',
  displayName: 'List File Versions',
  description: 'List versions for an ImageKit file.',
  requireAuth: true,
  props: { fileId: Property.ShortText({ displayName: 'File ID', required: true }) },
  async run(context) {
    return imagekitRequest(context.auth, `/v1/files/${encodeSegment((context.propsValue as JsonRecord).fileId, 'File ID')}/versions`)
  },
})

const getFileVersionDetailsAction = createAction({
  name: 'get_file_version_details',
  displayName: 'Get File Version Details',
  description: 'Get details for one ImageKit file version.',
  requireAuth: true,
  props: {
    fileId: Property.ShortText({ displayName: 'File ID', required: true }),
    versionId: Property.ShortText({ displayName: 'Version ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return imagekitRequest(context.auth, `/v1/files/${encodeSegment(props.fileId, 'File ID')}/versions/${encodeSegment(props.versionId, 'Version ID')}`)
  },
})

const deleteFileVersionAction = createAction({
  name: 'delete_file_version',
  displayName: 'Delete File Version',
  description: 'Delete one ImageKit file version. Requires exact version ID confirmation.',
  requireAuth: true,
  props: {
    fileId: Property.ShortText({ displayName: 'File ID', required: true }),
    versionId: Property.ShortText({ displayName: 'Version ID', required: true }),
    confirmVersionId: Property.ShortText({ displayName: 'Confirm Version ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    if (props.confirmVersionId !== props.versionId) throw new Error('Confirm Version ID must exactly match Version ID.')
    return imagekitRequest(context.auth, `/v1/files/${encodeSegment(props.fileId, 'File ID')}/versions/${encodeSegment(props.versionId, 'Version ID')}`, 'DELETE')
  },
})

const restoreFileVersionAction = createAction({
  name: 'restore_file_version',
  displayName: 'Restore File Version',
  description: 'Restore an ImageKit file version as the current file version.',
  requireAuth: true,
  props: {
    fileId: Property.ShortText({ displayName: 'File ID', required: true }),
    versionId: Property.ShortText({ displayName: 'Version ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return imagekitRequest(context.auth, `/v1/files/${encodeSegment(props.fileId, 'File ID')}/versions/${encodeSegment(props.versionId, 'Version ID')}/restore`, 'PUT')
  },
})

function bulkTagAction(name: string, displayName: string, description: string, path: string, tagKey: 'tags' | 'AITags') {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      fileIds: Property.ShortText({ displayName: 'File IDs CSV or JSON Array', required: true }),
      [tagKey]: Property.ShortText({ displayName: `${tagKey} CSV or JSON Array`, required: true }),
    },
    async run(context) {
      const props = context.propsValue as JsonRecord
      return imagekitRequest(context.auth, path, 'POST', {
        body: {
          fileIds: stringList(props.fileIds, 'File IDs'),
          [tagKey]: stringList(props[tagKey], tagKey),
        },
      })
    },
  })
}

const addTagsBulkAction = bulkTagAction('add_tags_bulk', 'Add Tags Bulk', 'Add tags to up to 50 ImageKit files.', '/v1/files/addTags', 'tags')
const removeTagsBulkAction = bulkTagAction('remove_tags_bulk', 'Remove Tags Bulk', 'Remove tags from up to 50 ImageKit files.', '/v1/files/removeTags', 'tags')
const removeAiTagsBulkAction = bulkTagAction('remove_ai_tags_bulk', 'Remove AI Tags Bulk', 'Remove AI tags from up to 50 ImageKit files.', '/v1/files/removeAITags', 'AITags')

const createFolderAction = createAction({
  name: 'create_folder',
  displayName: 'Create Folder',
  description: 'Create a folder in the ImageKit media library.',
  requireAuth: true,
  props: {
    folderName: Property.ShortText({ displayName: 'Folder Name', required: true }),
    parentFolderPath: Property.ShortText({ displayName: 'Parent Folder Path', required: true, defaultValue: '/' }),
  },
  async run(context) {
    return imagekitRequest(context.auth, '/v1/folder', 'POST', { body: context.propsValue as JsonRecord })
  },
})

const deleteFolderAction = createAction({
  name: 'delete_folder',
  displayName: 'Delete Folder',
  description: 'Permanently delete a folder and its contents. Requires exact folder path confirmation.',
  requireAuth: true,
  props: {
    folderPath: Property.ShortText({ displayName: 'Folder Path', required: true }),
    confirmFolderPath: Property.ShortText({ displayName: 'Confirm Folder Path', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    if (props.confirmFolderPath !== props.folderPath) throw new Error('Confirm Folder Path must exactly match Folder Path.')
    return imagekitRequest(context.auth, '/v1/folder', 'DELETE', { body: { folderPath: props.folderPath } })
  },
})

const copyFolderAction = filePathBodyAction('copy_folder', 'Copy Folder', 'Start an ImageKit bulk job to copy a folder and nested files.', '/v1/bulkJobs/copyFolder', 'POST', ['sourceFolderPath', 'destinationPath', 'includeVersions'])
const moveFolderAction = filePathBodyAction('move_folder', 'Move Folder', 'Start an ImageKit bulk job to move a folder and nested files.', '/v1/bulkJobs/moveFolder', 'POST', ['sourceFolderPath', 'destinationPath'])
const renameFolderAction = filePathBodyAction('rename_folder', 'Rename Folder', 'Start an ImageKit bulk job to rename a folder and optionally purge old cached URLs.', '/v1/bulkJobs/renameFolder', 'POST', ['folderPath', 'newFolderName', 'purgeCache'])

const getBulkJobStatusAction = createAction({
  name: 'get_bulk_job_status',
  displayName: 'Get Bulk Job Status',
  description: 'Get status for copy, move, or rename folder bulk jobs.',
  requireAuth: true,
  props: { jobId: Property.ShortText({ displayName: 'Job ID', required: true }) },
  async run(context) {
    return imagekitRequest(context.auth, `/v1/bulkJobs/${encodeSegment((context.propsValue as JsonRecord).jobId, 'Job ID')}`)
  },
})

const purgeCacheAction = createAction({
  name: 'purge_cache',
  displayName: 'Purge Cache',
  description: 'Purge CDN and ImageKit internal cache for one full file URL.',
  requireAuth: true,
  props: { url: Property.ShortText({ displayName: 'File URL', required: true }) },
  async run(context) {
    return imagekitRequest(context.auth, '/v1/files/purge', 'POST', { body: { url: (context.propsValue as JsonRecord).url } })
  },
})

const getPurgeStatusAction = createAction({
  name: 'get_purge_status',
  displayName: 'Get Purge Status',
  description: 'Get status for an ImageKit purge request.',
  requireAuth: true,
  props: { requestId: Property.ShortText({ displayName: 'Request ID', required: true }) },
  async run(context) {
    return imagekitRequest(context.auth, `/v1/files/purge/${encodeSegment((context.propsValue as JsonRecord).requestId, 'Request ID')}`)
  },
})

const getFileMetadataAction = createAction({
  name: 'get_file_metadata',
  displayName: 'Get File Metadata',
  description: 'Get EXIF, pHash, and embedded metadata for an uploaded ImageKit file.',
  requireAuth: true,
  props: { fileId: Property.ShortText({ displayName: 'File ID', required: true }) },
  async run(context) {
    return imagekitRequest(context.auth, `/v1/files/${encodeSegment((context.propsValue as JsonRecord).fileId, 'File ID')}/metadata`)
  },
})

const getRemoteUrlMetadataAction = createAction({
  name: 'get_remote_url_metadata',
  displayName: 'Get Remote URL Metadata',
  description: 'Get metadata from an ImageKit-powered remote URL.',
  requireAuth: true,
  props: { url: Property.ShortText({ displayName: 'Remote URL', required: true }) },
  async run(context) {
    return imagekitRequest(context.auth, '/v1/metadata', 'GET', { query: { url: (context.propsValue as JsonRecord).url } })
  },
})

const listCustomMetadataFieldsAction = createAction({
  name: 'list_custom_metadata_fields',
  displayName: 'List Custom Metadata Fields',
  description: 'List ImageKit custom metadata field definitions.',
  requireAuth: true,
  props: {
    includeDeleted: Property.Checkbox({ displayName: 'Include Deleted', required: false }),
    folderPath: Property.ShortText({ displayName: 'Folder Path', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return imagekitRequest(context.auth, '/v1/customMetadataFields', 'GET', {
      query: cleanObject({ includeDeleted: props.includeDeleted, folderPath: props.folderPath }),
    })
  },
})

const createCustomMetadataFieldAction = createAction({
  name: 'create_custom_metadata_field',
  displayName: 'Create Custom Metadata Field',
  description: 'Create an ImageKit custom metadata field definition from the official schema payload.',
  requireAuth: true,
  props: { body: Property.Json({ displayName: 'Field Payload', required: true }) },
  async run(context) {
    return imagekitRequest(context.auth, '/v1/customMetadataFields', 'POST', { body: jsonObject((context.propsValue as JsonRecord).body, 'Field Payload') })
  },
})

const updateCustomMetadataFieldAction = createAction({
  name: 'update_custom_metadata_field',
  displayName: 'Update Custom Metadata Field',
  description: 'Update an ImageKit custom metadata field label or schema.',
  requireAuth: true,
  props: {
    fieldId: Property.ShortText({ displayName: 'Field ID', required: true }),
    body: Property.Json({ displayName: 'Field Update Payload', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return imagekitRequest(context.auth, `/v1/customMetadataFields/${encodeSegment(props.fieldId, 'Field ID')}`, 'PATCH', { body: jsonObject(props.body, 'Field Update Payload') })
  },
})

const deleteCustomMetadataFieldAction = createAction({
  name: 'delete_custom_metadata_field',
  displayName: 'Delete Custom Metadata Field',
  description: 'Delete an ImageKit custom metadata field definition. Requires exact field ID confirmation.',
  requireAuth: true,
  props: {
    fieldId: Property.ShortText({ displayName: 'Field ID', required: true }),
    confirmFieldId: Property.ShortText({ displayName: 'Confirm Field ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    if (props.confirmFieldId !== props.fieldId) throw new Error('Confirm Field ID must exactly match Field ID.')
    return imagekitRequest(context.auth, `/v1/customMetadataFields/${encodeSegment(props.fieldId, 'Field ID')}`, 'DELETE')
  },
})

const listSavedExtensionsAction = createAction({
  name: 'list_saved_extensions',
  displayName: 'List Saved Extensions',
  description: 'List ImageKit saved extension configurations for reusable AI and transformation tasks.',
  requireAuth: true,
  props: {},
  async run(context) {
    return imagekitRequest(context.auth, '/v1/saved-extensions')
  },
})

const createSavedExtensionAction = createAction({
  name: 'create_saved_extension',
  displayName: 'Create Saved Extension',
  description: 'Create an ImageKit saved extension configuration.',
  requireAuth: true,
  props: { body: Property.Json({ displayName: 'Extension Payload', required: true }) },
  async run(context) {
    return imagekitRequest(context.auth, '/v1/saved-extensions', 'POST', { body: jsonObject((context.propsValue as JsonRecord).body, 'Extension Payload') })
  },
})

const getSavedExtensionAction = createAction({
  name: 'get_saved_extension',
  displayName: 'Get Saved Extension',
  description: 'Get one ImageKit saved extension configuration.',
  requireAuth: true,
  props: { extensionId: Property.ShortText({ displayName: 'Extension ID', required: true }) },
  async run(context) {
    return imagekitRequest(context.auth, `/v1/saved-extensions/${encodeSegment((context.propsValue as JsonRecord).extensionId, 'Extension ID')}`)
  },
})

const updateSavedExtensionAction = createAction({
  name: 'update_saved_extension',
  displayName: 'Update Saved Extension',
  description: 'Update an ImageKit saved extension configuration.',
  requireAuth: true,
  props: {
    extensionId: Property.ShortText({ displayName: 'Extension ID', required: true }),
    body: Property.Json({ displayName: 'Extension Update Payload', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return imagekitRequest(context.auth, `/v1/saved-extensions/${encodeSegment(props.extensionId, 'Extension ID')}`, 'PATCH', { body: jsonObject(props.body, 'Extension Update Payload') })
  },
})

const deleteSavedExtensionAction = createAction({
  name: 'delete_saved_extension',
  displayName: 'Delete Saved Extension',
  description: 'Delete an ImageKit saved extension configuration. Requires exact extension ID confirmation.',
  requireAuth: true,
  props: {
    extensionId: Property.ShortText({ displayName: 'Extension ID', required: true }),
    confirmExtensionId: Property.ShortText({ displayName: 'Confirm Extension ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    if (props.confirmExtensionId !== props.extensionId) throw new Error('Confirm Extension ID must exactly match Extension ID.')
    return imagekitRequest(context.auth, `/v1/saved-extensions/${encodeSegment(props.extensionId, 'Extension ID')}`, 'DELETE')
  },
})

const getAccountUsageAction = createAction({
  name: 'get_account_usage',
  displayName: 'Get Account Usage',
  description: 'Get ImageKit account usage information.',
  requireAuth: true,
  props: {},
  async run(context) {
    return imagekitRequest(context.auth, '/v1/accounts/usage')
  },
})

function accountResourceAction(config: {
  name: string
  displayName: string
  description: string
  resource: 'origins' | 'url-endpoints'
  method: ImageKitMethod
  body?: boolean
  destructive?: boolean
}) {
  const props: Record<string, any> = {}
  if (config.method === 'GET' || config.method === 'PUT' || config.method === 'DELETE') {
    props.id = Property.ShortText({ displayName: 'ID', required: true })
  }
  if (config.body) props.body = Property.Json({ displayName: 'Payload', required: true })
  if (config.destructive) props.confirmId = Property.ShortText({ displayName: 'Confirm ID', required: true })
  return createAction({
    name: config.name,
    displayName: config.displayName,
    description: config.description,
    requireAuth: true,
    props,
    async run(context) {
      const props = context.propsValue as JsonRecord
      if (config.destructive && props.confirmId !== props.id) throw new Error('Confirm ID must exactly match ID.')
      const path = `/v1/accounts/${config.resource}${props.id ? `/${encodeSegment(props.id, 'ID')}` : ''}`
      return imagekitRequest(context.auth, path, config.method, config.body ? { body: jsonObject(props.body, 'Payload') } : {})
    },
  })
}

const listOriginsAction = accountResourceAction({ name: 'list_origins', displayName: 'List Origins', description: 'List beta ImageKit account origins.', resource: 'origins', method: 'GET' })
const createOriginAction = accountResourceAction({ name: 'create_origin', displayName: 'Create Origin', description: 'Create a beta ImageKit account origin from the official origin payload.', resource: 'origins', method: 'POST', body: true })
const getOriginAction = accountResourceAction({ name: 'get_origin', displayName: 'Get Origin', description: 'Get one beta ImageKit account origin.', resource: 'origins', method: 'GET' })
const updateOriginAction = accountResourceAction({ name: 'update_origin', displayName: 'Update Origin', description: 'Update a beta ImageKit account origin.', resource: 'origins', method: 'PUT', body: true })
const deleteOriginAction = accountResourceAction({ name: 'delete_origin', displayName: 'Delete Origin', description: 'Delete a beta ImageKit account origin. Requires exact ID confirmation.', resource: 'origins', method: 'DELETE', destructive: true })
const listUrlEndpointsAction = accountResourceAction({ name: 'list_url_endpoints', displayName: 'List URL Endpoints', description: 'List beta ImageKit account URL endpoints.', resource: 'url-endpoints', method: 'GET' })
const createUrlEndpointAction = accountResourceAction({ name: 'create_url_endpoint', displayName: 'Create URL Endpoint', description: 'Create a beta ImageKit URL endpoint from the official endpoint payload.', resource: 'url-endpoints', method: 'POST', body: true })
const getUrlEndpointAction = accountResourceAction({ name: 'get_url_endpoint', displayName: 'Get URL Endpoint', description: 'Get one beta ImageKit URL endpoint.', resource: 'url-endpoints', method: 'GET' })
const updateUrlEndpointAction = accountResourceAction({ name: 'update_url_endpoint', displayName: 'Update URL Endpoint', description: 'Update a beta ImageKit URL endpoint.', resource: 'url-endpoints', method: 'PUT', body: true })
const deleteUrlEndpointAction = accountResourceAction({ name: 'delete_url_endpoint', displayName: 'Delete URL Endpoint', description: 'Delete a beta ImageKit URL endpoint. Requires exact ID confirmation.', resource: 'url-endpoints', method: 'DELETE', destructive: true })

const buildDeliveryUrlAction = createAction({
  name: 'build_delivery_url',
  displayName: 'Build Delivery URL',
  description: 'Build an ImageKit delivery URL with optional transformation, query parameters, and signed URL parameters.',
  requireAuth: true,
  props: {
    urlEndpoint: Property.ShortText({ displayName: 'URL Endpoint', description: 'Example: https://ik.imagekit.io/your_id. Defaults to the connection URL endpoint when configured.', required: false }),
    src: Property.ShortText({ displayName: 'Source Path Or URL', required: true }),
    transformation: Property.ShortText({ displayName: 'Transformation String', description: 'Example: w-600,h-400,c-at_max', required: false }),
    transformationPosition: Property.StaticDropdown({
      displayName: 'Transformation Position',
      required: false,
      defaultValue: 'path',
      options: { options: [{ label: 'Path', value: 'path' }, { label: 'Query', value: 'query' }] },
    }),
    queryParameters: Property.Json({ displayName: 'Query Parameters', required: false }),
    signed: Property.Checkbox({ displayName: 'Signed', required: false }),
    expiresIn: Property.Number({ displayName: 'Expires In Seconds', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const auth = getAuth(context.auth)
    const urlEndpoint = requiredString(props.urlEndpoint || auth.urlEndpoint, 'URL Endpoint').replace(/\/+$/, '')
    const src = requiredString(props.src, 'Source Path Or URL')
    const transformation = String(props.transformation ?? '').trim()
    const position = String(props.transformationPosition ?? 'path')
    const baseUrl = /^https?:\/\//i.test(src)
      ? new URL(src)
      : new URL(`${urlEndpoint}${deliveryPath(src, transformation, position)}`)
    if (transformation && position === 'query') baseUrl.searchParams.set('tr', transformation)
    for (const [key, value] of Object.entries(jsonObject(props.queryParameters, 'Query Parameters'))) {
      if (hasValue(value)) baseUrl.searchParams.set(key, String(value))
    }
    const signed = props.signed === true || (typeof props.expiresIn === 'number' && props.expiresIn > 0)
    const url = signed ? await signedDeliveryUrl(context.auth, baseUrl, urlEndpoint, props.expiresIn as number | undefined) : baseUrl.toString()
    return { url }
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Call a bounded ImageKit /v1, /api/v1, or /api/v2 endpoint with the stored private API key. Mutations require confirmation.',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'GET',
      options: { options: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map(value => ({ label: value, value })) },
    }),
    path: Property.ShortText({ displayName: 'API Path', required: true }),
    query: Property.Json({ displayName: 'Query Parameters', required: false }),
    body: Property.Json({ displayName: 'JSON Body', required: false }),
    confirmMutation: Property.Checkbox({ displayName: 'Confirm Mutation', description: 'Required for POST, PUT, PATCH, and DELETE.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const method = String(props.method ?? 'GET').toUpperCase() as ImageKitMethod
    if (MUTATION_METHODS.has(method) && props.confirmMutation !== true) throw new Error('Confirm Mutation is required for mutating custom API calls.')
    const path = guardedPath(props.path)
    return imagekitRequest(context.auth, path, method, {
      upload: path.startsWith('/api/'),
      query: jsonObject(props.query, 'Query Parameters'),
      body: method === 'GET' ? undefined : jsonObject(props.body, 'JSON Body'),
    })
  },
})

function itemId(item: unknown): string {
  if (!isRecord(item)) return ''
  return String(item.fileId ?? item.folderId ?? item.id ?? item.url ?? item.name ?? '')
}

function itemUpdatedAt(item: unknown): string {
  if (!isRecord(item)) return ''
  return String(item.updatedAt ?? item.updated_at ?? item.createdAt ?? item.created_at ?? '')
}

function pollingListTrigger(config: { name: string; displayName: string; description: string; type: string; storeKey: string; sampleData: JsonRecord }) {
  return createTrigger({
    name: config.name,
    displayName: config.displayName,
    description: config.description,
    type: TriggerStrategy.POLLING,
    requireAuth: true,
    props: {
      path: Property.ShortText({ displayName: 'Path', required: false }),
      searchQuery: Property.LongText({ displayName: 'Search Query', required: false }),
      limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    },
    sampleData: config.sampleData,
    async onEnable(context) {
      const items = await listAssets(context.auth, { ...context.propsValue as JsonRecord, type: config.type })
      await context.store.put(config.storeKey, JSON.stringify(items.map(itemId).filter(Boolean)))
    },
    async onDisable(context) {
      await context.store.delete(config.storeKey)
    },
    async test(context) {
      return listAssets(context.auth, { ...context.propsValue as JsonRecord, type: config.type, limit: 5 })
    },
    async run(context) {
      const items = await listAssets(context.auth, { ...context.propsValue as JsonRecord, type: config.type })
      const seen = new Set(JSON.parse(((await context.store.get(config.storeKey)) as string | null) ?? '[]') as string[])
      const fresh = items.filter(item => {
        const id = itemId(item)
        return id && !seen.has(id)
      })
      for (const item of items) {
        const id = itemId(item)
        if (id) seen.add(id)
      }
      await context.store.put(config.storeKey, JSON.stringify([...seen].slice(-2000)))
      return fresh
    },
  })
}

const newFileTrigger = pollingListTrigger({
  name: 'new_file',
  displayName: 'New File',
  description: 'Triggers when a new ImageKit file appears in the media library search/list result.',
  type: 'file',
  storeKey: 'imagekitNewFileIds',
  sampleData: { fileId: 'file_123', name: 'campaign.jpg', url: 'https://ik.imagekit.io/demo/campaign.jpg' },
})

const newFolderTrigger = pollingListTrigger({
  name: 'new_folder',
  displayName: 'New Folder',
  description: 'Triggers when a new ImageKit folder appears in the media library search/list result.',
  type: 'folder',
  storeKey: 'imagekitNewFolderIds',
  sampleData: { folderId: 'folder_123', name: 'campaigns', folderPath: '/campaigns' },
})

const fileUpdatedTrigger = createTrigger({
  name: 'file_updated',
  displayName: 'File Updated',
  description: 'Triggers when an existing ImageKit file has a changed updated timestamp in the media library result.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    path: Property.ShortText({ displayName: 'Path', required: false }),
    searchQuery: Property.LongText({ displayName: 'Search Query', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
  },
  sampleData: { fileId: 'file_123', name: 'campaign.jpg', updatedAt: '2026-06-30T00:00:00.000Z' },
  async onEnable(context) {
    const items = await listAssets(context.auth, { ...context.propsValue as JsonRecord, type: 'file' })
    const state = Object.fromEntries(items.map(item => [itemId(item), itemUpdatedAt(item)]).filter(([id]) => id))
    await context.store.put('imagekitFileUpdatedMap', JSON.stringify(state))
  },
  async onDisable(context) {
    await context.store.delete('imagekitFileUpdatedMap')
  },
  async test(context) {
    return listAssets(context.auth, { ...context.propsValue as JsonRecord, type: 'file', limit: 5 })
  },
  async run(context) {
    const previous = JSON.parse(((await context.store.get('imagekitFileUpdatedMap')) as string | null) ?? '{}') as Record<string, string>
    const items = await listAssets(context.auth, { ...context.propsValue as JsonRecord, type: 'file' })
    const next: Record<string, string> = {}
    const changed: unknown[] = []
    for (const item of items) {
      const id = itemId(item)
      if (!id) continue
      const updated = itemUpdatedAt(item)
      next[id] = updated
      if (previous[id] && previous[id] !== updated) changed.push(item)
    }
    await context.store.put('imagekitFileUpdatedMap', JSON.stringify(next))
    return changed
  },
})

const usageChangedTrigger = createTrigger({
  name: 'usage_changed',
  displayName: 'Usage Changed',
  description: 'Triggers when ImageKit account usage response changes.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: { mediaLibraryStorageBytes: 1024 },
  async onEnable(context) {
    await context.store.put('imagekitUsageSnapshot', JSON.stringify(await imagekitRequest(context.auth, '/v1/accounts/usage')))
  },
  async onDisable(context) {
    await context.store.delete('imagekitUsageSnapshot')
  },
  async test(context) {
    return [await imagekitRequest(context.auth, '/v1/accounts/usage')]
  },
  async run(context) {
    const current = await imagekitRequest(context.auth, '/v1/accounts/usage')
    const previous = ((await context.store.get('imagekitUsageSnapshot')) as string | null) ?? ''
    const next = JSON.stringify(current)
    await context.store.put('imagekitUsageSnapshot', next)
    return previous && previous !== next ? [current] : []
  },
})

const bulkJobCompletedTrigger = createTrigger({
  name: 'bulk_job_completed',
  displayName: 'Bulk Job Completed',
  description: 'Triggers when a watched ImageKit folder bulk job reaches Completed or Partial success.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: { jobId: Property.ShortText({ displayName: 'Job ID', required: true }) },
  sampleData: { jobId: 'job_123', type: 'COPY_FOLDER', status: 'Completed' },
  async onEnable(context) {
    const props = context.propsValue as JsonRecord
    const status = await imagekitRequest(context.auth, `/v1/bulkJobs/${encodeSegment(props.jobId, 'Job ID')}`)
    await context.store.put('imagekitBulkJobStatus', JSON.stringify(status))
  },
  async onDisable(context) {
    await context.store.delete('imagekitBulkJobStatus')
  },
  async test(context) {
    const props = context.propsValue as JsonRecord
    return [await imagekitRequest(context.auth, `/v1/bulkJobs/${encodeSegment(props.jobId, 'Job ID')}`)]
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const current = await imagekitRequest(context.auth, `/v1/bulkJobs/${encodeSegment(props.jobId, 'Job ID')}`)
    const previous = jsonObject((await context.store.get('imagekitBulkJobStatus')) as string | null, 'Stored Bulk Job Status')
    await context.store.put('imagekitBulkJobStatus', JSON.stringify(current))
    const status = isRecord(current) ? String(current.status ?? '').toLowerCase() : ''
    const oldStatus = String(previous.status ?? '').toLowerCase()
    return status && status !== oldStatus && (status.includes('completed') || status.includes('partial')) ? [current] : []
  },
})

function webhookEventType(body: JsonRecord): string {
  const type = body.type ?? body.event ?? body.eventType
  return typeof type === 'string' ? type : ''
}

async function filteredWebhookEvents(context: any, defaultEventTypes?: string[]) {
  const props = context.propsValue as {
    eventTypes?: string
    requireValidSignature?: boolean
    webhookSecret?: string
  }
  const body = webhookBody(context)
  const headers = isRecord(context.payload?.headers) ? context.payload.headers : undefined
  const rawBody = rawWebhookBody(context, body)
  const signatureVerified = await verifyImageKitWebhook(context.auth, headers, rawBody, props.webhookSecret)
  if (props.requireValidSignature && signatureVerified !== true) {
    throw new Error('ImageKit webhook signature verification failed or raw body was unavailable.')
  }
  const eventType = webhookEventType(body)
  const allowed = stringList(props.eventTypes, 'Event Types')
  const filters = allowed.length ? allowed : defaultEventTypes
  if (filters?.length && !filters.includes(eventType)) return []
  return [{
    ...body,
    _event_type: eventType,
    _webhook_id: headerValue(headers, 'webhook-id'),
    _webhook_timestamp: headerValue(headers, 'webhook-timestamp'),
    _signature_header_present: Boolean(headerValue(headers, 'webhook-signature') || headerValue(headers, 'x-ik-signature')),
    ...(signatureVerified !== undefined ? { _signature_verified: signatureVerified } : {}),
  }]
}

function imagekitWebhookTrigger(name: string, displayName: string, description: string, eventTypes?: string[]) {
  return createTrigger({
    name,
    displayName,
    description,
    type: TriggerStrategy.WEBHOOK,
    requireAuth: true,
    props: {
      eventTypes: Property.ShortText({ displayName: 'Event Types CSV or JSON Array', description: 'Optional ImageKit event type filter. Leave blank for the typed default.', required: false }),
      requireValidSignature: Property.Checkbox({ displayName: 'Require Valid Signature', required: false, defaultValue: false }),
      webhookSecret: Property.ShortText({ displayName: 'Webhook Secret Override', description: 'Optional whsec_ secret from ImageKit. Defaults to the connection webhook secret.', required: false }),
    },
    sampleData: {
      type: eventTypes?.[0] ?? 'file.created',
      created_at: '2026-06-30T00:00:00.000Z',
      data: { fileId: 'file_123', name: 'campaign.jpg' },
      _signature_verified: true,
    },
    async onEnable(context) {
      await context.store.put(`${name}:webhookUrl`, context.webhookUrl)
    },
    async onDisable(context) {
      await context.store.delete(`${name}:webhookUrl`)
    },
    async run(context) {
      return filteredWebhookEvents(context, eventTypes)
    },
  })
}

const webhookEventReceivedTrigger = imagekitWebhookTrigger(
  'webhook_event_received',
  'Webhook Event Received',
  'Receive any manually configured ImageKit webhook event and verify the Standard Webhooks signature when configured.',
)

const fileCreatedWebhookTrigger = imagekitWebhookTrigger('file_created_webhook', 'File Created Webhook', 'Receive ImageKit file.created webhook events.', ['file.created'])
const fileUpdatedWebhookTrigger = imagekitWebhookTrigger('file_updated_webhook', 'File Updated Webhook', 'Receive ImageKit file.updated webhook events.', ['file.updated'])
const fileDeletedWebhookTrigger = imagekitWebhookTrigger('file_deleted_webhook', 'File Deleted Webhook', 'Receive ImageKit file.deleted webhook events.', ['file.deleted'])
const fileVersionCreatedWebhookTrigger = imagekitWebhookTrigger('file_version_created_webhook', 'File Version Created Webhook', 'Receive ImageKit file-version.created webhook events.', ['file-version.created'])
const fileVersionDeletedWebhookTrigger = imagekitWebhookTrigger('file_version_deleted_webhook', 'File Version Deleted Webhook', 'Receive ImageKit file-version.deleted webhook events.', ['file-version.deleted'])
const uploadPreTransformSuccessWebhookTrigger = imagekitWebhookTrigger('upload_pre_transform_success_webhook', 'Upload Pre-Transform Success Webhook', 'Receive ImageKit upload.pre-transform.success webhook events.', ['upload.pre-transform.success'])
const uploadPreTransformErrorWebhookTrigger = imagekitWebhookTrigger('upload_pre_transform_error_webhook', 'Upload Pre-Transform Error Webhook', 'Receive ImageKit upload.pre-transform.error webhook events.', ['upload.pre-transform.error'])
const uploadPostTransformSuccessWebhookTrigger = imagekitWebhookTrigger('upload_post_transform_success_webhook', 'Upload Post-Transform Success Webhook', 'Receive ImageKit upload.post-transform.success webhook events.', ['upload.post-transform.success'])
const uploadPostTransformErrorWebhookTrigger = imagekitWebhookTrigger('upload_post_transform_error_webhook', 'Upload Post-Transform Error Webhook', 'Receive ImageKit upload.post-transform.error webhook events.', ['upload.post-transform.error'])
const videoTransformationAcceptedWebhookTrigger = imagekitWebhookTrigger('video_transformation_accepted_webhook', 'Video Transformation Accepted Webhook', 'Receive ImageKit video.transformation.accepted webhook events.', ['video.transformation.accepted'])
const videoTransformationReadyWebhookTrigger = imagekitWebhookTrigger('video_transformation_ready_webhook', 'Video Transformation Ready Webhook', 'Receive ImageKit video.transformation.ready webhook events.', ['video.transformation.ready'])
const videoTransformationErrorWebhookTrigger = imagekitWebhookTrigger('video_transformation_error_webhook', 'Video Transformation Error Webhook', 'Receive ImageKit video.transformation.error webhook events.', ['video.transformation.error'])

export const imagekit = createPiece({
  displayName: 'ImageKit',
  description: 'Manage ImageKit uploads, DAM assets, folders, metadata, extensions, cache purge, delivery URLs, and account endpoints.',
  auth: PieceAuth.CustomAuth({
    required: true,
    description: 'ImageKit private API key for Basic auth. Optional URL endpoint is used by delivery URL helpers; optional webhook secret verifies Standard Webhooks deliveries.',
    props: {
      privateKey: PieceAuth.SecretText({ displayName: 'Private API Key', description: 'ImageKit private API key.', required: true }),
      urlEndpoint: Property.ShortText({ displayName: 'Default URL Endpoint', description: 'Example: https://ik.imagekit.io/your_id', required: false }),
      publicKey: Property.ShortText({ displayName: 'Public API Key', description: 'Optional public key for client-upload workflows and reference.', required: false }),
      webhookSecret: PieceAuth.SecretText({ displayName: 'Webhook Secret', description: 'Optional whsec_ secret for ImageKit Standard Webhooks verification.', required: false }),
    },
  }),
  minimumSupportedRelease: '0.30.0',
  logoUrl: 'https://cdn.activepieces.com/pieces/imagekit.png',
  categories: [PieceCategory.CONTENT_AND_FILES, PieceCategory.DEVELOPER_TOOLS],
  authors: ['weavz'],
  actions: [
    ...mainCompatActions,
    uploadFileAction,
    uploadFileV2Action,
    listFilesAction,
    listAssetsAction,
    getFileDetailsAction,
    updateFileDetailsAction,
    deleteFileAction,
    bulkDeleteFilesAction,
    copyFileAction,
    moveFileAction,
    renameFileAction,
    listFileVersionsAction,
    getFileVersionDetailsAction,
    deleteFileVersionAction,
    restoreFileVersionAction,
    addTagsBulkAction,
    removeTagsBulkAction,
    removeAiTagsBulkAction,
    createFolderAction,
    deleteFolderAction,
    copyFolderAction,
    moveFolderAction,
    renameFolderAction,
    getBulkJobStatusAction,
    purgeCacheAction,
    getPurgeStatusAction,
    getFileMetadataAction,
    getRemoteUrlMetadataAction,
    listCustomMetadataFieldsAction,
    createCustomMetadataFieldAction,
    updateCustomMetadataFieldAction,
    deleteCustomMetadataFieldAction,
    listSavedExtensionsAction,
    createSavedExtensionAction,
    getSavedExtensionAction,
    updateSavedExtensionAction,
    deleteSavedExtensionAction,
    getAccountUsageAction,
    listOriginsAction,
    createOriginAction,
    getOriginAction,
    updateOriginAction,
    deleteOriginAction,
    listUrlEndpointsAction,
    createUrlEndpointAction,
    getUrlEndpointAction,
    updateUrlEndpointAction,
    deleteUrlEndpointAction,
    buildDeliveryUrlAction,
    customApiCallAction,
  ],
  triggers: [
    webhookEventReceivedTrigger,
    fileCreatedWebhookTrigger,
    fileUpdatedWebhookTrigger,
    fileDeletedWebhookTrigger,
    fileVersionCreatedWebhookTrigger,
    fileVersionDeletedWebhookTrigger,
    uploadPreTransformSuccessWebhookTrigger,
    uploadPreTransformErrorWebhookTrigger,
    uploadPostTransformSuccessWebhookTrigger,
    uploadPostTransformErrorWebhookTrigger,
    videoTransformationAcceptedWebhookTrigger,
    videoTransformationReadyWebhookTrigger,
    videoTransformationErrorWebhookTrigger,
    newFileTrigger,
    fileUpdatedTrigger,
    newFolderTrigger,
    usageChangedTrigger,
    bulkJobCompletedTrigger,
  ],
})
