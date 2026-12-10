import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import type { InputPropertyMap } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'
import { resolveFileInput } from '../file-inputs'

const BASE_URL = 'https://api.cloudconvert.com/v2'
const BASE_ORIGIN = new URL(BASE_URL).origin
const ALLOWED_CUSTOM_PREFIXES = ['/jobs', '/tasks', '/webhooks', '/operations', '/users', '/me']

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

function mergeBody(base: JsonObject, payload: unknown, label = 'Additional Fields'): JsonObject {
  return clean({ ...base, ...jsonObject(payload, label) })
}

function appendQuery(path: string, query?: JsonObject): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(clean(query ?? {}))) {
    if (Array.isArray(value)) params.set(key, value.map(item => String(item)).join(','))
    else params.set(key, String(value))
  }
  const suffix = params.toString()
  return suffix ? `${path}${path.includes('?') ? '&' : '?'}${suffix}` : path
}

function normalizePath(path: string): string {
  const text = String(path || '').trim()
  if (!text) throw new Error('CloudConvert API path is required.')
  if (/^https?:\/\//i.test(text) || text.startsWith('//')) throw new Error('CloudConvert API path must be relative.')
  const normalized = text.startsWith('/') ? text : `/${text}`
  if (/%(?:2e|2f|5c)/i.test(normalized)) throw new Error('CloudConvert API path must not contain encoded dot, slash, or backslash characters.')
  return normalized
}

function encodeSegment(value: unknown, label: string): string {
  const text = String(value ?? '').trim()
  if (!text || text === '.' || text === '..' || /[/?#\\\0]/.test(text)) throw new Error(`${label} must be a single path segment.`)
  return encodeURIComponent(text)
}

async function readResponse(response: Response): Promise<unknown> {
  if (response.status === 204) return { success: true, status: response.status }
  const text = await response.text()
  if (!text) return { success: response.ok, status: response.status }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text, status: response.status }
  }
}

function errorText(payload: unknown): string {
  if (isObject(payload)) {
    if (typeof payload.message === 'string') return payload.message
    if (typeof payload.error === 'string') return payload.error
    if (typeof payload.body === 'string') return payload.body
  }
  return typeof payload === 'string' ? payload : JSON.stringify(payload)
}

async function ccRequest(auth: unknown, path: string, method = 'GET', options: { query?: JsonObject; body?: unknown } = {}) {
  const normalizedPath = normalizePath(path)
  const url = new URL(`${BASE_URL}${appendQuery(normalizedPath, options.query)}`)
  if (url.origin !== BASE_ORIGIN || !url.pathname.startsWith('/v2/')) throw new Error('CloudConvert API path escaped the configured host.')
  const hasBody = options.body !== undefined && !['GET', 'HEAD'].includes(method)
  const response = await fetch(url.toString(), {
    method,
    headers: {
      Authorization: `Bearer ${secretTextValue(auth, 'CloudConvert API key')}`,
      Accept: 'application/json',
      ...(hasBody ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(hasBody ? { body: JSON.stringify(options.body) } : {}),
  })
  const payload = await readResponse(response)
  if (!response.ok) throw new Error(`CloudConvert API error (${response.status}): ${errorText(payload)}`)
  return payload
}

const queryProp = Property.Json({ displayName: 'Query Parameters JSON', required: false })
const bodyProp = Property.Json({ displayName: 'Additional Fields', required: false })
const jobIdProp = Property.ShortText({ displayName: 'Job ID', required: true })
const taskIdProp = Property.ShortText({ displayName: 'Task ID', required: true })
const webhookIdProp = Property.ShortText({ displayName: 'Webhook ID', required: true })
const operationProp = Property.ShortText({ displayName: 'Operation', required: true })
const inputFormatProp = Property.ShortText({ displayName: 'Input Format', required: false })
const outputFormatProp = Property.ShortText({ displayName: 'Output Format', required: true })
const inputUrlProp = Property.LongText({ displayName: 'Input URL', required: true })
const outputFilenameProp = Property.ShortText({ displayName: 'Output Filename', required: false })
const perPageProp = Property.Number({ displayName: 'Per Page', required: false, defaultValue: 25 })
const pageProp = Property.Number({ displayName: 'Page', required: false, defaultValue: 1 })

function listQuery(props: JsonObject): JsonObject {
  return clean({
    page: props.page ?? 1,
    per_page: props.perPage ?? 25,
    'filter[status]': props.status,
    ...jsonObject(props.query, 'Query Parameters JSON'),
  })
}

function exportUrlTask(input: string, props: JsonObject = {}): JsonObject {
  return mergeBody({ operation: 'export/url', input, inline: props.inline, archive_multiple_files: props.archiveMultipleFiles }, props.exportOptions, 'Export Options JSON')
}

function importUrlTask(url: unknown, filename?: unknown): JsonObject {
  return clean({ operation: 'import/url', url, filename })
}

function conversionJobTasks(inputTask: JsonObject, operationTask: JsonObject, exportOptions?: unknown): JsonObject {
  return {
    import_file: inputTask,
    process_file: { ...operationTask, input: 'import_file' },
    export_file: mergeBody({ operation: 'export/url', input: 'process_file', inline: false, archive_multiple_files: false }, exportOptions, 'Export Options JSON'),
  }
}

function simpleAction(config: {
  name: string
  displayName: string
  description: string
  method?: string
  props?: InputPropertyMap
  path: (props: JsonObject) => string
  query?: (props: JsonObject) => JsonObject
  body?: (props: JsonObject) => unknown
}) {
  return createAction({
    name: config.name,
    displayName: config.displayName,
    description: config.description,
    requireAuth: true,
    props: config.props ?? {},
    async run(context) {
      const props = context.propsValue as JsonObject
      return ccRequest(context.auth, config.path(props), config.method ?? 'GET', {
        query: config.query?.(props),
        body: config.body?.(props),
      })
    },
  })
}

const createJobAction = simpleAction({
  name: 'create_job',
  displayName: 'Create URL Conversion Job',
  description: 'Create a CloudConvert job from a source URL, convert it, and export the result to a temporary URL.',
  method: 'POST',
  props: {
    fileUrl: inputUrlProp,
    inputFormat: inputFormatProp,
    outputFormat: outputFormatProp,
    filename: outputFilenameProp,
    convertOptions: Property.Json({ displayName: 'Convert Options JSON', required: false }),
    exportOptions: Property.Json({ displayName: 'Export Options JSON', required: false }),
  },
  path: () => '/jobs',
  body: props => ({
    tasks: conversionJobTasks(
      importUrlTask(props.fileUrl, props.inputFormat ? `input.${props.inputFormat}` : undefined),
      mergeBody({ operation: 'convert', input_format: props.inputFormat, output_format: props.outputFormat, filename: props.filename }, props.convertOptions, 'Convert Options JSON'),
      props.exportOptions,
    ),
  }),
})

const createRawJobAction = simpleAction({ name: 'create_raw_job', displayName: 'Create Raw Job', description: 'Create a CloudConvert job with a full tasks object.', method: 'POST', props: { tasks: Property.Json({ displayName: 'Tasks JSON Object', required: true }), body: bodyProp }, path: () => '/jobs', body: props => mergeBody({ tasks: jsonObject(props.tasks, 'Tasks JSON Object') }, props.body) })
const listJobsAction = simpleAction({ name: 'list_jobs', displayName: 'List Jobs', description: 'List CloudConvert jobs.', props: { status: Property.StaticDropdown({ displayName: 'Filter by Status', required: false, options: { options: [{ label: 'All', value: '' }, { label: 'Waiting', value: 'waiting' }, { label: 'Processing', value: 'processing' }, { label: 'Finished', value: 'finished' }, { label: 'Error', value: 'error' }] } }), perPage: perPageProp, page: pageProp, query: queryProp }, path: () => '/jobs', query: listQuery })
const getJobAction = simpleAction({ name: 'get_job', displayName: 'Get Job', description: 'Get the status and details of a CloudConvert job.', props: { jobId: jobIdProp }, path: props => `/jobs/${encodeSegment(props.jobId, 'Job ID')}` })
const waitForJobAction = simpleAction({ name: 'wait_for_job', displayName: 'Wait For Job', description: 'Wait for a CloudConvert job to reach a terminal state.', props: { jobId: jobIdProp }, path: props => `/jobs/${encodeSegment(props.jobId, 'Job ID')}/wait` })
const deleteJobAction = simpleAction({ name: 'delete_job', displayName: 'Delete Job', description: 'Delete a CloudConvert job. Requires matching confirmation.', method: 'DELETE', props: { jobId: jobIdProp, confirmJobId: Property.ShortText({ displayName: 'Confirm Job ID', required: true }) }, path: props => { if (props.jobId !== props.confirmJobId) throw new Error('Confirm Job ID must exactly match Job ID.'); return `/jobs/${encodeSegment(props.jobId, 'Job ID')}` } })

const createTaskAction = simpleAction({ name: 'create_task', displayName: 'Create Task', description: 'Create a standalone CloudConvert task.', method: 'POST', props: { operation: operationProp, body: bodyProp }, path: () => '/tasks', body: props => mergeBody({ operation: props.operation }, props.body) })
const listTasksAction = simpleAction({ name: 'list_tasks', displayName: 'List Tasks', description: 'List CloudConvert tasks.', props: { status: Property.ShortText({ displayName: 'Status Filter', required: false }), perPage: perPageProp, page: pageProp, query: queryProp }, path: () => '/tasks', query: listQuery })
const getTaskAction = simpleAction({ name: 'get_task', displayName: 'Get Task', description: 'Get a CloudConvert task.', props: { taskId: taskIdProp }, path: props => `/tasks/${encodeSegment(props.taskId, 'Task ID')}` })
const waitForTaskAction = simpleAction({ name: 'wait_for_task', displayName: 'Wait For Task', description: 'Wait for a CloudConvert task to reach a terminal state.', props: { taskId: taskIdProp }, path: props => `/tasks/${encodeSegment(props.taskId, 'Task ID')}/wait` })
const retryTaskAction = simpleAction({ name: 'retry_task', displayName: 'Retry Task', description: 'Retry a failed CloudConvert task.', method: 'POST', props: { taskId: taskIdProp }, path: props => `/tasks/${encodeSegment(props.taskId, 'Task ID')}/retry`, body: () => ({}) })
const cancelTaskAction = simpleAction({ name: 'cancel_task', displayName: 'Cancel Task', description: 'Cancel or delete a CloudConvert task.', method: 'DELETE', props: { taskId: taskIdProp }, path: props => `/tasks/${encodeSegment(props.taskId, 'Task ID')}` })

const createImportUrlTaskAction = simpleAction({ name: 'create_import_url_task', displayName: 'Create Import URL Task', description: 'Create a standalone import/url task.', method: 'POST', props: { url: inputUrlProp, filename: Property.ShortText({ displayName: 'Filename', required: false }), body: bodyProp }, path: () => '/tasks', body: props => mergeBody(importUrlTask(props.url, props.filename), props.body) })
const createImportUploadTaskAction = simpleAction({ name: 'create_import_upload_task', displayName: 'Create Import Upload Task', description: 'Create a standalone import/upload task and return the upload form data.', method: 'POST', props: { body: bodyProp }, path: () => '/tasks', body: props => mergeBody({ operation: 'import/upload' }, props.body) })
const createImportBase64TaskAction = createAction({
  name: 'create_import_base64_task',
  displayName: 'Create Import Base64 Task',
  description: 'Create a standalone import/base64 task from a file input.',
  requireAuth: true,
  props: { file: Property.File({ displayName: 'File', required: true }), filename: Property.ShortText({ displayName: 'Filename', required: false }), body: bodyProp },
  async run(context) {
    const props = context.propsValue as JsonObject
    const resolved = await resolveFileInput(props.file, { defaultFilename: String(props.filename || 'cloudconvert-file') })
    return ccRequest(context.auth, '/tasks', 'POST', { body: mergeBody({ operation: 'import/base64', file: resolved.base64, filename: props.filename || resolved.filename }, props.body) })
  },
})

const createFileConversionJobAction = createAction({
  name: 'create_file_conversion_job',
  displayName: 'Create File Conversion Job',
  description: 'Create a CloudConvert job from an inline file input via import/base64, convert it, and export the result.',
  requireAuth: true,
  props: {
    file: Property.File({ displayName: 'File', required: true }),
    filename: Property.ShortText({ displayName: 'Filename', required: false }),
    inputFormat: inputFormatProp,
    outputFormat: outputFormatProp,
    convertOptions: Property.Json({ displayName: 'Convert Options JSON', required: false }),
    exportOptions: Property.Json({ displayName: 'Export Options JSON', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const resolved = await resolveFileInput(props.file, { defaultFilename: String(props.filename || 'cloudconvert-file') })
    return ccRequest(context.auth, '/jobs', 'POST', {
      body: {
        tasks: conversionJobTasks(
          { operation: 'import/base64', file: resolved.base64, filename: props.filename || resolved.filename },
          mergeBody({ operation: 'convert', input_format: props.inputFormat, output_format: props.outputFormat }, props.convertOptions, 'Convert Options JSON'),
          props.exportOptions,
        ),
      },
    })
  },
})

const createUploadConversionJobAction = simpleAction({
  name: 'create_upload_conversion_job',
  displayName: 'Create Upload Conversion Job',
  description: 'Create a conversion job whose first task is import/upload; upload the file afterward with Upload To Import Task.',
  method: 'POST',
  props: {
    outputFormat: outputFormatProp,
    inputFormat: inputFormatProp,
    convertOptions: Property.Json({ displayName: 'Convert Options JSON', required: false }),
    exportOptions: Property.Json({ displayName: 'Export Options JSON', required: false }),
    body: bodyProp,
  },
  path: () => '/jobs',
  body: props => mergeBody({
    tasks: conversionJobTasks(
      { operation: 'import/upload' },
      mergeBody({ operation: 'convert', input_format: props.inputFormat, output_format: props.outputFormat }, props.convertOptions, 'Convert Options JSON'),
      props.exportOptions,
    ),
  }, props.body),
})

const createConvertTaskAction = simpleAction({ name: 'create_convert_task', displayName: 'Create Convert Task', description: 'Create a standalone convert task using a previous task as input.', method: 'POST', props: { input: Property.ShortText({ displayName: 'Input Task Name or ID', required: true }), inputFormat: inputFormatProp, outputFormat: outputFormatProp, filename: outputFilenameProp, body: bodyProp }, path: () => '/tasks', body: props => mergeBody({ operation: 'convert', input: props.input, input_format: props.inputFormat, output_format: props.outputFormat, filename: props.filename }, props.body) })
const createExportUrlTaskAction = simpleAction({ name: 'create_export_url_task', displayName: 'Create Export URL Task', description: 'Create a standalone export/url task.', method: 'POST', props: { input: Property.ShortText({ displayName: 'Input Task Name or ID', required: true }), inline: Property.Checkbox({ displayName: 'Inline', required: false, defaultValue: false }), archiveMultipleFiles: Property.Checkbox({ displayName: 'Archive Multiple Files', required: false, defaultValue: false }), body: bodyProp }, path: () => '/tasks', body: props => mergeBody(exportUrlTask(String(props.input), props), props.body) })

const createStorageImportTaskAction = simpleAction({
  name: 'create_storage_import_task',
  displayName: 'Create Storage Import Task',
  description: 'Create an import task for CloudConvert-supported cloud storage such as S3, Azure Blob, Google Cloud Storage, OpenStack, or SFTP.',
  method: 'POST',
  props: {
    operation: Property.StaticDropdown({
      displayName: 'Import Operation',
      required: true,
      defaultValue: 'import/s3',
      options: { options: ['import/s3', 'import/azure', 'import/google-cloud-storage', 'import/openstack', 'import/sftp'].map(value => ({ label: value, value })) },
    }),
    body: Property.Json({ displayName: 'Storage Import JSON', required: true }),
  },
  path: () => '/tasks',
  body: props => mergeBody({ operation: props.operation }, props.body, 'Storage Import JSON'),
})

const createStorageExportTaskAction = simpleAction({
  name: 'create_storage_export_task',
  displayName: 'Create Storage Export Task',
  description: 'Create an export task for CloudConvert-supported cloud storage such as S3, Azure Blob, Google Cloud Storage, OpenStack, or SFTP.',
  method: 'POST',
  props: {
    operation: Property.StaticDropdown({
      displayName: 'Export Operation',
      required: true,
      defaultValue: 'export/s3',
      options: { options: ['export/s3', 'export/azure', 'export/google-cloud-storage', 'export/openstack', 'export/sftp'].map(value => ({ label: value, value })) },
    }),
    input: Property.ShortText({ displayName: 'Input Task Name or ID', required: true }),
    body: Property.Json({ displayName: 'Storage Export JSON', required: false }),
  },
  path: () => '/tasks',
  body: props => mergeBody({ operation: props.operation, input: props.input }, props.body, 'Storage Export JSON'),
})

function createOperationJobAction(name: string, displayName: string, operation: string, extraProps: InputPropertyMap = {}) {
  return simpleAction({
    name,
    displayName,
    description: `Create a CloudConvert ${displayName.toLowerCase().replace(/^create /, '')} job from one or more URL inputs and export the result.`,
    method: 'POST',
    props: {
      inputUrls: Property.LongText({ displayName: 'Input URLs CSV or JSON Array', required: true }),
      outputFormat: Property.ShortText({ displayName: 'Output Format', required: false }),
      operationOptions: Property.Json({ displayName: 'Operation Options JSON', required: false }),
      exportOptions: Property.Json({ displayName: 'Export Options JSON', required: false }),
      ...extraProps,
    },
    path: () => '/jobs',
    body: props => {
      const urls = stringList(props.inputUrls, 'Input URLs')
      const tasks: JsonObject = {}
      urls.forEach((url, index) => {
        tasks[`import_${index + 1}`] = importUrlTask(url)
      })
      tasks.process_file = mergeBody(clean({
        operation: props.operationName || operation,
        input: urls.map((_, index) => `import_${index + 1}`),
        input_format: props.inputFormat,
        output_format: props.outputFormat,
      }), props.operationOptions, 'Operation Options JSON')
      tasks.export_file = exportUrlTask('process_file', props)
      return { tasks }
    },
  })
}

const createConvertUrlJobAction = createOperationJobAction('create_convert_url_job', 'Create Convert URL Job', 'convert', { inputFormat: inputFormatProp })
const createCaptureWebsiteJobAction = simpleAction({ name: 'create_capture_website_job', displayName: 'Create Capture Website Job', description: 'Capture a website into PDF, PNG, or JPG and export the result.', method: 'POST', props: { url: Property.LongText({ displayName: 'Website URL', required: true }), outputFormat: outputFormatProp, operationOptions: Property.Json({ displayName: 'Capture Options JSON', required: false }), exportOptions: Property.Json({ displayName: 'Export Options JSON', required: false }) }, path: () => '/jobs', body: props => ({ tasks: { capture: mergeBody({ operation: 'capture-website', url: props.url, output_format: props.outputFormat }, props.operationOptions, 'Capture Options JSON'), export_file: exportUrlTask('capture', props) } }) })
const createThumbnailJobAction = createOperationJobAction('create_thumbnail_job', 'Create Thumbnail Job', 'thumbnail')
const createMergeJobAction = createOperationJobAction('create_merge_job', 'Create Merge Job', 'merge')
const createOptimizeJobAction = createOperationJobAction('create_optimize_job', 'Create Optimize Job', 'optimize')
const createWatermarkJobAction = createOperationJobAction('create_watermark_job', 'Create Watermark Job', 'watermark')
const createArchiveJobAction = createOperationJobAction('create_archive_job', 'Create Archive Job', 'archive')
const createMetadataJobAction = createOperationJobAction('create_metadata_job', 'Create Metadata Job', 'metadata')
const createCommandJobAction = createOperationJobAction('create_command_job', 'Create Command Job', 'command')
const createCustomOperationJobAction = createOperationJobAction('create_custom_operation_job', 'Create Custom Operation Job', 'convert', { operationName: Property.ShortText({ displayName: 'Operation Name', required: true }) })

const uploadToImportTaskAction = createAction({
  name: 'upload_to_import_task',
  displayName: 'Upload To Import Task',
  description: 'Upload a file to a CloudConvert import/upload task using the task form data.',
  requireAuth: true,
  props: { taskId: taskIdProp, file: Property.File({ displayName: 'File', required: true }), filename: Property.ShortText({ displayName: 'Filename', required: false }) },
  async run(context) {
    const props = context.propsValue as JsonObject
    const task = await ccRequest(context.auth, `/tasks/${encodeSegment(props.taskId, 'Task ID')}`) as JsonObject
    const data = isObject(task.data) ? task.data : task
    const result = isObject(data.result) ? data.result : {}
    const formInfo = isObject(result.form) ? result.form : {}
    const url = String(formInfo.url || '').trim()
    const parameters = isObject(formInfo.parameters) ? formInfo.parameters : {}
    if (!url) throw new Error('CloudConvert import/upload task did not include an upload form URL.')
    const resolved = await resolveFileInput(props.file, { defaultFilename: String(props.filename || 'cloudconvert-file') })
    const bytes = resolved.bytes.buffer.slice(resolved.bytes.byteOffset, resolved.bytes.byteOffset + resolved.bytes.byteLength) as ArrayBuffer
    const form = new FormData()
    for (const [key, value] of Object.entries(parameters)) form.append(key, String(value))
    form.append('file', new Blob([bytes], { type: resolved.mimeType || 'application/octet-stream' }), String(props.filename || resolved.filename || 'cloudconvert-file'))
    const response = await fetch(url, { method: 'POST', body: form })
    const payload = await readResponse(response)
    if (!response.ok) throw new Error(`CloudConvert upload form error (${response.status}): ${errorText(payload)}`)
    return payload
  },
})

const listOperationsAction = simpleAction({ name: 'list_operations', displayName: 'List Operations', description: 'List CloudConvert operation capabilities.', props: { query: queryProp }, path: () => '/operations', query: props => jsonObject(props.query, 'Query Parameters JSON') })
const getOperationAction = simpleAction({ name: 'get_operation', displayName: 'Get Operation', description: 'Get details for a CloudConvert operation.', props: { operation: operationProp, query: queryProp }, path: props => `/operations/${encodeSegment(props.operation, 'Operation')}`, query: props => jsonObject(props.query, 'Query Parameters JSON') })
const getCurrentUserAction = simpleAction({ name: 'get_current_user', displayName: 'Get Current User', description: 'Get the current CloudConvert user and credit information.', path: () => '/users/me' })
const listWebhooksAction = simpleAction({ name: 'list_webhooks', displayName: 'List Webhooks', description: 'List CloudConvert webhooks.', props: { perPage: perPageProp, page: pageProp, query: queryProp }, path: () => '/webhooks', query: listQuery })
const createWebhookAction = simpleAction({ name: 'create_webhook', displayName: 'Create Webhook', description: 'Create a CloudConvert webhook subscription.', method: 'POST', props: { url: Property.LongText({ displayName: 'URL', required: true }), events: Property.ShortText({ displayName: 'Events CSV or JSON Array', required: true, defaultValue: 'job.finished,job.failed' }), body: bodyProp }, path: () => '/webhooks', body: props => mergeBody({ url: props.url, events: stringList(props.events, 'Events') }, props.body) })
const getWebhookAction = simpleAction({ name: 'get_webhook', displayName: 'Get Webhook', description: 'Get a CloudConvert webhook.', props: { webhookId: webhookIdProp }, path: props => `/webhooks/${encodeSegment(props.webhookId, 'Webhook ID')}` })
const updateWebhookAction = simpleAction({ name: 'update_webhook', displayName: 'Update Webhook', description: 'Update a CloudConvert webhook.', method: 'PATCH', props: { webhookId: webhookIdProp, body: Property.Json({ displayName: 'Webhook Fields JSON', required: true }) }, path: props => `/webhooks/${encodeSegment(props.webhookId, 'Webhook ID')}`, body: props => jsonObject(props.body, 'Webhook Fields JSON') })
const deleteWebhookAction = simpleAction({ name: 'delete_webhook', displayName: 'Delete Webhook', description: 'Delete a CloudConvert webhook.', method: 'DELETE', props: { webhookId: webhookIdProp }, path: props => `/webhooks/${encodeSegment(props.webhookId, 'Webhook ID')}` })

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a bounded custom API call to documented CloudConvert v2 paths.',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({ displayName: 'Method', required: true, defaultValue: 'GET', options: { options: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map(value => ({ label: value, value })) } }),
    path: Property.ShortText({ displayName: 'Path', required: true }),
    query: queryProp,
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const path = normalizePath(String(props.path || ''))
    if (!ALLOWED_CUSTOM_PREFIXES.some(prefix => path === prefix || path.startsWith(`${prefix}/`) || path.startsWith(`${prefix}?`))) {
      throw new Error(`CloudConvert custom path must start with one of: ${ALLOWED_CUSTOM_PREFIXES.join(', ')}.`)
    }
    return ccRequest(context.auth, path, String(props.method || 'GET'), { query: jsonObject(props.query, 'Query Parameters JSON'), body: parseJson(props.body, 'Body') })
  },
})

function arrayItems(payload: unknown): JsonObject[] {
  if (Array.isArray(payload)) return payload.filter(isObject)
  if (!isObject(payload)) return []
  const value = payload.data ?? payload.items ?? payload.results
  return Array.isArray(value) ? value.filter(isObject) : []
}

function itemKey(item: JsonObject): string {
  return String(item.id ?? item.job_id ?? item.task_id ?? JSON.stringify(item)).trim()
}

function itemFingerprint(item: JsonObject): JsonObject {
  return clean({
    id: item.id,
    status: item.status,
    event: item.event,
    updatedAt: item.updated_at ?? item.updatedAt,
    createdAt: item.created_at ?? item.createdAt,
  })
}

function pollingTrigger(config: {
  name: string
  displayName: string
  description: string
  path: string
  props?: InputPropertyMap
  query?: (props: JsonObject) => JsonObject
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
      await (context.store as PollingStore).delete(`cloudconvert:${config.name}`)
    },
    async test(context) {
      const props = context.propsValue as JsonObject
      return arrayItems(await ccRequest(context.auth, config.path, 'GET', { query: config.query?.(props) }))
    },
    async run(context) {
      const props = context.propsValue as JsonObject
      const store = context.store as PollingStore
      const key = `cloudconvert:${config.name}:${JSON.stringify(clean(props))}`
      const previous = await store.get(key) as Record<string, JsonObject> | undefined
      const items = arrayItems(await ccRequest(context.auth, config.path, 'GET', { query: config.query?.(props) }))
      const next = Object.fromEntries(items.map(item => [itemKey(item), itemFingerprint(item)]))
      await store.put(key, next)
      if (!previous) return []
      return items.filter(item => config.predicate(previous[itemKey(item)], item))
    },
  })
}

