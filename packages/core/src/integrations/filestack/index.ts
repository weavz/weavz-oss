import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthPropsWithLegacySecret } from '../auth-helpers'
import { resolveFileInput } from '../file-inputs'

type FilestackMethod = 'GET' | 'POST' | 'PUT' | 'DELETE'
type JsonRecord = Record<string, unknown>
type FilestackAuth = {
  apiKey: string
  appSecret?: string
  webhookSigningSecret?: string
  managementClientIdentifier?: string
  managementSecretKey?: string
  managementApiVersion?: string
  defaultStorageProvider?: string
  defaultContainer?: string
  defaultPath?: string
  cdnBaseUrl?: string
}

const FILE_API_BASE_URL = 'https://www.filestackapi.com/api'
const MANAGEMENT_API_BASE_URL = 'https://management.filestackapi.com'
const DEFAULT_CDN_BASE_URL = 'https://cdn.filestackcontent.com'
const MUTATION_METHODS = new Set<FilestackMethod>(['POST', 'PUT', 'DELETE'])
const FILESTACK_WEBHOOK_TYPES = ['upload', 'delete', 'converse', 'video_converse', 'overwrite', 'dialog', 'export']
const FILESTACK_WHITELIST_TYPES = ['delivery', 'upload']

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

function jsonArray(value: unknown, label: string): unknown[] {
  const parsed = parseJson(value, label)
  if (parsed === undefined) return []
  if (!Array.isArray(parsed)) throw new Error(`${label} must be a JSON array.`)
  return parsed
}

function stringList(value: unknown, label: string): string[] {
  if (!hasValue(value)) return []
  if (Array.isArray(value)) return value.map(item => String(item).trim()).filter(Boolean)
  if (typeof value === 'string') {
    const text = value.trim()
    if (!text) return []
    if (text.startsWith('[')) return jsonArray(text, label).map(item => String(item).trim()).filter(Boolean)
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

function getAuth(auth: unknown): FilestackAuth {
  const value = customAuthPropsWithLegacySecret<FilestackAuth>(
    auth,
    appSecret => ({ apiKey: '', appSecret }),
    'Filestack authentication',
  )
  value.apiKey = requiredString(value.apiKey, 'Filestack API key')
  return value
}

function getCdnBase(auth: FilestackAuth): string {
  return String(auth.cdnBaseUrl || DEFAULT_CDN_BASE_URL).replace(/\/+$/, '')
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes).map(byte => byte.toString(16).padStart(2, '0')).join('')
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunkSize = 0x8000
  for (let index = 0; index < bytes.length; index += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunkSize))
  }
  return btoa(binary)
}

function base64UrlEncode(value: string): string {
  return bytesToBase64(new TextEncoder().encode(value)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

async function hmacHex(secret: string, data: string, hash: 'SHA-256'): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash }, false, ['sign'])
  const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(data))
  return bytesToHex(new Uint8Array(signature))
}

function policyExpiry(props: JsonRecord): number {
  const explicit = Number(props.expiry || 0)
  if (Number.isFinite(explicit) && explicit > 0) return Math.floor(explicit)
  const expiresInSeconds = Number(props.expiresInSeconds ?? 3600)
  return Math.floor(Date.now() / 1000) + (Number.isFinite(expiresInSeconds) && expiresInSeconds > 0 ? expiresInSeconds : 3600)
}

function policyCalls(props: JsonRecord, defaults: string[]): string[] {
  const values = stringList(props.policyCalls, 'Policy Calls')
  return values.length ? values : defaults
}

function buildPolicyObject(props: JsonRecord, defaults: string[], defaultHandle?: string): JsonRecord {
  return cleanObject({
    expiry: policyExpiry(props),
    call: policyCalls(props, defaults),
    handle: props.policyHandle || defaultHandle,
    container: props.policyContainer || props.container,
    path: props.policyPath || props.path,
    url: props.policyUrl || props.sourceUrl || props.targetUrl,
    minSize: props.minSize,
    maxSize: props.maxSize,
    ...jsonObject(props.extraPolicy, 'Extra Policy Fields'),
  })
}

async function signPolicy(auth: FilestackAuth, policyObject: JsonRecord): Promise<{ policyJson: string; policy: string; signature: string }> {
  const secret = String(auth.appSecret || '').trim()
  if (!secret) throw new Error('Filestack app secret is required to generate a policy signature.')
  const policyJson = JSON.stringify(policyObject)
  const policy = base64UrlEncode(policyJson)
  return { policyJson, policy, signature: await hmacHex(secret, policy, 'SHA-256') }
}

async function resolveSecurity(
  auth: FilestackAuth,
  props: JsonRecord,
  defaults: string[],
  defaultHandle?: string,
  required = false,
): Promise<{ policy?: string; signature?: string; policyJson?: string }> {
  const policy = String(props.policy || '').trim()
  const signature = String(props.signature || '').trim()
  if (policy && signature) return { policy, signature, policyJson: undefined }
  const shouldGenerate = required || props.includeSecurity === true || hasValue(auth.appSecret)
  if (!shouldGenerate) return {}
  const signed = await signPolicy(auth, buildPolicyObject(props, defaults, defaultHandle))
  return signed
}

async function signedQuery(
  auth: FilestackAuth,
  props: JsonRecord,
  query: JsonRecord,
  defaults: string[],
  defaultHandle?: string,
  required = false,
): Promise<JsonRecord> {
  const security = await resolveSecurity(auth, props, defaults, defaultHandle, required)
  return cleanObject({ ...query, policy: security.policy, signature: security.signature })
}

function securityTask(security: { policy?: string; signature?: string }): string | undefined {
  if (!security.policy || !security.signature) return undefined
  return `security=p:${security.policy},s:${security.signature}`
}

function taskParams(values: JsonRecord): string {
  const parts: string[] = []
  for (const [key, value] of Object.entries(values)) {
    if (!hasValue(value)) continue
    if (Array.isArray(value)) parts.push(`${key}:[${value.map(item => String(item)).join(',')}]`)
    else parts.push(`${key}:${String(value)}`)
  }
  return parts.join(',')
}

function task(name: string, values?: JsonRecord): string {
  const params = taskParams(values ?? {})
  return params ? `${name}=${params}` : name
}

function taskSegments(value: unknown, label = 'Tasks'): string[] {
  if (!hasValue(value)) return []
  if (Array.isArray(value)) return value.map(item => String(item).trim().replace(/^\/+|\/+$/g, '')).filter(Boolean)
  if (typeof value === 'string') {
    const text = value.trim()
    if (!text) return []
    if (text.startsWith('[')) return jsonArray(text, label).map(item => String(item).trim().replace(/^\/+|\/+$/g, '')).filter(Boolean)
    return text.split('/').map(item => item.trim()).filter(Boolean)
  }
  throw new Error(`${label} must be a JSON array or slash-separated string.`)
}

