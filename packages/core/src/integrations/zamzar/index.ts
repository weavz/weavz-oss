import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'
import { resolveFileInput } from '../file-inputs'

const API_BASE_URL = 'https://api.zamzar.com/v1'
const API_ORIGIN = new URL(API_BASE_URL).origin
const ALLOWED_CUSTOM_PREFIXES = ['/account', '/formats', '/files', '/imports', '/jobs']

type JsonObject = Record<string, unknown>
type PollingStore = {
  get(key: string): Promise<unknown>
  put(key: string, value: unknown): Promise<unknown>
  delete(key: string): Promise<unknown>
}

type RequestOptions = {
  query?: JsonObject
  body?: BodyInit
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

function normalizePath(path: string, label = 'Zamzar path'): string {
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

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunkSize = 0x8000
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize))
  }
  return btoa(binary)
}

function stringToBase64(value: string): string {
  return bytesToBase64(new TextEncoder().encode(value))
}

function authHeader(auth: unknown): string {
  return `Basic ${stringToBase64(`${secretTextValue(auth, 'Zamzar API key')}:`)}`
}

function formData(values: JsonObject): FormData {
  const form = new FormData()
  for (const [key, value] of Object.entries(clean(values))) {
    if (Array.isArray(value)) {
      value.forEach(item => form.append(key, String(item)))
    } else if (isObject(value)) {
      form.append(key, JSON.stringify(value))
    } else {
      form.append(key, String(value))
    }
  }
  return form
}

