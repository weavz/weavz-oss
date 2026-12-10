import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthPropsWithLegacySecret } from '../auth-helpers'
import { resolveFileInput } from '../file-inputs'

type UploadcareMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
type JsonRecord = Record<string, unknown>
type UploadcareAuth = {
  publicKey: string
  secretKey: string
  webhookSigningSecret?: string
  deliverySigningSecret?: string
  cdnBaseUrl?: string
  useSimpleAuth?: boolean
}

const REST_BASE_URL = 'https://api.uploadcare.com'
const UPLOAD_BASE_URL = 'https://upload.uploadcare.com'
const REST_ACCEPT = 'application/vnd.uploadcare-v0.7+json'
const MUTATION_METHODS = new Set<UploadcareMethod>(['POST', 'PUT', 'PATCH', 'DELETE'])
const WEBHOOK_EVENTS = ['file.uploaded', 'file.infected', 'file.stored', 'file.deleted', 'file.info_updated']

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

function getAuth(auth: unknown): UploadcareAuth {
  const value = customAuthPropsWithLegacySecret<UploadcareAuth>(
    auth,
    secretKey => ({ publicKey: '', secretKey }),
    'Uploadcare authentication',
  )
  value.publicKey = requiredString(value.publicKey, 'Uploadcare public key')
  value.secretKey = requiredString(value.secretKey, 'Uploadcare secret key')
  return value
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes).map(byte => byte.toString(16).padStart(2, '0')).join('')
}

function hexToBytes(hex: string): Uint8Array {
  const cleaned = hex.trim().replace(/^0x/, '')
  if (cleaned.length % 2 !== 0 || /[^a-f0-9]/i.test(cleaned)) {
    throw new Error('Hex secret must contain an even number of hexadecimal characters.')
  }
  const bytes = new Uint8Array(cleaned.length / 2)
  for (let index = 0; index < cleaned.length; index += 2) bytes[index / 2] = Number.parseInt(cleaned.slice(index, index + 2), 16)
  return bytes
}

function md5Hex(text: string): string {
  const bytes = new TextEncoder().encode(text)
  const oneByteLength = bytes.length + 1
  const zeroPadLength = oneByteLength % 64 <= 56 ? 56 - (oneByteLength % 64) : 120 - (oneByteLength % 64)
  const data = new Uint8Array(oneByteLength + zeroPadLength + 8)
  data.set(bytes)
  data[bytes.length] = 0x80
  let bitLength = bytes.length * 8
  for (let index = 0; index < 8; index += 1) {
    data[oneByteLength + zeroPadLength + index] = bitLength & 0xff
    bitLength = Math.floor(bitLength / 256)
  }
  let a0 = 0x67452301
  let b0 = 0xefcdab89 | 0
  let c0 = 0x98badcfe | 0
  let d0 = 0x10325476
  const shifts = [7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21]
  const constants = Array.from({ length: 64 }, (_, index) => Math.floor(Math.abs(Math.sin(index + 1)) * 0x100000000) | 0)
  const add32 = (left: number, right: number) => (left + right) | 0
  const rotate = (value: number, shift: number) => (value << shift) | (value >>> (32 - shift))
  for (let offset = 0; offset < data.length; offset += 64) {
    const words: number[] = []
    for (let index = 0; index < 16; index += 1) {
      const base = offset + index * 4
      words[index] = data[base] | (data[base + 1] << 8) | (data[base + 2] << 16) | (data[base + 3] << 24)
    }
    let a = a0
    let b = b0
    let c = c0
    let d = d0
    for (let index = 0; index < 64; index += 1) {
      let f = 0
      let g = 0
      if (index < 16) {
        f = (b & c) | (~b & d)
        g = index
      } else if (index < 32) {
        f = (d & b) | (~d & c)
        g = (5 * index + 1) % 16
      } else if (index < 48) {
        f = b ^ c ^ d
        g = (3 * index + 5) % 16
      } else {
        f = c ^ (b | ~d)
        g = (7 * index) % 16
      }
      const nextD = d
      d = c
      c = b
      b = add32(b, rotate(add32(add32(a, f), add32(constants[index], words[g])), shifts[index]))
      a = nextD
    }
    a0 = add32(a0, a)
    b0 = add32(b0, b)
    c0 = add32(c0, c)
    d0 = add32(d0, d)
  }
  const wordHex = (word: number) => [0, 8, 16, 24].map(shift => ((word >>> shift) & 0xff).toString(16).padStart(2, '0')).join('')
  return `${wordHex(a0)}${wordHex(b0)}${wordHex(c0)}${wordHex(d0)}`
}

async function hmacHex(secret: string | Uint8Array, data: string, hash: 'SHA-1' | 'SHA-256'): Promise<string> {
  const keyBytes = typeof secret === 'string' ? new TextEncoder().encode(secret) : secret
  const key = await crypto.subtle.importKey('raw', keyBytes, { name: 'HMAC', hash }, false, ['sign'])
  const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(data))
  return bytesToHex(new Uint8Array(signature))
}

async function uploadSignature(secretKey: string, expire: number): Promise<string> {
  return hmacHex(secretKey, String(expire), 'SHA-256')
}