const pollingProps: InputPropertyMap = { perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 100 }), page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }), query: queryProp }
const pollingQuery = (props: JsonObject) => clean({ per_page: props.perPage ?? 100, page: props.page ?? 1, ...jsonObject(props.query, 'Query Parameters JSON') })
const jobFinishedPollingTrigger = pollingTrigger({ name: 'job_finished_polling', displayName: 'Job Finished Polling', description: 'Poll CloudConvert jobs and emit jobs that newly finish.', path: '/jobs', props: pollingProps, query: pollingQuery, predicate: (previous, current) => previous?.status !== 'finished' && current.status === 'finished', sampleData: { id: 'job-id', status: 'finished' } })
const jobFailedPollingTrigger = pollingTrigger({ name: 'job_failed_polling', displayName: 'Job Failed Polling', description: 'Poll CloudConvert jobs and emit jobs that newly fail.', path: '/jobs', props: pollingProps, query: pollingQuery, predicate: (previous, current) => previous?.status !== 'error' && ['error', 'failed'].includes(String(current.status ?? '')), sampleData: { id: 'job-id', status: 'error' } })
const taskFinishedPollingTrigger = pollingTrigger({ name: 'task_finished_polling', displayName: 'Task Finished Polling', description: 'Poll CloudConvert tasks and emit tasks that newly finish.', path: '/tasks', props: pollingProps, query: pollingQuery, predicate: (previous, current) => previous?.status !== 'finished' && current.status === 'finished', sampleData: { id: 'task-id', status: 'finished' } })
const taskFailedPollingTrigger = pollingTrigger({ name: 'task_failed_polling', displayName: 'Task Failed Polling', description: 'Poll CloudConvert tasks and emit tasks that newly fail.', path: '/tasks', props: pollingProps, query: pollingQuery, predicate: (previous, current) => previous?.status !== 'error' && ['error', 'failed'].includes(String(current.status ?? '')), sampleData: { id: 'task-id', status: 'error' } })