function sourceSegment(value: unknown, label = 'Source Handle or URL'): string {
  const source = requiredString(value, label)
  if (/^https?:\/\//i.test(source) || source.startsWith('wf://')) return encodeURI(source)
  return encodeURIComponent(source)
}

async function buildCdnUrl(authValue: unknown, props: JsonRecord, tasks: string[], calls: string[] = ['read', 'convert'], sourceKey = 'source'): Promise<string> {
  const auth = getAuth(authValue)
  const source = sourceSegment(props[sourceKey], 'Source Handle or URL')
  const includeApiKey = props.includeApiKey !== false
  const security = await resolveSecurity(auth, props, calls, String(props[sourceKey] || ''))
  const segments = [
    getCdnBase(auth),
    ...(includeApiKey ? [encodeURIComponent(auth.apiKey)] : []),
    securityTask(security),
    ...tasks.filter(Boolean),
    source,
  ].filter(Boolean)
  return segments.join('/')
}

async function readResponse(response: Response, maxTextBytes = 262144): Promise<unknown> {
  const contentType = response.headers.get('content-type') || ''
  const text = await response.text()
  if (!text) return { success: true, status: response.status }
  if (contentType.includes('json') || /^[\s\r\n]*[{[]/.test(text)) {
    try {
      return JSON.parse(text)
    } catch {
      return { body: text.slice(0, maxTextBytes), status: response.status, contentType }
    }
  }
  return {
    body: text.slice(0, maxTextBytes),
    truncated: text.length > maxTextBytes,
    status: response.status,
    contentType,
  }
}

function errorMessage(payload: unknown): string {
  if (isRecord(payload)) {
    const value = payload.message ?? payload.error ?? payload.reason ?? payload.body
    if (typeof value === 'string') return value
  }
  return typeof payload === 'string' ? payload : JSON.stringify(payload)
}

async function fileApiRequest(path: string, method: FilestackMethod, options: { query?: JsonRecord; body?: BodyInit; headers?: Record<string, string> } = {}): Promise<unknown> {
  const response = await fetch(`${FILE_API_BASE_URL}${appendQuery(path, options.query)}`, {
    method,
    headers: { Accept: 'application/json', ...(options.headers ?? {}) },
    ...(options.body !== undefined ? { body: options.body } : {}),
  })
  const payload = await readResponse(response)
  if (!response.ok) throw new Error(`Filestack File API error (${response.status}): ${errorMessage(payload)}`)
  return payload
}

function managementCredentials(auth: FilestackAuth): { identifier: string; secretKey: string } {
  const identifier = String(auth.managementClientIdentifier || '').trim()
  const secretKey = String(auth.managementSecretKey || '').trim()
  if (!identifier || !secretKey) {
    throw new Error('Filestack Management Client ID and Secret Key are required for Management API actions.')
  }
  return { identifier, secretKey }
}

function managementApiVersion(auth: FilestackAuth): string {
  return String(auth.managementApiVersion || '1.0.0').trim() || '1.0.0'
}

function targetAppApiKey(auth: FilestackAuth, value: unknown): string {
  return String(value || auth.apiKey).trim()
}

function guardedManagementPath(value: unknown): string {
  const raw = requiredString(value, 'Management API Path')
  const withoutBase = raw.startsWith(MANAGEMENT_API_BASE_URL) ? raw.slice(MANAGEMENT_API_BASE_URL.length) : raw
  const path = withoutBase.startsWith('/') ? withoutBase : `/${withoutBase}`
  if (path.includes('://') || path.includes('..')) throw new Error('Management API Path must be relative and cannot contain traversal.')
  if (!path.startsWith('/apps')) throw new Error('Management API Path must start with /apps.')
  return path
}

async function managementToken(auth: FilestackAuth): Promise<string> {
  const { identifier, secretKey } = managementCredentials(auth)
  const response = await fetch(`${MANAGEMENT_API_BASE_URL}/auth`, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      Authorization: `Basic ${bytesToBase64(new TextEncoder().encode(`${identifier}:${secretKey}`))}`,
      'API-Version': '0.0.1',
    },
  })
  const payload = await readResponse(response)
  if (!response.ok) throw new Error(`Filestack Management auth error (${response.status}): ${errorMessage(payload)}`)
  const token = isRecord(payload) ? payload.token : undefined
  if (typeof token !== 'string' || !token) throw new Error('Filestack Management auth response did not include a token.')
  return token
}

async function managementRequest(
  authValue: unknown,
  path: string,
  method: FilestackMethod,
  options: { query?: JsonRecord; body?: JsonRecord; confirmMutation?: boolean } = {},
): Promise<unknown> {
  const auth = getAuth(authValue)
  if (MUTATION_METHODS.has(method) && options.confirmMutation !== true) throw new Error('Confirm Mutation must be checked for POST, PUT, or DELETE.')
  const token = await managementToken(auth)
  const response = await fetch(`${MANAGEMENT_API_BASE_URL}${appendQuery(path, options.query)}`, {
    method,
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${token}`,
      'API-Version': managementApiVersion(auth),
      ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  })
  const payload = await readResponse(response)
  if (!response.ok) throw new Error(`Filestack Management API error (${response.status}): ${errorMessage(payload)}`)
  return payload
}

function storePath(provider: string, handle?: unknown): string {
  const cleanProvider = encodeURIComponent(provider.trim() || 'S3')
  return `/store/${cleanProvider}${hasValue(handle) ? `/${encodeSegment(handle, 'Handle')}` : ''}`
}

async function storeFileBody(authValue: unknown, props: JsonRecord, fromUrl: boolean): Promise<unknown> {
  const auth = getAuth(authValue)
  const provider = String(props.provider || auth.defaultStorageProvider || 'S3')
  const query = await signedQuery(auth, props, {
    key: auth.apiKey,
    filename: props.fileName,
    mimetype: props.mimeType,
    path: props.path || auth.defaultPath,
    container: props.container || auth.defaultContainer,
  }, ['pick', 'store'])
  if (fromUrl) {
    const form = new URLSearchParams()
    form.set('url', requiredString(props.sourceUrl, 'Source URL'))
    return fileApiRequest(storePath(provider, props.handle), 'POST', {
      query,
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form,
    })
  }
  const resolved = await resolveFileInput(props.file, { defaultFilename: String(props.fileName || 'filestack-file') })
  return fileApiRequest(storePath(provider, props.handle), 'POST', {
    query: cleanObject({ ...query, filename: props.fileName || resolved.filename, mimetype: props.mimeType || resolved.mimeType }),
    headers: { 'Content-Type': String(props.mimeType || resolved.mimeType || 'application/octet-stream') },
    body: new Blob([resolved.bytes], { type: String(props.mimeType || resolved.mimeType || 'application/octet-stream') }),
  })
}

function fileMetadataQuery(props: JsonRecord): JsonRecord {
  return cleanObject({
    size: props.size,
    mimetype: props.mimetype,
    filename: props.filename,
    uploaded: props.uploaded,
    writeable: props.writeable,
    cloud: props.cloud,
    source_url: props.sourceUrlInfo,
    exif: props.exif,
    upload_status: props.uploadStatus,
    location: props.location,
    path: props.pathInfo,
    container: props.containerInfo,
  })
}

function guardedFileApiPath(value: unknown): string {
  const raw = requiredString(value, 'API Path')
  const withoutBase = raw.startsWith(FILE_API_BASE_URL) ? raw.slice(FILE_API_BASE_URL.length) : raw
  const path = withoutBase.startsWith('/') ? withoutBase : `/${withoutBase}`
  if (path.includes('://') || path.includes('..')) throw new Error('API Path must be relative to Filestack and cannot contain traversal.')
  if (!path.startsWith('/file/') && !path.startsWith('/store/')) throw new Error('API Path must start with /file/ or /store/.')
  return path
}

function guardedCdnPath(value: unknown): string {
  const raw = requiredString(value, 'CDN Path')
  if (raw.includes('://') || raw.includes('..')) throw new Error('CDN path must be relative and cannot contain traversal.')
  return raw.startsWith('/') ? raw : `/${raw}`
}

const policyProps = {
  expiresInSeconds: Property.Number({ displayName: 'Expires In Seconds', required: false, defaultValue: 3600 }),
  expiry: Property.Number({ displayName: 'Expiry Unix Timestamp', description: 'Optional explicit policy expiration timestamp in seconds.', required: false }),
  policyCalls: Property.ShortText({ displayName: 'Policy Calls CSV or JSON Array', description: 'Examples: read,convert,store,write,remove,runWorkflow,stat,exif.', required: false }),
  policyHandle: Property.ShortText({ displayName: 'Policy Handle', required: false }),
  policyContainer: Property.ShortText({ displayName: 'Policy Container Regex', required: false }),
  policyPath: Property.ShortText({ displayName: 'Policy Path Regex', required: false }),
  policyUrl: Property.ShortText({ displayName: 'Policy URL Regex', required: false }),
  minSize: Property.Number({ displayName: 'Minimum Size Bytes', required: false }),
  maxSize: Property.Number({ displayName: 'Maximum Size Bytes', required: false }),
  extraPolicy: Property.Json({ displayName: 'Extra Policy Fields', required: false }),
}

const optionalSecurityProps = {
  includeSecurity: Property.Checkbox({ displayName: 'Include Security Policy', description: 'Generate policy/signature from the connection app secret when provided.', required: false, defaultValue: false }),
  policy: Property.ShortText({ displayName: 'Precomputed Policy', required: false }),
  signature: Property.ShortText({ displayName: 'Precomputed Signature', required: false }),
  ...policyProps,
}

const targetAppProps = {
  targetApiKey: Property.ShortText({ displayName: 'Target App API Key', description: 'Defaults to the connection API key.', required: false }),
}

const webhookTypeProp = {
  webhookType: Property.StaticDropdown({
    displayName: 'Webhook Type',
    required: true,
    options: { options: FILESTACK_WEBHOOK_TYPES.map(value => ({ label: value, value })) },
  }),
}

const analyticsDateProps = {
  fromDate: Property.ShortText({ displayName: 'From Date', description: 'Optional YYYY-MM-DD start date.', required: false }),
  toDate: Property.ShortText({ displayName: 'To Date', description: 'Optional YYYY-MM-DD end date.', required: false }),
}

const whitelistTypeProp = {
  whitelistType: Property.StaticDropdown({
    displayName: 'Whitelist Type',
    required: true,
    defaultValue: 'delivery',
    options: { options: FILESTACK_WHITELIST_TYPES.map(value => ({ label: value, value })) },
  }),
}

const generatePolicySignatureAction = createAction({
  name: 'generate_security_policy_signature',
  displayName: 'Generate Security Policy Signature',
  description: 'Generate a Filestack Base64URL policy and HMAC-SHA256 signature from the connection app secret.',
  props: {
    callDefaults: Property.ShortText({ displayName: 'Default Calls CSV or JSON Array', description: 'Used when Policy Calls is blank.', required: false, defaultValue: 'read,convert,store,write,remove,runWorkflow,stat,exif' }),
    ...policyProps,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const auth = getAuth(context.auth)
    const defaults = stringList(props.callDefaults, 'Default Calls').length ? stringList(props.callDefaults, 'Default Calls') : ['read', 'convert']
    return signPolicy(auth, buildPolicyObject(props, defaults))
  },
})

const storeFileAction = createAction({
  name: 'store_file',
  displayName: 'Store File Upload',
  description: 'Upload binary file content directly to a Filestack storage provider and return stored file metadata.',
  props: {
    file: Property.File({ displayName: 'File', description: 'File URL, data URL, base64 payload, Blob, or inline file object.', required: true }),
    fileName: Property.ShortText({ displayName: 'File Name', required: false }),
    mimeType: Property.ShortText({ displayName: 'MIME Type', required: false }),
    provider: Property.ShortText({ displayName: 'Storage Provider', description: 'Example: S3, azure, gcs, dropbox, rackspace.', required: false, defaultValue: 'S3' }),
    handle: Property.ShortText({ displayName: 'Existing Handle', description: 'Optional handle path segment for provider-supported overwrite/store variants.', required: false }),
    path: Property.ShortText({ displayName: 'Storage Path', required: false }),
    container: Property.ShortText({ displayName: 'Container or Bucket', required: false }),
    ...optionalSecurityProps,
  },
  async run(context) {
    return storeFileBody(context.auth, context.propsValue as JsonRecord, false)
  },
})

const storeUrlAction = createAction({
  name: 'store_url',
  displayName: 'Store Remote URL',
  description: 'Store a public remote URL into a Filestack storage provider.',
  props: {
    sourceUrl: Property.ShortText({ displayName: 'Source URL', required: true }),
    fileName: Property.ShortText({ displayName: 'File Name', required: false }),
    mimeType: Property.ShortText({ displayName: 'MIME Type', required: false }),
    provider: Property.ShortText({ displayName: 'Storage Provider', required: false, defaultValue: 'S3' }),
    handle: Property.ShortText({ displayName: 'Existing Handle', required: false }),
    path: Property.ShortText({ displayName: 'Storage Path', required: false }),
    container: Property.ShortText({ displayName: 'Container or Bucket', required: false }),
    ...optionalSecurityProps,
  },
  async run(context) {
    return storeFileBody(context.auth, context.propsValue as JsonRecord, true)
  },
})

const getFileMetadataAction = createAction({
  name: 'get_file_metadata',
  displayName: 'Get File Metadata',
  description: 'Get Filestack file metadata such as size, mimetype, filename, uploaded timestamp, storage location, upload status, or EXIF.',
  props: {
    handle: Property.ShortText({ displayName: 'Handle', required: true }),
    size: Property.Checkbox({ displayName: 'Size', required: false, defaultValue: true }),
    mimetype: Property.Checkbox({ displayName: 'MIME Type', required: false, defaultValue: true }),
    filename: Property.Checkbox({ displayName: 'Filename', required: false, defaultValue: true }),
    uploaded: Property.Checkbox({ displayName: 'Uploaded Timestamp', required: false, defaultValue: true }),
    writeable: Property.Checkbox({ displayName: 'Writeable', required: false }),
    cloud: Property.Checkbox({ displayName: 'Cloud Storage', required: false }),
    sourceUrlInfo: Property.Checkbox({ displayName: 'Source URL Info', required: false }),
    exif: Property.Checkbox({ displayName: 'EXIF', description: 'Requires a policy with exif permission when security is enabled.', required: false }),
    uploadStatus: Property.Checkbox({ displayName: 'Upload Status', required: false }),
    location: Property.Checkbox({ displayName: 'Storage Location', required: false }),
    pathInfo: Property.Checkbox({ displayName: 'Storage Path', required: false }),
    containerInfo: Property.Checkbox({ displayName: 'Container', required: false }),
    ...optionalSecurityProps,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const auth = getAuth(context.auth)
    const query = await signedQuery(auth, props, fileMetadataQuery(props), props.exif ? ['stat', 'exif'] : ['stat'], String(props.handle))
    return fileApiRequest(`/file/${encodeSegment(props.handle, 'Handle')}/metadata`, 'GET', { query })
  },
})

const overwriteFileAction = createAction({
  name: 'overwrite_file',
  displayName: 'Overwrite File',
  description: 'Overwrite a writeable Filestack handle with new binary content. This requires a valid write policy/signature.',
  props: {
    handle: Property.ShortText({ displayName: 'Handle', required: true }),
    file: Property.File({ displayName: 'Replacement File', required: true }),
    fileName: Property.ShortText({ displayName: 'File Name', required: false }),
    mimeType: Property.ShortText({ displayName: 'MIME Type', required: false }),
    policy: Property.ShortText({ displayName: 'Precomputed Policy', required: false }),
    signature: Property.ShortText({ displayName: 'Precomputed Signature', required: false }),
    ...policyProps,
    confirmOverwrite: Property.Checkbox({ displayName: 'Confirm Overwrite', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    if (props.confirmOverwrite !== true) throw new Error('Confirm Overwrite must be checked.')
    const auth = getAuth(context.auth)
    const resolved = await resolveFileInput(props.file, { defaultFilename: String(props.fileName || 'filestack-replacement') })
    const query = await signedQuery(auth, props, {}, ['write'], String(props.handle), true)
    return fileApiRequest(`/file/${encodeSegment(props.handle, 'Handle')}`, 'POST', {
      query,
      headers: { 'Content-Type': String(props.mimeType || resolved.mimeType || 'application/octet-stream') },
      body: new Blob([resolved.bytes], { type: String(props.mimeType || resolved.mimeType || 'application/octet-stream') }),
    })
  },
})

const deleteFileAction = createAction({
  name: 'delete_file',
  displayName: 'Delete File',
  description: 'Delete a Filestack file by handle. This requires a valid remove policy/signature.',
  props: {
    handle: Property.ShortText({ displayName: 'Handle', required: true }),
    skipStorage: Property.Checkbox({ displayName: 'Skip Storage Delete', description: 'Remove from Filestack but leave the object in the backing storage container.', required: false }),
    policy: Property.ShortText({ displayName: 'Precomputed Policy', required: false }),
    signature: Property.ShortText({ displayName: 'Precomputed Signature', required: false }),
    ...policyProps,
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    if (props.confirmDelete !== true) throw new Error('Confirm Delete must be checked.')
    const auth = getAuth(context.auth)
    const query = await signedQuery(auth, props, { key: auth.apiKey, skip_storage: props.skipStorage }, ['remove'], String(props.handle), true)
    return fileApiRequest(`/file/${encodeSegment(props.handle, 'Handle')}`, 'DELETE', { query })
  },
})

const buildFileUrlAction = createAction({
  name: 'build_file_url',
  displayName: 'Build File URL',
  description: 'Build a Filestack CDN delivery URL for a file handle or external URL, optionally with security.',
  props: {
    source: Property.ShortText({ displayName: 'Handle or Source URL', required: true }),
    includeApiKey: Property.Checkbox({ displayName: 'Include API Key Segment', required: false, defaultValue: false }),
    ...optionalSecurityProps,
  },
  async run(context) {
    return { url: await buildCdnUrl(context.auth, context.propsValue as JsonRecord, [], ['read']) }
  },
})

const buildProcessingUrlAction = createAction({
  name: 'build_processing_url',
  displayName: 'Build Processing URL',
  description: 'Build a custom Filestack Processing Engine URL from slash-separated task segments or a JSON array.',
  props: {
    source: Property.ShortText({ displayName: 'Handle or Source URL', required: true }),
    tasks: Property.LongText({ displayName: 'Task Segments', description: 'Slash-separated tasks such as resize=w:600,h:400/output=f:jpg or a JSON array.', required: true }),
    includeApiKey: Property.Checkbox({ displayName: 'Include API Key Segment', required: false, defaultValue: true }),
    ...optionalSecurityProps,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return { url: await buildCdnUrl(context.auth, props, taskSegments(props.tasks), ['read', 'convert']) }
  },
})

const executeProcessingRequestAction = createAction({
  name: 'execute_processing_request',
  displayName: 'Execute Processing Request',
  description: 'Fetch a Filestack Processing Engine URL and return JSON or bounded text response metadata.',
  props: {
    source: Property.ShortText({ displayName: 'Handle or Source URL', required: true }),
    tasks: Property.LongText({ displayName: 'Task Segments', required: true }),
    includeApiKey: Property.Checkbox({ displayName: 'Include API Key Segment', required: false, defaultValue: true }),
    maxTextBytes: Property.Number({ displayName: 'Max Text Bytes', required: false, defaultValue: 262144 }),
    ...optionalSecurityProps,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const url = await buildCdnUrl(context.auth, props, taskSegments(props.tasks), ['read', 'convert'])
    const response = await fetch(url)
    const payload = await readResponse(response, Number(props.maxTextBytes ?? 262144))
    if (!response.ok) throw new Error(`Filestack processing error (${response.status}): ${errorMessage(payload)}`)
    return { url, response: payload }
  },
})

const buildImageResizeUrlAction = createAction({
  name: 'build_image_resize_url',
  displayName: 'Build Image Resize URL',
  description: 'Build a resize transformation URL with width, height, fit, align, and optional output conversion.',
  props: {
    source: Property.ShortText({ displayName: 'Handle or Source URL', required: true }),
    width: Property.Number({ displayName: 'Width', required: false }),
    height: Property.Number({ displayName: 'Height', required: false }),
    fit: Property.ShortText({ displayName: 'Fit', description: 'Example: clip, crop, scale, max.', required: false }),
    align: Property.ShortText({ displayName: 'Align', description: 'Example: center, top, bottom, left, right.', required: false }),
    outputFormat: Property.ShortText({ displayName: 'Output Format', description: 'Example: jpg, png, webp, pdf.', required: false }),
    quality: Property.Number({ displayName: 'Output Quality', required: false }),
    includeApiKey: Property.Checkbox({ displayName: 'Include API Key Segment', required: false, defaultValue: true }),
    ...optionalSecurityProps,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const tasks = [
      task('resize', cleanObject({ w: props.width, h: props.height, fit: props.fit, align: props.align })),
      hasValue(props.outputFormat) || hasValue(props.quality) ? task('output', cleanObject({ f: props.outputFormat, q: props.quality })) : '',
    ].filter(Boolean)
    return { url: await buildCdnUrl(context.auth, props, tasks, ['read', 'convert']) }
  },
})

const buildImageCropUrlAction = createAction({
  name: 'build_image_crop_url',
  displayName: 'Build Image Crop URL',
  description: 'Build a crop transformation URL using x/y/width/height dimensions.',
  props: {
    source: Property.ShortText({ displayName: 'Handle or Source URL', required: true }),
    x: Property.Number({ displayName: 'X', required: false }),
    y: Property.Number({ displayName: 'Y', required: false }),
    width: Property.Number({ displayName: 'Width', required: true }),
    height: Property.Number({ displayName: 'Height', required: true }),
    includeApiKey: Property.Checkbox({ displayName: 'Include API Key Segment', required: false, defaultValue: true }),
    ...optionalSecurityProps,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return { url: await buildCdnUrl(context.auth, props, [task('crop', { dim: `[${props.x ?? 0},${props.y ?? 0},${props.width},${props.height}]` })], ['read', 'convert']) }
  },
})

const buildSmartCropUrlAction = createAction({
  name: 'build_smart_crop_url',
  displayName: 'Build Smart Crop URL',
  description: 'Build a smart crop URL for face, object, or entropy-aware crops.',
  props: {
    source: Property.ShortText({ displayName: 'Handle or Source URL', required: true }),
    width: Property.Number({ displayName: 'Width', required: true }),
    height: Property.Number({ displayName: 'Height', required: true }),
    mode: Property.ShortText({ displayName: 'Mode', description: 'Example: face, object, auto.', required: false }),
    includeApiKey: Property.Checkbox({ displayName: 'Include API Key Segment', required: false, defaultValue: true }),
    ...optionalSecurityProps,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return { url: await buildCdnUrl(context.auth, props, [task('smart_crop', cleanObject({ width: props.width, height: props.height, mode: props.mode }))], ['read', 'convert']) }
  },
})

const buildWatermarkUrlAction = createAction({
  name: 'build_watermark_url',
  displayName: 'Build Watermark URL',
  description: 'Build an image watermark transformation URL.',
  props: {
    source: Property.ShortText({ displayName: 'Handle or Source URL', required: true }),
    watermarkHandleOrUrl: Property.ShortText({ displayName: 'Watermark Handle or URL', required: true }),
    size: Property.Number({ displayName: 'Size Percent', required: false }),
    position: Property.ShortText({ displayName: 'Position', description: 'Example: [bottom,right] or center.', required: false }),
    includeApiKey: Property.Checkbox({ displayName: 'Include API Key Segment', required: false, defaultValue: true }),
    ...optionalSecurityProps,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return { url: await buildCdnUrl(context.auth, props, [task('watermark', cleanObject({ f: props.watermarkHandleOrUrl, size: props.size, position: props.position }))], ['read', 'convert']) }
  },
})

const buildOutputConversionUrlAction = createAction({
  name: 'build_output_conversion_url',
  displayName: 'Build Output Conversion URL',
  description: 'Build an output conversion URL for image or document formats.',
  props: {
    source: Property.ShortText({ displayName: 'Handle or Source URL', required: true }),
    format: Property.ShortText({ displayName: 'Format', description: 'Example: jpg, png, webp, pdf, doc.', required: true }),
    quality: Property.Number({ displayName: 'Quality', required: false }),
    page: Property.Number({ displayName: 'Page', required: false }),
    density: Property.Number({ displayName: 'Density', required: false }),
    includeApiKey: Property.Checkbox({ displayName: 'Include API Key Segment', required: false, defaultValue: true }),
    ...optionalSecurityProps,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return { url: await buildCdnUrl(context.auth, props, [task('output', cleanObject({ f: props.format, q: props.quality, page: props.page, density: props.density }))], ['read', 'convert']) }
  },
})

const buildImageIntelligenceUrlAction = createAction({
  name: 'build_image_intelligence_url',
  displayName: 'Build Image Intelligence URL',
  description: 'Build a Filestack intelligence task URL such as tags, SFW, captioning, text sentiment, phishing detection, or OCR.',
  props: {
    source: Property.ShortText({ displayName: 'Handle or Source URL', required: true }),
    intelligenceTask: Property.StaticDropdown({
      displayName: 'Intelligence Task',
      required: true,
      options: {
        options: [
          { label: 'Image Tags', value: 'tags' },
          { label: 'Image SFW', value: 'sfw' },
          { label: 'Image Caption', value: 'caption' },
          { label: 'Image Sentiment', value: 'image_sentiment' },
          { label: 'Phishing Detection', value: 'phishing_detection' },
          { label: 'Text Sentiment', value: 'text_sentiment' },
          { label: 'OCR', value: 'ocr' },
          { label: 'Video Tags', value: 'video_tags' },
          { label: 'Video SFW', value: 'video_sfw' },
        ],
      },
    }),
    params: Property.Json({ displayName: 'Task Parameters', required: false }),
    includeApiKey: Property.Checkbox({ displayName: 'Include API Key Segment', required: false, defaultValue: true }),
    ...optionalSecurityProps,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return { url: await buildCdnUrl(context.auth, props, [task(String(props.intelligenceTask), jsonObject(props.params, 'Task Parameters'))], ['read', 'convert']) }
  },
})

const buildStoreTaskUrlAction = createAction({
  name: 'build_store_task_url',
  displayName: 'Build Store Task URL',
  description: 'Build a Processing Engine store task URL, optionally triggering workflow IDs after storing.',
  props: {
    source: Property.ShortText({ displayName: 'Handle or Source URL', required: true }),
    workflows: Property.ShortText({ displayName: 'Workflow IDs CSV or JSON Array', required: false }),
    storeParams: Property.Json({ displayName: 'Additional Store Parameters', required: false }),
    includeApiKey: Property.Checkbox({ displayName: 'Include API Key Segment', required: false, defaultValue: true }),
    ...optionalSecurityProps,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const workflows = stringList(props.workflows, 'Workflow IDs')
    return {
      url: await buildCdnUrl(context.auth, props, [
        task('store', cleanObject({
          ...jsonObject(props.storeParams, 'Additional Store Parameters'),
          workflows: workflows.length ? `[${workflows.map(item => `"${item}"`).join(',')}]` : undefined,
        })),
      ], ['read', 'store', 'runWorkflow']),
    }
  },
})

const buildVideoConvertUrlAction = createAction({
  name: 'build_video_convert_url',
  displayName: 'Build Video/Audio Convert URL',
  description: 'Build an asynchronous video_convert transformation URL for audio/video transcoding.',
  props: {
    source: Property.ShortText({ displayName: 'Handle or Source URL', required: true }),
    preset: Property.ShortText({ displayName: 'Preset', description: 'Example: mp4, webm, hls.variant, thumbnail, mp3, aac.', required: false }),
    width: Property.Number({ displayName: 'Width', required: false }),
    height: Property.Number({ displayName: 'Height', required: false }),
    extname: Property.ShortText({ displayName: 'Extension Name', description: 'Example: .mp4', required: false }),
    title: Property.ShortText({ displayName: 'Title', required: false }),
    clipOffset: Property.ShortText({ displayName: 'Clip Offset', description: 'Example: 00:00:05', required: false }),
    clipLength: Property.ShortText({ displayName: 'Clip Length', description: 'Example: 00:00:10', required: false }),
    thumbnailOffset: Property.ShortText({ displayName: 'Thumbnail Offset', required: false }),
    additionalOptions: Property.Json({ displayName: 'Additional video_convert Options', required: false }),
    includeApiKey: Property.Checkbox({ displayName: 'Include API Key Segment', required: false, defaultValue: true }),
    ...optionalSecurityProps,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const params = cleanObject({
      preset: props.preset,
      width: props.width,
      height: props.height,
      extname: props.extname,
      title: props.title,
      clip_offset: props.clipOffset,
      clip_length: props.clipLength,
      thumbnail_offset: props.thumbnailOffset,
      ...jsonObject(props.additionalOptions, 'Additional video_convert Options'),
    })
    return { url: await buildCdnUrl(context.auth, props, [task('video_convert', params)], ['read', 'convert']) }
  },
})

const startVideoConversionAction = createAction({
  name: 'start_video_conversion',
  displayName: 'Start Video/Audio Conversion',
  description: 'Start an asynchronous Filestack video/audio conversion and return the initial job response.',
  props: buildVideoConvertUrlAction.props,
  async run(context) {
    const props = context.propsValue as JsonRecord
    const url = (await buildVideoConvertUrlAction.run(context as any) as JsonRecord).url as string
    const response = await fetch(url)
    const payload = await readResponse(response)
    if (!response.ok) throw new Error(`Filestack video conversion error (${response.status}): ${errorMessage(payload)}`)
    return { url, response: payload }
  },
})

const getVideoInfoAction = createAction({
  name: 'get_video_info',
  displayName: 'Get Video/Audio Metadata',
  description: 'Fetch video_info metadata for an audio or video handle.',
  props: {
    source: Property.ShortText({ displayName: 'Handle or Source URL', required: true }),
    includeApiKey: Property.Checkbox({ displayName: 'Include API Key Segment', required: false, defaultValue: true }),
    ...optionalSecurityProps,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const url = await buildCdnUrl(context.auth, props, ['video_info'], ['read', 'convert'])
    const response = await fetch(url)
    const payload = await readResponse(response)
    if (!response.ok) throw new Error(`Filestack video_info error (${response.status}): ${errorMessage(payload)}`)
    return { url, response: payload }
  },
})

const runWorkflowAction = createAction({
  name: 'run_workflow',
  displayName: 'Run Workflow',
  description: 'Run a Filestack workflow on a handle or source URL using the Processing Engine run_workflow task.',
  props: {
    source: Property.ShortText({ displayName: 'Handle or Source URL', required: true }),
    workflowId: Property.ShortText({ displayName: 'Workflow ID', required: true }),
    policy: Property.ShortText({ displayName: 'Precomputed Policy', required: false }),
    signature: Property.ShortText({ displayName: 'Precomputed Signature', required: false }),
    ...policyProps,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const url = await buildCdnUrl(context.auth, { ...props, includeApiKey: true, includeSecurity: true }, [task('run_workflow', { id: props.workflowId })], ['read', 'runWorkflow'], 'source')
    const response = await fetch(url)
    const payload = await readResponse(response)
    if (!response.ok) throw new Error(`Filestack workflow error (${response.status}): ${errorMessage(payload)}`)
    return { url, response: payload }
  },
})

async function workflowStatusUrl(authValue: unknown, props: JsonRecord): Promise<string> {
  const auth = getAuth(authValue)
  const security = await resolveSecurity(auth, { ...props, includeSecurity: true }, ['runWorkflow'], undefined, true)
  const segments = [
    getCdnBase(auth),
    encodeURIComponent(auth.apiKey),
    securityTask(security),
    task('workflow_status', { job_id: requiredString(props.jobId, 'Workflow Job ID') }),
  ].filter(Boolean)
  return segments.join('/')
}

const getWorkflowStatusAction = createAction({
  name: 'get_workflow_status',
  displayName: 'Get Workflow Status',
  description: 'Get the status and result payload for a Filestack workflow job ID.',
  props: {
    jobId: Property.ShortText({ displayName: 'Workflow Job ID', required: true }),
    policy: Property.ShortText({ displayName: 'Precomputed Policy', required: false }),
    signature: Property.ShortText({ displayName: 'Precomputed Signature', required: false }),
    ...policyProps,
  },
  async run(context) {
    const url = await workflowStatusUrl(context.auth, context.propsValue as JsonRecord)
    const response = await fetch(url)
    const payload = await readResponse(response)
    if (!response.ok) throw new Error(`Filestack workflow status error (${response.status}): ${errorMessage(payload)}`)
    return { url, response: payload }
  },
})

const listManagementAppsAction = createAction({
  name: 'list_management_apps',
  displayName: 'List Management Apps',
  description: 'List Filestack apps available to the Management API credentials.',
  props: {},
  async run(context) {
    return managementRequest(context.auth, '/apps', 'GET')
  },
})

const createManagementAppAction = createAction({
  name: 'create_management_app',
  displayName: 'Create Management App',
  description: 'Create a Filestack app from a Management API JSON payload.',
  props: {
    app: Property.Json({ displayName: 'App Payload', description: 'JSON body accepted by POST /apps.', required: true }),
    confirmMutation: Property.Checkbox({ displayName: 'Confirm Create', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return managementRequest(context.auth, '/apps', 'POST', {
      body: jsonObject(props.app, 'App Payload'),
      confirmMutation: props.confirmMutation === true,
    })
  },
})

const getManagementAppAction = createAction({
  name: 'get_management_app',
  displayName: 'Get Management App',
  description: 'Get Filestack app settings for a target API key.',
  props: targetAppProps,
  async run(context) {
    const auth = getAuth(context.auth)
    const props = context.propsValue as JsonRecord
    return managementRequest(auth, `/apps/${encodeSegment(targetAppApiKey(auth, props.targetApiKey), 'Target App API Key')}`, 'GET')
  },
})

const updateManagementAppAction = createAction({
  name: 'update_management_app',
  displayName: 'Update Management App',
  description: 'Update a Filestack app with a Management API JSON payload.',
  props: {
    ...targetAppProps,
    app: Property.Json({ displayName: 'App Payload', description: 'JSON body accepted by POST /apps/{apikey}.', required: true }),
    confirmMutation: Property.Checkbox({ displayName: 'Confirm Update', required: true }),
  },
  async run(context) {
    const auth = getAuth(context.auth)
    const props = context.propsValue as JsonRecord
    return managementRequest(auth, `/apps/${encodeSegment(targetAppApiKey(auth, props.targetApiKey), 'Target App API Key')}`, 'POST', {
      body: jsonObject(props.app, 'App Payload'),
      confirmMutation: props.confirmMutation === true,
    })
  },
})

const deleteManagementAppAction = createAction({
  name: 'delete_management_app',
  displayName: 'Delete Management App',
  description: 'Delete a Filestack app by API key. This is destructive and requires explicit confirmation.',
  props: {
    targetApiKey: Property.ShortText({ displayName: 'Target App API Key', required: true }),
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const auth = getAuth(context.auth)
    if (props.confirmDelete !== true) throw new Error('Confirm Delete must be checked.')
    return managementRequest(auth, `/apps/${encodeSegment(targetAppApiKey(auth, props.targetApiKey), 'Target App API Key')}`, 'DELETE', {
      confirmMutation: true,
    })
  },
})

const getSecuritySettingsAction = createAction({
  name: 'get_security_settings',
  displayName: 'Get Security Settings',
  description: 'Get security policy settings for a Filestack app.',
  props: targetAppProps,
  async run(context) {
    const auth = getAuth(context.auth)
    const props = context.propsValue as JsonRecord
    return managementRequest(auth, `/apps/${encodeSegment(targetAppApiKey(auth, props.targetApiKey), 'Target App API Key')}/security`, 'GET')
  },
})

const updateSecuritySettingsAction = createAction({
  name: 'update_security_settings',
  displayName: 'Update Security Settings',
  description: 'Enable, disable, or rotate Filestack security settings for an app.',
  props: {
    ...targetAppProps,
    enabled: Property.Checkbox({ displayName: 'Security Enabled', required: false }),
    resetSecret: Property.Checkbox({ displayName: 'Reset App Secret', description: 'Rotates the Filestack app secret when enabled by the provider.', required: false, defaultValue: false }),
    confirmMutation: Property.Checkbox({ displayName: 'Confirm Security Change', required: true }),
  },
  async run(context) {
    const auth = getAuth(context.auth)
    const props = context.propsValue as JsonRecord
    return managementRequest(auth, `/apps/${encodeSegment(targetAppApiKey(auth, props.targetApiKey), 'Target App API Key')}/security`, 'POST', {
      body: cleanObject({ enabled: props.enabled, reset_secret: props.resetSecret }),
      confirmMutation: props.confirmMutation === true,
    })
  },
})

const listWebhooksAction = createAction({
  name: 'list_webhooks',
  displayName: 'List Webhooks',
  description: 'List managed webhooks for a Filestack app.',
  props: targetAppProps,
  async run(context) {
    const auth = getAuth(context.auth)
    const props = context.propsValue as JsonRecord
    return managementRequest(auth, `/apps/${encodeSegment(targetAppApiKey(auth, props.targetApiKey), 'Target App API Key')}/webhooks`, 'GET')
  },
})

const createWebhookAction = createAction({
  name: 'create_webhook',
  displayName: 'Create Webhook',
  description: 'Create a managed Filestack webhook subscription for a target app.',
  props: {
    ...targetAppProps,
    url: Property.ShortText({ displayName: 'Webhook URL', required: true }),
    ...webhookTypeProp,
    confirmMutation: Property.Checkbox({ displayName: 'Confirm Create', required: true }),
  },
  async run(context) {
    const auth = getAuth(context.auth)
    const props = context.propsValue as JsonRecord
    return managementRequest(auth, `/apps/${encodeSegment(targetAppApiKey(auth, props.targetApiKey), 'Target App API Key')}/webhooks`, 'POST', {
      body: cleanObject({ url: props.url, type: props.webhookType }),
      confirmMutation: props.confirmMutation === true,
    })
  },
})

const updateWebhookAction = createAction({
  name: 'update_webhook',
  displayName: 'Update Webhook',
  description: 'Update a managed Filestack webhook URL or type.',
  props: {
    ...targetAppProps,
    webhookId: Property.ShortText({ displayName: 'Webhook ID', required: true }),
    url: Property.ShortText({ displayName: 'Webhook URL', required: false }),
    ...webhookTypeProp,
    confirmMutation: Property.Checkbox({ displayName: 'Confirm Update', required: true }),
  },
  async run(context) {
    const auth = getAuth(context.auth)
    const props = context.propsValue as JsonRecord
    return managementRequest(auth, `/apps/${encodeSegment(targetAppApiKey(auth, props.targetApiKey), 'Target App API Key')}/webhooks/${encodeSegment(props.webhookId, 'Webhook ID')}`, 'POST', {
      body: cleanObject({ url: props.url, type: props.webhookType }),
      confirmMutation: props.confirmMutation === true,
    })
  },
})

const deleteWebhookAction = createAction({
  name: 'delete_webhook',
  displayName: 'Delete Webhook',
  description: 'Delete a managed Filestack webhook subscription.',
  props: {
    ...targetAppProps,
    webhookId: Property.ShortText({ displayName: 'Webhook ID', required: true }),
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true }),
  },
  async run(context) {
    const auth = getAuth(context.auth)
    const props = context.propsValue as JsonRecord
    if (props.confirmDelete !== true) throw new Error('Confirm Delete must be checked.')
    return managementRequest(auth, `/apps/${encodeSegment(targetAppApiKey(auth, props.targetApiKey), 'Target App API Key')}/webhooks/${encodeSegment(props.webhookId, 'Webhook ID')}`, 'DELETE', {
      confirmMutation: true,
    })
  },
})

function analyticsQuery(props: JsonRecord): JsonRecord {
  return cleanObject({ from_date: props.fromDate, to_date: props.toDate })
}

const getAnalyticsOverviewAction = createAction({
  name: 'get_analytics_overview',
  displayName: 'Get Analytics Overview',
  description: 'Get Filestack app analytics overview for an optional date range.',
  props: { ...targetAppProps, ...analyticsDateProps },
  async run(context) {
    const auth = getAuth(context.auth)
    const props = context.propsValue as JsonRecord
    return managementRequest(auth, `/apps/${encodeSegment(targetAppApiKey(auth, props.targetApiKey), 'Target App API Key')}/analytics/overview`, 'GET', {
      query: analyticsQuery(props),
    })
  },
})

const getDailyAnalyticsAction = createAction({
  name: 'get_daily_analytics',
  displayName: 'Get Daily Analytics',
  description: 'Get daily Filestack app analytics for an optional date range.',
  props: { ...targetAppProps, ...analyticsDateProps },
  async run(context) {
    const auth = getAuth(context.auth)
    const props = context.propsValue as JsonRecord
    return managementRequest(auth, `/apps/${encodeSegment(targetAppApiKey(auth, props.targetApiKey), 'Target App API Key')}/analytics/overview/daily`, 'GET', {
      query: analyticsQuery(props),
    })
  },
})

const getAnalyticsFiletypesAction = createAction({
  name: 'get_analytics_filetypes',
  displayName: 'Get Filetype Analytics',
  description: 'Get Filestack analytics grouped by file type.',
  props: { ...targetAppProps, ...analyticsDateProps },
  async run(context) {
    const auth = getAuth(context.auth)
    const props = context.propsValue as JsonRecord
    return managementRequest(auth, `/apps/${encodeSegment(targetAppApiKey(auth, props.targetApiKey), 'Target App API Key')}/analytics/filetypes`, 'GET', {
      query: analyticsQuery(props),
    })
  },
})

const getAnalyticsServiceAction = createAction({
  name: 'get_analytics_service',
  displayName: 'Get Service Analytics',
  description: 'Get Filestack analytics grouped by service.',
  props: { ...targetAppProps, ...analyticsDateProps },
  async run(context) {
    const auth = getAuth(context.auth)
    const props = context.propsValue as JsonRecord
    return managementRequest(auth, `/apps/${encodeSegment(targetAppApiKey(auth, props.targetApiKey), 'Target App API Key')}/analytics/service`, 'GET', {
      query: analyticsQuery(props),
    })
  },
})

const getWhitelistedDomainsAction = createAction({
  name: 'get_whitelisted_domains',
  displayName: 'Get Whitelisted Domains',
  description: 'Get Filestack whitelisted domain settings for upload and delivery.',
  props: targetAppProps,
  async run(context) {
    const auth = getAuth(context.auth)
    const props = context.propsValue as JsonRecord
    return managementRequest(auth, `/apps/${encodeSegment(targetAppApiKey(auth, props.targetApiKey), 'Target App API Key')}/whitelisted_domains`, 'GET')
  },
})

const setWhitelistedDomainsBlockNoOriginAction = createAction({
  name: 'set_whitelisted_domains_block_no_origin',
  displayName: 'Set Domain Block No-Origin Rules',
  description: 'Set whether Filestack blocks upload or delivery requests with no Origin header.',
  props: {
    ...targetAppProps,
    delivery: Property.Checkbox({ displayName: 'Block Delivery Without Origin', required: false }),
    upload: Property.Checkbox({ displayName: 'Block Upload Without Origin', required: false }),
    confirmMutation: Property.Checkbox({ displayName: 'Confirm Change', required: true }),
  },
  async run(context) {
    const auth = getAuth(context.auth)
    const props = context.propsValue as JsonRecord
    return managementRequest(auth, `/apps/${encodeSegment(targetAppApiKey(auth, props.targetApiKey), 'Target App API Key')}/whitelisted_domains/block_no_origin`, 'POST', {
      body: cleanObject({ delivery: props.delivery, upload: props.upload }),
      confirmMutation: props.confirmMutation === true,
    })
  },
})

const addWhitelistedDomainsAction = createAction({
  name: 'add_whitelisted_domains',
  displayName: 'Add Whitelisted Domains',
  description: 'Add upload or delivery whitelisted domains for a Filestack app.',
  props: {
    ...targetAppProps,
    ...whitelistTypeProp,
    domains: Property.LongText({ displayName: 'Domains CSV or JSON Array', required: true }),
    confirmMutation: Property.Checkbox({ displayName: 'Confirm Add', required: true }),
  },
  async run(context) {
    const auth = getAuth(context.auth)
    const props = context.propsValue as JsonRecord
    return managementRequest(auth, `/apps/${encodeSegment(targetAppApiKey(auth, props.targetApiKey), 'Target App API Key')}/whitelisted_domains/${encodeSegment(props.whitelistType, 'Whitelist Type')}/add`, 'POST', {
      body: { domains: stringList(props.domains, 'Domains') },
      confirmMutation: props.confirmMutation === true,
    })
  },
})

const removeWhitelistedDomainsAction = createAction({
  name: 'remove_whitelisted_domains',
  displayName: 'Remove Whitelisted Domains',
  description: 'Remove upload or delivery whitelisted domains from a Filestack app.',
  props: {
    ...targetAppProps,
    ...whitelistTypeProp,
    domains: Property.LongText({ displayName: 'Domains CSV or JSON Array', required: true }),
    confirmMutation: Property.Checkbox({ displayName: 'Confirm Remove', required: true }),
  },
  async run(context) {
    const auth = getAuth(context.auth)
    const props = context.propsValue as JsonRecord
    return managementRequest(auth, `/apps/${encodeSegment(targetAppApiKey(auth, props.targetApiKey), 'Target App API Key')}/whitelisted_domains/${encodeSegment(props.whitelistType, 'Whitelist Type')}/remove`, 'POST', {
      body: { domains: stringList(props.domains, 'Domains') },
      confirmMutation: props.confirmMutation === true,
    })
  },
})

const dropWhitelistedDomainsAction = createAction({
  name: 'drop_whitelisted_domains',
  displayName: 'Drop Whitelisted Domains',
  description: 'Delete all whitelisted domains for an upload or delivery whitelist type.',
  props: {
    ...targetAppProps,
    ...whitelistTypeProp,
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true }),
  },
  async run(context) {
    const auth = getAuth(context.auth)
    const props = context.propsValue as JsonRecord
    if (props.confirmDelete !== true) throw new Error('Confirm Delete must be checked.')
    return managementRequest(auth, `/apps/${encodeSegment(targetAppApiKey(auth, props.targetApiKey), 'Target App API Key')}/whitelisted_domains/${encodeSegment(props.whitelistType, 'Whitelist Type')}`, 'DELETE', {
      confirmMutation: true,
    })
  },
})

const customManagementApiCallAction = createAction({
  name: 'custom_management_api_call',
  displayName: 'Custom Management API Call',
  description: 'Call a bounded Filestack Management API /apps endpoint using the connection Management API credentials.',
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'GET',
      options: { options: ['GET', 'POST', 'PUT', 'DELETE'].map(value => ({ label: value, value })) },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'Relative Management API path beginning with /apps.', required: true }),
    query: Property.Json({ displayName: 'Query Parameters', required: false }),
    body: Property.Json({ displayName: 'JSON Body', required: false }),
    confirmMutation: Property.Checkbox({ displayName: 'Confirm Mutation', description: 'Required for POST, PUT, and DELETE.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const method = String(props.method || 'GET').toUpperCase() as FilestackMethod
    return managementRequest(context.auth, guardedManagementPath(props.path), method, {
      query: jsonObject(props.query, 'Query Parameters'),
      body: method === 'GET' ? undefined : jsonObject(props.body, 'JSON Body'),
      confirmMutation: props.confirmMutation === true,
    })
  },
})

const customFileApiCallAction = createAction({
  name: 'custom_file_api_call',
  displayName: 'Custom File API Call',
  description: 'Call a bounded Filestack File API /file or /store endpoint with optional policy/signature.',
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'GET',
      options: { options: ['GET', 'POST', 'PUT', 'DELETE'].map(value => ({ label: value, value })) },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'Relative path beginning with /file/ or /store/.', required: true }),
    query: Property.Json({ displayName: 'Query Parameters', required: false }),
    body: Property.Json({ displayName: 'JSON or Form Body', required: false }),
    contentType: Property.ShortText({ displayName: 'Content Type', required: false, defaultValue: 'application/json' }),
    includeApiKey: Property.Checkbox({ displayName: 'Include API Key', required: false, defaultValue: true }),
    includeSecurity: Property.Checkbox({ displayName: 'Include Security Policy', required: false, defaultValue: false }),
    policy: Property.ShortText({ displayName: 'Precomputed Policy', required: false }),
    signature: Property.ShortText({ displayName: 'Precomputed Signature', required: false }),
    ...policyProps,
    confirmMutation: Property.Checkbox({ displayName: 'Confirm Mutation', description: 'Required for POST, PUT, and DELETE.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const method = String(props.method || 'GET').toUpperCase() as FilestackMethod
    if (MUTATION_METHODS.has(method) && props.confirmMutation !== true) throw new Error('Confirm Mutation must be checked for POST, PUT, or DELETE.')
    const auth = getAuth(context.auth)
    const query = await signedQuery(auth, props, cleanObject({ ...(jsonObject(props.query, 'Query Parameters')), key: props.includeApiKey !== false ? auth.apiKey : undefined }), ['read', 'convert', 'store', 'write', 'remove', 'stat', 'exif', 'runWorkflow'])
    const bodyObject = jsonObject(props.body, 'JSON or Form Body')
    const contentType = String(props.contentType || 'application/json')
    let body: BodyInit | undefined
    if (method !== 'GET' && Object.keys(bodyObject).length) {
      if (contentType.includes('x-www-form-urlencoded')) {
        const form = new URLSearchParams()
        for (const [key, value] of Object.entries(bodyObject)) form.set(key, typeof value === 'string' ? value : JSON.stringify(value))
        body = form
      } else {
        body = JSON.stringify(bodyObject)
      }
    }
    return fileApiRequest(guardedFileApiPath(props.path), method, { query, headers: body ? { 'Content-Type': contentType } : undefined, body })
  },
})

const customCdnRequestAction = createAction({
  name: 'custom_cdn_request',
  displayName: 'Custom CDN/Processing Request',
  description: 'Fetch a bounded relative Filestack CDN/Processing path and return JSON or bounded text response metadata.',
  props: {
    path: Property.LongText({ displayName: 'Relative CDN Path', description: 'Example: /APIKEY/resize=w:600/HANDLE. Absolute URLs are rejected.', required: true }),
    maxTextBytes: Property.Number({ displayName: 'Max Text Bytes', required: false, defaultValue: 262144 }),
  },
  async run(context) {
    const auth = getAuth(context.auth)
    const url = `${getCdnBase(auth)}${guardedCdnPath((context.propsValue as JsonRecord).path)}`
    const response = await fetch(url)
    const payload = await readResponse(response, Number((context.propsValue as JsonRecord).maxTextBytes ?? 262144))
    if (!response.ok) throw new Error(`Filestack CDN error (${response.status}): ${errorMessage(payload)}`)
    return { url, response: payload }
  },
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

function rawWebhookBody(context: { payload?: unknown }, body: JsonRecord): { rawBody: string; exactRawBody: boolean } {
  const payload = isRecord(context.payload) ? context.payload : {}
  const raw = payload.rawBody ?? payload.raw
  if (typeof raw === 'string') return { rawBody: raw, exactRawBody: true }
  return { rawBody: JSON.stringify(body), exactRawBody: false }
}

async function verifyFilestackWebhook(authValue: unknown, headers: Record<string, unknown> | undefined, rawBody: string, overrideSecret?: unknown): Promise<boolean | undefined> {
  const auth = getAuth(authValue)
  const secret = String(overrideSecret || auth.webhookSigningSecret || '').trim()
  if (!secret) return undefined
  const timestamp = headerValue(headers, 'FS-Timestamp')
  const signature = headerValue(headers, 'FS-Signature')
  if (!timestamp || !signature || !rawBody) return false
  const expectedWithDot = await hmacHex(secret, `${timestamp}.${rawBody}`, 'SHA-256')
  const expectedNoDot = await hmacHex(secret, `${timestamp}${rawBody}`, 'SHA-256')
  return signature.split(',').map(part => part.trim()).some(part => part === expectedWithDot || part === expectedNoDot)
}

function filestackEventType(body: JsonRecord): string {
  const action = body.action ?? body.status ?? body.type ?? body.event
  return typeof action === 'string' ? action : ''
}

async function filteredWebhookEvents(context: any, defaultEventTypes?: string[]) {
  const props = context.propsValue as JsonRecord
  const body = webhookBody(context)
  const headers = isRecord(context.payload?.headers) ? context.payload.headers : undefined
  const raw = rawWebhookBody(context, body)
  const signatureVerified = await verifyFilestackWebhook(context.auth, headers, raw.rawBody, props.webhookSigningSecret)
  if (props.requireValidSignature === true && (signatureVerified !== true || !raw.exactRawBody)) {
    throw new Error('Filestack webhook signature verification failed or exact raw body was unavailable.')
  }
  const eventType = filestackEventType(body)
  const allowed = stringList(props.eventTypes, 'Event Types')
  const filters = allowed.length ? allowed : defaultEventTypes
  if (filters?.length && !filters.includes(eventType)) return []
  return [{
    ...body,
    _event_type: eventType,
    _fs_timestamp: headerValue(headers, 'FS-Timestamp'),
    _signature_header_present: Boolean(headerValue(headers, 'FS-Signature')),
    _exact_raw_body_available: raw.exactRawBody,
    ...(signatureVerified !== undefined ? { _signature_verified: signatureVerified } : {}),
  }]
}

function filestackWebhookTrigger(name: string, displayName: string, description: string, eventTypes?: string[]) {
  return createTrigger({
    name,
    displayName,
    description,
    type: TriggerStrategy.WEBHOOK,
    requireAuth: true,
    props: {
      eventTypes: Property.ShortText({ displayName: 'Event Types CSV or JSON Array', description: 'Optional Filestack action/status filter. Leave blank for typed defaults.', required: false }),
      requireValidSignature: Property.Checkbox({ displayName: 'Require Valid Signature', description: 'Requires exact raw body plus FS-Timestamp and FS-Signature headers.', required: false, defaultValue: false }),
      webhookSigningSecret: Property.ShortText({ displayName: 'Webhook Signing Secret Override', required: false }),
    },
    sampleData: {
      id: 30813791,
      action: eventTypes?.[0] ?? 'fp.upload',
      timestamp: 1521733983,
      text: { url: 'https://cdn.filestackcontent.com/HANDLE', filename: 'campaign.png', size: 158584 },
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

const webhookEventReceivedTrigger = filestackWebhookTrigger('webhook_event_received', 'Webhook Event Received', 'Receive any manually configured Filestack webhook event. Signature verification is available only when exact raw body is present.')
const fileUploadedWebhookTrigger = filestackWebhookTrigger('file_uploaded_webhook', 'File Uploaded Webhook', 'Receive Filestack fp.upload webhook events.', ['fp.upload'])
const fileConvertedWebhookTrigger = filestackWebhookTrigger('file_converted_webhook', 'File Converted Webhook', 'Receive Filestack fp.converse image or document conversion webhook events.', ['fp.converse'])
const fileOverwrittenWebhookTrigger = filestackWebhookTrigger('file_overwritten_webhook', 'File Overwritten Webhook', 'Receive Filestack fp.overwrite webhook events.', ['fp.overwrite'])
const fileDeletedWebhookTrigger = filestackWebhookTrigger('file_deleted_webhook', 'File Deleted Webhook', 'Receive Filestack fp.delete webhook events.', ['fp.delete'])
const workflowWebhookTrigger = filestackWebhookTrigger('workflow_webhook', 'Workflow Webhook', 'Receive Filestack fs.workflow webhook events.', ['fs.workflow'])
const videoConversionWebhookTrigger = filestackWebhookTrigger('video_conversion_webhook', 'Video Conversion Webhook', 'Receive Filestack video/audio conversion completion webhook events.', ['completed'])

const workflowStatusChangedTrigger = createTrigger({
  name: 'workflow_status_changed',
  displayName: 'Workflow Status Changed',
  description: 'Poll a Filestack workflow job and emit when its status changes, with optional finished-only filtering.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    jobId: Property.ShortText({ displayName: 'Workflow Job ID', required: true }),
    finishedOnly: Property.Checkbox({ displayName: 'Finished Only', required: false, defaultValue: false }),
    policy: Property.ShortText({ displayName: 'Precomputed Policy', required: false }),
    signature: Property.ShortText({ displayName: 'Precomputed Signature', required: false }),
    ...policyProps,
  },
  sampleData: { jobid: '5aef4e90-4c6c-4779-ac8b-289cff108792', status: 'Finished', workflow: 'workflow-id' },
  async test(context) {
    const url = await workflowStatusUrl(context.auth, context.propsValue as JsonRecord)
    const response = await fetch(url)
    return [await readResponse(response)]
  },
  async onEnable(context) {
    const url = await workflowStatusUrl(context.auth, context.propsValue as JsonRecord)
    const response = await fetch(url)
    const current = await readResponse(response)
    const body = isRecord(current) ? current : {}
    await context.store.put('filestackWorkflowStatus', JSON.stringify({ jobId: (context.propsValue as JsonRecord).jobId, status: body.status, updatedAt: body.updatedAt }))
  },
  async onDisable(context) {
    await context.store.delete('filestackWorkflowStatus')
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const url = await workflowStatusUrl(context.auth, props)
    const response = await fetch(url)
    const current = await readResponse(response)
    const body = isRecord(current) ? current : {}
    const previous = jsonObject((await context.store.get('filestackWorkflowStatus')) as string | null, 'Stored Workflow Status')
    await context.store.put('filestackWorkflowStatus', JSON.stringify({ jobId: props.jobId, status: body.status, updatedAt: body.updatedAt }))
    const status = String(body.status ?? '')
    const changed = status && (status !== String(previous.status ?? '') || String(body.updatedAt ?? '') !== String(previous.updatedAt ?? ''))
    const finished = /finished|complete|completed|failed|error/i.test(status)
    return changed && (props.finishedOnly !== true || finished) ? [{ url, ...body }] : []
  },
})

export const filestack = createPiece({
  displayName: 'Filestack',
  description: 'Upload, store, overwrite, delete, transform, transcode, workflow-run, and receive webhook events for Filestack media assets.',
  auth: PieceAuth.CustomAuth({
    displayName: 'Filestack Credentials',
    description: 'Filestack API key plus optional app secret, webhook signing secret, and Management API credentials.',
    required: true,
    props: {
      apiKey: Property.ShortText({ displayName: 'API Key', required: true }),
      appSecret: PieceAuth.SecretText({ displayName: 'App Secret', description: 'Required for policy/signature generation, overwrite/delete, secure processing, and workflow status requests.', required: false }),
      webhookSigningSecret: PieceAuth.SecretText({ displayName: 'Webhook Signing Secret', description: 'Optional secret configured in the Filestack Developer Portal webhook settings.', required: false }),
      managementClientIdentifier: Property.ShortText({ displayName: 'Management Client ID', description: 'Optional Management API credential used for app, webhook, analytics, and whitelisted-domain actions.', required: false }),
      managementSecretKey: PieceAuth.SecretText({ displayName: 'Management Secret Key', description: 'Optional Management API secret key. Required with Management Client ID for Management API actions.', required: false }),
      managementApiVersion: Property.ShortText({ displayName: 'Management API Version', description: 'Defaults to 1.0.0.', required: false, defaultValue: '1.0.0' }),
      defaultStorageProvider: Property.ShortText({ displayName: 'Default Storage Provider', description: 'Example: S3.', required: false }),
      defaultContainer: Property.ShortText({ displayName: 'Default Container or Bucket', required: false }),
      defaultPath: Property.ShortText({ displayName: 'Default Storage Path', required: false }),
      cdnBaseUrl: Property.ShortText({ displayName: 'CDN Base URL', description: 'Defaults to https://cdn.filestackcontent.com. Use this for a Filestack custom CNAME.', required: false }),
    },
  }),
  minimumSupportedRelease: '0.30.0',
  logoUrl: 'https://cdn.activepieces.com/pieces/filestack.png',
  categories: [PieceCategory.CONTENT_AND_FILES, PieceCategory.DEVELOPER_TOOLS],
  authors: ['weavz'],
  actions: [
    generatePolicySignatureAction,
    storeFileAction,
    storeUrlAction,
    getFileMetadataAction,
    overwriteFileAction,
    deleteFileAction,
    buildFileUrlAction,
    buildProcessingUrlAction,
    executeProcessingRequestAction,
    buildImageResizeUrlAction,
    buildImageCropUrlAction,
    buildSmartCropUrlAction,
    buildWatermarkUrlAction,
    buildOutputConversionUrlAction,
    buildImageIntelligenceUrlAction,
    buildStoreTaskUrlAction,
    buildVideoConvertUrlAction,
    startVideoConversionAction,
    getVideoInfoAction,
    runWorkflowAction,
    getWorkflowStatusAction,
    listManagementAppsAction,
    createManagementAppAction,
    getManagementAppAction,
    updateManagementAppAction,
    deleteManagementAppAction,
    getSecuritySettingsAction,
    updateSecuritySettingsAction,
    listWebhooksAction,
    createWebhookAction,
    updateWebhookAction,
    deleteWebhookAction,
    getAnalyticsOverviewAction,
    getDailyAnalyticsAction,
    getAnalyticsFiletypesAction,
    getAnalyticsServiceAction,
    getWhitelistedDomainsAction,
    setWhitelistedDomainsBlockNoOriginAction,
    addWhitelistedDomainsAction,
    removeWhitelistedDomainsAction,
    dropWhitelistedDomainsAction,
    customManagementApiCallAction,
    customFileApiCallAction,
    customCdnRequestAction,
  ],
  triggers: [
    webhookEventReceivedTrigger,
    fileUploadedWebhookTrigger,
    fileConvertedWebhookTrigger,
    fileOverwrittenWebhookTrigger,
    fileDeletedWebhookTrigger,
    workflowWebhookTrigger,
    videoConversionWebhookTrigger,
    workflowStatusChangedTrigger,
  ],
})