function mergeFormBody(base: JsonObject, extra: unknown): FormData {
  return formData({
    ...jsonObject(extra, 'Additional Fields JSON'),
    ...base,
  })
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
      // Fall through to plain text.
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

async function request(auth: unknown, path: string, method = 'GET', options: RequestOptions = {}) {
  const normalizedPath = normalizePath(path)
  const url = new URL(`${API_BASE_URL}${appendQuery(normalizedPath, options.query)}`)
  if (url.origin !== API_ORIGIN) throw new Error('Zamzar path escaped the configured host.')
  const response = await fetch(url.toString(), {
    method,
    headers: {
      Authorization: authHeader(auth),
      Accept: 'application/json',
      ...(options.headers ?? {}),
    },
    ...(options.body !== undefined && !['GET', 'HEAD'].includes(method) ? { body: options.body } : {}),
  })
  const payload = await readResponse(response)
  if (!response.ok) throw new Error(`Zamzar API error (${response.status}): ${errorText(payload)}`)
  return payload
}

async function downloadFile(auth: unknown, fileId: unknown) {
  const path = `/files/${encodeSegment(fileId, 'File ID')}/content`
  const url = new URL(`${API_BASE_URL}${path}`)
  const response = await fetch(url.toString(), {
    method: 'GET',
    redirect: 'manual',
    headers: {
      Authorization: authHeader(auth),
      Accept: '*/*',
    },
  })
  const location = response.headers.get('location')
  if (response.status >= 300 && response.status < 400 && location) {
    return { redirectUrl: location, status: response.status }
  }
  if (!response.ok) {
    const payload = await readResponse(response)
    throw new Error(`Zamzar download error (${response.status}): ${errorText(payload)}`)
  }
  const bytes = new Uint8Array(await response.arrayBuffer())
  return {
    fileId,
    contentType: response.headers.get('content-type') || 'application/octet-stream',
    contentDisposition: response.headers.get('content-disposition') || undefined,
    size: bytes.byteLength,
    base64: bytesToBase64(bytes),
  }
}

function listQuery(props: JsonObject): JsonObject {
  return clean({
    after: props.after,
    before: props.before,
    limit: props.limit,
    ...jsonObject(props.query, 'Query Parameters JSON'),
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
  for (const key of ['data', 'items', 'results', 'files', 'jobs', 'imports']) {
    const value = payload[key]
    if (Array.isArray(value)) return value.filter(isObject)
    if (isObject(value)) return Object.values(value).filter(isObject)
  }
  return []
}

function itemId(item: JsonObject): string {
  return String(item.id ?? item.key ?? item.name ?? JSON.stringify(item))
}

function statusOf(item: JsonObject): string {
  return String(item.status ?? item.state ?? '').toLowerCase()
}

const queryProp = Property.Json({ displayName: 'Query Parameters JSON', required: false })
const bodyProp = Property.Json({ displayName: 'Additional Fields JSON', required: false })
const fileIdProp = Property.ShortText({ displayName: 'File ID', required: true })
const importIdProp = Property.ShortText({ displayName: 'Import ID', required: true })
const jobIdProp = Property.ShortText({ displayName: 'Job ID', required: true })
const targetFormatProp = Property.ShortText({ displayName: 'Target Format', required: true })
const sourceFormatProp = Property.ShortText({ displayName: 'Source Format', required: false })
const exportUrlProp = Property.LongText({ displayName: 'Export URL', description: 'Optional FTP, SFTP, or S3 directory URL for converted files.', required: false })
const afterProp = Property.ShortText({ displayName: 'After Cursor', required: false })
const beforeProp = Property.ShortText({ displayName: 'Before Cursor', required: false })
const limitProp = Property.Number({ displayName: 'Limit', required: false })

const getAccountAction = createAction({
  name: 'get_account',
  displayName: 'Get Account',
  description: 'Retrieve Zamzar account, plan, and credit information for the API key.',
  requireAuth: true,
  props: {},
  async run(context) {
    return request(context.auth, '/account')
  },
})

const listFormatsAction = createAction({
  name: 'list_formats',
  displayName: 'List Formats',
  description: 'List Zamzar-supported source formats with pagination.',
  requireAuth: true,
  props: { after: afterProp, before: beforeProp, limit: limitProp, query: queryProp },
  async run(context) {
    return request(context.auth, '/formats', 'GET', { query: listQuery(context.propsValue as JsonObject) })
  },
})

const getFormatAction = createAction({
  name: 'get_format',
  displayName: 'Get Format',
  description: 'Retrieve details and supported target formats for one source format.',
  requireAuth: true,
  props: { format: Property.ShortText({ displayName: 'Format', required: true }) },
  async run(context) {
    return request(context.auth, `/formats/${encodeSegment((context.propsValue as JsonObject).format, 'Format')}`)
  },
})

const uploadFileAction = createAction({
  name: 'upload_file',
  displayName: 'Upload File',
  description: 'Upload a local file to Zamzar for later conversion jobs.',
  requireAuth: true,
  props: {
    file: Property.File({ displayName: 'File', required: true }),
    filename: Property.ShortText({ displayName: 'Filename', required: false }),
    body: bodyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const resolved = await resolveFileInput(props.file, { defaultFilename: String(props.filename || 'zamzar-file') })
    const form = mergeFormBody({ name: props.filename || resolved.filename }, props.body)
    form.append('content', new Blob([bytesToArrayBuffer(resolved.bytes)], { type: resolved.mimeType }), String(props.filename || resolved.filename || 'zamzar-file'))
    return request(context.auth, '/files', 'POST', { body: form })
  },
})

const getFileAction = createAction({
  name: 'get_file',
  displayName: 'Get File',
  description: 'Retrieve metadata for a Zamzar file.',
  requireAuth: true,
  props: { fileId: fileIdProp },
  async run(context) {
    return request(context.auth, `/files/${encodeSegment((context.propsValue as JsonObject).fileId, 'File ID')}`)
  },
})

const downloadFileAction = createAction({
  name: 'download_file_content',
  displayName: 'Download File Content',
  description: 'Download a Zamzar file as base64 content, or return a redirect URL when Zamzar redirects the download.',
  requireAuth: true,
  props: { fileId: fileIdProp },
  async run(context) {
    return downloadFile(context.auth, (context.propsValue as JsonObject).fileId)
  },
})

const deleteFileAction = createAction({
  name: 'delete_file',
  displayName: 'Delete File',
  description: 'Delete a Zamzar file from Zamzar storage.',
  requireAuth: true,
  props: {
    fileId: fileIdProp,
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    if (props.confirmDelete !== true) throw new Error('Confirm Delete must be checked before deleting a file.')
    return request(context.auth, `/files/${encodeSegment(props.fileId, 'File ID')}`, 'DELETE')
  },
})

const listFilesAction = createAction({
  name: 'list_files',
  displayName: 'List Files',
  description: 'List Zamzar files with pagination.',
  requireAuth: true,
  props: { after: afterProp, before: beforeProp, limit: limitProp, query: queryProp },
  async run(context) {
    return request(context.auth, '/files', 'GET', { query: listQuery(context.propsValue as JsonObject) })
  },
})

const createImportAction = createAction({
  name: 'create_import',
  displayName: 'Create Import',
  description: 'Import a file from an external URL into Zamzar.',
  requireAuth: true,
  props: {
    url: Property.LongText({ displayName: 'Source URL', required: true }),
    filename: Property.ShortText({ displayName: 'Filename', required: false }),
    body: bodyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return request(context.auth, '/imports', 'POST', {
      body: mergeFormBody({ url: props.url, filename: props.filename }, props.body),
    })
  },
})

const getImportAction = createAction({
  name: 'get_import',
  displayName: 'Get Import',
  description: 'Retrieve metadata and status for a Zamzar import.',
  requireAuth: true,
  props: { importId: importIdProp },
  async run(context) {
    return request(context.auth, `/imports/${encodeSegment((context.propsValue as JsonObject).importId, 'Import ID')}`)
  },
})

const listImportsAction = createAction({
  name: 'list_imports',
  displayName: 'List Imports',
  description: 'List Zamzar imports with pagination.',
  requireAuth: true,
  props: { after: afterProp, before: beforeProp, limit: limitProp, query: queryProp },
  async run(context) {
    return request(context.auth, '/imports', 'GET', { query: listQuery(context.propsValue as JsonObject) })
  },
})

function jobForm(props: JsonObject, sourceFile: unknown): FormData {
  return mergeFormBody({
    source_file: sourceFile,
    target_format: props.targetFormat,
    source_format: props.sourceFormat,
    export_url: props.exportUrl,
  }, props.body)
}

const createJobFromLocalFileAction = createAction({
  name: 'create_job_from_local_file',
  displayName: 'Create Job from Local File',
  description: 'Upload a local file and start a Zamzar conversion job in one request.',
  requireAuth: true,
  props: {
    file: Property.File({ displayName: 'Source File', required: true }),
    filename: Property.ShortText({ displayName: 'Filename', required: false }),
    targetFormat: targetFormatProp,
    sourceFormat: sourceFormatProp,
    exportUrl: exportUrlProp,
    body: bodyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const resolved = await resolveFileInput(props.file, { defaultFilename: String(props.filename || 'zamzar-source-file') })
    const form = jobForm(props, undefined)
    form.append('source_file', new Blob([bytesToArrayBuffer(resolved.bytes)], { type: resolved.mimeType }), String(props.filename || resolved.filename || 'zamzar-source-file'))
    return request(context.auth, '/jobs', 'POST', { body: form })
  },
})

const createJobFromUrlAction = createAction({
  name: 'create_job_from_url',
  displayName: 'Create Job from URL',
  description: 'Start a Zamzar conversion job from an HTTP, FTP, SFTP, or other supported remote URL.',
  requireAuth: true,
  props: {
    sourceUrl: Property.LongText({ displayName: 'Source URL', required: true }),
    targetFormat: targetFormatProp,
    sourceFormat: sourceFormatProp,
    exportUrl: exportUrlProp,
    body: bodyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return request(context.auth, '/jobs', 'POST', { body: jobForm(props, props.sourceUrl) })
  },
})

const createJobFromS3Action = createAction({
  name: 'create_job_from_s3',
  displayName: 'Create Job from S3',
  description: 'Start a Zamzar conversion job from an S3 URL, optionally using a Zamzar credential name in the URL.',
  requireAuth: true,
  props: {
    s3Url: Property.LongText({ displayName: 'S3 URL', description: 'Example: s3://CREDENTIAL_NAME@bucket-name/path/file.pdf', required: true }),
    targetFormat: targetFormatProp,
    sourceFormat: sourceFormatProp,
    exportUrl: exportUrlProp,
    body: bodyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return request(context.auth, '/jobs', 'POST', { body: jobForm(props, props.s3Url) })
  },
})

const createJobFromExistingFileAction = createAction({
  name: 'create_job_from_existing_file',
  displayName: 'Create Job from Existing File',
  description: 'Start a conversion job from a file already uploaded to Zamzar.',
  requireAuth: true,
  props: {
    fileId: fileIdProp,
    targetFormat: targetFormatProp,
    sourceFormat: sourceFormatProp,
    exportUrl: exportUrlProp,
    body: bodyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return request(context.auth, '/jobs', 'POST', { body: jobForm(props, props.fileId) })
  },
})

const createJobWithExportAction = createAction({
  name: 'create_job_with_export',
  displayName: 'Create Job with Export',
  description: 'Start a conversion job and export converted files to an FTP, SFTP, or S3 directory URL.',
  requireAuth: true,
  props: {
    sourceFile: Property.LongText({ displayName: 'Source File or URL', description: 'Use a remote URL, S3 URL, FTP/SFTP URL, or uploaded Zamzar file ID.', required: true }),
    targetFormat: targetFormatProp,
    exportUrl: Property.LongText({ displayName: 'Export URL', description: 'FTP, SFTP, or S3 directory URL.', required: true }),
    sourceFormat: sourceFormatProp,
    body: bodyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return request(context.auth, '/jobs', 'POST', { body: jobForm(props, props.sourceFile) })
  },
})

const getJobAction = createAction({
  name: 'get_job',
  displayName: 'Get Job',
  description: 'Retrieve metadata and status for a Zamzar conversion job.',
  requireAuth: true,
  props: { jobId: jobIdProp },
  async run(context) {
    return request(context.auth, `/jobs/${encodeSegment((context.propsValue as JsonObject).jobId, 'Job ID')}`)
  },
})

const cancelJobAction = createAction({
  name: 'cancel_job',
  displayName: 'Cancel Job',
  description: 'Cancel a Zamzar conversion job.',
  requireAuth: true,
  props: {
    jobId: jobIdProp,
    confirmCancel: Property.Checkbox({ displayName: 'Confirm Cancel', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    if (props.confirmCancel !== true) throw new Error('Confirm Cancel must be checked before cancelling a job.')
    return request(context.auth, `/jobs/${encodeSegment(props.jobId, 'Job ID')}`, 'DELETE')
  },
})

const listJobsAction = createAction({
  name: 'list_jobs',
  displayName: 'List Jobs',
  description: 'List Zamzar conversion jobs with pagination.',
  requireAuth: true,
  props: { after: afterProp, before: beforeProp, limit: limitProp, query: queryProp },
  async run(context) {
    return request(context.auth, '/jobs', 'GET', { query: listQuery(context.propsValue as JsonObject) })
  },
})

const deleteJobFilesAction = createAction({
  name: 'delete_job_files',
  displayName: 'Delete Job Files',
  description: 'Delete the source and/or target files attached to a Zamzar job.',
  requireAuth: true,
  props: {
    jobId: jobIdProp,
    includeSourceFile: Property.Checkbox({ displayName: 'Include Source File', required: false, defaultValue: true }),
    includeTargetFiles: Property.Checkbox({ displayName: 'Include Target Files', required: false, defaultValue: true }),
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    if (props.confirmDelete !== true) throw new Error('Confirm Delete must be checked before deleting job files.')
    const job = await request(context.auth, `/jobs/${encodeSegment(props.jobId, 'Job ID')}`) as JsonObject
    const fileIds = new Set<string>()
    const sourceFile = job.source_file
    if (props.includeSourceFile !== false && isObject(sourceFile) && hasValue(sourceFile.id)) fileIds.add(String(sourceFile.id))
    const targetFiles = Array.isArray(job.target_files) ? job.target_files : []
    if (props.includeTargetFiles !== false) {
      targetFiles.filter(isObject).forEach(file => {
        if (hasValue(file.id)) fileIds.add(String(file.id))
      })
    }
    const deleted = []
    for (const fileId of fileIds) {
      deleted.push({ fileId, result: await request(context.auth, `/files/${encodeSegment(fileId, 'File ID')}`, 'DELETE') })
    }
    return { jobId: props.jobId, deleted }
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a bounded custom API call to documented Zamzar v1 paths.',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      options: { options: [{ label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' }, { label: 'DELETE', value: 'DELETE' }] },
    }),
    path: Property.ShortText({ displayName: 'API Path', description: 'Relative path such as /jobs, /files/3, or /formats/pdf.', required: true }),
    query: queryProp,
    body: bodyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const path = normalizePath(String(props.path || ''), 'Zamzar API path')
    if (!ALLOWED_CUSTOM_PREFIXES.some(prefix => path === prefix || path.startsWith(`${prefix}/`))) {
      throw new Error(`Zamzar custom API path must start with one of: ${ALLOWED_CUSTOM_PREFIXES.join(', ')}.`)
    }
    const method = String(props.method || 'GET').toUpperCase()
    return request(context.auth, path, method, {
      query: jsonObject(props.query, 'Query Parameters JSON'),
      body: ['GET', 'HEAD'].includes(method) ? undefined : formData(jsonObject(props.body, 'Additional Fields JSON')),
    })
  },
})

