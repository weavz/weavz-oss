import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import type { InputPropertyMap } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'
import { resolveFileInput } from '../file-inputs'

type JsonObject = Record<string, unknown>
type PollingStore = {
  get(key: string): Promise<unknown>
  put(key: string, value: unknown): Promise<unknown>
  delete(key: string): Promise<unknown>
}
type KalturaAuth = {
  serviceUrl?: string
  partnerId?: string | number
  appTokenId?: string
  appToken?: string
  hashType?: string
  userId?: string
  sessionType?: string | number
  expiry?: string | number
  sessionPrivileges?: string
  webhookSigningSecret?: string
}

const DEFAULT_SERVICE_URL = 'https://www.kaltura.com/api_v3'
const ALLOWED_CUSTOM_SERVICES = [
  'media',
  'baseEntry',
  'uploadToken',
  'caption_captionAsset',
  'caption_captionParams',
  'thumbAsset',
  'category',
  'playlist',
  'report',
  'liveReports',
  'beacon',
  'eventnotification_eventnotificationtemplate',
  'elasticsearch_esearch',
  'flavorAsset',
  'conversionProfile',
  'session',
]
const MEDIA_READY_STATUS = '2'
const WEBHOOK_EVENT_TYPES = [
  'ENTRY_STATUS_CHANGED',
  'ENTRY_CHANGED',
  'ENTRY_DELETED',
  'CAPTION_ASSET_CHANGED',
  'CAPTION_ASSET_DELETED',
  'FLAVOR_ASSET_CHANGED',
  'METADATA_CHANGED',
  'CATEGORY_CHANGED',
]

function isObject(value: unknown): value is JsonObject {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function clean(values: JsonObject): JsonObject {
  const result: JsonObject = {}
  for (const [key, value] of Object.entries(values)) {
    if (!hasValue(value)) continue
    if (Array.isArray(value) && value.length === 0) continue
    if (isObject(value) && Object.keys(value).length === 0) continue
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

function jsonObject(value: unknown, label: string): JsonObject {
  const parsed = parseJson(value, label)
  if (parsed === undefined) return {}
  if (!isObject(parsed)) throw new Error(`${label} must be a JSON object.`)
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

function mergePayload(base: JsonObject, payload: unknown, label = 'Additional API Fields'): JsonObject {
  return clean({ ...base, ...jsonObject(payload, label) })
}

function encodeSegment(value: unknown, label: string): string {
  const text = String(value ?? '').trim()
  if (!text) throw new Error(`${label} is required.`)
  return encodeURIComponent(text)
}

function validateToken(value: unknown, label: string): string {
  const text = String(value ?? '').trim()
  if (!/^[A-Za-z0-9_]+$/.test(text)) throw new Error(`${label} must contain only letters, numbers, and underscores.`)
  return text
}

function appendFormValue(target: URLSearchParams | FormData, key: string, value: unknown): void {
  if (!hasValue(value)) return
  if (Array.isArray(value)) {
    for (const item of value) appendFormValue(target, key, item)
    return
  }
  if (isObject(value)) {
    for (const [childKey, childValue] of Object.entries(value)) {
      appendFormValue(target, `${key}[${childKey}]`, childValue)
    }
    return
  }
  target.append(key, String(value))
}

function appendFields(target: URLSearchParams | FormData, fields: JsonObject): void {
  target.append('format', '1')
  for (const [key, value] of Object.entries(clean(fields))) appendFormValue(target, key, value)
}

function objectFields(prefix: string, objectType: string, fields: JsonObject = {}): JsonObject {
  return {
    [`${prefix}[objectType]`]: objectType,
    ...Object.fromEntries(Object.entries(clean(fields)).map(([key, value]) => [`${prefix}[${key}]`, value])),
  }
}

function pagerFields(props: JsonObject): JsonObject {
  return clean({
    'pager[objectType]': 'KalturaFilterPager',
    'pager[pageSize]': props.pageSize ?? props.limit ?? 100,
    'pager[pageIndex]': props.pageIndex ?? 1,
  })
}

function authValue(auth: unknown): KalturaAuth {
  return customAuthProps<KalturaAuth>(auth, 'Kaltura AppToken authentication')
}

function serviceUrlFromAuth(auth: unknown): string {
  const raw = String(authValue(auth).serviceUrl || DEFAULT_SERVICE_URL).trim()
  const url = new URL(raw)
  if (url.protocol !== 'https:') throw new Error('Kaltura Service URL must use HTTPS.')
  let path = url.pathname.replace(/\/+$/, '')
  if (!path || path === '/') path = '/api_v3'
  if (!path.endsWith('/api_v3') && path !== '/api_v3') throw new Error('Kaltura Service URL must point at an api_v3 endpoint, for example https://www.kaltura.com/api_v3.')
  return `${url.origin}${path}`
}

function requiredAuthString(auth: unknown, key: keyof KalturaAuth, label: string): string {
  const value = String(authValue(auth)[key] ?? '').trim()
  if (!value) throw new Error(`${label} is required.`)
  return value
}

function requiredPartnerId(auth: unknown): string {
  return requiredAuthString(auth, 'partnerId', 'Kaltura Partner ID')
}

function hashAlgorithm(auth: unknown): string {
  const value = String(authValue(auth).hashType || 'SHA256').toUpperCase().replace(/[^A-Z0-9]/g, '')
  if (value === 'SHA1') return 'SHA-1'
  if (value === 'SHA256') return 'SHA-256'
  if (value === 'SHA512') return 'SHA-512'
  throw new Error('Kaltura AppToken hash type must be SHA256, SHA1, or SHA512.')
}

async function digestHex(message: string, algorithm: string): Promise<string> {
  const digest = await crypto.subtle.digest(algorithm, new TextEncoder().encode(message))
  return Array.from(new Uint8Array(digest)).map(byte => byte.toString(16).padStart(2, '0')).join('')
}

async function readResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return { success: response.ok, status: response.status }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text, status: response.status }
  }
}

function assertKalturaSuccess(payload: unknown, response: Response): void {
  if (isObject(payload) && (payload.objectType === 'KalturaAPIException' || payload.objectType === 'KalturaAPIExceptionArg')) {
    throw new Error('Kaltura API returned an exception (200).')
  }
}

async function rawFormRequest(serviceUrl: string, service: string, action: string, fields: JsonObject): Promise<unknown> {
  const safeService = validateToken(service, 'Kaltura service')
  const safeAction = validateToken(action, 'Kaltura action')
  const params = new URLSearchParams()
  appendFields(params, fields)
  const response = await fetch(`${serviceUrl}/service/${safeService}/action/${safeAction}`, {
    method: 'POST',
    redirect: 'manual',
    headers: { Accept: 'application/json' },
    body: params,
  })
  if (!response.ok) { await response.body?.cancel().catch(() => {}); throw new Error(`Kaltura API error (${response.status}).`) }
  const payload = await readResponse(response)
  assertKalturaSuccess(payload, response)
  return payload
}

function extractKs(payload: unknown, label: string): string {
  if (typeof payload === 'string' && payload.trim()) return payload.trim()
  if (isObject(payload)) {
    const value = payload.ks ?? payload.result
    if (typeof value === 'string' && value.trim()) return value.trim()
    if (isObject(value) && typeof value.ks === 'string' && value.ks.trim()) return value.ks.trim()
  }
  throw new Error(`Kaltura ${label} response did not include a KS.`)
}

async function startKalturaSession(auth: unknown): Promise<string> {
  const serviceUrl = serviceUrlFromAuth(auth)
  const partnerId = requiredPartnerId(auth)
  const appTokenId = requiredAuthString(auth, 'appTokenId', 'Kaltura AppToken ID')
  const appToken = requiredAuthString(auth, 'appToken', 'Kaltura AppToken secret')
  const connection = authValue(auth)
  const widgetSession = await rawFormRequest(serviceUrl, 'session', 'startWidgetSession', { widgetId: `_${partnerId}` })
  const widgetKs = extractKs(widgetSession, 'widget session')
  const tokenHash = await digestHex(`${widgetKs}${appToken}`, hashAlgorithm(auth))
  const session = await rawFormRequest(serviceUrl, 'appToken', 'startSession', clean({
    ks: widgetKs,
    id: appTokenId,
    tokenHash,
    userId: connection.userId,
    type: connection.sessionType,
    expiry: connection.expiry,
    sessionPrivileges: connection.sessionPrivileges,
  }))
  return extractKs(session, 'AppToken session')
}

async function kalturaRequest(auth: unknown, service: string, action: string, fields: JsonObject = {}): Promise<unknown> {
  return rawFormRequest(serviceUrlFromAuth(auth), service, action, clean({ ks: await startKalturaSession(auth), ...fields }))
}

async function kalturaMultipartRequest(auth: unknown, service: string, action: string, fields: JsonObject, fileField: string, file: unknown, filename?: unknown, defaultMimeType = 'application/octet-stream'): Promise<unknown> {
  const form = new FormData()
  appendFields(form, clean({ ks: await startKalturaSession(auth), ...fields }))
  const resolved = await resolveFileInput(file, { defaultFilename: String(filename || fileField), defaultMimeType })
  const bytes = resolved.bytes
  const fileData = new ArrayBuffer(bytes.byteLength)
  new Uint8Array(fileData).set(bytes)
  form.append(fileField, new Blob([fileData], { type: resolved.mimeType || defaultMimeType }), String(filename || resolved.filename || fileField))
  const safeService = validateToken(service, 'Kaltura service')
  const safeAction = validateToken(action, 'Kaltura action')
  const response = await fetch(`${serviceUrlFromAuth(auth)}/service/${safeService}/action/${safeAction}`, {
    method: 'POST',
    redirect: 'manual',
    headers: { Accept: 'application/json' },
    body: form,
  })
  if (!response.ok) { await response.body?.cancel().catch(() => {}); throw new Error(`Kaltura API error (${response.status}).`) }
  const payload = await readResponse(response)
  assertKalturaSuccess(payload, response)
  return payload
}

function objectId(value: unknown, label: string): string {
  if (isObject(value) && typeof value.id === 'string' && value.id.trim()) return value.id.trim()
  throw new Error(`${label} response did not include an id.`)
}

const pageProps: InputPropertyMap = {
  pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 100 }),
  pageIndex: Property.Number({ displayName: 'Page Index', required: false, defaultValue: 1 }),
}
const payloadProp = Property.Json({ displayName: 'Additional API Fields', description: 'Optional provider fields using Kaltura form field names or nested JSON.', required: false })
const entryIdProp = Property.ShortText({ displayName: 'Entry ID', required: true })
const optionalEntryIdProp = Property.ShortText({ displayName: 'Entry ID', required: false })
const uploadTokenIdProp = Property.ShortText({ displayName: 'Upload Token ID', required: true })
const captionAssetIdProp = Property.ShortText({ displayName: 'Caption Asset ID', required: true })
const thumbnailAssetIdProp = Property.ShortText({ displayName: 'Thumbnail Asset ID', required: true })
const categoryIdProp = Property.ShortText({ displayName: 'Category ID', required: true })
const playlistIdProp = Property.ShortText({ displayName: 'Playlist ID', required: true })
const webhookTemplateIdProp = Property.ShortText({ displayName: 'Webhook Template ID', required: true })
const mediaTypeProp = Property.StaticDropdown({
  displayName: 'Media Type',
  required: true,
  defaultValue: '1',
  options: { options: [{ label: 'Video', value: '1' }, { label: 'Image', value: '2' }, { label: 'Audio', value: '5' }] },
})
const captionFormatProp = Property.StaticDropdown({
  displayName: 'Caption Format',
  required: false,
  defaultValue: '3',
  options: { options: [{ label: 'WebVTT', value: '3' }, { label: 'SRT', value: '1' }, { label: 'DFXP', value: '2' }, { label: 'CAP', value: '4' }] },
})
const reportTypeProp = Property.ShortText({ displayName: 'Report Type', description: 'Kaltura report type ID or enum value from your account.', required: true })

