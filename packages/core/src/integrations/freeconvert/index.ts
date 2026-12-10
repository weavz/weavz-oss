import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'
import { resolveFileInput } from '../file-inputs'

const API_BASE_URL = 'https://api.freeconvert.com/v1'
const NOTIFICATION_BASE_URL = 'https://notification.freeconvert.com'
const API_ORIGIN = new URL(API_BASE_URL).origin
const NOTIFICATION_ORIGIN = new URL(NOTIFICATION_BASE_URL).origin
const ALLOWED_API_PREFIXES = ['/query/', '/process/']

type JsonObject = Record<string, unknown>
type PollingStore = {
  get(key: string): Promise<unknown>
  put(key: string, value: unknown): Promise<unknown>
  delete(key: string): Promise<unknown>
}

type RequestOptions = {
  query?: JsonObject
  body?: unknown
  rawBody?: BodyInit
  headers?: Record<string, string>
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

function appendQuery(path: string, query?: JsonObject): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(clean(query ?? {}))) {
    if (Array.isArray(value)) value.forEach(item => params.append(key, String(item)))
    else params.set(key, String(value))
  }
  const suffix = params.toString()
  return suffix ? `${path}${path.includes('?') ? '&' : '?'}${suffix}` : path
}

function normalizePath(path: string, label = 'FreeConvert path'): string {
  const text = String(path || '').trim()
  if (!text) throw new Error(`${label} is required.`)
  if (/^https?:\/\//i.test(text) || text.startsWith('//')) throw new Error(`${label} must be relative.`)
  const normalized = text.startsWith('/') ? text : `/${text}`
  if (/%(?:2e|2f|5c)/i.test(normalized)) throw new Error(`${label} must not contain encoded dot, slash, or backslash characters.`)
  return normalized
}

function encodeSegment(value: unknown, label: string): string {
  const text = String(value ?? '').trim()
  if (!text || text === '.' || text === '..' || /[/?#\\\0]/.test(text)) throw new Error(`${label} must be a single path segment.`)
  return encodeURIComponent(text)
}

function bytesToArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  return copy.buffer
}

async function readResponse(response: Response): Promise<unknown> {
  if (response.status === 204) return { success: true, status: response.status }
  const contentType = response.headers.get('content-type') || ''
  const text = await response.text()
  if (!text) return { success: response.ok, status: response.status }
  if (contentType.includes('json') || /^[\[{]/.test(text.trim())) {
    try {
      return JSON.parse(text)
    } catch {
      // Fall through to text body.
    }
  }
  return { body: text, status: response.status, contentType }
}

function errorText(payload: unknown): string {
  if (isObject(payload)) {
    if (typeof payload.message === 'string') return payload.message
    if (typeof payload.error === 'string') return payload.error
    if (typeof payload.body === 'string') return payload.body
  }
  return typeof payload === 'string' ? payload : JSON.stringify(payload)
}

async function request(auth: unknown, baseUrl: string, expectedOrigin: string, path: string, method = 'GET', options: RequestOptions = {}) {
  const normalizedPath = normalizePath(path)
  const url = new URL(`${baseUrl}${appendQuery(normalizedPath, options.query)}`)
  if (url.origin !== expectedOrigin) throw new Error('FreeConvert path escaped the configured host.')
  const hasBody = options.rawBody !== undefined || (options.body !== undefined && !['GET', 'HEAD'].includes(method))
  const response = await fetch(url.toString(), {
    method,
    headers: {
      Authorization: `Bearer ${secretTextValue(auth, 'FreeConvert API key')}`,
      Accept: 'application/json',
      ...(options.rawBody === undefined && options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(options.headers ?? {}),
    },
    ...(hasBody ? { body: options.rawBody ?? JSON.stringify(options.body) } : {}),
  })
  const payload = await readResponse(response)
  if (!response.ok) throw new Error(`FreeConvert API error (${response.status}): ${errorText(payload)}`)
  return payload
}

function apiRequest(auth: unknown, path: string, method = 'GET', options: RequestOptions = {}) {
  return request(auth, API_BASE_URL, API_ORIGIN, path, method, options)
}

function webhookRequest(auth: unknown, path: string, method = 'GET', options: RequestOptions = {}) {
  return request(auth, NOTIFICATION_BASE_URL, NOTIFICATION_ORIGIN, path, method, options)
}

function mergeBody(base: JsonObject, extra: unknown): JsonObject {
  return clean({
    ...jsonObject(extra, 'Additional Fields JSON'),
    ...base,
  })
}

function webhookBody(context: { payload: unknown }): unknown {
  const payload = context.payload
  if (isObject(payload) && 'body' in payload) return payload.body
  return payload
}

function extractItems(payload: unknown): JsonObject[] {
  if (Array.isArray(payload)) return payload.filter(isObject)
  if (!isObject(payload)) return []
  for (const key of ['data', 'items', 'results', 'tasks', 'jobs']) {
    const value = payload[key]
    if (Array.isArray(value)) return value.filter(isObject)
    if (isObject(value)) return Object.values(value).filter(isObject)
  }
  return []
}

function itemId(item: JsonObject): string {
  return String(item.id ?? item._id ?? item.task_id ?? item.job_id ?? item.name ?? JSON.stringify(item))
}

function statusOf(item: JsonObject): string {
  return String(item.status ?? item.state ?? '').toLowerCase()
}

function listQuery(props: JsonObject): JsonObject {
  return clean({
    page: props.page,
    per_page: props.perPage,
    status: props.status,
    type: props.type,
    ...jsonObject(props.query, 'Query Parameters JSON'),
  })
}

const queryProp = Property.Json({ displayName: 'Query Parameters JSON', required: false })
const bodyProp = Property.Json({ displayName: 'Additional Fields JSON', required: false })
const inputTaskProp = Property.ShortText({ displayName: 'Input Task ID or Name', required: true })
const taskIdProp = Property.ShortText({ displayName: 'Task ID', required: true })
const jobIdProp = Property.ShortText({ displayName: 'Job ID', required: true })
const pageProp = Property.Number({ displayName: 'Page', required: false })
const perPageProp = Property.Number({ displayName: 'Per Page', required: false })

function formatPath(kind: unknown): string {
  const value = String(kind || 'all').trim().toLowerCase()
  if (value === 'all') return '/query/formats'
  if (!['convert', 'compress', 'merge', 'crop', 'trim'].includes(value)) throw new Error('Format kind must be one of all, convert, compress, merge, crop, or trim.')
  return `/query/formats/${value}`
}

const listFormatsAction = createAction({
  name: 'list_formats',
  displayName: 'List Formats',
  description: 'List FreeConvert-supported formats for all operations or a specific operation family.',
  requireAuth: true,
  props: {
    kind: Property.StaticDropdown({
      displayName: 'Format Kind',
      required: false,
      defaultValue: 'all',
      options: { options: [
        { label: 'All', value: 'all' },
        { label: 'Convert', value: 'convert' },
        { label: 'Compress', value: 'compress' },
        { label: 'Merge', value: 'merge' },
        { label: 'Crop', value: 'crop' },
        { label: 'Trim', value: 'trim' },
      ] },
    }),
    query: queryProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return apiRequest(context.auth, formatPath(props.kind), 'GET', { query: jsonObject(props.query, 'Query Parameters JSON') })
  },
})

const getOperationOptionsAction = createAction({
  name: 'get_operation_options',
  displayName: 'Get Operation Options',
  description: 'Get advanced options for a FreeConvert convert, compress, merge, crop, or trim operation.',
  requireAuth: true,
  props: {
    operation: Property.StaticDropdown({
      displayName: 'Operation',
      required: true,
      options: { options: [
        { label: 'Convert', value: 'convert' },
        { label: 'Compress', value: 'compress' },
        { label: 'Merge', value: 'merge' },
        { label: 'Crop', value: 'crop' },
        { label: 'Trim', value: 'trim' },
      ] },
    }),
    inputFormat: Property.ShortText({ displayName: 'Input Format', required: false }),
    outputFormat: Property.ShortText({ displayName: 'Output Format', required: false }),
    query: queryProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return apiRequest(context.auth, `/query/options/${encodeSegment(props.operation, 'Operation')}`, 'GET', {
      query: clean({
        input_format: props.inputFormat,
        output_format: props.outputFormat,
        ...jsonObject(props.query, 'Query Parameters JSON'),
      }),
    })
  },
})

function simpleTaskAction(name: string, displayName: string, description: string, path: string, props: Record<string, unknown>, body: (props: JsonObject) => JsonObject) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: props as Record<string, any>,
    async run(context) {
      const values = context.propsValue as JsonObject
      return apiRequest(context.auth, path, 'POST', { body: mergeBody(body(values), values.body) })
    },
  })
}

const createImportUploadTaskAction = createAction({
  name: 'create_import_upload_task',
  displayName: 'Create Import Upload Task',
  description: 'Create an import/upload task and return the form details used to upload a local file.',
  requireAuth: true,
  props: { body: bodyProp },
  async run(context) {
    return apiRequest(context.auth, '/process/import/upload', 'POST', { body: jsonObject((context.propsValue as JsonObject).body, 'Additional Fields JSON') })
  },
})

const uploadFileToImportTaskAction = createAction({
  name: 'upload_file_to_import_task',
  displayName: 'Upload File to Import Task',
  description: 'Upload a local file to the form returned by Create Import Upload Task.',
  requireAuth: true,
  props: {
    uploadUrl: Property.LongText({ displayName: 'Upload URL', description: 'Use result.form.url or result.result.form.url from the import upload task.', required: true }),
    formParameters: Property.Json({ displayName: 'Form Parameters JSON', description: 'Use the form parameters returned by FreeConvert, such as signature fields.', required: false }),
    file: Property.File({ displayName: 'File', required: true }),
    filename: Property.ShortText({ displayName: 'Filename', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const url = new URL(String(props.uploadUrl))
    if (url.protocol !== 'https:') throw new Error('Upload URL must use HTTPS.')
    const resolved = await resolveFileInput(props.file, { defaultFilename: String(props.filename || 'freeconvert-file') })
    const form = new FormData()
    for (const [key, value] of Object.entries(jsonObject(props.formParameters, 'Form Parameters JSON'))) form.append(key, String(value))
    form.append('file', new Blob([bytesToArrayBuffer(resolved.bytes)], { type: resolved.mimeType }), String(props.filename || resolved.filename || 'freeconvert-file'))
    const response = await fetch(url.toString(), {
      method: 'POST',
      headers: { Authorization: `Bearer ${secretTextValue(context.auth, 'FreeConvert API key')}` },
      body: form,
    })
    const payload = await readResponse(response)
    if (!response.ok) throw new Error(`FreeConvert upload error (${response.status}): ${errorText(payload)}`)
    return payload
  },
})

const createImportUrlTaskAction = simpleTaskAction(
  'create_import_url_task',
  'Create Import URL Task',
  'Create an import task that downloads a file from a URL.',
  '/process/import/url',
  {
    url: Property.LongText({ displayName: 'File URL', required: true }),
    filename: Property.ShortText({ displayName: 'Filename', required: false }),
    body: bodyProp,
  },
  props => clean({ url: props.url, filename: props.filename }),
)

const createImportBase64TaskAction = simpleTaskAction(
  'create_import_base64_task',
  'Create Import Base64 Task',
  'Create an import task from base64 file content.',
  '/process/import/base64',
  {
    file: Property.LongText({ displayName: 'Base64 File Content', required: true }),
    filename: Property.ShortText({ displayName: 'Filename', required: false }),
    body: bodyProp,
  },
  props => clean({ file: props.file, filename: props.filename }),
)

const createImportWebpageTaskAction = simpleTaskAction(
  'create_import_webpage_task',
  'Create Import Webpage Task',
  'Create an import task from a webpage URL.',
  '/process/import/webpage',
  {
    url: Property.LongText({ displayName: 'Webpage URL', required: true }),
    filename: Property.ShortText({ displayName: 'Filename', required: false }),
    body: bodyProp,
  },
  props => clean({ url: props.url, filename: props.filename }),
)

const createImportStorageTaskAction = createAction({
  name: 'create_import_storage_task',
  displayName: 'Create Import Storage Task',
  description: 'Create an import task for S3, Azure Blob, Google Cloud Storage, or SFTP.',
  requireAuth: true,
  props: {
    storage: Property.StaticDropdown({
      displayName: 'Storage',
      required: true,
      options: { options: [
        { label: 'Amazon S3', value: 's3' },
        { label: 'Azure Blob', value: 'azureblob' },
        { label: 'Google Cloud Storage', value: 'googlecloud' },
        { label: 'SFTP', value: 'sftp' },
      ] },
    }),
    body: Property.Json({ displayName: 'Storage Import Body JSON', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return apiRequest(context.auth, `/process/import/${encodeSegment(props.storage, 'Storage')}`, 'POST', { body: jsonObject(props.body, 'Storage Import Body JSON') })
  },
})

const createConvertTaskAction = simpleTaskAction(
  'create_convert_task',
  'Create Convert Task',
  'Create a conversion task from an import or previous task.',
  '/process/convert',
  {
    input: inputTaskProp,
    inputFormat: Property.ShortText({ displayName: 'Input Format', required: true }),
    outputFormat: Property.ShortText({ displayName: 'Output Format', required: true }),
    options: Property.Json({ displayName: 'Options JSON', required: false }),
    body: bodyProp,
  },
  props => clean({ input: props.input, input_format: props.inputFormat, output_format: props.outputFormat, options: jsonObject(props.options, 'Options JSON') }),
)

const createCompressTaskAction = simpleTaskAction(
  'create_compress_task',
  'Create Compress Task',
  'Create a compression task from an import or previous task.',
  '/process/compress',
  {
    input: inputTaskProp,
    inputFormat: Property.ShortText({ displayName: 'Input Format', required: false }),
    outputFormat: Property.ShortText({ displayName: 'Output Format', required: false }),
    options: Property.Json({ displayName: 'Options JSON', required: false }),
    body: bodyProp,
  },
  props => clean({ input: props.input, input_format: props.inputFormat, output_format: props.outputFormat, options: jsonObject(props.options, 'Options JSON') }),
)

const createMergeTaskAction = simpleTaskAction(
  'create_merge_task',
  'Create Merge Task',
  'Create a merge task from multiple input tasks.',
  '/process/merge',
  {
    input: Property.Array({ displayName: 'Input Task IDs or Names', required: true }),
    outputFormat: Property.ShortText({ displayName: 'Output Format', required: true }),
    options: Property.Json({ displayName: 'Options JSON', required: false }),
    body: bodyProp,
  },
  props => clean({ input: props.input, output_format: props.outputFormat, options: jsonObject(props.options, 'Options JSON') }),
)

const createExportUrlTaskAction = simpleTaskAction(
  'create_export_url_task',
  'Create Export URL Task',
  'Create an export task that returns public download URLs.',
  '/process/export/url',
  {
    input: inputTaskProp,
    filename: Property.ShortText({ displayName: 'Filename', required: false }),
    archiveMultipleFiles: Property.Checkbox({ displayName: 'Archive Multiple Files', required: false }),
    body: bodyProp,
  },
  props => clean({ input: props.input, filename: props.filename, archive_multiple_files: props.archiveMultipleFiles }),
)

const createExportStorageTaskAction = createAction({
  name: 'create_export_storage_task',
  displayName: 'Create Export Storage Task',
  description: 'Create an export task for S3, Azure Blob, Google Cloud Storage, or SFTP.',
  requireAuth: true,
  props: {
    storage: Property.StaticDropdown({
      displayName: 'Storage',
      required: true,
      options: { options: [
        { label: 'Amazon S3', value: 's3' },
        { label: 'Azure Blob', value: 'azureblob' },
        { label: 'Google Cloud Storage', value: 'googlecloud' },
        { label: 'SFTP', value: 'sftp' },
      ] },
    }),
    body: Property.Json({ displayName: 'Storage Export Body JSON', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return apiRequest(context.auth, `/process/export/${encodeSegment(props.storage, 'Storage')}`, 'POST', { body: jsonObject(props.body, 'Storage Export Body JSON') })
  },
})

const listTasksAction = createAction({
  name: 'list_tasks',
  displayName: 'List Tasks',
  description: 'List FreeConvert tasks.',
  requireAuth: true,
  props: { page: pageProp, perPage: perPageProp, status: Property.ShortText({ displayName: 'Status', required: false }), type: Property.ShortText({ displayName: 'Type', required: false }), query: queryProp },
  async run(context) {
    return apiRequest(context.auth, '/process/tasks', 'GET', { query: listQuery(context.propsValue as JsonObject) })
  },
})

const getTaskAction = createAction({
  name: 'get_task',
  displayName: 'Get Task',
  description: 'Get a FreeConvert task by ID.',
  requireAuth: true,
  props: { taskId: taskIdProp },
  async run(context) {
    return apiRequest(context.auth, `/process/tasks/${encodeSegment((context.propsValue as JsonObject).taskId, 'Task ID')}`)
  },
})

const cancelTaskAction = createAction({
  name: 'cancel_task',
  displayName: 'Cancel Task',
  description: 'Cancel a running FreeConvert task.',
  requireAuth: true,
  props: { taskId: taskIdProp },
  async run(context) {
    return apiRequest(context.auth, `/process/tasks/${encodeSegment((context.propsValue as JsonObject).taskId, 'Task ID')}/cancel`, 'POST')
  },
})

const deleteTaskAction = createAction({
  name: 'delete_task',
  displayName: 'Delete Task',
  description: 'Delete a FreeConvert task.',
  requireAuth: true,
  props: { taskId: taskIdProp },
  async run(context) {
    return apiRequest(context.auth, `/process/tasks/${encodeSegment((context.propsValue as JsonObject).taskId, 'Task ID')}`, 'DELETE')
  },
})

const createJobAction = createAction({
  name: 'create_job',
  displayName: 'Create Job',
  description: 'Create a raw FreeConvert job with a full tasks object.',
  requireAuth: true,
  props: {
    tasks: Property.Json({ displayName: 'Tasks JSON Object', required: true }),
    body: bodyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return apiRequest(context.auth, '/process/jobs', 'POST', {
      body: mergeBody({ tasks: jsonObject(props.tasks, 'Tasks JSON Object') }, props.body),
    })
  },
})

const createUrlConversionJobAction = createAction({
  name: 'create_url_conversion_job',
  displayName: 'Create URL Conversion Job',
  description: 'Create a common import URL -> convert -> export URL job.',
  requireAuth: true,
  props: {
    fileUrl: Property.LongText({ displayName: 'File URL', required: true }),
    inputFormat: Property.ShortText({ displayName: 'Input Format', required: true }),
    outputFormat: Property.ShortText({ displayName: 'Output Format', required: true }),
    outputFilename: Property.ShortText({ displayName: 'Output Filename', required: false }),
    options: Property.Json({ displayName: 'Convert Options JSON', required: false }),
    body: bodyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return apiRequest(context.auth, '/process/jobs', 'POST', {
      body: mergeBody({
        tasks: {
          'import-1': { operation: 'import/url', url: props.fileUrl },
          'convert-1': {
            operation: 'convert',
            input: 'import-1',
            input_format: props.inputFormat,
            output_format: props.outputFormat,
            options: jsonObject(props.options, 'Convert Options JSON'),
          },
          'export-1': clean({ operation: 'export/url', input: 'convert-1', filename: props.outputFilename }),
        },
      }, props.body),
    })
  },
})

const createUrlCompressJobAction = createAction({
  name: 'create_url_compress_job',
  displayName: 'Create URL Compress Job',
  description: 'Create a common import URL -> compress -> export URL job.',
  requireAuth: true,
  props: {
    fileUrl: Property.LongText({ displayName: 'File URL', required: true }),
    inputFormat: Property.ShortText({ displayName: 'Input Format', required: false }),
    outputFormat: Property.ShortText({ displayName: 'Output Format', required: false }),
    outputFilename: Property.ShortText({ displayName: 'Output Filename', required: false }),
    options: Property.Json({ displayName: 'Compress Options JSON', required: false }),
    body: bodyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return apiRequest(context.auth, '/process/jobs', 'POST', {
      body: mergeBody({
        tasks: {
          'import-1': { operation: 'import/url', url: props.fileUrl },
          'compress-1': clean({
            operation: 'compress',
            input: 'import-1',
            input_format: props.inputFormat,
            output_format: props.outputFormat,
            options: jsonObject(props.options, 'Compress Options JSON'),
          }),
          'export-1': clean({ operation: 'export/url', input: 'compress-1', filename: props.outputFilename }),
        },
      }, props.body),
    })
  },
})

const listJobsAction = createAction({
  name: 'list_jobs',
  displayName: 'List Jobs',
  description: 'List FreeConvert jobs.',
  requireAuth: true,
  props: { page: pageProp, perPage: perPageProp, status: Property.ShortText({ displayName: 'Status', required: false }), query: queryProp },
  async run(context) {
    return apiRequest(context.auth, '/process/jobs', 'GET', { query: listQuery(context.propsValue as JsonObject) })
  },
})

const getJobAction = createAction({
  name: 'get_job',
  displayName: 'Get Job',
  description: 'Get a FreeConvert job by ID.',
  requireAuth: true,
  props: { jobId: jobIdProp },
  async run(context) {
    return apiRequest(context.auth, `/process/jobs/${encodeSegment((context.propsValue as JsonObject).jobId, 'Job ID')}`)
  },
})

const deleteJobAction = createAction({
  name: 'delete_job',
  displayName: 'Delete Job',
  description: 'Delete a FreeConvert job.',
  requireAuth: true,
  props: { jobId: jobIdProp },
  async run(context) {
    return apiRequest(context.auth, `/process/jobs/${encodeSegment((context.propsValue as JsonObject).jobId, 'Job ID')}`, 'DELETE')
  },
})

const listWebhooksAction = createAction({
  name: 'list_webhooks',
  displayName: 'List Webhooks',
  description: 'List FreeConvert notification webhooks.',
  requireAuth: true,
  props: { query: queryProp },
  async run(context) {
    return webhookRequest(context.auth, '/webhooks', 'GET', { query: jsonObject((context.propsValue as JsonObject).query, 'Query Parameters JSON') })
  },
})

const createWebhookAction = createAction({
  name: 'create_webhook',
  displayName: 'Create Webhook',
  description: 'Create a FreeConvert notification webhook. Signature verification is tracked as a platform gap.',
  requireAuth: true,
  props: {
    url: Property.LongText({ displayName: 'Webhook URL', required: true }),
    events: Property.Array({ displayName: 'Events', required: true, defaultValue: ['job.completed', 'job.failed', 'task.completed', 'task.failed'] }),
    body: bodyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return webhookRequest(context.auth, '/webhooks', 'POST', {
      body: mergeBody({ url: props.url, events: props.events }, props.body),
    })
  },
})

const deleteWebhookAction = createAction({
  name: 'delete_webhook',
  displayName: 'Delete Webhook',
  description: 'Delete a FreeConvert notification webhook.',
  requireAuth: true,
  props: { webhookId: Property.ShortText({ displayName: 'Webhook ID', required: true }) },
  async run(context) {
    return webhookRequest(context.auth, `/webhooks/${encodeSegment((context.propsValue as JsonObject).webhookId, 'Webhook ID')}`, 'DELETE')
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a bounded custom API call to documented FreeConvert v1 API paths.',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      options: { options: [{ label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' }, { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' }, { label: 'DELETE', value: 'DELETE' }] },
    }),
    path: Property.ShortText({ displayName: 'API Path', description: 'Relative path such as /process/jobs or /query/formats.', required: true }),
    query: queryProp,
    body: bodyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const path = normalizePath(String(props.path || ''), 'FreeConvert API path')
    if (!ALLOWED_API_PREFIXES.some(prefix => path.startsWith(prefix))) throw new Error(`FreeConvert custom API path must start with one of: ${ALLOWED_API_PREFIXES.join(', ')}.`)
    return apiRequest(context.auth, path, String(props.method || 'GET'), {
      query: jsonObject(props.query, 'Query Parameters JSON'),
      body: jsonObject(props.body, 'Additional Fields JSON'),
    })
  },
})

const webhookEventReceivedTrigger = createTrigger({
  name: 'webhook_event_received',
  displayName: 'Webhook Event Received',
  description: 'Receive parsed FreeConvert webhook payloads. This trigger does not verify FreeConvert-Signature because raw request body and headers are not available here.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {},
  sampleData: { event: 'job.completed', data: { id: 'job-id', status: 'completed' } },
  async onEnable(context) {
    await context.store.put('freeconvert:webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('freeconvert:webhookUrl')
  },
  async run(context) {
    return [webhookBody(context)]
  },
})

function pollingTrigger(name: string, displayName: string, description: string, path: string, predicate: (previous: JsonObject, current: JsonObject) => boolean) {
  return createTrigger({
    name,
    displayName,
    description,
    type: TriggerStrategy.POLLING,
    requireAuth: true,
    props: {
      page: pageProp,
      perPage: perPageProp,
      status: Property.ShortText({ displayName: 'Status Filter', required: false }),
      query: queryProp,
    },
    sampleData: { id: 'job-or-task-id', status: 'completed' },
    async onEnable() {},
    async onDisable(context) {
      await (context.store as PollingStore).delete(`freeconvert:${name}`)
    },
    async test(context) {
      const items = extractItems(await apiRequest(context.auth, path, 'GET', { query: listQuery(context.propsValue as JsonObject) }))
      return items.slice(0, 5)
    },
    async run(context) {
      const store = context.store as PollingStore
      const key = `freeconvert:${name}`
      const previous = (await store.get(key) as Record<string, JsonObject> | undefined) ?? {}
      const next: Record<string, JsonObject> = {}
      const emitted: JsonObject[] = []
      const items = extractItems(await apiRequest(context.auth, path, 'GET', { query: listQuery(context.propsValue as JsonObject) }))
      for (const item of items) {
        const id = itemId(item)
        next[id] = item
        const old = previous[id]
        if (old && predicate(old, item)) emitted.push(item)
      }
      await store.put(key, next)
      return emitted
    },
  })
}

const jobCompletedPollingTrigger = pollingTrigger(
  'job_completed_polling',
  'Job Completed Polling',
  'Poll FreeConvert jobs and emit jobs that newly complete.',
  '/process/jobs',
  (previous, current) => statusOf(previous) !== 'completed' && ['completed', 'success', 'finished'].includes(statusOf(current)),
)

const jobFailedPollingTrigger = pollingTrigger(
  'job_failed_polling',
  'Job Failed Polling',
  'Poll FreeConvert jobs and emit jobs that newly fail.',
  '/process/jobs',
  (previous, current) => statusOf(previous) !== 'failed' && ['failed', 'error', 'cancelled', 'canceled'].includes(statusOf(current)),
)

const taskCompletedPollingTrigger = pollingTrigger(
  'task_completed_polling',
  'Task Completed Polling',
  'Poll FreeConvert tasks and emit tasks that newly complete.',
  '/process/tasks',
  (previous, current) => statusOf(previous) !== 'completed' && ['completed', 'success', 'finished'].includes(statusOf(current)),
)

export const freeconvert = createPiece({
  displayName: 'FreeConvert',
  description: 'Automate FreeConvert jobs, import/export tasks, conversions, compression, merging, formats, and webhooks.',
  logoUrl: 'https://weavz.io/integrations/freeconvert.svg',
  authors: ['weavz'],
  categories: [PieceCategory.CONTENT_AND_FILES, PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'FreeConvert API key used as a bearer token.',
    required: true,
  }),
  actions: [
    listFormatsAction,
    getOperationOptionsAction,
    createImportUploadTaskAction,
    uploadFileToImportTaskAction,
    createImportUrlTaskAction,
    createImportBase64TaskAction,
    createImportWebpageTaskAction,
    createImportStorageTaskAction,
    createConvertTaskAction,
    createCompressTaskAction,
    createMergeTaskAction,
    createExportUrlTaskAction,
    createExportStorageTaskAction,
    listTasksAction,
    getTaskAction,
    cancelTaskAction,
    deleteTaskAction,
    createJobAction,
    createUrlConversionJobAction,
    createUrlCompressJobAction,
    listJobsAction,
    getJobAction,
    deleteJobAction,
    listWebhooksAction,
    createWebhookAction,
    deleteWebhookAction,
    customApiCallAction,
  ],
  triggers: [webhookEventReceivedTrigger, jobCompletedPollingTrigger, jobFailedPollingTrigger, taskCompletedPollingTrigger],
})