async function restHeaders(auth: UploadcareAuth, method: UploadcareMethod, uri: string, contentType: string, bodyText: string): Promise<Record<string, string>> {
  const headers: Record<string, string> = {
    Accept: REST_ACCEPT,
    'Content-Type': contentType,
  }
  if (auth.useSimpleAuth) {
    headers.Authorization = `Uploadcare.Simple ${auth.publicKey}:${auth.secretKey}`
    return headers
  }
  const date = new Date().toUTCString()
  const signString = [method, md5Hex(bodyText), contentType, date, uri].join('\n')
  const signature = await hmacHex(auth.secretKey, signString, 'SHA-1')
  headers.Date = date
  headers.Authorization = `Uploadcare ${auth.publicKey}:${signature}`
  return headers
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

function errorMessage(payload: unknown): string {
  if (isRecord(payload)) {
    const value = payload.detail ?? payload.message ?? payload.error ?? payload.body
    if (typeof value === 'string') return value
  }
  return typeof payload === 'string' ? payload : JSON.stringify(payload)
}

function formBody(values: JsonRecord): URLSearchParams {
  const body = new URLSearchParams()
  for (const [key, value] of Object.entries(values)) {
    if (!hasValue(value)) continue
    if (Array.isArray(value)) {
      for (const item of value) {
        if (hasValue(item)) body.append(key, String(item))
      }
      continue
    }
    if (isRecord(value)) {
      body.set(key, JSON.stringify(value))
      continue
    }
    body.set(key, String(value))
  }
  return body
}

async function restRequest(
  authValue: unknown,
  path: string,
  method: UploadcareMethod = 'GET',
  options: { query?: JsonRecord; body?: JsonRecord; form?: boolean } = {},
): Promise<unknown> {
  const auth = getAuth(authValue)
  const uri = appendQuery(path, options.query)
  const contentType = options.form ? 'application/x-www-form-urlencoded' : 'application/json'
  const bodyText = method === 'GET' || options.body === undefined ? '' : options.form ? formBody(cleanObject(options.body)).toString() : JSON.stringify(cleanObject(options.body))
  const headers = await restHeaders(auth, method, uri, contentType, bodyText)
  const response = await fetch(`${REST_BASE_URL}${uri}`, {
    method,
    redirect: 'manual',
    headers,
    ...(bodyText ? { body: bodyText } : {}),
  })
  if (!response.ok) { await response.body?.cancel().catch(() => {}); throw new Error(`Uploadcare REST API error (${response.status}).`) }
  const payload = await readResponse(response)
  return payload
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

async function signedUploadFields(auth: UploadcareAuth, props: JsonRecord): Promise<JsonRecord> {
  const signed = props.useSignedUpload === true || hasValue(props.expire)
  if (!signed) return {}
  const expire = Number(props.expire ?? Math.floor(Date.now() / 1000) + Number(props.expireInSeconds ?? 1800))
  if (!Number.isFinite(expire) || expire <= 0) throw new Error('Expire must be a Unix timestamp in seconds.')
  return {
    signature: props.signature || await uploadSignature(auth.secretKey, expire),
    expire,
  }
}

function metadataObject(value: unknown): JsonRecord {
  return jsonObject(value, 'Metadata')
}

function appendMetadata(form: FormData, metadata: JsonRecord): void {
  for (const [key, value] of Object.entries(metadata)) {
    if (hasValue(value)) form.append(`metadata[${key}]`, String(value))
  }
}

async function uploadForm(authValue: unknown, props: JsonRecord, fileRequired = true): Promise<FormData> {
  const auth = getAuth(authValue)
  const form = new FormData()
  form.append('UPLOADCARE_PUB_KEY', auth.publicKey)
  appendFormValue(form, 'UPLOADCARE_STORE', props.store ?? 'auto')
  appendFormValue(form, 'tags', stringList(props.tags, 'Tags').join(','))
  appendMetadata(form, metadataObject(props.metadata))
  for (const [key, value] of Object.entries(await signedUploadFields(auth, props))) appendFormValue(form, key, value)
  if (fileRequired) {
    const resolved = await resolveFileInput(props.file, { defaultFilename: String(props.fileName || 'uploadcare-file') })
    form.append('file', new Blob([resolved.bytes], { type: resolved.mimeType }), String(props.fileName || resolved.filename || 'uploadcare-file'))
  }
  return form
}

async function uploadRequest(path: string, form: FormData): Promise<unknown> {
  const response = await fetch(`${UPLOAD_BASE_URL}${path}`, {
    method: 'POST',
    redirect: 'manual',
    headers: { Accept: 'application/json' },
    body: form,
  })
  if (!response.ok) { await response.body?.cancel().catch(() => {}); throw new Error(`Uploadcare Upload API error (${response.status}).`) }
  const payload = await readResponse(response)
  return payload
}

function guardedRestPath(value: unknown): string {
  const raw = requiredString(value, 'API Path')
  const withoutBase = raw.startsWith(REST_BASE_URL) ? raw.slice(REST_BASE_URL.length) : raw
  const path = withoutBase.startsWith('/') ? withoutBase : `/${withoutBase}`
  if (path.includes('://') || path.includes('..')) throw new Error('API Path must be relative to Uploadcare REST API and cannot contain traversal.')
  if (!path.endsWith('/')) throw new Error('Uploadcare REST API paths must end with a trailing slash.')
  const allowedPrefixes = ['/files/', '/groups/', '/group/', '/project/', '/webhooks/', '/addons/', '/convert/']
  if (!allowedPrefixes.some(prefix => path.startsWith(prefix))) throw new Error(`API Path must start with one of: ${allowedPrefixes.join(', ')}.`)
  return path
}

function guardedUploadPath(value: unknown): string {
  const raw = requiredString(value, 'Upload API Path')
  const withoutBase = raw.startsWith(UPLOAD_BASE_URL) ? raw.slice(UPLOAD_BASE_URL.length) : raw
  const path = withoutBase.startsWith('/') ? withoutBase : `/${withoutBase}`
  if (path.includes('://') || path.includes('..')) throw new Error('Upload API Path must be relative to Uploadcare Upload API and cannot contain traversal.')
  const allowedPrefixes = ['/base/', '/multipart/start/', '/multipart/complete/', '/from_url/', '/from_url/status/', '/info/', '/group/', '/group/info/']
  if (!allowedPrefixes.some(prefix => path.startsWith(prefix))) throw new Error(`Upload API Path must start with one of: ${allowedPrefixes.join(', ')}.`)
  return path
}

const storeProp = Property.StaticDropdown({
  displayName: 'Store',
  description: 'Whether Uploadcare should store the uploaded file permanently.',
  required: false,
  defaultValue: 'auto',
  options: {
    options: [
      { label: 'Auto', value: 'auto' },
      { label: 'Store', value: '1' },
      { label: 'Temporary', value: '0' },
    ],
  },
})

const signedUploadProps = {
  useSignedUpload: Property.Checkbox({ displayName: 'Use Signed Upload', description: 'Generate and include Uploadcare signed-upload fields using the connection secret key.', required: false, defaultValue: false }),
  expireInSeconds: Property.Number({ displayName: 'Expire In Seconds', description: 'Used when Use Signed Upload is enabled and Expire is omitted.', required: false, defaultValue: 1800 }),
  expire: Property.Number({ displayName: 'Expire Unix Timestamp', description: 'Optional explicit expiration timestamp in seconds.', required: false }),
  signature: Property.ShortText({ displayName: 'Precomputed Signature', description: 'Optional Uploadcare upload signature. Leave blank to generate from the connection secret key.', required: false }),
}

const uploadFileAction = createAction({
  name: 'upload_file',
  displayName: 'Upload File',
  description: 'Upload a file directly to Uploadcare with optional store, metadata, tags, and signed-upload fields.',
  requireAuth: true,
  props: {
    file: Property.File({ displayName: 'File', description: 'File URL, data URL, base64 payload, Blob, or inline file object.', required: true }),
    fileName: Property.ShortText({ displayName: 'File Name', required: false }),
    store: storeProp,
    metadata: Property.Json({ displayName: 'Metadata', description: 'Object of metadata keys and values.', required: false }),
    tags: Property.ShortText({ displayName: 'Tags CSV or JSON Array', required: false }),
    ...signedUploadProps,
  },
  async run(context) {
    return uploadRequest('/base/', await uploadForm(context.auth, context.propsValue as JsonRecord))
  },
})

const generateSecureUploadSignatureAction = createAction({
  name: 'generate_secure_upload_signature',
  displayName: 'Generate Secure Upload Signature',
  description: 'Generate Uploadcare signed-upload fields from the connection secret key.',
  requireAuth: true,
  props: {
    expireInSeconds: Property.Number({ displayName: 'Expire In Seconds', required: false, defaultValue: 1800 }),
    expire: Property.Number({ displayName: 'Expire Unix Timestamp', description: 'Optional explicit expiration timestamp in seconds.', required: false }),
  },
  async run(context) {
    const auth = getAuth(context.auth)
    const props = context.propsValue as JsonRecord
    const expire = Number(props.expire ?? Math.floor(Date.now() / 1000) + Number(props.expireInSeconds ?? 1800))
    return {
      publicKey: auth.publicKey,
      signature: await uploadSignature(auth.secretKey, expire),
      expire,
    }
  },
})

const startMultipartUploadAction = createAction({
  name: 'start_multipart_upload',
  displayName: 'Start Multipart Upload',
  description: 'Start an Uploadcare multipart upload and return part URLs and the file UUID.',
  requireAuth: true,
  props: {
    fileName: Property.ShortText({ displayName: 'File Name', required: true }),
    size: Property.Number({ displayName: 'Size Bytes', required: true }),
    partSize: Property.Number({ displayName: 'Part Size Bytes', required: false }),
    contentType: Property.ShortText({ displayName: 'Content Type', required: false }),
    store: storeProp,
    metadata: Property.Json({ displayName: 'Metadata', required: false }),
    tags: Property.ShortText({ displayName: 'Tags CSV or JSON Array', required: false }),
    ...signedUploadProps,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const form = await uploadForm(context.auth, props, false)
    form.append('filename', requiredString(props.fileName, 'File Name'))
    form.append('size', String(props.size))
    appendFormValue(form, 'part_size', props.partSize)
    appendFormValue(form, 'content_type', props.contentType)
    return uploadRequest('/multipart/start/', form)
  },
})

const completeMultipartUploadAction = createAction({
  name: 'complete_multipart_upload',
  displayName: 'Complete Multipart Upload',
  description: 'Complete an Uploadcare multipart upload after parts have been PUT to the returned presigned URLs.',
  requireAuth: true,
  props: {
    uuid: Property.ShortText({ displayName: 'Multipart File UUID', required: true }),
  },
  async run(context) {
    const auth = getAuth(context.auth)
    const props = context.propsValue as JsonRecord
    const form = new FormData()
    form.append('UPLOADCARE_PUB_KEY', auth.publicKey)
    form.append('uuid', requiredString(props.uuid, 'Multipart File UUID'))
    return uploadRequest('/multipart/complete/', form)
  },
})

const uploadFromUrlAction = createAction({
  name: 'upload_from_url',
  displayName: 'Upload From URL',
  description: 'Ask Uploadcare to fetch a remote URL into the project.',
  requireAuth: true,
  props: {
    sourceUrl: Property.ShortText({ displayName: 'Source URL', required: true }),
    store: storeProp,
    filename: Property.ShortText({ displayName: 'File Name', required: false }),
    checkURLDuplicates: Property.Checkbox({ displayName: 'Check URL Duplicates', required: false }),
    saveURLDuplicates: Property.Checkbox({ displayName: 'Save URL Duplicates', required: false }),
    metadata: Property.Json({ displayName: 'Metadata', required: false }),
    ...signedUploadProps,
  },
  async run(context) {
    const auth = getAuth(context.auth)
    const props = context.propsValue as JsonRecord
    const form = new FormData()
    form.append('pub_key', auth.publicKey)
    form.append('source_url', requiredString(props.sourceUrl, 'Source URL'))
    appendFormValue(form, 'store', props.store ?? 'auto')
    appendFormValue(form, 'filename', props.filename)
    appendFormValue(form, 'check_URL_duplicates', props.checkURLDuplicates)
    appendFormValue(form, 'save_URL_duplicates', props.saveURLDuplicates)
    appendMetadata(form, metadataObject(props.metadata))
    for (const [key, value] of Object.entries(await signedUploadFields(auth, props))) appendFormValue(form, key, value)
    return uploadRequest('/from_url/', form)
  },
})

const getUrlUploadStatusAction = createAction({
  name: 'get_url_upload_status',
  displayName: 'Get URL Upload Status',
  description: 'Check the status of an Uploadcare upload-from-URL task.',
  requireAuth: true,
  props: {
    token: Property.ShortText({ displayName: 'Token', required: true }),
  },
  async run(context) {
    const auth = getAuth(context.auth)
    const query = new URLSearchParams({ token: requiredString((context.propsValue as JsonRecord).token, 'Token') })
    const response = await fetch(`${UPLOAD_BASE_URL}/from_url/status/?${query}`, { redirect: 'manual', headers: { Accept: 'application/json' } })
    if (!response.ok) { await response.body?.cancel().catch(() => {}); throw new Error(`Uploadcare Upload API error (${response.status}).`) }
    const payload = await readResponse(response)
    return { ...isRecord(payload) ? payload : { payload }, publicKey: auth.publicKey }
  },
})

const getUploadedFileInfoAction = createAction({
  name: 'get_uploaded_file_info',
  displayName: 'Get Uploaded File Info',
  description: 'Get information from the Upload API for an uploaded file UUID.',
  requireAuth: true,
  props: {
    uuid: Property.ShortText({ displayName: 'File UUID', required: true }),
  },
  async run(context) {
    const auth = getAuth(context.auth)
    const query = new URLSearchParams({ pub_key: auth.publicKey, file_id: requiredString((context.propsValue as JsonRecord).uuid, 'File UUID') })
    const response = await fetch(`${UPLOAD_BASE_URL}/info/?${query}`, { redirect: 'manual', headers: { Accept: 'application/json' } })
    if (!response.ok) { await response.body?.cancel().catch(() => {}); throw new Error(`Uploadcare Upload API error (${response.status}).`) }
    const payload = await readResponse(response)
    return payload
  },
})

const createUploadGroupAction = createAction({
  name: 'create_upload_group',
  displayName: 'Create Upload Group',
  description: 'Create an Uploadcare file group from file UUIDs.',
  requireAuth: true,
  props: {
    fileIds: Property.ShortText({ displayName: 'File UUIDs CSV or JSON Array', required: true }),
  },
  async run(context) {
    const auth = getAuth(context.auth)
    const form = new FormData()
    form.append('pub_key', auth.publicKey)
    for (const uuid of stringList((context.propsValue as JsonRecord).fileIds, 'File UUIDs')) form.append('files[]', uuid)
    return uploadRequest('/group/', form)
  },
})

const getUploadGroupInfoAction = createAction({
  name: 'get_upload_group_info',
  displayName: 'Get Upload Group Info',
  description: 'Get information about an Uploadcare group through the Upload API.',
  requireAuth: true,
  props: {
    groupId: Property.ShortText({ displayName: 'Group ID', required: true }),
  },
  async run(context) {
    const auth = getAuth(context.auth)
    const query = new URLSearchParams({ pub_key: auth.publicKey, group_id: requiredString((context.propsValue as JsonRecord).groupId, 'Group ID') })
    const response = await fetch(`${UPLOAD_BASE_URL}/group/info/?${query}`, { redirect: 'manual', headers: { Accept: 'application/json' } })
    if (!response.ok) { await response.body?.cancel().catch(() => {}); throw new Error(`Uploadcare Upload API error (${response.status}).`) }
    const payload = await readResponse(response)
    return payload
  },
})

function restJsonAction(config: {
  name: string
  displayName: string
  description: string
  method?: UploadcareMethod
  props?: Record<string, any>
  path: (props: JsonRecord) => string
  query?: (props: JsonRecord) => JsonRecord
  body?: (props: JsonRecord) => JsonRecord | undefined
  form?: boolean
}) {
  return createAction({
    name: config.name,
    displayName: config.displayName,
    description: config.description,
    requireAuth: true,
    props: config.props ?? {},
    async run(context) {
      const props = context.propsValue as JsonRecord
      return restRequest(context.auth, config.path(props), config.method ?? 'GET', {
        query: config.query?.(props),
        body: config.body?.(props),
        form: config.form,
      })
    },
  })
}

const listFilesAction = restJsonAction({
  name: 'list_files',
  displayName: 'List Files',
  description: 'List Uploadcare files with pagination and storage filters.',
  props: {
    removed: Property.Checkbox({ displayName: 'Removed Only', required: false }),
    stored: Property.Checkbox({ displayName: 'Stored Only', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
    ordering: Property.StaticDropdown({
      displayName: 'Ordering',
      required: false,
      defaultValue: '-datetime_uploaded',
      options: { options: [{ label: 'Newest First', value: '-datetime_uploaded' }, { label: 'Oldest First', value: 'datetime_uploaded' }] },
    }),
    from: Property.ShortText({ displayName: 'From ISO Date', required: false }),
    include: Property.ShortText({ displayName: 'Include', description: 'Optional include value such as appdata.', required: false }),
  },
  path: () => '/files/',
  query: props => cleanObject({
    removed: props.removed,
    stored: props.stored,
    limit: props.limit,
    ordering: props.ordering,
    from: props.from,
    include: props.include,
  }),
})

const searchFilesAction = restJsonAction({
  name: 'search_files',
  displayName: 'Search Files',
  description: 'Search files using Uploadcare REST file-search filters.',
  method: 'POST',
  form: true,
  props: {
    query: Property.LongText({ displayName: 'Search Query', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
    ordering: Property.ShortText({ displayName: 'Ordering', required: false }),
    removed: Property.Checkbox({ displayName: 'Removed', required: false }),
    stored: Property.Checkbox({ displayName: 'Stored', required: false }),
    additionalFields: Property.Json({ displayName: 'Additional Search Fields', required: false }),
  },
  path: () => '/files/search/',
  body: props => ({ ...jsonObject(props.additionalFields, 'Additional Search Fields'), query: props.query, limit: props.limit, ordering: props.ordering, removed: props.removed, stored: props.stored }),
})

const getFileInfoAction = restJsonAction({
  name: 'get_file_info',
  displayName: 'Get File Info',
  description: 'Get REST API information for a file UUID.',
  props: {
    uuid: Property.ShortText({ displayName: 'File UUID', required: true }),
    include: Property.ShortText({ displayName: 'Include', description: 'Optional include value such as appdata.', required: false }),
  },
  path: props => `/files/${encodeSegment(props.uuid, 'File UUID')}/`,
  query: props => cleanObject({ include: props.include }),
})

const storeFileAction = restJsonAction({
  name: 'store_file',
  displayName: 'Store File',
  description: 'Make a temporary Uploadcare file permanent.',
  method: 'PUT',
  path: props => `/files/${encodeSegment(props.uuid, 'File UUID')}/storage/`,
  props: { uuid: Property.ShortText({ displayName: 'File UUID', required: true }) },
})

const deleteFileStorageAction = restJsonAction({
  name: 'delete_file_storage',
  displayName: 'Delete File Storage',
  description: 'Remove an Uploadcare file from project storage by UUID.',
  method: 'DELETE',
  path: props => `/files/${encodeSegment(props.uuid, 'File UUID')}/storage/`,
  props: {
    uuid: Property.ShortText({ displayName: 'File UUID', required: true }),
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true }),
  },
  body: props => {
    if (props.confirmDelete !== true) throw new Error('Confirm Delete is required.')
    return undefined
  },
})

const batchStoreFilesAction = restJsonAction({
  name: 'batch_store_files',
  displayName: 'Batch Store Files',
  description: 'Store multiple temporary Uploadcare files permanently.',
  method: 'PUT',
  form: true,
  path: () => '/files/storage/',
  props: { fileIds: Property.ShortText({ displayName: 'File UUIDs CSV or JSON Array', required: true }) },
  body: props => ({ uuid: stringList(props.fileIds, 'File UUIDs') }),
})

const batchDeleteFilesAction = restJsonAction({
  name: 'batch_delete_files',
  displayName: 'Batch Delete Files',
  description: 'Delete multiple Uploadcare files from storage.',
  method: 'DELETE',
  form: true,
  path: () => '/files/storage/',
  props: {
    fileIds: Property.ShortText({ displayName: 'File UUIDs CSV or JSON Array', required: true }),
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true }),
  },
  body: props => {
    if (props.confirmDelete !== true) throw new Error('Confirm Delete is required.')
    return { uuid: stringList(props.fileIds, 'File UUIDs') }
  },
})

const createLocalCopyAction = restJsonAction({
  name: 'create_local_copy',
  displayName: 'Create Local Copy',
  description: 'Copy a file into Uploadcare local storage.',
  method: 'POST',
  form: true,
  path: () => '/files/local_copy/',
  props: {
    source: Property.ShortText({ displayName: 'Source File UUID or CDN URL', required: true }),
    store: storeProp,
    makePublic: Property.Checkbox({ displayName: 'Make Public', required: false }),
    pattern: Property.ShortText({ displayName: 'Pattern', required: false }),
  },
  body: props => cleanObject({ source: props.source, store: props.store ?? 'auto', make_public: props.makePublic, pattern: props.pattern }),
})

const createRemoteCopyAction = restJsonAction({
  name: 'create_remote_copy',
  displayName: 'Create Remote Copy',
  description: 'Copy a file to remote storage configured in Uploadcare.',
  method: 'POST',
  form: true,
  path: () => '/files/remote_copy/',
  props: {
    source: Property.ShortText({ displayName: 'Source File UUID or CDN URL', required: true }),
    target: Property.ShortText({ displayName: 'Target Storage', required: true }),
    pattern: Property.ShortText({ displayName: 'Pattern', required: false }),
    makePublic: Property.Checkbox({ displayName: 'Make Public', required: false }),
  },
  body: props => cleanObject({ source: props.source, target: props.target, pattern: props.pattern, make_public: props.makePublic }),
})

const getFileMetadataAction = restJsonAction({
  name: 'get_file_metadata',
  displayName: 'Get File Metadata',
  description: 'List all metadata keys for an Uploadcare file.',
  path: props => `/files/${encodeSegment(props.uuid, 'File UUID')}/metadata/`,
  props: { uuid: Property.ShortText({ displayName: 'File UUID', required: true }) },
})

const getMetadataKeyAction = restJsonAction({
  name: 'get_metadata_key',
  displayName: 'Get Metadata Key',
  description: 'Get a single Uploadcare file metadata value.',
  path: props => `/files/${encodeSegment(props.uuid, 'File UUID')}/metadata/${encodeSegment(props.key, 'Metadata Key')}/`,
  props: {
    uuid: Property.ShortText({ displayName: 'File UUID', required: true }),
    key: Property.ShortText({ displayName: 'Metadata Key', required: true }),
  },
})

const setMetadataKeyAction = restJsonAction({
  name: 'set_metadata_key',
  displayName: 'Set Metadata Key',
  description: 'Create or update a single Uploadcare file metadata key.',
  method: 'PUT',
  form: true,
  path: props => `/files/${encodeSegment(props.uuid, 'File UUID')}/metadata/${encodeSegment(props.key, 'Metadata Key')}/`,
  props: {
    uuid: Property.ShortText({ displayName: 'File UUID', required: true }),
    key: Property.ShortText({ displayName: 'Metadata Key', required: true }),
    value: Property.LongText({ displayName: 'Metadata Value', required: true }),
  },
  body: props => ({ value: requiredString(props.value, 'Metadata Value') }),
})

const deleteMetadataKeyAction = restJsonAction({
  name: 'delete_metadata_key',
  displayName: 'Delete Metadata Key',
  description: 'Delete a single Uploadcare file metadata key.',
  method: 'DELETE',
  path: props => `/files/${encodeSegment(props.uuid, 'File UUID')}/metadata/${encodeSegment(props.key, 'Metadata Key')}/`,
  props: {
    uuid: Property.ShortText({ displayName: 'File UUID', required: true }),
    key: Property.ShortText({ displayName: 'Metadata Key', required: true }),
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true }),
  },
  body: props => {
    if (props.confirmDelete !== true) throw new Error('Confirm Delete is required.')
    return undefined
  },
})