const webhookEventReceivedTrigger = createTrigger({
  name: 'webhook_event_received',
  displayName: 'Webhook Event Received',
  description: 'Receive parsed Zamzar webhook payloads. This trigger does not verify X-Zamzar-Signature or answer webhook.challenge because raw body, headers, and response control are platform gaps.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {},
  sampleData: { type: 'job.finished', data: { id: 15, status: 'successful' } },
  async onEnable(context) {
    await context.store.put('zamzar:webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('zamzar:webhookUrl')
  },
  async run(context) {
    return [webhookBody(context)]
  },
})

function pollingTrigger(name: string, displayName: string, description: string, path: string, key: string, predicate: (previous: JsonObject, current: JsonObject) => boolean) {
  return createTrigger({
    name,
    displayName,
    description,
    type: TriggerStrategy.POLLING,
    requireAuth: true,
    props: { after: afterProp, before: beforeProp, limit: limitProp, query: queryProp },
    sampleData: { id: 15, status: 'successful' },
    async onEnable() {},
    async onDisable(context) {
      await (context.store as PollingStore).delete(`zamzar:${name}`)
    },
    async test(context) {
      const items = extractItems(await request(context.auth, path, 'GET', { query: listQuery(context.propsValue as JsonObject) }))
      return items.slice(0, 5)
    },
    async run(context) {
      const store = context.store as PollingStore
      const storeKey = `zamzar:${name}`
      const previous = (await store.get(storeKey) as Record<string, JsonObject> | undefined) ?? {}
      const next: Record<string, JsonObject> = {}
      const emitted: JsonObject[] = []
      const items = extractItems(await request(context.auth, path, 'GET', { query: listQuery(context.propsValue as JsonObject) }))
      for (const item of items) {
        const id = itemId(item)
        next[id] = item
        const old = previous[id]
        if (old && predicate(old, item)) emitted.push(item)
      }
      await store.put(storeKey, next)
      return emitted.map(item => ({ ...item, resource: key }))
    },
  })
}

const jobFinishedPollingTrigger = pollingTrigger(
  'job_finished_polling',
  'Job Finished Polling',
  'Poll Zamzar jobs and emit jobs that newly finish successfully.',
  '/jobs',
  'job',
  (previous, current) => !['successful', 'success', 'finished', 'completed'].includes(statusOf(previous)) && ['successful', 'success', 'finished', 'completed'].includes(statusOf(current)),
)

const jobFailedPollingTrigger = pollingTrigger(
  'job_failed_polling',
  'Job Failed Polling',
  'Poll Zamzar jobs and emit jobs that newly fail or are cancelled.',
  '/jobs',
  'job',
  (previous, current) => !['failed', 'cancelled', 'canceled'].includes(statusOf(previous)) && ['failed', 'cancelled', 'canceled', 'error'].includes(statusOf(current)),
)

const importFinishedPollingTrigger = pollingTrigger(
  'import_finished_polling',
  'Import Finished Polling',
  'Poll Zamzar imports and emit imports that newly finish successfully.',
  '/imports',
  'import',
  (previous, current) => !['successful', 'success', 'finished', 'completed'].includes(statusOf(previous)) && ['successful', 'success', 'finished', 'completed'].includes(statusOf(current)),
)

export const zamzar = createPiece({
  displayName: 'Zamzar',
  description: 'Convert files with Zamzar formats, uploads, imports, jobs, exports, downloads, cleanup, webhooks, and polling.',
  logoUrl: 'https://weavz.io/integrations/zamzar.svg',
  authors: ['weavz'],
  categories: [PieceCategory.CONTENT_AND_FILES, PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Zamzar API key used as the Basic auth username with a blank password.',
    required: true,
  }),
  actions: [
    getAccountAction,
    listFormatsAction,
    getFormatAction,
    uploadFileAction,
    getFileAction,
    downloadFileAction,
    deleteFileAction,
    listFilesAction,
    createImportAction,
    getImportAction,
    listImportsAction,
    createJobFromLocalFileAction,
    createJobFromUrlAction,
    createJobFromS3Action,
    createJobFromExistingFileAction,
    createJobWithExportAction,
    getJobAction,
    cancelJobAction,
    listJobsAction,
    deleteJobFilesAction,
    customApiCallAction,
  ],
  triggers: [webhookEventReceivedTrigger, jobFinishedPollingTrigger, jobFailedPollingTrigger, importFinishedPollingTrigger],
})