function serviceAction(config: {
  name: string
  displayName: string
  description: string
  service: string
  action: string
  props?: InputPropertyMap
  fields: (props: JsonObject) => JsonObject
}) {
  return createAction({
    name: config.name,
    displayName: config.displayName,
    description: config.description,
    requireAuth: true,
    props: config.props ?? {},
    async run(context) {
      const props = context.propsValue as JsonObject
      return kalturaRequest(context.auth, config.service, config.action, config.fields(props))
    },
  })
}

const startSessionAction = createAction({
  name: 'start_session',
  displayName: 'Start Session',
  description: 'Start a Kaltura AppToken-backed session and return the temporary KS for diagnostics or advanced API calls.',
  requireAuth: true,
  props: {},
  async run(context) {
    return { ks: await startKalturaSession(context.auth) }
  },
})

const createUploadTokenAction = serviceAction({
  name: 'create_upload_token',
  displayName: 'Create Upload Token',
  description: 'Create a Kaltura upload token for chunked or direct file upload.',
  service: 'uploadToken',
  action: 'add',
  props: {
    fileName: Property.ShortText({ displayName: 'File Name', required: false }),
    fileSize: Property.Number({ displayName: 'File Size Bytes', required: false }),
    autoFinalize: Property.Checkbox({ displayName: 'Auto Finalize', required: false, defaultValue: true }),
    payload: payloadProp,
  },
  fields: props => mergePayload(objectFields('uploadToken', 'KalturaUploadToken', {
    fileName: props.fileName,
    fileSize: props.fileSize,
    autoFinalize: props.autoFinalize,
  }), props.payload),
})

const uploadFileToTokenAction = createAction({
  name: 'upload_file_to_token',
  displayName: 'Upload File To Token',
  description: 'Upload a local or remote file into a Kaltura upload token using the official multipart uploadToken.upload action.',
  requireAuth: true,
  props: {
    uploadTokenId: uploadTokenIdProp,
    file: Property.File({ displayName: 'File', description: 'File URL, data URL, base64 payload, Blob, or inline file object.', required: true }),
    fileName: Property.ShortText({ displayName: 'File Name', required: false }),
    resume: Property.Checkbox({ displayName: 'Resume Upload', required: false, defaultValue: false }),
    resumeAt: Property.Number({ displayName: 'Resume At Byte', required: false }),
    finalChunk: Property.Checkbox({ displayName: 'Final Chunk', required: false, defaultValue: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return kalturaMultipartRequest(context.auth, 'uploadToken', 'upload', clean({
      uploadTokenId: props.uploadTokenId,
      resume: props.resume,
      resumeAt: props.resumeAt,
      finalChunk: props.finalChunk ?? true,
    }), 'fileData', props.file, props.fileName)
  },
})

const getUploadTokenAction = serviceAction({
  name: 'get_upload_token',
  displayName: 'Get Upload Token',
  description: 'Retrieve a Kaltura upload token by ID.',
  service: 'uploadToken',
  action: 'get',
  props: { uploadTokenId: uploadTokenIdProp },
  fields: props => ({ uploadTokenId: props.uploadTokenId }),
})

const listUploadTokensAction = serviceAction({
  name: 'list_upload_tokens',
  displayName: 'List Upload Tokens',
  description: 'List upload tokens with optional status filtering.',
  service: 'uploadToken',
  action: 'list',
  props: {
    ...pageProps,
    statusEqual: Property.ShortText({ displayName: 'Status Equal', required: false }),
    payload: payloadProp,
  },
  fields: props => mergePayload({
    ...objectFields('filter', 'KalturaUploadTokenFilter', { statusEqual: props.statusEqual }),
    ...pagerFields(props),
  }, props.payload),
})

const deleteUploadTokenAction = serviceAction({
  name: 'delete_upload_token',
  displayName: 'Delete Upload Token',
  description: 'Delete a Kaltura upload token.',
  service: 'uploadToken',
  action: 'delete',
  props: {
    uploadTokenId: uploadTokenIdProp,
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: 'Type DELETE followed by the upload token ID.', required: true }),
  },
  fields: props => {
    if (props.confirmation !== `DELETE ${props.uploadTokenId}`) throw new Error('Confirmation must match DELETE <uploadTokenId>.')
    return { uploadTokenId: props.uploadTokenId }
  },
})

const createMediaAndUploadFileAction = createAction({
  name: 'create_media_and_upload_file',
  displayName: 'Create Media And Upload File',
  description: 'Create an upload token, upload a file, create a media entry, and attach the uploaded token as media content.',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Media Name', required: true }),
    mediaType: mediaTypeProp,
    file: Property.File({ displayName: 'Media File', required: true }),
    fileName: Property.ShortText({ displayName: 'File Name', required: false }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    tags: Property.ShortText({ displayName: 'Tags CSV', required: false }),
    conversionProfileId: Property.ShortText({ displayName: 'Conversion Profile ID', required: false }),
    payload: payloadProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const token = await kalturaRequest(context.auth, 'uploadToken', 'add', objectFields('uploadToken', 'KalturaUploadToken', { fileName: props.fileName, autoFinalize: true }))
    const uploadTokenId = objectId(token, 'Kaltura upload token')
    const uploaded = await kalturaMultipartRequest(context.auth, 'uploadToken', 'upload', { uploadTokenId, finalChunk: true }, 'fileData', props.file, props.fileName)
    const entry = await kalturaRequest(context.auth, 'media', 'add', mergePayload(objectFields('entry', 'KalturaMediaEntry', {
      name: props.name,
      mediaType: props.mediaType,
      description: props.description,
      tags: props.tags,
      conversionProfileId: props.conversionProfileId,
    }), props.payload))
    const entryId = objectId(entry, 'Kaltura media entry')
    const content = await kalturaRequest(context.auth, 'media', 'addContent', {
      entryId,
      ...objectFields('resource', 'KalturaUploadedFileTokenResource', { token: uploadTokenId }),
    })
    return { uploadToken: token, upload: uploaded, entry, content }
  },
})