const getFileTagsAction = restJsonAction({
  name: 'get_file_tags',
  displayName: 'Get File Tags',
  description: 'Get Uploadcare tags for a file.',
  path: props => `/files/${encodeSegment(props.uuid, 'File UUID')}/tags/`,
  props: { uuid: Property.ShortText({ displayName: 'File UUID', required: true }) },
})

const replaceFileTagsAction = restJsonAction({
  name: 'replace_file_tags',
  displayName: 'Replace File Tags',
  description: 'Replace all tags on an Uploadcare file.',
  method: 'PUT',
  form: true,
  path: props => `/files/${encodeSegment(props.uuid, 'File UUID')}/tags/`,
  props: {
    uuid: Property.ShortText({ displayName: 'File UUID', required: true }),
    tags: Property.ShortText({ displayName: 'Tags CSV or JSON Array', required: true }),
  },
  body: props => ({ tags: stringList(props.tags, 'Tags') }),
})

const patchFileTagsAction = restJsonAction({
  name: 'patch_file_tags',
  displayName: 'Patch File Tags',
  description: 'Add and/or remove tags on an Uploadcare file.',
  method: 'PATCH',
  form: true,
  path: props => `/files/${encodeSegment(props.uuid, 'File UUID')}/tags/`,
  props: {
    uuid: Property.ShortText({ displayName: 'File UUID', required: true }),
    addTags: Property.ShortText({ displayName: 'Add Tags CSV or JSON Array', required: false }),
    removeTags: Property.ShortText({ displayName: 'Remove Tags CSV or JSON Array', required: false }),
  },
  body: props => ({ add: stringList(props.addTags, 'Add Tags'), remove: stringList(props.removeTags, 'Remove Tags') }),
})

