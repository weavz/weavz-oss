import { mainCompatActions } from './main-compat'
import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'
import { resolveFileInput } from '../file-inputs'

const BASE_URL = 'https://v2.convertapi.com'
const ALLOWED_CUSTOM_PREFIXES = ['/convert', '/async/convert', '/async/job', '/upload', '/d', '/user', '/info', '/token/jwt']

type JsonObject = Record<string, unknown>
type PollingStore = {
  get(key: string): Promise<unknown>
  put(key: string, value: unknown): Promise<unknown>
  delete(key: string): Promise<unknown>
}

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

function jsonArray(value: unknown, label: string): unknown[] {
  const parsed = parseJson(value, label)
  if (parsed === undefined) return []
  if (!Array.isArray(parsed)) throw new Error(`${label} must be a JSON array.`)
  return parsed
}

function appendQuery(path: string, query?: JsonObject): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(clean(query ?? {}))) {
    if (Array.isArray(value)) value.forEach(item => params.append(key, String(item)))
    else params.set(key, String(value))
  }
  const suffix = params.toString()
  return suffix ? `${path}${path.includes('?') ? '&' : '?'}${suffix}` : path
}

function normalizePath(path: string): string {
  const text = String(path || '').trim()
  if (!text) throw new Error('ConvertAPI path is required.')
  if (/^https?:\/\//i.test(text) || text.startsWith('//')) throw new Error('ConvertAPI path must be relative.')
  const normalized = text.startsWith('/') ? text : `/${text}`
  if (/%(?:2e|2f|5c)/i.test(normalized)) throw new Error('ConvertAPI path must not contain encoded dot, slash, or backslash characters.')
  return normalized
}

function encodeSegment(value: unknown, label: string): string {
  const text = String(value ?? '').trim()
  if (!text || text === '.' || text === '..' || /[/?#\\\0]/.test(text)) throw new Error(`${label} must be a single path segment.`)
  return encodeURIComponent(text)
}

async function readResponse(response: Response): Promise<unknown> {
  if (response.status === 204) return { success: true, status: response.status }
  const contentType = response.headers.get('content-type') || ''
  const text = await response.text()
  if (!text) return { success: response.ok, status: response.status }
  if (contentType.includes('application/json') || /^[\[{]/.test(text.trim())) {
    try {
      const parsed = JSON.parse(text)
      return isObject(parsed) && response.status === 202 ? { ...parsed, http_status: 202 } : parsed
    } catch {
      // Fall through to text body.
    }
  }
  return { body: text, status: response.status, contentType }
}

async function convertApiRequest(auth: unknown, path: string, method = 'GET', options: { query?: JsonObject; body?: unknown; headers?: Record<string, string>; rawBody?: BodyInit } = {}) {
  const normalizedPath = normalizePath(path)
  const url = new URL(`${BASE_URL}${appendQuery(normalizedPath, options.query)}`)
  if (url.origin !== BASE_URL) throw new Error('ConvertAPI path escaped the configured host.')
  const hasBody = options.rawBody !== undefined || (options.body !== undefined && !['GET', 'HEAD'].includes(method))
  const response = await fetch(url.toString(), {
    method,
    redirect: 'manual',
    headers: {
      Authorization: `Bearer ${secretTextValue(auth, 'ConvertAPI token')}`,
      Accept: 'application/json',
      ...(options.rawBody === undefined && options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(options.headers ?? {}),
    },
    ...(hasBody ? { body: options.rawBody ?? JSON.stringify(options.body) } : {}),
  })
  if (!response.ok || (response.status >= 300 && response.status < 400)) throw new Error(`ConvertAPI error (${response.status})`)
  return readResponse(response)
}

const fromFormatProp = Property.ShortText({ displayName: 'From Format', required: true })
const toFormatProp = Property.ShortText({ displayName: 'To Format', required: true })
const fileIdProp = Property.ShortText({ displayName: 'File ID', required: true })
const jobIdProp = Property.ShortText({ displayName: 'Job ID', required: true })
const bodyProp = Property.Json({ displayName: 'Additional Parameters JSON', required: false })
const queryProp = Property.Json({ displayName: 'Query Parameters JSON', required: false })

function conversionPath(prefix: string, from: unknown, to: unknown): string {
  return `${prefix}/convert/${encodeSegment(from, 'From Format')}/to/${encodeSegment(to, 'To Format')}`
}

function parameterArray(value: unknown): unknown[] {
  const parsed = parseJson(value, 'Additional Parameters JSON')
  if (parsed === undefined) return []
  if (Array.isArray(parsed)) return parsed
  if (!isObject(parsed)) throw new Error('Additional Parameters JSON must be a JSON object or array.')
  return Object.entries(parsed).map(([Name, Value]) => ({ Name, Value }))
}

function conversionBody(fileValue: JsonObject, parameters: unknown, extras: JsonObject = {}): JsonObject {
  return clean({
    Parameters: [
      { Name: 'File', FileValue: fileValue },
      ...parameterArray(parameters),
    ],
    ...extras,
  })
}

function commonConversionQuery(props: JsonObject): JsonObject {
  return clean({
    StoreFile: props.storeFile,
    Timeout: props.timeout,
    WebHook: props.webhookUrl,
    JobId: props.jobId,
    ...jsonObject(props.query, 'Query Parameters JSON'),
  })
}

const convertFileByUrlAction = createAction({
  name: 'convert_file_by_url',
  displayName: 'Convert File By URL',
  description: 'Convert a source file URL from one format to another.',
  requireAuth: true,
  props: {
    fromFormat: fromFormatProp,
    toFormat: toFormatProp,
    fileUrl: Property.LongText({ displayName: 'File URL', required: true }),
    storeFile: Property.Checkbox({ displayName: 'Store Result File', required: false, defaultValue: true }),
    timeout: Property.Number({ displayName: 'Timeout Seconds', required: false }),
    parameters: bodyProp,
    query: queryProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return convertApiRequest(context.auth, conversionPath('', props.fromFormat, props.toFormat), 'POST', {
      query: commonConversionQuery(props),
      body: conversionBody({ Url: props.fileUrl }, props.parameters),
    })
  },
})

const convertUploadedFileAction = createAction({
  name: 'convert_uploaded_file',
  displayName: 'Convert Uploaded File',
  description: 'Upload a file to ConvertAPI temporary storage, then convert it by File ID.',
  requireAuth: true,
  props: {
    fromFormat: fromFormatProp,
    toFormat: toFormatProp,
    file: Property.File({ displayName: 'File', required: true }),
    filename: Property.ShortText({ displayName: 'Filename', required: false }),
    storeFile: Property.Checkbox({ displayName: 'Store Result File', required: false, defaultValue: true }),
    timeout: Property.Number({ displayName: 'Timeout Seconds', required: false }),
    parameters: bodyProp,
    query: queryProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const upload = await uploadFile(context.auth, props.file, props.filename)
    const fileId = isObject(upload) ? upload.FileId ?? upload.fileId ?? upload.Id : undefined
    if (!fileId) throw new Error('ConvertAPI upload response did not include a FileId.')
    const conversion = await convertApiRequest(context.auth, conversionPath('', props.fromFormat, props.toFormat), 'POST', {
      query: commonConversionQuery(props),
      body: conversionBody({ Id: fileId }, props.parameters),
    })
    return { upload, conversion }
  },
})

const convertByFileIdAction = createAction({
  name: 'convert_by_file_id',
  displayName: 'Convert By File ID',
  description: 'Convert a file already stored in ConvertAPI temporary storage.',
  requireAuth: true,
  props: {
    fromFormat: fromFormatProp,
    toFormat: toFormatProp,
    fileId: fileIdProp,
    storeFile: Property.Checkbox({ displayName: 'Store Result File', required: false, defaultValue: true }),
    timeout: Property.Number({ displayName: 'Timeout Seconds', required: false }),
    parameters: bodyProp,
    query: queryProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return convertApiRequest(context.auth, conversionPath('', props.fromFormat, props.toFormat), 'POST', {
      query: commonConversionQuery(props),
      body: conversionBody({ Id: props.fileId }, props.parameters),
    })
  },
})

const asyncConvertByUrlAction = createAction({
  name: 'async_convert_by_url',
  displayName: 'Async Convert By URL',
  description: 'Start an asynchronous conversion from a source URL and optionally call a webhook when complete.',
  requireAuth: true,
  props: {
    fromFormat: fromFormatProp,
    toFormat: toFormatProp,
    fileUrl: Property.LongText({ displayName: 'File URL', required: true }),
    webhookUrl: Property.LongText({ displayName: 'Webhook URL', required: false }),
    jobId: Property.ShortText({ displayName: 'Custom Job ID', description: 'Optional 32-character lowercase alphanumeric JobId.', required: false }),
    storeFile: Property.Checkbox({ displayName: 'Store Result File', required: false, defaultValue: true }),
    timeout: Property.Number({ displayName: 'Timeout Seconds', required: false }),
    parameters: bodyProp,
    query: queryProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return convertApiRequest(context.auth, conversionPath('/async', props.fromFormat, props.toFormat), 'POST', {
      query: commonConversionQuery(props),
      body: conversionBody({ Url: props.fileUrl }, props.parameters),
    })
  },
})

const asyncConvertByFileIdAction = createAction({
  name: 'async_convert_by_file_id',
  displayName: 'Async Convert By File ID',
  description: 'Start an asynchronous conversion from a ConvertAPI temporary File ID.',
  requireAuth: true,
  props: {
    fromFormat: fromFormatProp,
    toFormat: toFormatProp,
    fileId: fileIdProp,
    webhookUrl: Property.LongText({ displayName: 'Webhook URL', required: false }),
    jobId: Property.ShortText({ displayName: 'Custom Job ID', required: false }),
    storeFile: Property.Checkbox({ displayName: 'Store Result File', required: false, defaultValue: true }),
    timeout: Property.Number({ displayName: 'Timeout Seconds', required: false }),
    parameters: bodyProp,
    query: queryProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return convertApiRequest(context.auth, conversionPath('/async', props.fromFormat, props.toFormat), 'POST', {
      query: commonConversionQuery(props),
      body: conversionBody({ Id: props.fileId }, props.parameters),
    })
  },
})

async function uploadFile(auth: unknown, file: unknown, filename: unknown) {
  const resolved = await resolveFileInput(file, { defaultFilename: String(filename || 'convertapi-file') })
  const bytes = resolved.bytes.buffer.slice(resolved.bytes.byteOffset, resolved.bytes.byteOffset + resolved.bytes.byteLength) as ArrayBuffer
  return convertApiRequest(auth, '/upload', 'POST', {
    query: { filename: filename || resolved.filename },
    headers: {
      'Content-Type': resolved.mimeType || 'application/octet-stream',
      'Content-Disposition': `inline; filename="${String(filename || resolved.filename || 'convertapi-file').replace(/"/g, '')}"`,
    },
    rawBody: bytes,
  })
}

const uploadFileAction = createAction({
  name: 'upload_file',
  displayName: 'Upload File',
  description: 'Upload a file to ConvertAPI temporary storage and return its File ID.',
  requireAuth: true,
  props: { file: Property.File({ displayName: 'File', required: true }), filename: Property.ShortText({ displayName: 'Filename', required: false }) },
  async run(context) {
    const props = context.propsValue as JsonObject
    return uploadFile(context.auth, props.file, props.filename)
  },
})

const getAsyncJobAction = createAction({
  name: 'get_async_job',
  displayName: 'Get Async Job',
  description: 'Get asynchronous conversion status or result by Job ID.',
  requireAuth: true,
  props: { jobId: jobIdProp },
  async run(context) {
    const props = context.propsValue as JsonObject
    return convertApiRequest(context.auth, `/async/job/${encodeSegment(props.jobId, 'Job ID')}`)
  },
})

const deleteAsyncJobAction = createAction({
  name: 'delete_async_job',
  displayName: 'Delete Async Job',
  description: 'Delete an asynchronous conversion result before automatic expiry.',
  requireAuth: true,
  props: { jobId: jobIdProp },
  async run(context) {
    const props = context.propsValue as JsonObject
    return convertApiRequest(context.auth, `/async/job/${encodeSegment(props.jobId, 'Job ID')}`, 'DELETE')
  },
})

const getUserAction = createAction({
  name: 'get_user',
  displayName: 'Get User',
  description: 'Get ConvertAPI account status and conversion consumption.',
  requireAuth: true,
  props: {},
  async run(context) {
    return convertApiRequest(context.auth, '/user')
  },
})

const getUserStatisticsAction = createAction({
  name: 'get_user_statistics',
  displayName: 'Get User Statistics',
  description: 'Get ConvertAPI usage statistics for a date range.',
  requireAuth: true,
  props: {
    startDate: Property.ShortText({ displayName: 'Start Date', required: true }),
    endDate: Property.ShortText({ displayName: 'End Date', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return convertApiRequest(context.auth, '/user/statistic', 'GET', { query: { startDate: props.startDate, endDate: props.endDate } })
  },
})

const buildFileUrlAction = createAction({
  name: 'build_file_url',
  displayName: 'Build File URL',
  description: 'Build the temporary ConvertAPI file URL for an uploaded File ID.',
  requireAuth: false,
  props: { fileId: fileIdProp },
  async run(context) {
    const props = context.propsValue as JsonObject
    return { url: `${BASE_URL}/d/${encodeSegment(props.fileId, 'File ID')}` }
  },
})

const deleteFileAction = createAction({
  name: 'delete_file',
  displayName: 'Delete File',
  description: 'Delete a temporary ConvertAPI file by File ID.',
  requireAuth: true,
  props: { fileId: fileIdProp },
  async run(context) {
    const props = context.propsValue as JsonObject
    return convertApiRequest(context.auth, `/d/${encodeSegment(props.fileId, 'File ID')}`, 'DELETE')
  },
})

const getConverterOpenApiAction = createAction({
  name: 'get_converter_openapi',
  displayName: 'Get Converter OpenAPI',
  description: 'Get converter-specific OpenAPI schema for a from/to pair.',
  requireAuth: true,
  props: { fromFormat: fromFormatProp, toFormat: toFormatProp },
  async run(context) {
    const props = context.propsValue as JsonObject
    return convertApiRequest(context.auth, `/info/openapi/${encodeSegment(props.fromFormat, 'From Format')}/to/${encodeSegment(props.toFormat, 'To Format')}`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a bounded custom API call to ConvertAPI v2.',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({ displayName: 'Method', required: true, defaultValue: 'GET', options: { options: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map(value => ({ label: value, value })) } }),
    path: Property.ShortText({ displayName: 'Path', required: true }),
    query: queryProp,
    body: Property.Json({ displayName: 'JSON Body', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const path = normalizePath(String(props.path || ''))
    if (!ALLOWED_CUSTOM_PREFIXES.some(prefix => path === prefix || path.startsWith(`${prefix}/`) || path.startsWith(`${prefix}?`))) {
      throw new Error(`ConvertAPI custom path must start with one of: ${ALLOWED_CUSTOM_PREFIXES.join(', ')}.`)
    }
    return convertApiRequest(context.auth, path, String(props.method || 'GET'), {
      query: jsonObject(props.query, 'Query Parameters JSON'),
      body: parseJson(props.body, 'JSON Body'),
    })
  },
})

function webhookBody(context: { payload?: unknown }): JsonObject {
  const payload = isObject(context.payload) ? context.payload : {}
  return isObject(payload.body) ? payload.body : payload
}

const asyncJobWebhookTrigger = createTrigger({
  name: 'async_job_webhook',
  displayName: 'Async Job Webhook',
  description: 'Receive ConvertAPI async conversion webhook payloads. Provide this trigger URL as the WebHook parameter when starting async conversions.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {},
  sampleData: { JobId: 'rwvd6vtq58eurfwv5zw5h2ci2pgno1pn' },
  async onEnable(context) {
    await context.store.put('convertapi:asyncJobWebhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('convertapi:asyncJobWebhookUrl')
  },
  async run(context) {
    return [webhookBody(context)]
  },
})

const asyncJobCompletedPollingTrigger = createTrigger({
  name: 'async_job_completed_polling',
  displayName: 'Async Job Completed Polling',
  description: 'Poll one ConvertAPI async job and emit once when it returns a completed conversion result.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: { jobId: jobIdProp },
  sampleData: { JobId: 'rwvd6vtq58eurfwv5zw5h2ci2pgno1pn', status: 'completed' },
  async onEnable() {},
  async onDisable(context) {
    await (context.store as PollingStore).delete(`convertapi:async:${(context.propsValue as JsonObject).jobId}`)
  },
  async test(context) {
    const props = context.propsValue as JsonObject
    return [await convertApiRequest(context.auth, `/async/job/${encodeSegment(props.jobId, 'Job ID')}`)]
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const key = `convertapi:async:${props.jobId}`
    const store = context.store as PollingStore
    const alreadyEmitted = await store.get(key)
    const result = await convertApiRequest(context.auth, `/async/job/${encodeSegment(props.jobId, 'Job ID')}`)
    if (isObject(result) && (result.http_status === 202 || result.status === 202 || result.Status === 'Processing' || result.Status === 'Running')) return []
    if (alreadyEmitted) return []
    await store.put(key, true)
    return [result]
  },
})

export const convertapi = createPiece({
  displayName: 'ConvertAPI',
  description: 'Convert, upload, monitor, and retrieve files with ConvertAPI.',
  logoUrl: 'https://weavz.io/integrations/convertapi.svg',
  authors: ['weavz'],
  categories: [PieceCategory.CONTENT_AND_FILES],
  auth: PieceAuth.SecretText({
    displayName: 'API Token',
    description: 'ConvertAPI API token used as a bearer token.',
    required: true,
  }),
  actions: [
    ...mainCompatActions,
    convertFileByUrlAction,
    convertUploadedFileAction,
    convertByFileIdAction,
    asyncConvertByUrlAction,
    asyncConvertByFileIdAction,
    uploadFileAction,
    getAsyncJobAction,
    deleteAsyncJobAction,
    getUserAction,
    getUserStatisticsAction,
    buildFileUrlAction,
    deleteFileAction,
    getConverterOpenApiAction,
    customApiCallAction,
  ],
  triggers: [asyncJobWebhookTrigger, asyncJobCompletedPollingTrigger],
})