const listMediaAction = serviceAction({
  name: 'list_media',
  displayName: 'List Media',
  description: 'List Kaltura media entries with common filters and paging.',
  service: 'media',
  action: 'list',
  props: {
    ...pageProps,
    statusEqual: Property.ShortText({ displayName: 'Status Equal', required: false }),
    tagsLike: Property.ShortText({ displayName: 'Tags Like', required: false }),
    nameLike: Property.ShortText({ displayName: 'Name Like', required: false }),
    mediaTypeEqual: Property.ShortText({ displayName: 'Media Type Equal', required: false }),
    orderBy: Property.ShortText({ displayName: 'Order By', required: false }),
    payload: payloadProp,
  },
  fields: props => mergePayload({
    ...objectFields('filter', 'KalturaMediaEntryFilter', {
      statusEqual: props.statusEqual,
      tagsLike: props.tagsLike,
      nameLike: props.nameLike,
      mediaTypeEqual: props.mediaTypeEqual,
      orderBy: props.orderBy,
    }),
    ...pagerFields(props),
  }, props.payload),
})

const searchEntriesAction = serviceAction({
  name: 'search_entries',
  displayName: 'Search Entries',
  description: 'Search Kaltura entries with the eSearch entry API.',
  service: 'elasticsearch_esearch',
  action: 'searchEntry',
  props: {
    query: Property.ShortText({ displayName: 'Search Query', required: true }),
    ...pageProps,
    payload: payloadProp,
  },
  fields: props => mergePayload({
    'searchParams[objectType]': 'KalturaESearchEntryParams',
    'searchParams[searchOperator][objectType]': 'KalturaESearchEntryOperator',
    'searchParams[searchOperator][operator]': 'AND',
    'searchParams[searchOperator][searchItems][0][objectType]': 'KalturaESearchEntryMetadataItem',
    'searchParams[searchOperator][searchItems][0][value]': props.query,
    ...pagerFields(props),
  }, props.payload),
})

const getMediaAction = serviceAction({
  name: 'get_media',
  displayName: 'Get Media',
  description: 'Retrieve a Kaltura media entry by entry ID.',
  service: 'media',
  action: 'get',
  props: { entryId: entryIdProp },
  fields: props => ({ entryId: props.entryId }),
})

const getMediaByIdsAction = serviceAction({
  name: 'get_media_by_ids',
  displayName: 'Get Media By IDs',
  description: 'Retrieve multiple media entries by comma-separated entry IDs.',
  service: 'media',
  action: 'getByIds',
  props: { entryIds: Property.ShortText({ displayName: 'Entry IDs CSV', required: true }) },
  fields: props => ({ entryIds: props.entryIds }),
})

const addMediaEntryAction = serviceAction({
  name: 'add_media_entry',
  displayName: 'Add Media Entry',
  description: 'Create a media entry shell before attaching uploaded or URL content.',
  service: 'media',
  action: 'add',
  props: {
    name: Property.ShortText({ displayName: 'Name', required: true }),
    mediaType: mediaTypeProp,
    description: Property.LongText({ displayName: 'Description', required: false }),
    tags: Property.ShortText({ displayName: 'Tags CSV', required: false }),
    referenceId: Property.ShortText({ displayName: 'Reference ID', required: false }),
    conversionProfileId: Property.ShortText({ displayName: 'Conversion Profile ID', required: false }),
    payload: payloadProp,
  },
  fields: props => mergePayload(objectFields('entry', 'KalturaMediaEntry', {
    name: props.name,
    mediaType: props.mediaType,
    description: props.description,
    tags: props.tags,
    referenceId: props.referenceId,
    conversionProfileId: props.conversionProfileId,
  }), props.payload),
})

const addMediaFromUrlAction = serviceAction({
  name: 'add_media_from_url',
  displayName: 'Add Media From URL',
  description: 'Create a media entry and ingest content from a remote URL.',
  service: 'media',
  action: 'addFromUrl',
  props: {
    name: Property.ShortText({ displayName: 'Name', required: true }),
    mediaType: mediaTypeProp,
    url: Property.LongText({ displayName: 'Source URL', required: true }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    tags: Property.ShortText({ displayName: 'Tags CSV', required: false }),
    payload: payloadProp,
  },
  fields: props => mergePayload({
    ...objectFields('entry', 'KalturaMediaEntry', {
      name: props.name,
      mediaType: props.mediaType,
      description: props.description,
      tags: props.tags,
    }),
    url: props.url,
  }, props.payload),
})

const addContentToMediaAction = serviceAction({
  name: 'add_content_to_media',
  displayName: 'Add Content To Media',
  description: 'Attach content from an upload token or source URL to an existing media entry.',
  service: 'media',
  action: 'addContent',
  props: {
    entryId: entryIdProp,
    uploadTokenId: Property.ShortText({ displayName: 'Upload Token ID', required: false }),
    sourceUrl: Property.LongText({ displayName: 'Source URL', required: false }),
    payload: payloadProp,
  },
  fields: props => {
    if (!props.uploadTokenId && !props.sourceUrl) throw new Error('Provide either Upload Token ID or Source URL.')
    return mergePayload({
      entryId: props.entryId,
      ...objectFields('resource', props.sourceUrl ? 'KalturaUrlResource' : 'KalturaUploadedFileTokenResource', props.sourceUrl ? { url: props.sourceUrl } : { token: props.uploadTokenId }),
    }, props.payload)
  },
})

const updateMediaAction = serviceAction({
  name: 'update_media',
  displayName: 'Update Media',
  description: 'Update media entry metadata such as name, description, tags, reference ID, and categories.',
  service: 'media',
  action: 'update',
  props: {
    entryId: entryIdProp,
    name: Property.ShortText({ displayName: 'Name', required: false }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    tags: Property.ShortText({ displayName: 'Tags CSV', required: false }),
    referenceId: Property.ShortText({ displayName: 'Reference ID', required: false }),
    categories: Property.ShortText({ displayName: 'Categories CSV', required: false }),
    payload: payloadProp,
  },
  fields: props => mergePayload({
    entryId: props.entryId,
    ...objectFields('mediaEntry', 'KalturaMediaEntry', {
      name: props.name,
      description: props.description,
      tags: props.tags,
      referenceId: props.referenceId,
      categories: props.categories,
    }),
  }, props.payload),
})

const updateMediaContentAction = serviceAction({
  name: 'update_media_content',
  displayName: 'Update Media Content',
  description: 'Replace media content using an upload token or remote URL resource.',
  service: 'media',
  action: 'updateContent',
  props: {
    entryId: entryIdProp,
    uploadTokenId: Property.ShortText({ displayName: 'Upload Token ID', required: false }),
    sourceUrl: Property.LongText({ displayName: 'Source URL', required: false }),
    payload: payloadProp,
  },
  fields: props => {
    if (!props.uploadTokenId && !props.sourceUrl) throw new Error('Provide either Upload Token ID or Source URL.')
    return mergePayload({
      entryId: props.entryId,
      ...objectFields('resource', props.sourceUrl ? 'KalturaUrlResource' : 'KalturaUploadedFileTokenResource', props.sourceUrl ? { url: props.sourceUrl } : { token: props.uploadTokenId }),
    }, props.payload)
  },
})

const deleteMediaAction = serviceAction({
  name: 'delete_media',
  displayName: 'Delete Media',
  description: 'Delete a media entry by ID.',
  service: 'media',
  action: 'delete',
  props: {
    entryId: entryIdProp,
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: 'Type DELETE followed by the entry ID.', required: true }),
  },
  fields: props => {
    if (props.confirmation !== `DELETE ${props.entryId}`) throw new Error('Confirmation must match DELETE <entryId>.')
    return { entryId: props.entryId }
  },
})

const convertMediaAction = serviceAction({
  name: 'convert_media',
  displayName: 'Convert Media',
  description: 'Start conversion for a media entry with an optional conversion profile.',
  service: 'media',
  action: 'convert',
  props: {
    entryId: entryIdProp,
    conversionProfileId: Property.ShortText({ displayName: 'Conversion Profile ID', required: false }),
    dynamicConversionAttributes: Property.Json({ displayName: 'Dynamic Conversion Attributes JSON', required: false }),
  },
  fields: props => mergePayload({
    entryId: props.entryId,
    conversionProfileId: props.conversionProfileId,
  }, props.dynamicConversionAttributes, 'Dynamic Conversion Attributes JSON'),
})

const approveReplaceAction = serviceAction({
  name: 'approve_replace',
  displayName: 'Approve Replacement',
  description: 'Approve pending media replacement content.',
  service: 'media',
  action: 'approveReplace',
  props: { entryId: entryIdProp },
  fields: props => ({ entryId: props.entryId }),
})

const cancelReplaceAction = serviceAction({
  name: 'cancel_replace',
  displayName: 'Cancel Replacement',
  description: 'Cancel pending media replacement content.',
  service: 'media',
  action: 'cancelReplace',
  props: { entryId: entryIdProp },
  fields: props => ({ entryId: props.entryId }),
})

const cloneEntryAction = serviceAction({
  name: 'clone_entry',
  displayName: 'Clone Entry',
  description: 'Clone a Kaltura media or base entry.',
  service: 'baseEntry',
  action: 'clone',
  props: { entryId: entryIdProp },
  fields: props => ({ entryId: props.entryId }),
})