const listGroupsAction = restJsonAction({
  name: 'list_groups',
  displayName: 'List Groups',
  description: 'List Uploadcare file groups.',
  path: () => '/groups/',
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
    ordering: Property.StaticDropdown({
      displayName: 'Ordering',
      required: false,
      defaultValue: '-datetime_created',
      options: { options: [{ label: 'Newest First', value: '-datetime_created' }, { label: 'Oldest First', value: 'datetime_created' }] },
    }),
    from: Property.ShortText({ displayName: 'From ISO Date', required: false }),
  },
  query: props => cleanObject({ limit: props.limit, ordering: props.ordering, from: props.from }),
})

const getGroupInfoRestAction = restJsonAction({
  name: 'get_group_info',
  displayName: 'Get Group Info',
  description: 'Get Uploadcare REST API information about a group.',
  path: props => `/groups/${encodeSegment(props.groupId, 'Group ID')}/`,
  props: { groupId: Property.ShortText({ displayName: 'Group ID', required: true }) },
})

const deleteGroupAction = restJsonAction({
  name: 'delete_group',
  displayName: 'Delete Group',
  description: 'Delete an Uploadcare group object. Files in the group are not removed.',
  method: 'DELETE',
  path: props => `/groups/${encodeSegment(props.groupId, 'Group ID')}/`,
  props: {
    groupId: Property.ShortText({ displayName: 'Group ID', required: true }),
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true }),
  },
  body: props => {
    if (props.confirmDelete !== true) throw new Error('Confirm Delete is required.')
    return undefined
  },
})