function webhookBody(context: { payload?: unknown }): JsonObject {
  const payload = isObject(context.payload) ? context.payload : {}
  return isObject(payload.body) ? payload.body : payload
}

function cloudconvertWebhookTrigger(name: string, displayName: string, description: string, events: string[], managed = true) {
  return createTrigger({
    name,
    displayName,
    description,
    type: TriggerStrategy.WEBHOOK,
    requireAuth: managed,
    props: {
      eventTypes: Property.ShortText({ displayName: 'Event Types CSV or JSON Array', required: false }),
    },
    sampleData: { event: events[0] ?? 'job.finished', job: { id: 'job-id', status: 'finished' } },
    async onEnable(context) {
      if (!managed) return
      const response = await ccRequest(context.auth, '/webhooks', 'POST', { body: { url: context.webhookUrl, events } }) as JsonObject
      const data = isObject(response.data) ? response.data : response
      const webhookId = String(data.id ?? '').trim()
      if (webhookId) await context.store.put(`cloudconvert:${name}:webhookId`, webhookId)
      if (data.signing_secret) await context.store.put(`cloudconvert:${name}:signingSecret`, data.signing_secret)
    },
    async onDisable(context) {
      if (!managed) return
      const webhookId = await context.store.get(`cloudconvert:${name}:webhookId`) as string | undefined
      if (!webhookId) return
      try {
        await ccRequest(context.auth, `/webhooks/${encodeSegment(webhookId, 'Webhook ID')}`, 'DELETE')
      } catch {
        // Ignore cleanup errors during trigger disable.
      }
    },
    async run(context) {
      const props = context.propsValue as JsonObject
      const body = webhookBody(context)
      const event = String(body.event ?? body.type ?? '')
      const filters = stringList(props.eventTypes, 'Event Types')
      const allowed = filters.length ? filters : events
      if (allowed.length && event && !allowed.includes(event)) return []
      return [body]
    },
  })
}