const listBaseEntriesAction = serviceAction({
  name: 'list_base_entries',
  displayName: 'List Base Entries',
  description: 'List base entries using a KalturaBaseEntryFilter.',
  service: 'baseEntry',
  action: 'list',
  props: { ...pageProps, statusEqual: Property.ShortText({ displayName: 'Status Equal', required: false }), payload: payloadProp },
  fields: props => mergePayload({ ...objectFields('filter', 'KalturaBaseEntryFilter', { statusEqual: props.statusEqual }), ...pagerFields(props) }, props.payload),
})

const getBaseEntryAction = serviceAction({
  name: 'get_base_entry',
  displayName: 'Get Base Entry',
  description: 'Retrieve any Kaltura base entry by ID.',
  service: 'baseEntry',
  action: 'get',
  props: { entryId: entryIdProp },
  fields: props => ({ entryId: props.entryId }),
})

const updateBaseEntryAction = serviceAction({
  name: 'update_base_entry',
  displayName: 'Update Base Entry',
  description: 'Update generic base-entry metadata.',
  service: 'baseEntry',
  action: 'update',
  props: {
    entryId: entryIdProp,
    name: Property.ShortText({ displayName: 'Name', required: false }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    tags: Property.ShortText({ displayName: 'Tags CSV', required: false }),
    payload: payloadProp,
  },
  fields: props => mergePayload({ entryId: props.entryId, ...objectFields('baseEntry', 'KalturaBaseEntry', { name: props.name, description: props.description, tags: props.tags }) }, props.payload),
})

const deleteBaseEntryAction = serviceAction({
  name: 'delete_base_entry',
  displayName: 'Delete Base Entry',
  description: 'Delete any Kaltura base entry by ID.',
  service: 'baseEntry',
  action: 'delete',
  props: {
    entryId: entryIdProp,
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: 'Type DELETE followed by the entry ID.', required: true }),
  },
  fields: props => {
    if (props.confirmation !== `DELETE ${props.entryId}`) throw new Error('Confirmation must match DELETE <entryId>.')
    return { entryId: props.entryId }
  },
})

const addCaptionAssetAction = serviceAction({
  name: 'add_caption_asset',
  displayName: 'Add Caption Asset',
  description: 'Create a caption asset shell for an entry.',
  service: 'caption_captionAsset',
  action: 'add',
  props: {
    entryId: entryIdProp,
    language: Property.ShortText({ displayName: 'Language', description: 'Language code such as en, en-US, or provider enum.', required: true }),
    label: Property.ShortText({ displayName: 'Label', required: false }),
    format: captionFormatProp,
    isDefault: Property.Checkbox({ displayName: 'Default Caption', required: false, defaultValue: false }),
    payload: payloadProp,
  },
  fields: props => mergePayload(objectFields('captionAsset', 'KalturaCaptionAsset', {
    entryId: props.entryId,
    language: props.language,
    label: props.label,
    format: props.format,
    isDefault: props.isDefault,
  }), props.payload),
})

const setCaptionContentTextAction = serviceAction({
  name: 'set_caption_content_text',
  displayName: 'Set Caption Content Text',
  description: 'Set caption content from inline SRT/WebVTT text.',
  service: 'caption_captionAsset',
  action: 'setContent',
  props: { captionAssetId: captionAssetIdProp, content: Property.LongText({ displayName: 'Caption Text', required: true }) },
  fields: props => ({ id: props.captionAssetId, ...objectFields('contentResource', 'KalturaStringResource', { content: props.content }) }),
})

const setCaptionContentUrlAction = serviceAction({
  name: 'set_caption_content_url',
  displayName: 'Set Caption Content URL',
  description: 'Set caption content from a remote URL.',
  service: 'caption_captionAsset',
  action: 'setContent',
  props: { captionAssetId: captionAssetIdProp, url: Property.LongText({ displayName: 'Caption URL', required: true }) },
  fields: props => ({ id: props.captionAssetId, ...objectFields('contentResource', 'KalturaUrlResource', { url: props.url }) }),
})

const setCaptionContentUploadTokenAction = serviceAction({
  name: 'set_caption_content_upload_token',
  displayName: 'Set Caption Content Upload Token',
  description: 'Set caption content from an uploaded caption file token.',
  service: 'caption_captionAsset',
  action: 'setContent',
  props: { captionAssetId: captionAssetIdProp, uploadTokenId: uploadTokenIdProp },
  fields: props => ({ id: props.captionAssetId, ...objectFields('contentResource', 'KalturaUploadedFileTokenResource', { token: props.uploadTokenId }) }),
})

const getCaptionAssetAction = serviceAction({
  name: 'get_caption_asset',
  displayName: 'Get Caption Asset',
  description: 'Retrieve a caption asset by ID.',
  service: 'caption_captionAsset',
  action: 'get',
  props: { captionAssetId: captionAssetIdProp },
  fields: props => ({ captionAssetId: props.captionAssetId }),
})

const listCaptionAssetsAction = serviceAction({
  name: 'list_caption_assets',
  displayName: 'List Caption Assets',
  description: 'List caption assets for an entry or with custom caption filters.',
  service: 'caption_captionAsset',
  action: 'list',
  props: { ...pageProps, entryId: optionalEntryIdProp, languageEqual: Property.ShortText({ displayName: 'Language Equal', required: false }), payload: payloadProp },
  fields: props => mergePayload({ ...objectFields('filter', 'KalturaCaptionAssetFilter', { entryIdEqual: props.entryId, languageEqual: props.languageEqual }), ...pagerFields(props) }, props.payload),
})

const updateCaptionAssetAction = serviceAction({
  name: 'update_caption_asset',
  displayName: 'Update Caption Asset',
  description: 'Update caption metadata such as label, language, format, accuracy, and default flag.',
  service: 'caption_captionAsset',
  action: 'update',
  props: {
    captionAssetId: captionAssetIdProp,
    language: Property.ShortText({ displayName: 'Language', required: false }),
    label: Property.ShortText({ displayName: 'Label', required: false }),
    format: captionFormatProp,
    isDefault: Property.Checkbox({ displayName: 'Default Caption', required: false }),
    payload: payloadProp,
  },
  fields: props => mergePayload({ id: props.captionAssetId, ...objectFields('captionAsset', 'KalturaCaptionAsset', { language: props.language, label: props.label, format: props.format, isDefault: props.isDefault }) }, props.payload),
})

const setDefaultCaptionAssetAction = serviceAction({
  name: 'set_default_caption_asset',
  displayName: 'Set Default Caption Asset',
  description: 'Mark a caption asset as the default caption for an entry.',
  service: 'caption_captionAsset',
  action: 'setAsDefault',
  props: { captionAssetId: captionAssetIdProp },
  fields: props => ({ captionAssetId: props.captionAssetId }),
})

const deleteCaptionAssetAction = serviceAction({
  name: 'delete_caption_asset',
  displayName: 'Delete Caption Asset',
  description: 'Delete a caption asset.',
  service: 'caption_captionAsset',
  action: 'delete',
  props: {
    captionAssetId: captionAssetIdProp,
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: 'Type DELETE followed by the caption asset ID.', required: true }),
  },
  fields: props => {
    if (props.confirmation !== `DELETE ${props.captionAssetId}`) throw new Error('Confirmation must match DELETE <captionAssetId>.')
    return { captionAssetId: props.captionAssetId }
  },
})

const serveCaptionAsJsonAction = serviceAction({
  name: 'serve_caption_as_json',
  displayName: 'Serve Caption As JSON',
  description: 'Return caption content as JSON.',
  service: 'caption_captionAsset',
  action: 'serveAsJson',
  props: { captionAssetId: captionAssetIdProp },
  fields: props => ({ captionAssetId: props.captionAssetId }),
})

const serveCaptionWebVttAction = serviceAction({
  name: 'serve_caption_webvtt',
  displayName: 'Serve Caption WebVTT',
  description: 'Return caption content as WebVTT text or a provider response.',
  service: 'caption_captionAsset',
  action: 'serveWebVTT',
  props: { captionAssetId: captionAssetIdProp },
  fields: props => ({ captionAssetId: props.captionAssetId }),
})

const getCaptionUrlAction = serviceAction({
  name: 'get_caption_url',
  displayName: 'Get Caption URL',
  description: 'Get a caption asset delivery URL.',
  service: 'caption_captionAsset',
  action: 'getUrl',
  props: { captionAssetId: captionAssetIdProp, storageId: Property.ShortText({ displayName: 'Storage ID', required: false }) },
  fields: props => ({ id: props.captionAssetId, storageId: props.storageId }),
})

const addCaptionParamsAction = serviceAction({
  name: 'add_caption_params',
  displayName: 'Add Caption Params',
  description: 'Create caption conversion parameters.',
  service: 'caption_captionParams',
  action: 'add',
  props: { name: Property.ShortText({ displayName: 'Name', required: true }), format: captionFormatProp, language: Property.ShortText({ displayName: 'Language', required: false }), payload: payloadProp },
  fields: props => mergePayload(objectFields('captionParams', 'KalturaCaptionParams', { name: props.name, format: props.format, language: props.language }), props.payload),
})