const getProjectInfoAction = restJsonAction({
  name: 'get_project_info',
  displayName: 'Get Project Info',
  description: 'Get Uploadcare project information.',
  path: () => '/project/',
})

const webhookProps = {
  targetUrl: Property.ShortText({ displayName: 'Target URL', required: true }),
  event: Property.StaticDropdown({
    displayName: 'Event',
    required: true,
    defaultValue: 'file.uploaded',
    options: { options: WEBHOOK_EVENTS.map(event => ({ label: event, value: event })) },
  }),
  isActive: Property.Checkbox({ displayName: 'Active', required: false, defaultValue: true }),
  signingSecret: PieceAuth.SecretText({ displayName: 'Signing Secret', description: 'Optional secret Uploadcare will use for X-Uc-Signature.', required: false }),
}

const listWebhooksAction = restJsonAction({
  name: 'list_webhooks',
  displayName: 'List Webhooks',
  description: 'List Uploadcare webhook subscriptions.',
  path: () => '/webhooks/',
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
    offset: Property.Number({ displayName: 'Offset', required: false }),
    ordering: Property.ShortText({ displayName: 'Ordering', required: false }),
  },
  query: props => cleanObject({ limit: props.limit, offset: props.offset, ordering: props.ordering }),
})

const createWebhookAction = restJsonAction({
  name: 'create_webhook',
  displayName: 'Create Webhook',
  description: 'Create and subscribe an Uploadcare webhook for a file event.',
  method: 'POST',
  form: true,
  path: () => '/webhooks/',
  props: { ...webhookProps, version: Property.StaticDropdown({ displayName: 'Payload Version', required: false, defaultValue: '0.7', options: { options: [{ label: '0.7', value: '0.7' }] } }) },
  body: props => cleanObject({ target_url: props.targetUrl, event: props.event, is_active: props.isActive ?? true, signing_secret: props.signingSecret, version: props.version ?? '0.7' }),
})

const updateWebhookAction = restJsonAction({
  name: 'update_webhook',
  displayName: 'Update Webhook',
  description: 'Update an Uploadcare webhook subscription.',
  method: 'PUT',
  form: true,
  path: props => `/webhooks/${encodeSegment(props.webhookId, 'Webhook ID')}/`,
  props: {
    webhookId: Property.Number({ displayName: 'Webhook ID', required: true }),
    ...webhookProps,
  },
  body: props => cleanObject({ target_url: props.targetUrl, event: props.event, is_active: props.isActive, signing_secret: props.signingSecret }),
})

const deleteWebhookAction = restJsonAction({
  name: 'delete_webhook',
  displayName: 'Delete Webhook',
  description: 'Unsubscribe and delete an Uploadcare webhook by target URL.',
  method: 'DELETE',
  form: true,
  path: () => '/webhooks/unsubscribe/',
  props: {
    targetUrl: Property.ShortText({ displayName: 'Target URL', required: true }),
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true }),
  },
  body: props => {
    if (props.confirmDelete !== true) throw new Error('Confirm Delete is required.')
    return { target_url: props.targetUrl }
  },
})

const getDocumentConversionInfoAction = restJsonAction({
  name: 'get_document_conversion_info',
  displayName: 'Get Document Conversion Info',
  description: 'Get available document conversion formats for a file UUID.',
  path: props => `/convert/document/${encodeSegment(props.uuid, 'File UUID')}/`,
  props: { uuid: Property.ShortText({ displayName: 'File UUID', required: true }) },
})

const convertDocumentAction = restJsonAction({
  name: 'convert_document',
  displayName: 'Convert Document',
  description: 'Start an Uploadcare document conversion job.',
  method: 'POST',
  form: true,
  path: () => '/convert/document/',
  props: {
    paths: Property.LongText({ displayName: 'Paths CSV or JSON Array', description: 'Input CDN paths with conversion operations.', required: true }),
    store: storeProp,
    saveInGroup: Property.Checkbox({ displayName: 'Save In Group', required: false }),
  },
  body: props => ({ paths: stringList(props.paths, 'Paths'), store: props.store ?? 'auto', save_in_group: props.saveInGroup }),
})

const getDocumentConversionStatusAction = restJsonAction({
  name: 'get_document_conversion_status',
  displayName: 'Get Document Conversion Status',
  description: 'Get status for an Uploadcare document conversion token.',
  path: props => `/convert/document/status/${encodeSegment(props.token, 'Token')}/`,
  props: { token: Property.ShortText({ displayName: 'Token', required: true }) },
})

const convertVideoAction = restJsonAction({
  name: 'convert_video',
  displayName: 'Convert Video',
  description: 'Start an Uploadcare video conversion job.',
  method: 'POST',
  form: true,
  path: () => '/convert/video/',
  props: {
    paths: Property.LongText({ displayName: 'Paths CSV or JSON Array', description: 'Input CDN paths with video conversion operations.', required: true }),
    store: storeProp,
  },
  body: props => ({ paths: stringList(props.paths, 'Paths'), store: props.store ?? 'auto' }),
})

const getVideoConversionStatusAction = restJsonAction({
  name: 'get_video_conversion_status',
  displayName: 'Get Video Conversion Status',
  description: 'Get status for an Uploadcare video conversion token.',
  path: props => `/convert/video/status/${encodeSegment(props.token, 'Token')}/`,
  props: { token: Property.ShortText({ displayName: 'Token', required: true }) },
})

function addonExecuteAction(name: string, displayName: string, addon: string, extraProps: Record<string, any> = {}) {
  return restJsonAction({
    name,
    displayName,
    description: `Execute the Uploadcare ${displayName.replace(/^Execute /, '')} add-on for a file.`,
    method: 'POST',
    form: true,
    path: () => `/addons/${addon}/execute/`,
    props: {
      uuid: Property.ShortText({ displayName: 'File UUID', required: true }),
      ...extraProps,
    },
    body: props => cleanObject({ target: props.uuid, ...jsonObject(props.options, 'Options') }),
  })
}

function addonStatusAction(name: string, displayName: string, addon: string) {
  return restJsonAction({
    name,
    displayName,
    description: `Check status for the Uploadcare ${displayName.replace(/^Get /, '').replace(/ Status$/, '')} add-on execution.`,
    path: () => `/addons/${addon}/execute/status/`,
    props: { requestId: Property.ShortText({ displayName: 'Request ID', required: true }) },
    query: props => ({ request_id: props.requestId }),
  })
}

const executeAwsRekognitionLabelsAction = addonExecuteAction('execute_aws_rekognition_labels', 'Execute AWS Rekognition Labels', 'aws_rekognition_detect_labels', {
  options: Property.Json({ displayName: 'Options', description: 'Optional add-on fields such as max_labels or min_confidence.', required: false }),
})
const getAwsRekognitionLabelsStatusAction = addonStatusAction('get_aws_rekognition_labels_status', 'Get AWS Rekognition Labels Status', 'aws_rekognition_detect_labels')
const executeAwsRekognitionModerationAction = addonExecuteAction('execute_aws_rekognition_moderation', 'Execute AWS Rekognition Moderation', 'aws_rekognition_detect_moderation_labels', {
  options: Property.Json({ displayName: 'Options', description: 'Optional moderation add-on fields.', required: false }),
})
const getAwsRekognitionModerationStatusAction = addonStatusAction('get_aws_rekognition_moderation_status', 'Get AWS Rekognition Moderation Status', 'aws_rekognition_detect_moderation_labels')
const executeClamavScanAction = addonExecuteAction('execute_clamav_scan', 'Execute ClamAV Scan', 'uc_clamav_virus_scan')
const getClamavScanStatusAction = addonStatusAction('get_clamav_scan_status', 'Get ClamAV Scan Status', 'uc_clamav_virus_scan')
const executeRemoveBgAction = addonExecuteAction('execute_remove_bg', 'Execute Remove.bg', 'remove_bg', {
  options: Property.Json({ displayName: 'Options', description: 'Optional remove.bg fields.', required: false }),
})
const getRemoveBgStatusAction = addonStatusAction('get_remove_bg_status', 'Get Remove.bg Status', 'remove_bg')

function normalizeCdnBase(auth: UploadcareAuth, override?: unknown): string {
  const base = String(override || auth.cdnBaseUrl || 'https://ucarecdn.com').trim().replace(/\/+$/, '')
  if (!/^https:\/\/[a-z0-9.-]+$/i.test(base)) throw new Error('CDN Base URL must be an HTTPS origin such as https://ucarecdn.com.')
  return base
}