const jobFinishedTrigger = cloudconvertWebhookTrigger('job_finished', 'Job Finished', 'Triggers when a CloudConvert job finishes or fails.', ['job.finished', 'job.failed'])
const jobCreatedTrigger = cloudconvertWebhookTrigger('job_created', 'Job Created', 'Triggers when a CloudConvert job is created.', ['job.created'])
const jobFailedTrigger = cloudconvertWebhookTrigger('job_failed', 'Job Failed', 'Triggers when a CloudConvert job fails.', ['job.failed'])
const webhookEventReceivedTrigger = cloudconvertWebhookTrigger('webhook_event_received', 'Webhook Event Received', 'Receive parsed CloudConvert webhook payloads from a manually configured webhook.', [], false)

export const cloudconvert = createPiece({
  displayName: 'CloudConvert',
  description: 'Automate CloudConvert jobs, tasks, imports, exports, file conversions, document operations, webhooks, and usage workflows.',
  logoUrl: 'https://weavz.io/integrations/cloudconvert.svg',
  authors: ['weavz'],
  categories: [PieceCategory.CONTENT_AND_FILES],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your CloudConvert API key (v2).',
    required: true,
  }),
  actions: [
    createJobAction,
    createRawJobAction,
    listJobsAction,
    getJobAction,
    waitForJobAction,
    deleteJobAction,
    createTaskAction,
    listTasksAction,
    getTaskAction,
    waitForTaskAction,
    retryTaskAction,
    cancelTaskAction,
    createImportUrlTaskAction,
    createImportUploadTaskAction,
    createImportBase64TaskAction,
    createFileConversionJobAction,
    createUploadConversionJobAction,
    createConvertTaskAction,
    createExportUrlTaskAction,
    createStorageImportTaskAction,
    createStorageExportTaskAction,
    uploadToImportTaskAction,
    createConvertUrlJobAction,
    createCaptureWebsiteJobAction,
    createThumbnailJobAction,
    createMergeJobAction,
    createOptimizeJobAction,
    createWatermarkJobAction,
    createArchiveJobAction,
    createMetadataJobAction,
    createCommandJobAction,
    createCustomOperationJobAction,
    listOperationsAction,
    getOperationAction,
    getCurrentUserAction,
    listWebhooksAction,
    createWebhookAction,
    getWebhookAction,
    updateWebhookAction,
    deleteWebhookAction,
    customApiCallAction,
  ],
  triggers: [
    jobFinishedTrigger,
    jobCreatedTrigger,
    jobFailedTrigger,
    webhookEventReceivedTrigger,
    jobFinishedPollingTrigger,
    jobFailedPollingTrigger,
    taskFinishedPollingTrigger,
    taskFailedPollingTrigger,
  ],
})