const getCaptionParamsAction = serviceAction({
  name: 'get_caption_params',
  displayName: 'Get Caption Params',
  description: 'Retrieve caption params by ID.',
  service: 'caption_captionParams',
  action: 'get',
  props: { captionParamsId: Property.ShortText({ displayName: 'Caption Params ID', required: true }) },
  fields: props => ({ id: props.captionParamsId }),
})

const listCaptionParamsAction = serviceAction({
  name: 'list_caption_params',
  displayName: 'List Caption Params',
  description: 'List caption conversion parameter definitions.',
  service: 'caption_captionParams',
  action: 'list',
  props: { ...pageProps, payload: payloadProp },
  fields: props => mergePayload({ ...objectFields('filter', 'KalturaCaptionParamsFilter'), ...pagerFields(props) }, props.payload),
})

const updateCaptionParamsAction = serviceAction({
  name: 'update_caption_params',
  displayName: 'Update Caption Params',
  description: 'Update caption conversion parameters.',
  service: 'caption_captionParams',
  action: 'update',
  props: { captionParamsId: Property.ShortText({ displayName: 'Caption Params ID', required: true }), name: Property.ShortText({ displayName: 'Name', required: false }), format: captionFormatProp, language: Property.ShortText({ displayName: 'Language', required: false }), payload: payloadProp },
  fields: props => mergePayload({ id: props.captionParamsId, ...objectFields('captionParams', 'KalturaCaptionParams', { name: props.name, format: props.format, language: props.language }) }, props.payload),
})

const deleteCaptionParamsAction = serviceAction({
  name: 'delete_caption_params',
  displayName: 'Delete Caption Params',
  description: 'Delete caption conversion parameters.',
  service: 'caption_captionParams',
  action: 'delete',
  props: { captionParamsId: Property.ShortText({ displayName: 'Caption Params ID', required: true }) },
  fields: props => ({ id: props.captionParamsId }),
})

const addThumbnailAssetAction = serviceAction({
  name: 'add_thumbnail_asset',
  displayName: 'Add Thumbnail Asset',
  description: 'Create a thumbnail asset shell for an entry.',
  service: 'thumbAsset',
  action: 'add',
  props: { entryId: entryIdProp, tags: Property.ShortText({ displayName: 'Tags CSV', required: false }), payload: payloadProp },
  fields: props => mergePayload(objectFields('thumbAsset', 'KalturaThumbAsset', { entryId: props.entryId, tags: props.tags }), props.payload),
})

const setThumbnailContentUploadTokenAction = serviceAction({
  name: 'set_thumbnail_content_upload_token',
  displayName: 'Set Thumbnail Content Upload Token',
  description: 'Set thumbnail content from an uploaded image token.',
  service: 'thumbAsset',
  action: 'setContent',
  props: { thumbnailAssetId: thumbnailAssetIdProp, uploadTokenId: uploadTokenIdProp },
  fields: props => ({ id: props.thumbnailAssetId, ...objectFields('contentResource', 'KalturaUploadedFileTokenResource', { token: props.uploadTokenId }) }),
})

const generateThumbnailFromEntryAction = serviceAction({
  name: 'generate_thumbnail_from_entry',
  displayName: 'Generate Thumbnail From Entry',
  description: 'Generate a thumbnail asset from a video entry at a time offset.',
  service: 'thumbAsset',
  action: 'addFromEntry',
  props: { entryId: entryIdProp, destThumbParamsId: Property.ShortText({ displayName: 'Destination Thumb Params ID', required: false }), timeOffset: Property.Number({ displayName: 'Time Offset Seconds', required: false }) },
  fields: props => ({ entryId: props.entryId, destThumbParamsId: props.destThumbParamsId, timeOffset: props.timeOffset }),
})

const setDefaultThumbnailAssetAction = serviceAction({
  name: 'set_default_thumbnail_asset',
  displayName: 'Set Default Thumbnail Asset',
  description: 'Mark a thumbnail asset as the default thumbnail.',
  service: 'thumbAsset',
  action: 'setAsDefault',
  props: { thumbnailAssetId: thumbnailAssetIdProp },
  fields: props => ({ thumbAssetId: props.thumbnailAssetId }),
})

const getThumbnailAssetAction = serviceAction({
  name: 'get_thumbnail_asset',
  displayName: 'Get Thumbnail Asset',
  description: 'Retrieve a thumbnail asset by ID.',
  service: 'thumbAsset',
  action: 'get',
  props: { thumbnailAssetId: thumbnailAssetIdProp },
  fields: props => ({ thumbAssetId: props.thumbnailAssetId }),
})

const listThumbnailAssetsAction = serviceAction({
  name: 'list_thumbnail_assets',
  displayName: 'List Thumbnail Assets',
  description: 'List thumbnail assets, optionally scoped to an entry.',
  service: 'thumbAsset',
  action: 'list',
  props: { ...pageProps, entryId: optionalEntryIdProp, payload: payloadProp },
  fields: props => mergePayload({ ...objectFields('filter', 'KalturaThumbAssetFilter', { entryIdEqual: props.entryId }), ...pagerFields(props) }, props.payload),
})

const getThumbnailUrlAction = serviceAction({
  name: 'get_thumbnail_url',
  displayName: 'Get Thumbnail URL',
  description: 'Get a thumbnail asset delivery URL.',
  service: 'thumbAsset',
  action: 'getUrl',
  props: { thumbnailAssetId: thumbnailAssetIdProp, storageId: Property.ShortText({ displayName: 'Storage ID', required: false }) },
  fields: props => ({ id: props.thumbnailAssetId, storageId: props.storageId }),
})

const deleteThumbnailAssetAction = serviceAction({
  name: 'delete_thumbnail_asset',
  displayName: 'Delete Thumbnail Asset',
  description: 'Delete a thumbnail asset.',
  service: 'thumbAsset',
  action: 'delete',
  props: { thumbnailAssetId: thumbnailAssetIdProp },
  fields: props => ({ thumbAssetId: props.thumbnailAssetId }),
})

const listCategoriesAction = serviceAction({
  name: 'list_categories',
  displayName: 'List Categories',
  description: 'List Kaltura categories with optional name or parent filters.',
  service: 'category',
  action: 'list',
  props: { ...pageProps, nameLike: Property.ShortText({ displayName: 'Name Like', required: false }), parentIdEqual: Property.ShortText({ displayName: 'Parent ID Equal', required: false }), payload: payloadProp },
  fields: props => mergePayload({ ...objectFields('filter', 'KalturaCategoryFilter', { nameLike: props.nameLike, parentIdEqual: props.parentIdEqual }), ...pagerFields(props) }, props.payload),
})

const getCategoryAction = serviceAction({
  name: 'get_category',
  displayName: 'Get Category',
  description: 'Retrieve a category by ID.',
  service: 'category',
  action: 'get',
  props: { categoryId: categoryIdProp },
  fields: props => ({ id: props.categoryId }),
})

const addCategoryAction = serviceAction({
  name: 'add_category',
  displayName: 'Add Category',
  description: 'Create a Kaltura category.',
  service: 'category',
  action: 'add',
  props: { name: Property.ShortText({ displayName: 'Name', required: true }), parentId: Property.ShortText({ displayName: 'Parent ID', required: false }), description: Property.LongText({ displayName: 'Description', required: false }), tags: Property.ShortText({ displayName: 'Tags CSV', required: false }), payload: payloadProp },
  fields: props => mergePayload(objectFields('category', 'KalturaCategory', { name: props.name, parentId: props.parentId, description: props.description, tags: props.tags }), props.payload),
})

const updateCategoryAction = serviceAction({
  name: 'update_category',
  displayName: 'Update Category',
  description: 'Update Kaltura category metadata.',
  service: 'category',
  action: 'update',
  props: { categoryId: categoryIdProp, name: Property.ShortText({ displayName: 'Name', required: false }), description: Property.LongText({ displayName: 'Description', required: false }), tags: Property.ShortText({ displayName: 'Tags CSV', required: false }), payload: payloadProp },
  fields: props => mergePayload({ id: props.categoryId, ...objectFields('category', 'KalturaCategory', { name: props.name, description: props.description, tags: props.tags }) }, props.payload),
})

const deleteCategoryAction = serviceAction({
  name: 'delete_category',
  displayName: 'Delete Category',
  description: 'Delete a Kaltura category.',
  service: 'category',
  action: 'delete',
  props: { categoryId: categoryIdProp },
  fields: props => ({ id: props.categoryId }),
})

const moveCategoryAction = serviceAction({
  name: 'move_category',
  displayName: 'Move Category',
  description: 'Move a category under a different parent category.',
  service: 'category',
  action: 'move',
  props: { categoryId: categoryIdProp, parentId: Property.ShortText({ displayName: 'New Parent ID', required: true }) },
  fields: props => ({ categoryId: props.categoryId, newParentId: props.parentId }),
})

const listPlaylistsAction = serviceAction({
  name: 'list_playlists',
  displayName: 'List Playlists',
  description: 'List Kaltura playlists.',
  service: 'playlist',
  action: 'list',
  props: { ...pageProps, nameLike: Property.ShortText({ displayName: 'Name Like', required: false }), payload: payloadProp },
  fields: props => mergePayload({ ...objectFields('filter', 'KalturaPlaylistFilter', { nameLike: props.nameLike }), ...pagerFields(props) }, props.payload),
})