function cdnPath(props: JsonRecord): string {
  const uuid = requiredString(props.uuid, 'File UUID or Group ID')
  const operations = stringList(props.operations, 'Operations')
    .map(operation => operation.replace(/^\/+|\/+$/g, ''))
    .filter(Boolean)
  const fileName = String(props.fileName ?? '').trim().replace(/^\/+/, '')
  let path = `/${uuid}/`
  if (operations.length) path += `-/${operations.join('/-/')}/`
  if (fileName) path += encodeURIComponent(fileName)
  return path
}

const buildCdnUrlAction = createAction({
  name: 'build_cdn_url',
  displayName: 'Build CDN URL',
  description: 'Build an Uploadcare CDN URL with optional transformation operations and filename.',
  requireAuth: true,
  props: {
    uuid: Property.ShortText({ displayName: 'File UUID or Group ID', required: true }),
    operations: Property.LongText({ displayName: 'Operations CSV or JSON Array', description: 'Examples: resize/640x, format/webp, quality/smart.', required: false }),
    fileName: Property.ShortText({ displayName: 'File Name', required: false }),
    cdnBaseUrl: Property.ShortText({ displayName: 'CDN Base URL Override', required: false }),
  },
  async run(context) {
    const auth = getAuth(context.auth)
    const props = context.propsValue as JsonRecord
    const path = cdnPath(props)
    return { url: `${normalizeCdnBase(auth, props.cdnBaseUrl)}${path}`, path }
  },
})

const buildSignedCdnUrlAction = createAction({
  name: 'build_signed_cdn_url',
  displayName: 'Build Signed CDN URL',
  description: 'Build an Uploadcare signed-delivery CDN URL using the connection delivery signing secret.',
  requireAuth: true,
  props: {
    uuid: Property.ShortText({ displayName: 'File UUID or Group ID', required: true }),
    operations: Property.LongText({ displayName: 'Operations CSV or JSON Array', required: false }),
    fileName: Property.ShortText({ displayName: 'File Name', required: false }),
    cdnBaseUrl: Property.ShortText({ displayName: 'CDN Base URL Override', required: false }),
    acl: Property.ShortText({ displayName: 'ACL', description: 'Defaults to the generated path. Use suffix wildcard such as /uuid/* when needed.', required: false }),
    expireInSeconds: Property.Number({ displayName: 'Expire In Seconds', required: false, defaultValue: 1800 }),
    expire: Property.Number({ displayName: 'Expire Unix Timestamp', required: false }),
  },
  async run(context) {
    const auth = getAuth(context.auth)
    const secret = requiredString(auth.deliverySigningSecret, 'Delivery signing secret')
    const props = context.propsValue as JsonRecord
    const path = cdnPath(props)
    const acl = String(props.acl || path)
    const expire = Number(props.expire ?? Math.floor(Date.now() / 1000) + Number(props.expireInSeconds ?? 1800))
    const tokenBody = `exp=${expire}~acl=${acl}`
    const hmac = await hmacHex(hexToBytes(secret), tokenBody, 'SHA-256')
    const token = `${tokenBody}~hmac=${hmac}`
    const separator = path.includes('?') ? '&' : '?'
    return { url: `${normalizeCdnBase(auth, props.cdnBaseUrl)}${path}${separator}token=${encodeURIComponent(token)}`, path, token, acl, expire }
  },
})

const customRestApiCallAction = createAction({
  name: 'custom_rest_api_call',
  displayName: 'Custom REST API Call',
  description: 'Call a bounded Uploadcare REST v0.7 endpoint. Mutations require confirmation.',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'GET',
      options: { options: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map(value => ({ label: value, value })) },
    }),
    path: Property.ShortText({ displayName: 'REST API Path', required: true }),
    query: Property.Json({ displayName: 'Query Parameters', required: false }),
    body: Property.Json({ displayName: 'JSON or Form Body', required: false }),
    sendAsForm: Property.Checkbox({ displayName: 'Send As Form', required: false, defaultValue: false }),
    confirmMutation: Property.Checkbox({ displayName: 'Confirm Mutation', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const method = String(props.method ?? 'GET').toUpperCase() as UploadcareMethod
    if (MUTATION_METHODS.has(method) && props.confirmMutation !== true) throw new Error('Confirm Mutation is required for mutating custom REST API calls.')
    return restRequest(context.auth, guardedRestPath(props.path), method, {
      query: jsonObject(props.query, 'Query Parameters'),
      body: method === 'GET' ? undefined : jsonObject(props.body, 'Body'),
      form: props.sendAsForm === true,
    })
  },
})