const getPlaylistAction = serviceAction({
  name: 'get_playlist',
  displayName: 'Get Playlist',
  description: 'Retrieve a playlist by ID.',
  service: 'playlist',
  action: 'get',
  props: { playlistId: playlistIdProp },
  fields: props => ({ id: props.playlistId }),
})

const addPlaylistAction = serviceAction({
  name: 'add_playlist',
  displayName: 'Add Playlist',
  description: 'Create a Kaltura playlist with provider playlist fields.',
  service: 'playlist',
  action: 'add',
  props: { name: Property.ShortText({ displayName: 'Name', required: true }), description: Property.LongText({ displayName: 'Description', required: false }), playlistType: Property.ShortText({ displayName: 'Playlist Type', required: false }), payload: payloadProp },
  fields: props => mergePayload(objectFields('playlist', 'KalturaPlaylist', { name: props.name, description: props.description, playlistType: props.playlistType }), props.payload),
})

const updatePlaylistAction = serviceAction({
  name: 'update_playlist',
  displayName: 'Update Playlist',
  description: 'Update a Kaltura playlist.',
  service: 'playlist',
  action: 'update',
  props: { playlistId: playlistIdProp, name: Property.ShortText({ displayName: 'Name', required: false }), description: Property.LongText({ displayName: 'Description', required: false }), payload: payloadProp },
  fields: props => mergePayload({ id: props.playlistId, ...objectFields('playlist', 'KalturaPlaylist', { name: props.name, description: props.description }) }, props.payload),
})

const deletePlaylistAction = serviceAction({
  name: 'delete_playlist',
  displayName: 'Delete Playlist',
  description: 'Delete a Kaltura playlist.',
  service: 'playlist',
  action: 'delete',
  props: { playlistId: playlistIdProp },
  fields: props => ({ id: props.playlistId }),
})

const executePlaylistAction = serviceAction({
  name: 'execute_playlist',
  displayName: 'Execute Playlist',
  description: 'Execute a dynamic playlist and return resolved entries.',
  service: 'playlist',
  action: 'execute',
  props: { playlistId: playlistIdProp, detailed: Property.Checkbox({ displayName: 'Detailed', required: false, defaultValue: true }) },
  fields: props => ({ id: props.playlistId, detailed: props.detailed }),
})

function reportFields(props: JsonObject): JsonObject {
  return mergePayload({
    reportType: props.reportType,
    'reportInputFilter[objectType]': 'KalturaReportInputFilter',
    'reportInputFilter[fromDate]': props.fromDate,
    'reportInputFilter[toDate]': props.toDate,
    'reportInputFilter[entryIdIn]': props.entryIds,
    'reportInputFilter[interval]': props.interval,
    dimension: props.dimension,
    columns: props.columns,
    ...pagerFields(props),
  }, props.payload)
}

const reportProps: InputPropertyMap = {
  reportType: reportTypeProp,
  fromDate: Property.Number({ displayName: 'From Date Unix Seconds', required: false }),
  toDate: Property.Number({ displayName: 'To Date Unix Seconds', required: false }),
  entryIds: Property.ShortText({ displayName: 'Entry IDs CSV', required: false }),
  dimension: Property.ShortText({ displayName: 'Dimension', required: false }),
  columns: Property.ShortText({ displayName: 'Columns CSV', required: false }),
  interval: Property.ShortText({ displayName: 'Interval', required: false }),
  ...pageProps,
  payload: payloadProp,
}

const reportGetTableAction = serviceAction({ name: 'report_get_table', displayName: 'Report Get Table', description: 'Run Kaltura Analytics report.getTable.', service: 'report', action: 'getTable', props: reportProps, fields: reportFields })
const reportGetTotalAction = serviceAction({ name: 'report_get_total', displayName: 'Report Get Total', description: 'Run Kaltura Analytics report.getTotal.', service: 'report', action: 'getTotal', props: reportProps, fields: reportFields })
const reportGetGraphsAction = serviceAction({ name: 'report_get_graphs', displayName: 'Report Get Graphs', description: 'Run Kaltura Analytics report.getGraphs.', service: 'report', action: 'getGraphs', props: reportProps, fields: reportFields })
const reportGetCsvUrlAction = serviceAction({ name: 'report_get_csv_url', displayName: 'Report Get CSV URL', description: 'Generate a Kaltura Analytics CSV export URL.', service: 'report', action: 'getUrlForReportAsCsv', props: reportProps, fields: reportFields })
const reportGetCsvFromStringParamsAction = serviceAction({
  name: 'report_get_csv_from_string_params',
  displayName: 'Report Get CSV From String Params',
  description: 'Generate a report CSV using Kaltura report.getCsvFromStringParams.',
  service: 'report',
  action: 'getCsvFromStringParams',
  props: { reportType: reportTypeProp, params: Property.LongText({ displayName: 'String Params', required: true }), ...pageProps },
  fields: props => ({ reportType: props.reportType, params: props.params, ...pagerFields(props) }),
})
const liveReportsGetEventsAction = serviceAction({
  name: 'live_reports_get_events',
  displayName: 'Live Reports Get Events',
  description: 'Read live report events from Kaltura liveReports.',
  service: 'liveReports',
  action: 'getEvents',
  props: { entryId: entryIdProp, eventTypes: Property.ShortText({ displayName: 'Event Types CSV', required: false }), fromTime: Property.Number({ displayName: 'From Time', required: false }), toTime: Property.Number({ displayName: 'To Time', required: false }), ...pageProps, payload: payloadProp },
  fields: props => mergePayload({ entryId: props.entryId, eventTypes: props.eventTypes, fromTime: props.fromTime, toTime: props.toTime, ...pagerFields(props) }, props.payload),
})
const beaconListAction = serviceAction({
  name: 'beacon_list',
  displayName: 'Beacon List',
  description: 'List Kaltura beacon analytics events with provider filter fields.',
  service: 'beacon',
  action: 'list',
  props: { ...pageProps, payload: payloadProp },
  fields: props => mergePayload({ ...objectFields('filter', 'KalturaBeaconFilter'), ...pagerFields(props) }, props.payload),
})

const listWebhookTemplatesAction = serviceAction({
  name: 'list_webhook_templates',
  displayName: 'List Webhook Templates',
  description: 'List event notification webhook templates.',
  service: 'eventnotification_eventnotificationtemplate',
  action: 'list',
  props: { ...pageProps, nameLike: Property.ShortText({ displayName: 'Name Like', required: false }), payload: payloadProp },
  fields: props => mergePayload({ ...objectFields('filter', 'KalturaEventNotificationTemplateFilter', { nameLike: props.nameLike }), ...pagerFields(props) }, props.payload),
})

const listSystemWebhookTemplatesAction = serviceAction({
  name: 'list_system_webhook_templates',
  displayName: 'List System Webhook Templates',
  description: 'List system-level event notification templates available to clone.',
  service: 'eventnotification_eventnotificationtemplate',
  action: 'listTemplates',
  props: { ...pageProps, payload: payloadProp },
  fields: props => mergePayload(pagerFields(props), props.payload),
})

const getWebhookTemplateAction = serviceAction({
  name: 'get_webhook_template',
  displayName: 'Get Webhook Template',
  description: 'Retrieve an event notification webhook template.',
  service: 'eventnotification_eventnotificationtemplate',
  action: 'get',
  props: { webhookTemplateId: webhookTemplateIdProp },
  fields: props => ({ id: props.webhookTemplateId }),
})

const cloneWebhookTemplateAction = serviceAction({
  name: 'clone_webhook_template',
  displayName: 'Clone Webhook Template',
  description: 'Clone an existing or system webhook template.',
  service: 'eventnotification_eventnotificationtemplate',
  action: 'clone',
  props: { webhookTemplateId: webhookTemplateIdProp, name: Property.ShortText({ displayName: 'New Name', required: false }) },
  fields: props => ({ id: props.webhookTemplateId, name: props.name }),
})

const updateWebhookTemplateAction = serviceAction({
  name: 'update_webhook_template',
  displayName: 'Update Webhook Template',
  description: 'Update an HTTP event notification webhook template URL, signing secret, method, and event settings.',
  service: 'eventnotification_eventnotificationtemplate',
  action: 'update',
  props: {
    webhookTemplateId: webhookTemplateIdProp,
    name: Property.ShortText({ displayName: 'Name', required: false }),
    url: Property.LongText({ displayName: 'Webhook URL', required: false }),
    signSecret: Property.ShortText({ displayName: 'Signing Secret', required: false }),
    eventType: Property.ShortText({ displayName: 'Event Type', required: false }),
    payload: payloadProp,
  },
  fields: props => mergePayload({
    id: props.webhookTemplateId,
    ...objectFields('eventNotificationTemplate', 'KalturaHttpNotificationTemplate', {
      name: props.name,
      url: props.url,
      method: '2',
      signSecret: props.signSecret,
      secureHashingAlgo: '2',
      eventType: props.eventType,
    }),
  }, props.payload),
})

const activateWebhookTemplateAction = serviceAction({
  name: 'activate_webhook_template',
  displayName: 'Activate Webhook Template',
  description: 'Set a Kaltura event notification template status to active.',
  service: 'eventnotification_eventnotificationtemplate',
  action: 'updateStatus',
  props: { webhookTemplateId: webhookTemplateIdProp },
  fields: props => ({ id: props.webhookTemplateId, status: '2' }),
})

const disableWebhookTemplateAction = serviceAction({
  name: 'disable_webhook_template',
  displayName: 'Disable Webhook Template',
  description: 'Set a Kaltura event notification template status to disabled.',
  service: 'eventnotification_eventnotificationtemplate',
  action: 'updateStatus',
  props: { webhookTemplateId: webhookTemplateIdProp },
  fields: props => ({ id: props.webhookTemplateId, status: '1' }),
})

const deleteWebhookTemplateAction = serviceAction({
  name: 'delete_webhook_template',
  displayName: 'Delete Webhook Template',
  description: 'Delete a Kaltura event notification template.',
  service: 'eventnotification_eventnotificationtemplate',
  action: 'delete',
  props: {
    webhookTemplateId: webhookTemplateIdProp,
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: 'Type DELETE followed by the webhook template ID.', required: true }),
  },
  fields: props => {
    if (props.confirmation !== `DELETE ${props.webhookTemplateId}`) throw new Error('Confirmation must match DELETE <webhookTemplateId>.')
    return { id: props.webhookTemplateId }
  },
})

const customServiceAction = createAction({
  name: 'custom_service_action',
  displayName: 'Custom Service Action',
  description: 'Call a documented Kaltura API v3 service/action from the supported media, upload, caption, thumbnail, category, playlist, analytics, and webhook families.',
  requireAuth: true,
  props: {
    service: Property.ShortText({ displayName: 'Service', description: `Allowed: ${ALLOWED_CUSTOM_SERVICES.join(', ')}`, required: true }),
    action: Property.ShortText({ displayName: 'Action', required: true }),
    fields: Property.Json({ displayName: 'Form Fields JSON', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const service = validateToken(props.service, 'Kaltura service')
    if (!ALLOWED_CUSTOM_SERVICES.includes(service)) throw new Error(`Kaltura custom service must be one of: ${ALLOWED_CUSTOM_SERVICES.join(', ')}.`)
    return kalturaRequest(context.auth, service, validateToken(props.action, 'Kaltura action'), jsonObject(props.fields, 'Form Fields JSON'))
  },
})

function responseItems(payload: unknown): JsonObject[] {
  if (Array.isArray(payload)) return payload.filter(isObject)
  if (!isObject(payload)) return []
  const value = payload.objects ?? payload.items ?? payload.results ?? payload.entries ?? payload.data
  if (Array.isArray(value)) return value.filter(isObject)
  if (isObject(value)) return Object.values(value).filter(isObject)
  return []
}

function itemKey(item: JsonObject): string {
  return String(item.id ?? item.entryId ?? item.captionAssetId ?? item.thumbAssetId ?? item.token ?? item.eventNotificationTemplateId ?? JSON.stringify(item)).trim()
}

function itemFingerprint(item: JsonObject): JsonObject {
  return clean({
    id: item.id ?? item.entryId ?? item.captionAssetId ?? item.thumbAssetId,
    updatedAt: item.updatedAt,
    createdAt: item.createdAt,
    status: item.status,
    version: item.version,
    name: item.name,
    tags: item.tags,
  })
}

async function pollingItems(context: { auth: unknown; propsValue: unknown }, service: string, action: string, fields: JsonObject): Promise<JsonObject[]> {
  const payload = await kalturaRequest(context.auth, service, action, fields)
  return responseItems(payload)
}

function pollingTrigger(config: {
  name: string
  displayName: string
  description: string
  service: string
  action: string
  props?: InputPropertyMap
  fields: (props: JsonObject) => JsonObject
  predicate: (previous: JsonObject | undefined, current: JsonObject) => boolean
  sampleData: JsonObject
}) {
  return createTrigger({
    name: config.name,
    displayName: config.displayName,
    description: config.description,
    type: TriggerStrategy.POLLING,
    requireAuth: true,
    props: config.props ?? {},
    sampleData: config.sampleData,
    async onEnable() {},
    async onDisable(context) {
      await (context.store as PollingStore).delete(`kaltura:${config.name}`)
    },
    async test(context) {
      return pollingItems(context, config.service, config.action, config.fields(context.propsValue as JsonObject))
    },
    async run(context) {
      const store = context.store as PollingStore
      const key = `kaltura:${config.name}:${JSON.stringify(clean(context.propsValue as JsonObject))}`
      const previous = await store.get(key) as Record<string, JsonObject> | undefined
      const items = await pollingItems(context, config.service, config.action, config.fields(context.propsValue as JsonObject))
      const next = Object.fromEntries(items.map(item => [itemKey(item), itemFingerprint(item)]))
      await store.put(key, next)
      if (!previous) return []
      return items.filter(item => config.predicate(previous[itemKey(item)], item))
    },
  })
}

const mediaPollingProps: InputPropertyMap = {
  pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 100 }),
  statusEqual: Property.ShortText({ displayName: 'Status Equal', required: false }),
  tagsLike: Property.ShortText({ displayName: 'Tags Like', required: false }),
}
const mediaPollFields = (props: JsonObject) => ({
  ...objectFields('filter', 'KalturaMediaEntryFilter', { statusEqual: props.statusEqual, tagsLike: props.tagsLike, orderBy: props.orderBy ?? '-updatedAt' }),
  ...pagerFields({ ...props, pageIndex: 1 }),
})
const mediaEntryCreatedOrUpdatedTrigger = pollingTrigger({
  name: 'media_entry_created_or_updated',
  displayName: 'Media Entry Created Or Updated',
  description: 'Poll media entries and emit new or changed records after the initial baseline.',
  service: 'media',
  action: 'list',
  props: mediaPollingProps,
  fields: mediaPollFields,
  predicate: (previous, current) => !previous || JSON.stringify(previous) !== JSON.stringify(itemFingerprint(current)),
  sampleData: { id: '0_demo', name: 'Launch video', status: MEDIA_READY_STATUS },
})
const mediaEntryReadyTrigger = pollingTrigger({
  name: 'media_entry_ready',
  displayName: 'Media Entry Ready',
  description: 'Poll media entries and emit records that newly reach ready status.',
  service: 'media',
  action: 'list',
  props: mediaPollingProps,
  fields: mediaPollFields,
  predicate: (previous, current) => previous?.status !== current.status && String(current.status) === MEDIA_READY_STATUS,
  sampleData: { id: '0_demo', name: 'Ready video', status: MEDIA_READY_STATUS },
})
const uploadTokenChangedTrigger = pollingTrigger({
  name: 'upload_token_changed',
  displayName: 'Upload Token Changed',
  description: 'Poll upload tokens and emit new or changed records after the initial baseline.',
  service: 'uploadToken',
  action: 'list',
  props: { pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 100 }) },
  fields: props => ({ ...objectFields('filter', 'KalturaUploadTokenFilter'), ...pagerFields({ ...props, pageIndex: 1 }) }),
  predicate: (previous, current) => !previous || JSON.stringify(previous) !== JSON.stringify(itemFingerprint(current)),
  sampleData: { id: 'upload-token-id', fileName: 'video.mp4', status: 1 },
})
const captionAssetChangedTrigger = pollingTrigger({
  name: 'caption_asset_changed',
  displayName: 'Caption Asset Changed',
  description: 'Poll caption assets for an entry and emit new or changed captions after the initial baseline.',
  service: 'caption_captionAsset',
  action: 'list',
  props: { entryId: entryIdProp, pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 100 }) },
  fields: props => ({ ...objectFields('filter', 'KalturaCaptionAssetFilter', { entryIdEqual: props.entryId }), ...pagerFields({ ...props, pageIndex: 1 }) }),
  predicate: (previous, current) => !previous || JSON.stringify(previous) !== JSON.stringify(itemFingerprint(current)),
  sampleData: { id: 'caption-asset-id', entryId: '0_demo', language: 'en' },
})
const webhookTemplateChangedTrigger = pollingTrigger({
  name: 'webhook_template_changed',
  displayName: 'Webhook Template Changed',
  description: 'Poll event notification templates and emit new or changed webhook template records.',
  service: 'eventnotification_eventnotificationtemplate',
  action: 'list',
  props: { pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 100 }) },
  fields: props => ({ ...objectFields('filter', 'KalturaEventNotificationTemplateFilter'), ...pagerFields({ ...props, pageIndex: 1 }) }),
  predicate: (previous, current) => !previous || JSON.stringify(previous) !== JSON.stringify(itemFingerprint(current)),
  sampleData: { id: 123, name: 'Entry Ready Webhook', status: 2 },
})

function webhookBody(context: { payload?: unknown }): JsonObject {
  const payload = isObject(context.payload) ? context.payload : {}
  const body = payload.body
  return isObject(body) ? body : payload
}

function rawWebhookBody(context: { payload?: unknown }, body: JsonObject): string {
  const payload = isObject(context.payload) ? context.payload : {}
  const raw = payload.rawBody ?? payload.raw
  if (typeof raw === 'string') return raw
  return JSON.stringify(body)
}