const customUploadApiCallAction = createAction({
  name: 'custom_upload_api_call',
  displayName: 'Custom Upload API Call',
  description: 'Call a bounded Uploadcare Upload API endpoint with form fields and the stored public key.',
  requireAuth: true,
  props: {
    path: Property.ShortText({ displayName: 'Upload API Path', required: true }),
    fields: Property.Json({ displayName: 'Form Fields', required: false }),
    includePublicKey: Property.Checkbox({ displayName: 'Include Public Key', required: false, defaultValue: true }),
    useSignedUpload: Property.Checkbox({ displayName: 'Include Signed Upload Fields', required: false, defaultValue: false }),
    expireInSeconds: Property.Number({ displayName: 'Expire In Seconds', required: false, defaultValue: 1800 }),
    confirmMutation: Property.Checkbox({ displayName: 'Confirm Upload API Call', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    if (props.confirmMutation !== true) throw new Error('Confirm Upload API Call is required.')
    const auth = getAuth(context.auth)
    const form = new FormData()
    if (props.includePublicKey !== false) form.append(guardedUploadPath(props.path).startsWith('/from_url') || guardedUploadPath(props.path).startsWith('/group') ? 'pub_key' : 'UPLOADCARE_PUB_KEY', auth.publicKey)
    for (const [key, value] of Object.entries(jsonObject(props.fields, 'Form Fields'))) appendFormValue(form, key, value)
    for (const [key, value] of Object.entries(await signedUploadFields(auth, props))) appendFormValue(form, key, value)
    return uploadRequest(guardedUploadPath(props.path), form)
  },
})

function listFromPayload(payload: unknown): JsonRecord[] {
  if (Array.isArray(payload)) return payload.filter(isRecord)
  if (isRecord(payload)) {
    for (const key of ['results', 'items', 'data']) {
      const value = payload[key]
      if (Array.isArray(value)) return value.filter(isRecord)
    }
  }
  return []
}

function itemId(item: JsonRecord): string {
  return String(item.uuid ?? item.id ?? item.url ?? item.datetime_uploaded ?? '')
}

function itemSnapshot(item: JsonRecord): string {
  return JSON.stringify(cleanObject({
    datetime_updated: item.datetime_updated,
    datetime_stored: item.datetime_stored,
    datetime_removed: item.datetime_removed,
    is_stored: item.is_stored,
    is_removed: item.is_removed,
    metadata: item.metadata,
    appdata: item.appdata,
  }))
}

async function listFilesForTrigger(auth: unknown, props: JsonRecord): Promise<JsonRecord[]> {
  const payload = await restRequest(auth, '/files/', 'GET', {
    query: cleanObject({
      removed: props.removed,
      stored: props.stored,
      limit: props.limit ?? 100,
      ordering: props.ordering ?? '-datetime_uploaded',
      from: props.from,
      include: props.include,
    }),
  })
  return listFromPayload(payload)
}

function filePollingTrigger(config: { name: string; displayName: string; description: string; storeKey: string; mode: 'new' | 'updated' | 'stored' | 'deleted'; sampleData: JsonRecord }) {
  return createTrigger({
    name: config.name,
    displayName: config.displayName,
    description: config.description,
    type: TriggerStrategy.POLLING,
    requireAuth: true,
    props: {
      limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
      include: Property.ShortText({ displayName: 'Include', required: false }),
    },
    sampleData: config.sampleData,
    async onEnable(context) {
      const items = await listFilesForTrigger(context.auth, context.propsValue as JsonRecord)
      const state = config.mode === 'updated'
        ? Object.fromEntries(items.map(item => [itemId(item), itemSnapshot(item)]).filter(([id]) => id))
        : items.map(itemId).filter(Boolean)
      await context.store.put(config.storeKey, JSON.stringify(state))
    },
    async onDisable(context) {
      await context.store.delete(config.storeKey)
    },
    async test(context) {
      return listFilesForTrigger(context.auth, { ...context.propsValue as JsonRecord, limit: 5 })
    },
    async run(context) {
      const props = context.propsValue as JsonRecord
      const query = {
        ...props,
        removed: config.mode === 'deleted' ? true : undefined,
        stored: config.mode === 'stored' ? true : undefined,
      }
      const items = await listFilesForTrigger(context.auth, query)
      if (config.mode === 'updated') {
        const previous = JSON.parse(((await context.store.get(config.storeKey)) as string | null) ?? '{}') as Record<string, string>
        const next: Record<string, string> = {}
        const changed: JsonRecord[] = []
        for (const item of items) {
          const id = itemId(item)
          if (!id) continue
          const snapshot = itemSnapshot(item)
          next[id] = snapshot
          if (previous[id] && previous[id] !== snapshot) changed.push(item)
        }
        await context.store.put(config.storeKey, JSON.stringify(next))
        return changed
      }
      const seen = new Set(JSON.parse(((await context.store.get(config.storeKey)) as string | null) ?? '[]') as string[])
      const fresh = items.filter(item => {
        const id = itemId(item)
        return id && !seen.has(id)
      })
      for (const item of items) {
        const id = itemId(item)
        if (id) seen.add(id)
      }
      await context.store.put(config.storeKey, JSON.stringify([...seen].slice(-3000)))
      return fresh
    },
  })
}

const newFileTrigger = filePollingTrigger({
  name: 'new_file',
  displayName: 'New File',
  description: 'Triggers when a new Uploadcare file appears in the REST file list.',
  storeKey: 'uploadcareNewFileIds',
  mode: 'new',
  sampleData: { uuid: 'c0d776d4-8c8e-47df-9e92-03b68b99c2ba', original_filename: 'campaign.jpg' },
})

const fileUpdatedTrigger = filePollingTrigger({
  name: 'file_updated',
  displayName: 'File Updated',
  description: 'Triggers when an Uploadcare file metadata, appdata, storage, or removal snapshot changes.',
  storeKey: 'uploadcareFileUpdatedMap',
  mode: 'updated',
  sampleData: { uuid: 'c0d776d4-8c8e-47df-9e92-03b68b99c2ba', datetime_updated: '2026-06-30T00:00:00Z' },
})

const fileStoredTrigger = filePollingTrigger({
  name: 'file_stored',
  displayName: 'File Stored',
  description: 'Triggers when a stored Uploadcare file appears in the REST file list.',
  storeKey: 'uploadcareStoredFileIds',
  mode: 'stored',
  sampleData: { uuid: 'c0d776d4-8c8e-47df-9e92-03b68b99c2ba', is_stored: true },
})

const fileDeletedTrigger = filePollingTrigger({
  name: 'file_deleted',
  displayName: 'File Deleted',
  description: 'Triggers when a removed Uploadcare file appears in the REST file list.',
  storeKey: 'uploadcareDeletedFileIds',
  mode: 'deleted',
  sampleData: { uuid: 'c0d776d4-8c8e-47df-9e92-03b68b99c2ba', is_removed: true },
})

const newGroupTrigger = createTrigger({
  name: 'new_group',
  displayName: 'New Group',
  description: 'Triggers when a new Uploadcare file group appears.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
  },
  sampleData: { uuid: 'cd334b26-c641-4393-bcce-b5041546430d~11', files_count: 11 },
  async onEnable(context) {
    const groups = listFromPayload(await restRequest(context.auth, '/groups/', 'GET', { query: { limit: (context.propsValue as JsonRecord).limit ?? 100, ordering: '-datetime_created' } }))
    await context.store.put('uploadcareGroupIds', JSON.stringify(groups.map(itemId).filter(Boolean)))
  },
  async onDisable(context) {
    await context.store.delete('uploadcareGroupIds')
  },
  async test(context) {
    return listFromPayload(await restRequest(context.auth, '/groups/', 'GET', { query: { limit: 5, ordering: '-datetime_created' } }))
  },
  async run(context) {
    const groups = listFromPayload(await restRequest(context.auth, '/groups/', 'GET', { query: { limit: (context.propsValue as JsonRecord).limit ?? 100, ordering: '-datetime_created' } }))
    const seen = new Set(JSON.parse(((await context.store.get('uploadcareGroupIds')) as string | null) ?? '[]') as string[])
    const fresh = groups.filter(group => {
      const id = itemId(group)
      return id && !seen.has(id)
    })
    for (const group of groups) {
      const id = itemId(group)
      if (id) seen.add(id)
    }
    await context.store.put('uploadcareGroupIds', JSON.stringify([...seen].slice(-3000)))
    return fresh
  },
})

function jobCompletedTrigger(config: { name: string; displayName: string; description: string; storeKey: string; statusAction: (auth: unknown, props: JsonRecord) => Promise<unknown>; props: Record<string, any>; sampleData: JsonRecord }) {
  return createTrigger({
    name: config.name,
    displayName: config.displayName,
    description: config.description,
    type: TriggerStrategy.POLLING,
    requireAuth: true,
    props: config.props,
    sampleData: config.sampleData,
    async onEnable(context) {
      await context.store.put(config.storeKey, JSON.stringify(await config.statusAction(context.auth, context.propsValue as JsonRecord)))
    },
    async onDisable(context) {
      await context.store.delete(config.storeKey)
    },
    async test(context) {
      return [await config.statusAction(context.auth, context.propsValue as JsonRecord)]
    },
    async run(context) {
      const current = await config.statusAction(context.auth, context.propsValue as JsonRecord)
      const previous = ((await context.store.get(config.storeKey)) as string | null) ?? ''
      const next = JSON.stringify(current)
      await context.store.put(config.storeKey, next)
      if (!previous || previous === next) return []
      const nestedResult = isRecord(current) && isRecord(current.result) ? current.result : {}
      const status = isRecord(current) ? String(current.status ?? nestedResult.status ?? '').toLowerCase() : ''
      return status.includes('finished') || status.includes('success') || status.includes('done') || status.includes('completed') ? [current] : []
    },
  })
}

const documentConversionCompletedTrigger = jobCompletedTrigger({
  name: 'document_conversion_completed',
  displayName: 'Document Conversion Completed',
  description: 'Triggers when a watched Uploadcare document conversion token reaches a completed status.',
  storeKey: 'uploadcareDocumentConversionStatus',
  props: { token: Property.ShortText({ displayName: 'Token', required: true }) },
  sampleData: {},
  statusAction: (auth, props) => restRequest(auth, `/convert/document/status/${encodeSegment(props.token, 'Token')}/`),
})

const videoConversionCompletedTrigger = jobCompletedTrigger({
  name: 'video_conversion_completed',
  displayName: 'Video Conversion Completed',
  description: 'Triggers when a watched Uploadcare video conversion token reaches a completed status.',
  storeKey: 'uploadcareVideoConversionStatus',
  props: { token: Property.ShortText({ displayName: 'Token', required: true }) },
  sampleData: {},
  statusAction: (auth, props) => restRequest(auth, `/convert/video/status/${encodeSegment(props.token, 'Token')}/`),
})

const addonExecutionCompletedTrigger = jobCompletedTrigger({
  name: 'addon_execution_completed',
  displayName: 'Add-On Execution Completed',
  description: 'Triggers when a watched Uploadcare add-on request reaches a completed status.',
  storeKey: 'uploadcareAddonExecutionStatus',
  props: {
    addon: Property.StaticDropdown({
      displayName: 'Add-On',
      required: true,
      defaultValue: 'remove_bg',
      options: {
        options: [
          { label: 'AWS Rekognition Labels', value: 'aws_rekognition_detect_labels' },
          { label: 'AWS Rekognition Moderation', value: 'aws_rekognition_detect_moderation_labels' },
          { label: 'ClamAV Virus Scan', value: 'uc_clamav_virus_scan' },
          { label: 'Remove.bg', value: 'remove_bg' },
        ],
      },
    }),
    requestId: Property.ShortText({ displayName: 'Request ID', required: true }),
  },
  sampleData: { request_id: 'req_123', status: 'done' },
  statusAction: (auth, props) => restRequest(auth, `/addons/${encodeSegment(props.addon, 'Add-On')}/execute/status/`, 'GET', { query: { request_id: props.requestId } }),
})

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

async function verifyUploadcareWebhook(auth: unknown, headers: Record<string, unknown> | undefined, rawBody: string, overrideSecret?: unknown): Promise<boolean | undefined> {
  const authValue = getAuth(auth)
  const secret = String(overrideSecret || authValue.webhookSigningSecret || '').trim()
  if (!secret) return undefined
  const signatureHeader = headerValue(headers, 'X-Uc-Signature')
  if (!signatureHeader || !rawBody) return false
  const expected = await hmacHex(secret, rawBody, 'SHA-256')
  return signatureHeader.split(',').some(part => part.trim() === `v1=${expected}` || part.trim() === expected)
}

async function filteredWebhookEvents(context: any, defaultEventTypes?: string[]) {
  const props = context.propsValue as JsonRecord
  const body = webhookBody(context)
  const headers = isRecord(context.payload?.headers) ? context.payload.headers : undefined
  const rawBody = rawWebhookBody(context, body)
  const signatureVerified = await verifyUploadcareWebhook(context.auth, headers, rawBody, props.signingSecretOverride)
  if (props.requireValidSignature === true && signatureVerified !== true) {
    throw new Error('Uploadcare webhook signature verification failed or no signing secret was configured.')
  }
  const eventType = String(body.event ?? body.type ?? '')
  const allowed = stringList(props.eventTypes, 'Event Types')
  const filters = allowed.length ? allowed : defaultEventTypes
  if (filters?.length && !filters.includes(eventType)) return []
  return [{
    ...body,
    _event_type: eventType,
    _signature_header_present: Boolean(headerValue(headers, 'X-Uc-Signature')),
    ...(signatureVerified !== undefined ? { _signature_verified: signatureVerified } : {}),
  }]
}

function uploadcareWebhookTrigger(name: string, displayName: string, description: string, eventTypes?: string[]) {
  return createTrigger({
    name,
    displayName,
    description,
    type: TriggerStrategy.WEBHOOK,
    requireAuth: true,
    props: {
      eventTypes: Property.ShortText({ displayName: 'Event Types CSV or JSON Array', description: 'Optional Uploadcare event type filter. Leave blank for the typed default.', required: false }),
      requireValidSignature: Property.Checkbox({ displayName: 'Require Valid Signature', required: false, defaultValue: false }),
      signingSecretOverride: Property.ShortText({ displayName: 'Signing Secret Override', description: 'Optional Uploadcare webhook signing secret. Defaults to the connection webhook signing secret.', required: false }),
    },
    sampleData: {
      hook: { id: 123, event: eventTypes?.[0] ?? 'file.uploaded' },
      event: eventTypes?.[0] ?? 'file.uploaded',
      data: { uuid: 'c0d776d4-8c8e-47df-9e92-03b68b99c2ba' },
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

const webhookEventReceivedTrigger = uploadcareWebhookTrigger('webhook_event_received', 'Webhook Event Received', 'Receive any manually or API-configured Uploadcare webhook event and verify X-Uc-Signature when configured.')
const fileUploadedWebhookTrigger = uploadcareWebhookTrigger('file_uploaded_webhook', 'File Uploaded Webhook', 'Receive Uploadcare file.uploaded webhook events.', ['file.uploaded'])
const fileInfectedWebhookTrigger = uploadcareWebhookTrigger('file_infected_webhook', 'File Infected Webhook', 'Receive Uploadcare file.infected webhook events.', ['file.infected'])
const fileStoredWebhookTrigger = uploadcareWebhookTrigger('file_stored_webhook', 'File Stored Webhook', 'Receive Uploadcare file.stored webhook events.', ['file.stored'])
const fileDeletedWebhookTrigger = uploadcareWebhookTrigger('file_deleted_webhook', 'File Deleted Webhook', 'Receive Uploadcare file.deleted webhook events.', ['file.deleted'])
const fileInfoUpdatedWebhookTrigger = uploadcareWebhookTrigger('file_info_updated_webhook', 'File Info Updated Webhook', 'Receive Uploadcare file.info_updated webhook events.', ['file.info_updated'])

export const uploadcare = createPiece({
  displayName: 'Uploadcare',
  description: 'Upload files, manage Uploadcare assets, groups, metadata, tags, conversions, add-ons, webhooks, and signed CDN delivery URLs.',
  auth: PieceAuth.CustomAuth({
    displayName: 'Uploadcare Credentials',
    description: 'Uploadcare public and secret API keys. Optional webhook signing secret verifies X-Uc-Signature; optional delivery signing secret builds signed CDN URLs.',
    required: true,
    props: {
      publicKey: Property.ShortText({ displayName: 'Public API Key', required: true }),
      secretKey: PieceAuth.SecretText({ displayName: 'Secret API Key', required: true }),
      webhookSigningSecret: PieceAuth.SecretText({ displayName: 'Webhook Signing Secret', description: 'Optional secret configured on Uploadcare webhook subscriptions.', required: false }),
      deliverySigningSecret: PieceAuth.SecretText({ displayName: 'Delivery Signing Secret', description: 'Optional hex signing secret for Uploadcare signed delivery URLs.', required: false }),
      cdnBaseUrl: Property.ShortText({ displayName: 'Default CDN Base URL', description: 'Example: https://ucarecdn.com or https://subdomain.s.ucarecd.net', required: false }),
      useSimpleAuth: Property.Checkbox({ displayName: 'Use Simple REST Auth', description: 'Use Uploadcare.Simple instead of signed REST auth. Intended only for compatibility/testing.', required: false, defaultValue: false }),
    },
  }),
  minimumSupportedRelease: '0.30.0',
  logoUrl: 'https://cdn.activepieces.com/pieces/uploadcare.png',
  categories: [PieceCategory.CONTENT_AND_FILES, PieceCategory.DEVELOPER_TOOLS],
  authors: ['weavz'],
  actions: [
    generateSecureUploadSignatureAction,
    uploadFileAction,
    startMultipartUploadAction,
    completeMultipartUploadAction,
    uploadFromUrlAction,
    getUrlUploadStatusAction,
    getUploadedFileInfoAction,
    createUploadGroupAction,
    getUploadGroupInfoAction,
    listFilesAction,
    searchFilesAction,
    getFileInfoAction,
    storeFileAction,
    deleteFileStorageAction,
    batchStoreFilesAction,
    batchDeleteFilesAction,
    createLocalCopyAction,
    createRemoteCopyAction,
    getFileMetadataAction,
    getMetadataKeyAction,
    setMetadataKeyAction,
    deleteMetadataKeyAction,
    getFileTagsAction,
    replaceFileTagsAction,
    patchFileTagsAction,
    listGroupsAction,
    getGroupInfoRestAction,
    deleteGroupAction,
    getProjectInfoAction,
    listWebhooksAction,
    createWebhookAction,
    updateWebhookAction,
    deleteWebhookAction,
    getDocumentConversionInfoAction,
    convertDocumentAction,
    getDocumentConversionStatusAction,
    convertVideoAction,
    getVideoConversionStatusAction,
    executeAwsRekognitionLabelsAction,
    getAwsRekognitionLabelsStatusAction,
    executeAwsRekognitionModerationAction,
    getAwsRekognitionModerationStatusAction,
    executeClamavScanAction,
    getClamavScanStatusAction,
    executeRemoveBgAction,
    getRemoveBgStatusAction,
    buildCdnUrlAction,
    buildSignedCdnUrlAction,
    customRestApiCallAction,
    customUploadApiCallAction,
  ],
  triggers: [
    webhookEventReceivedTrigger,
    fileUploadedWebhookTrigger,
    fileInfectedWebhookTrigger,
    fileStoredWebhookTrigger,
    fileDeletedWebhookTrigger,
    fileInfoUpdatedWebhookTrigger,
    newFileTrigger,
    fileUpdatedTrigger,
    fileStoredTrigger,
    fileDeletedTrigger,
    newGroupTrigger,
    documentConversionCompletedTrigger,
    videoConversionCompletedTrigger,
    addonExecutionCompletedTrigger,
  ],
})