function headerValue(headers: Record<string, unknown> | undefined, name: string): string | undefined {
  if (!headers) return undefined
  const lowerName = name.toLowerCase()
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === lowerName && hasValue(value)) return String(value)
  }
  return undefined
}

async function verifyKalturaWebhook(auth: unknown, headers: Record<string, unknown> | undefined, rawBody: string, overrideSecret?: unknown): Promise<boolean | undefined> {
  const secret = String(overrideSecret || authValue(auth).webhookSigningSecret || '').trim()
  if (!secret) return undefined
  const signature = headerValue(headers, 'X-KALTURA-SIGNATURE')
  if (!signature || !rawBody) return false
  const expected = await digestHex(`${secret}${rawBody}`, 'SHA-256')
  return signature.split(',').some(part => part.trim().toLowerCase() === expected)
}

async function filteredWebhookEvents(context: any, defaultEventTypes?: string[]) {
  const props = context.propsValue as JsonObject
  const body = webhookBody(context)
  const headers = isObject(context.payload?.headers) ? context.payload.headers : undefined
  const rawBody = rawWebhookBody(context, body)
  const signatureVerified = await verifyKalturaWebhook(context.auth, headers, rawBody, props.signingSecretOverride)
  if (props.requireValidSignature === true && signatureVerified !== true) throw new Error('Kaltura webhook signature verification failed or no signing secret was configured.')
  const eventType = String(body.eventType ?? body.type ?? body.event_type ?? body.objectType ?? '')
  const requestedTypes = stringList(props.eventTypes, 'Event Types')
  const filters = requestedTypes.length ? requestedTypes : defaultEventTypes
  if (filters?.length && !filters.includes(eventType)) return []
  return [{
    ...body,
    _event_type: eventType,
    _signature_header_present: Boolean(headerValue(headers, 'X-KALTURA-SIGNATURE')),
    ...(signatureVerified !== undefined ? { _signature_verified: signatureVerified } : {}),
  }]
}

function webhookTrigger(name: string, displayName: string, description: string, eventTypes?: string[]) {
  return createTrigger({
    name,
    displayName,
    description,
    type: TriggerStrategy.WEBHOOK,
    requireAuth: true,
    props: {
      eventTypes: Property.ShortText({ displayName: 'Event Types CSV or JSON Array', description: 'Optional Kaltura event type filter. Leave blank for the typed default.', required: false }),
      requireValidSignature: Property.Checkbox({ displayName: 'Require Valid Signature', description: 'Verify X-KALTURA-SIGNATURE using the connection or override signing secret.', required: false, defaultValue: false }),
      signingSecretOverride: Property.ShortText({ displayName: 'Signing Secret Override', required: false }),
    },
    sampleData: { eventType: eventTypes?.[0] ?? 'ENTRY_STATUS_CHANGED', objectId: '0_demo', _signature_verified: true },
    async onEnable(context) {
      await context.store.put(`kaltura:${name}:webhookUrl`, context.webhookUrl)
    },
    async onDisable(context) {
      await context.store.delete(`kaltura:${name}:webhookUrl`)
    },
    async run(context) {
      return filteredWebhookEvents(context, eventTypes)
    },
  })
}

const webhookEventReceivedTrigger = webhookTrigger('webhook_event_received', 'Webhook Event Received', 'Receive any manually or API-configured Kaltura webhook event and optionally verify X-KALTURA-SIGNATURE.', WEBHOOK_EVENT_TYPES)
const entryWebhookEventTrigger = webhookTrigger('entry_webhook_event', 'Entry Webhook Event', 'Receive Kaltura entry status, changed, and deleted webhook events.', ['ENTRY_STATUS_CHANGED', 'ENTRY_CHANGED', 'ENTRY_DELETED'])
const captionWebhookEventTrigger = webhookTrigger('caption_webhook_event', 'Caption Webhook Event', 'Receive Kaltura caption asset webhook events.', ['CAPTION_ASSET_CHANGED', 'CAPTION_ASSET_DELETED'])

export const kaltura = createPiece({
  displayName: 'Kaltura',
  description: 'Manage Kaltura media entries, uploads, captions, thumbnails, categories, playlists, analytics reports, and event notification webhooks.',
  logoUrl: 'https://weavz.io/integrations/kaltura.svg',
  authors: ['weavz'],
  categories: [PieceCategory.CONTENT_AND_FILES, PieceCategory.MARKETING],
  auth: PieceAuth.CustomAuth({
    displayName: 'Kaltura AppToken',
    description: 'Kaltura API v3 AppToken credentials. Actions mint short-lived KS values through startWidgetSession and appToken.startSession.',
    required: true,
    props: {
      serviceUrl: Property.ShortText({ displayName: 'Service URL', description: 'Kaltura API v3 endpoint, for example https://www.kaltura.com/api_v3 or a regional api_v3 host.', required: true, defaultValue: DEFAULT_SERVICE_URL }),
      partnerId: Property.ShortText({ displayName: 'Partner ID', required: true }),
      appTokenId: Property.ShortText({ displayName: 'AppToken ID', required: true }),
      appToken: PieceAuth.SecretText({ displayName: 'AppToken Secret', required: true }),
      hashType: Property.StaticDropdown({
        displayName: 'AppToken Hash Type',
        required: true,
        defaultValue: 'SHA256',
        options: { options: [{ label: 'SHA-256', value: 'SHA256' }, { label: 'SHA-1', value: 'SHA1' }, { label: 'SHA-512', value: 'SHA512' }] },
      }),
      sessionType: Property.StaticDropdown({
        displayName: 'Session Type',
        required: false,
        defaultValue: '2',
        options: { options: [{ label: 'Admin', value: '2' }, { label: 'User', value: '0' }] },
      }),
      userId: Property.ShortText({ displayName: 'User ID', required: false }),
      expiry: Property.Number({ displayName: 'Session Expiry Seconds', required: false, defaultValue: 86400 }),
      sessionPrivileges: Property.LongText({ displayName: 'Session Privileges', description: 'Optional Kaltura session privilege string.', required: false }),
      webhookSigningSecret: PieceAuth.SecretText({ displayName: 'Webhook Signing Secret', description: 'Optional signSecret configured on Kaltura HTTP notification templates.', required: false }),
    },
  }),
  actions: [
    startSessionAction,
    createUploadTokenAction,
    uploadFileToTokenAction,
    getUploadTokenAction,
    listUploadTokensAction,
    deleteUploadTokenAction,
    createMediaAndUploadFileAction,
    listMediaAction,
    searchEntriesAction,
    getMediaAction,
    getMediaByIdsAction,
    addMediaEntryAction,
    addMediaFromUrlAction,
    addContentToMediaAction,
    updateMediaAction,
    updateMediaContentAction,
    deleteMediaAction,
    convertMediaAction,
    approveReplaceAction,
    cancelReplaceAction,
    cloneEntryAction,
    listBaseEntriesAction,
    getBaseEntryAction,
    updateBaseEntryAction,
    deleteBaseEntryAction,
    addCaptionAssetAction,
    setCaptionContentTextAction,
    setCaptionContentUrlAction,
    setCaptionContentUploadTokenAction,
    getCaptionAssetAction,
    listCaptionAssetsAction,
    updateCaptionAssetAction,
    setDefaultCaptionAssetAction,
    deleteCaptionAssetAction,
    serveCaptionAsJsonAction,
    serveCaptionWebVttAction,
    getCaptionUrlAction,
    addCaptionParamsAction,
    getCaptionParamsAction,
    listCaptionParamsAction,
    updateCaptionParamsAction,
    deleteCaptionParamsAction,
    addThumbnailAssetAction,
    setThumbnailContentUploadTokenAction,
    generateThumbnailFromEntryAction,
    setDefaultThumbnailAssetAction,
    getThumbnailAssetAction,
    listThumbnailAssetsAction,
    getThumbnailUrlAction,
    deleteThumbnailAssetAction,
    listCategoriesAction,
    getCategoryAction,
    addCategoryAction,
    updateCategoryAction,
    deleteCategoryAction,
    moveCategoryAction,
    listPlaylistsAction,
    getPlaylistAction,
    addPlaylistAction,
    updatePlaylistAction,
    deletePlaylistAction,
    executePlaylistAction,
    reportGetTableAction,
    reportGetTotalAction,
    reportGetGraphsAction,
    reportGetCsvUrlAction,
    reportGetCsvFromStringParamsAction,
    liveReportsGetEventsAction,
    beaconListAction,
    listWebhookTemplatesAction,
    listSystemWebhookTemplatesAction,
    getWebhookTemplateAction,
    cloneWebhookTemplateAction,
    updateWebhookTemplateAction,
    activateWebhookTemplateAction,
    disableWebhookTemplateAction,
    deleteWebhookTemplateAction,
    customServiceAction,
  ],
  triggers: [
    webhookEventReceivedTrigger,
    entryWebhookEventTrigger,
    captionWebhookEventTrigger,
    mediaEntryCreatedOrUpdatedTrigger,
    mediaEntryReadyTrigger,
    uploadTokenChangedTrigger,
    captionAssetChangedTrigger,
    webhookTemplateChangedTrigger,
  ],
})
