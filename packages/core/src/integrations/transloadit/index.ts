import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthPropsWithLegacySecret } from '../auth-helpers'
import { resolveFileInput } from '../file-inputs'

type TransloaditMethod = 'GET' | 'POST' | 'PUT' | 'DELETE'
type JsonRecord = Record<string, unknown>
type TransloaditAuth = {
  authKey: string
  authSecret: string
  defaultTemplateId?: string
  defaultNotifyUrl?: string
}

const API_BASE_URL = 'https://api2.transloadit.com'
const MUTATION_METHODS = new Set<TransloaditMethod>(['POST', 'PUT', 'DELETE'])
const COMPLETED_OK = new Set(['ASSEMBLY_COMPLETED', 'REQUEST_ABORTED'])
const FAILED_OK_PREFIXES = ['ASSEMBLY_EXECUTION_FAILED', 'ASSEMBLY_CANCELED', 'ASSEMBLY_UPLOAD_FAILED', 'ASSEMBLY_VALIDATION_ERROR']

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

function getAuth(auth: unknown): TransloaditAuth {
  const value = customAuthPropsWithLegacySecret<TransloaditAuth>(
    auth,
    authSecret => ({ authKey: '', authSecret }),
    'Transloadit authentication',
  )
  value.authKey = requiredString(value.authKey, 'Transloadit Auth Key')
  value.authSecret = requiredString(value.authSecret, 'Transloadit Auth Secret')
  return value
}

function randomNonce(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  const bytes = new Uint8Array(16)
  crypto.getRandomValues(bytes)
  return Array.from(bytes).map(byte => byte.toString(16).padStart(2, '0')).join('')
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes).map(byte => byte.toString(16).padStart(2, '0')).join('')
}

async function hmacHex(secret: string, data: string, hash: 'SHA-1' | 'SHA-256' | 'SHA-384'): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash }, false, ['sign'])
  const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(data))
  return bytesToHex(new Uint8Array(signature))
}

function expiresIso(seconds = 3600): string {
  return new Date(Date.now() + seconds * 1000).toISOString()
}

function buildAuthParams(auth: TransloaditAuth, props: JsonRecord = {}): JsonRecord {
  const authParams = cleanObject({
    key: auth.authKey,
    expires: props.expires || expiresIso(Number(props.expiresInSeconds ?? 3600)),
    nonce: props.nonce || randomNonce(),
    referer: props.referer,
    max_size: props.maxSize,
    max_number_of_files: props.maxNumberOfFiles,
  })
  return authParams
}

async function signParams(auth: TransloaditAuth, params: JsonRecord): Promise<{ params: string; signature: string; parsedParams: JsonRecord }> {
  const withAuth = { ...params, auth: isRecord(params.auth) ? params.auth : buildAuthParams(auth) }
  const paramsText = JSON.stringify(withAuth)
  return {
    params: paramsText,
    signature: `sha384:${await hmacHex(auth.authSecret, paramsText, 'SHA-384')}`,
    parsedParams: withAuth,
  }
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
    const value = payload.message ?? payload.error ?? payload.reason ?? payload.body
    if (typeof value === 'string') return value
  }
  return typeof payload === 'string' ? payload : JSON.stringify(payload)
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

async function apiRequest(path: string, method: TransloaditMethod = 'GET', options: { query?: JsonRecord; body?: BodyInit; headers?: Record<string, string> } = {}): Promise<unknown> {
  const response = await fetch(`${API_BASE_URL}${appendQuery(path, options.query)}`, {
    method,
    headers: { Accept: 'application/json', ...(options.headers ?? {}) },
    ...(options.body ? { body: options.body } : {}),
  })
  const payload = await readResponse(response)
  if (!response.ok) throw new Error(`Transloadit API error (${response.status}): ${errorMessage(payload)}`)
  return payload
}

async function signedFormRequest(authValue: unknown, path: string, method: TransloaditMethod, params: JsonRecord, extraFields: JsonRecord = {}): Promise<unknown> {
  const auth = getAuth(authValue)
  const signed = await signParams(auth, params)
  const form = new FormData()
  form.append('params', signed.params)
  form.append('signature', signed.signature)
  for (const [key, value] of Object.entries(extraFields)) {
    if (hasValue(value)) form.append(key, String(value))
  }
  return apiRequest(path, method, { body: form })
}

async function signedQueryRequest(authValue: unknown, path: string, params: JsonRecord, query: JsonRecord = {}): Promise<unknown> {
  const auth = getAuth(authValue)
  const signed = await signParams(auth, params)
  return apiRequest(path, 'GET', {
    query: {
      ...query,
      params: signed.params,
      signature: signed.signature,
    },
  })
}

async function assemblyForm(authValue: unknown, props: JsonRecord, params: JsonRecord): Promise<FormData> {
  const auth = getAuth(authValue)
  const signed = await signParams(auth, params)
  const form = new FormData()
  form.append('params', signed.params)
  form.append('signature', signed.signature)
  if (hasValue(props.numExpectedUploadFiles)) form.append('num_expected_upload_files', String(props.numExpectedUploadFiles))
  if (hasValue(props.file)) {
    const resolved = await resolveFileInput(props.file, { defaultFilename: String(props.fileName || 'transloadit-file') })
    form.append(String(props.fileFieldName || 'file'), new Blob([resolved.bytes], { type: resolved.mimeType }), String(props.fileName || resolved.filename || 'transloadit-file'))
  }
  for (const [key, value] of Object.entries(jsonObject(props.formFields, 'Additional Form Fields'))) {
    if (hasValue(value)) form.append(key, typeof value === 'string' ? value : JSON.stringify(value))
  }
  return form
}

function commonAuthProps() {
  return {
    expiresInSeconds: Property.Number({ displayName: 'Signature Expires In Seconds', required: false, defaultValue: 3600 }),
    nonce: Property.ShortText({ displayName: 'Nonce', description: 'Optional unique nonce. Leave blank to generate one.', required: false }),
    referer: Property.ShortText({ displayName: 'Referer Regex', required: false }),
    maxSize: Property.Number({ displayName: 'Max Upload Size Bytes', required: false }),
    maxNumberOfFiles: Property.Number({ displayName: 'Max Number Of Files', required: false }),
  }
}

function assemblyCommonProps() {
  return {
    file: Property.File({ displayName: 'File', description: 'Optional file URL, data URL, base64 payload, Blob, or inline file object to upload with the Assembly.', required: false }),
    fileName: Property.ShortText({ displayName: 'File Name', required: false }),
    fileFieldName: Property.ShortText({ displayName: 'File Field Name', required: false, defaultValue: 'file' }),
    notifyUrl: Property.ShortText({ displayName: 'Notify URL', description: 'Optional Assembly notification URL. Defaults to the connection Notify URL when configured.', required: false }),
    notificationPayload: Property.ShortText({ displayName: 'Notification Payload Filters CSV or JSON Array', description: 'Examples: without_uploads, without_results, without_params.', required: false }),
    fields: Property.Json({ displayName: 'Assembly Variables', description: 'Object of fields available to Assembly variables.', required: false }),
    formFields: Property.Json({ displayName: 'Additional Form Fields', description: 'Extra multipart fields outside params.', required: false }),
    quiet: Property.Checkbox({ displayName: 'Quiet Response', required: false, defaultValue: false }),
    numExpectedUploadFiles: Property.Number({ displayName: 'Expected Resumable Upload Files', required: false }),
    ...commonAuthProps(),
  }
}

function assemblyParams(auth: TransloaditAuth, props: JsonRecord, base: JsonRecord): JsonRecord {
  return cleanObject({
    ...base,
    auth: buildAuthParams(auth, props),
    notify_url: props.notifyUrl || auth.defaultNotifyUrl,
    notification_payload: stringList(props.notificationPayload, 'Notification Payload Filters'),
    fields: jsonObject(props.fields, 'Assembly Variables'),
    quiet: props.quiet,
  })
}

async function createAssembly(authValue: unknown, props: JsonRecord, baseParams: JsonRecord): Promise<unknown> {
  const auth = getAuth(authValue)
  const params = assemblyParams(auth, props, baseParams)
  return apiRequest('/assemblies', 'POST', { body: await assemblyForm(authValue, props, params) })
}

const generateSignatureAction = createAction({
  name: 'generate_signature',
  displayName: 'Generate Signature',
  description: 'Generate signed Transloadit params and signature for a front-end, SDK, or custom Assembly request.',
  requireAuth: true,
  props: {
    params: Property.Json({ displayName: 'Params Without Auth', description: 'JSON params such as template_id, steps, fields, notify_url. auth is added automatically unless provided.', required: false }),
    ...commonAuthProps(),
  },
  async run(context) {
    const auth = getAuth(context.auth)
    const props = context.propsValue as JsonRecord
    const params = { ...jsonObject(props.params, 'Params'), auth: buildAuthParams(auth, props) }
    return signParams(auth, params)
  },
})

const createBearerTokenAction = createAction({
  name: 'create_bearer_token',
  displayName: 'Create Bearer Token',
  description: 'Exchange the stored Auth Key and Auth Secret for a short-lived Transloadit bearer token.',
  requireAuth: true,
  props: {
    scope: Property.ShortText({ displayName: 'Scope', description: 'Space-separated scopes, e.g. assemblies:read assemblies:write.', required: false }),
    audience: Property.ShortText({ displayName: 'Audience', description: 'Optional aud value such as api2.', required: false }),
  },
  async run(context) {
    const auth = getAuth(context.auth)
    const body = new URLSearchParams({ grant_type: 'client_credentials' })
    if (hasValue((context.propsValue as JsonRecord).scope)) body.set('scope', String((context.propsValue as JsonRecord).scope))
    if (hasValue((context.propsValue as JsonRecord).audience)) body.set('aud', String((context.propsValue as JsonRecord).audience))
    return apiRequest('/token', 'POST', {
      headers: {
        Authorization: `Basic ${btoa(`${auth.authKey}:${auth.authSecret}`)}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body,
    })
  },
})

const createAssemblyFromTemplateAction = createAction({
  name: 'create_assembly_from_template',
  displayName: 'Create Assembly From Template',
  description: 'Create a Transloadit Assembly using a saved Template, optional file upload, variables, and notification URL.',
  requireAuth: true,
  props: {
    templateId: Property.ShortText({ displayName: 'Template ID', description: 'Defaults to the connection template ID when omitted.', required: false }),
    allowStepsOverride: Property.Checkbox({ displayName: 'Allow Steps Override', required: false }),
    stepsOverride: Property.Json({ displayName: 'Steps Override', required: false }),
    ...assemblyCommonProps(),
  },
  async run(context) {
    const auth = getAuth(context.auth)
    const props = context.propsValue as JsonRecord
    return createAssembly(context.auth, props, cleanObject({
      template_id: props.templateId || auth.defaultTemplateId,
      allow_steps_override: props.allowStepsOverride,
      steps: jsonObject(props.stepsOverride, 'Steps Override'),
    }))
  },
})

const createAssemblyWithStepsAction = createAction({
  name: 'create_assembly_with_steps',
  displayName: 'Create Assembly With Steps',
  description: 'Create a Transloadit Assembly from inline Assembly Instructions steps.',
  requireAuth: true,
  props: {
    steps: Property.Json({ displayName: 'Steps', description: 'Assembly Instructions steps object.', required: true }),
    ...assemblyCommonProps(),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return createAssembly(context.auth, props, { steps: jsonObject(props.steps, 'Steps') })
  },
})

function sourceSteps(props: JsonRecord): { sourceStep: string; steps: JsonRecord } {
  if (hasValue(props.sourceUrl)) {
    return {
      sourceStep: 'imported',
      steps: {
        imported: cleanObject({
          robot: '/http/import',
          url: props.sourceUrl,
          result: true,
        }),
      },
    }
  }
  return {
    sourceStep: ':original',
    steps: {
      ':original': { robot: '/upload/handle' },
    },
  }
}

function storeStep(props: JsonRecord, useStep: string): JsonRecord {
  const robot = String(props.storeRobot || '').trim()
  if (!robot) return {}
  return {
    exported: cleanObject({
      robot,
      use: useStep,
      credentials: props.storeCredentials,
      path: props.storePath,
      bucket: props.storeBucket,
      acl: props.storeAcl,
    }),
  }
}

const storeProps = {
  storeRobot: Property.StaticDropdown({
    displayName: 'Store Robot',
    required: false,
    options: {
      options: [
        { label: 'None', value: '' },
        { label: 'Amazon S3', value: '/s3/store' },
        { label: 'SFTP', value: '/sftp/store' },
        { label: 'Google Storage', value: '/google/store' },
        { label: 'MinIO', value: '/minio/store' },
        { label: 'YouTube', value: '/youtube/store' },
      ],
    },
  }),
  storeCredentials: Property.ShortText({ displayName: 'Store Credentials Name', required: false }),
  storePath: Property.ShortText({ displayName: 'Store Path', required: false }),
  storeBucket: Property.ShortText({ displayName: 'Store Bucket', required: false }),
  storeAcl: Property.ShortText({ displayName: 'Store ACL', required: false }),
}

const createImportAssemblyAction = createAction({
  name: 'create_import_assembly',
  displayName: 'Create Import Assembly',
  description: 'Create an Assembly that imports a remote URL and optionally stores it with a storage robot.',
  requireAuth: true,
  props: {
    sourceUrl: Property.ShortText({ displayName: 'Source URL', required: true }),
    ...storeProps,
    ...assemblyCommonProps(),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const source = sourceSteps(props)
    const steps = { ...source.steps, ...storeStep(props, source.sourceStep) }
    return createAssembly(context.auth, props, { steps })
  },
})

const createImageResizeAssemblyAction = createAction({
  name: 'create_image_resize_assembly',
  displayName: 'Create Image Resize Assembly',
  description: 'Create an Assembly using /image/resize from an uploaded file or imported URL.',
  requireAuth: true,
  props: {
    sourceUrl: Property.ShortText({ displayName: 'Source URL', required: false }),
    width: Property.Number({ displayName: 'Width', required: false }),
    height: Property.Number({ displayName: 'Height', required: false }),
    resizeStrategy: Property.ShortText({ displayName: 'Resize Strategy', description: 'Example: fit, fillcrop, min_fit.', required: false }),
    format: Property.ShortText({ displayName: 'Format', required: false }),
    additionalResizeOptions: Property.Json({ displayName: 'Additional Resize Options', required: false }),
    ...storeProps,
    ...assemblyCommonProps(),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const source = sourceSteps(props)
    const resize = cleanObject({
      robot: '/image/resize',
      use: source.sourceStep,
      width: props.width,
      height: props.height,
      resize_strategy: props.resizeStrategy,
      format: props.format,
      ...jsonObject(props.additionalResizeOptions, 'Additional Resize Options'),
    })
    const steps = { ...source.steps, resized: resize, ...storeStep(props, 'resized') }
    return createAssembly(context.auth, props, { steps })
  },
})

const createVideoEncodeAssemblyAction = createAction({
  name: 'create_video_encode_assembly',
  displayName: 'Create Video Encode Assembly',
  description: 'Create an Assembly using /video/encode from an uploaded file or imported URL.',
  requireAuth: true,
  props: {
    sourceUrl: Property.ShortText({ displayName: 'Source URL', required: false }),
    preset: Property.ShortText({ displayName: 'Preset', description: 'Example: hls, webm, iphone, android.', required: false }),
    ffmpegStack: Property.ShortText({ displayName: 'FFmpeg Stack', required: false }),
    width: Property.Number({ displayName: 'Width', required: false }),
    height: Property.Number({ displayName: 'Height', required: false }),
    result: Property.Checkbox({ displayName: 'Expose Result', required: false, defaultValue: true }),
    additionalEncodeOptions: Property.Json({ displayName: 'Additional Encode Options', required: false }),
    ...storeProps,
    ...assemblyCommonProps(),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const source = sourceSteps(props)
    const encoded = cleanObject({
      robot: '/video/encode',
      use: source.sourceStep,
      preset: props.preset,
      ffmpeg_stack: props.ffmpegStack,
      width: props.width,
      height: props.height,
      result: props.result ?? true,
      ...jsonObject(props.additionalEncodeOptions, 'Additional Encode Options'),
    })
    const steps = { ...source.steps, encoded, ...storeStep(props, 'encoded') }
    return createAssembly(context.auth, props, { steps })
  },
})

const createAudioEncodeAssemblyAction = createAction({
  name: 'create_audio_encode_assembly',
  displayName: 'Create Audio Encode Assembly',
  description: 'Create an Assembly using /audio/encode from an uploaded file or imported URL.',
  requireAuth: true,
  props: {
    sourceUrl: Property.ShortText({ displayName: 'Source URL', required: false }),
    preset: Property.ShortText({ displayName: 'Preset', required: false }),
    format: Property.ShortText({ displayName: 'Format', required: false }),
    bitrate: Property.Number({ displayName: 'Bitrate', required: false }),
    sampleRate: Property.Number({ displayName: 'Sample Rate', required: false }),
    additionalEncodeOptions: Property.Json({ displayName: 'Additional Encode Options', required: false }),
    ...storeProps,
    ...assemblyCommonProps(),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const source = sourceSteps(props)
    const encoded = cleanObject({
      robot: '/audio/encode',
      use: source.sourceStep,
      preset: props.preset,
      format: props.format,
      bitrate: props.bitrate,
      sample_rate: props.sampleRate,
      ...jsonObject(props.additionalEncodeOptions, 'Additional Encode Options'),
    })
    const steps = { ...source.steps, encoded, ...storeStep(props, 'encoded') }
    return createAssembly(context.auth, props, { steps })
  },
})

const createDocumentConvertAssemblyAction = createAction({
  name: 'create_document_convert_assembly',
  displayName: 'Create Document Convert Assembly',
  description: 'Create an Assembly using /document/convert from an uploaded file or imported URL.',
  requireAuth: true,
  props: {
    sourceUrl: Property.ShortText({ displayName: 'Source URL', required: false }),
    format: Property.ShortText({ displayName: 'Format', description: 'Target format such as pdf, jpg, png, txt, docx.', required: true }),
    pageRange: Property.ShortText({ displayName: 'Page Range', required: false }),
    additionalConvertOptions: Property.Json({ displayName: 'Additional Convert Options', required: false }),
    ...storeProps,
    ...assemblyCommonProps(),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const source = sourceSteps(props)
    const converted = cleanObject({
      robot: '/document/convert',
      use: source.sourceStep,
      format: props.format,
      page_range: props.pageRange,
      ...jsonObject(props.additionalConvertOptions, 'Additional Convert Options'),
    })
    const steps = { ...source.steps, converted, ...storeStep(props, 'converted') }
    return createAssembly(context.auth, props, { steps })
  },
})

const getAssemblyStatusAction = createAction({
  name: 'get_assembly_status',
  displayName: 'Get Assembly Status',
  description: 'Retrieve a Transloadit Assembly status by Assembly ID or full assembly_ssl_url.',
  requireAuth: true,
  props: {
    assemblyIdOrUrl: Property.ShortText({ displayName: 'Assembly ID or URL', required: true }),
  },
  async run(context) {
    const raw = requiredString((context.propsValue as JsonRecord).assemblyIdOrUrl, 'Assembly ID or URL')
    if (raw.startsWith('https://') && /^https:\/\/api2(-[a-z0-9-]+)?\.transloadit\.com\/assemblies\//i.test(raw)) {
      const response = await fetch(raw, { headers: { Accept: 'application/json' } })
      const payload = await readResponse(response)
      if (!response.ok) throw new Error(`Transloadit API error (${response.status}): ${errorMessage(payload)}`)
      return payload
    }
    return apiRequest(`/assemblies/${encodeSegment(raw, 'Assembly ID')}`)
  },
})

const listAssembliesAction = createAction({
  name: 'list_assemblies',
  displayName: 'List Assemblies',
  description: 'Retrieve a signed list of Transloadit Assemblies.',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 50 }),
    type: Property.ShortText({ displayName: 'Type', required: false }),
    fromDate: Property.ShortText({ displayName: 'From Date', required: false }),
    toDate: Property.ShortText({ displayName: 'To Date', required: false }),
    ...commonAuthProps(),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return signedQueryRequest(context.auth, '/assemblies', {
      auth: buildAuthParams(getAuth(context.auth), props),
      page: props.page,
      pagesize: props.pageSize,
      type: props.type,
      from: props.fromDate,
      to: props.toDate,
    })
  },
})

const cancelAssemblyAction = createAction({
  name: 'cancel_assembly',
  displayName: 'Cancel Assembly',
  description: 'Cancel a running Transloadit Assembly.',
  requireAuth: true,
  props: {
    assemblyId: Property.ShortText({ displayName: 'Assembly ID', required: true }),
    confirmCancel: Property.Checkbox({ displayName: 'Confirm Cancel', required: true }),
    ...commonAuthProps(),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    if (props.confirmCancel !== true) throw new Error('Confirm Cancel is required.')
    return signedFormRequest(context.auth, `/assemblies/${encodeSegment(props.assemblyId, 'Assembly ID')}`, 'DELETE', {
      auth: buildAuthParams(getAuth(context.auth), props),
    })
  },
})

const replayAssemblyAction = createAction({
  name: 'replay_assembly',
  displayName: 'Replay Assembly',
  description: 'Replay a Transloadit Assembly.',
  requireAuth: true,
  props: {
    assemblyId: Property.ShortText({ displayName: 'Assembly ID', required: true }),
    ...commonAuthProps(),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return signedFormRequest(context.auth, `/assemblies/${encodeSegment(props.assemblyId, 'Assembly ID')}/replay`, 'POST', {
      auth: buildAuthParams(getAuth(context.auth), props),
    })
  },
})

const replayAssemblyNotificationAction = createAction({
  name: 'replay_assembly_notification',
  displayName: 'Replay Assembly Notification',
  description: 'Replay the notification for a Transloadit Assembly notify_url.',
  requireAuth: true,
  props: {
    assemblyId: Property.ShortText({ displayName: 'Assembly ID', required: true }),
    wait: Property.Checkbox({ displayName: 'Wait For Notification', required: false, defaultValue: true }),
    ...commonAuthProps(),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return signedFormRequest(context.auth, `/assembly_notifications/${encodeSegment(props.assemblyId, 'Assembly ID')}/replay`, 'POST', {
      auth: buildAuthParams(getAuth(context.auth), props),
      wait: props.wait !== false,
    })
  },
})

function templateBodyProps() {
  return {
    name: Property.ShortText({ displayName: 'Name', required: false }),
    template: Property.Json({ displayName: 'Template Instructions', description: 'Template JSON such as steps, notify_url, fields, credentials references.', required: false }),
    content: Property.Json({ displayName: 'Raw Body Fields', description: 'Additional template endpoint fields.', required: false }),
    ...commonAuthProps(),
  }
}

const listTemplatesAction = createAction({
  name: 'list_templates',
  displayName: 'List Templates',
  description: 'Retrieve Transloadit Templates.',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 50 }),
    ...commonAuthProps(),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return signedQueryRequest(context.auth, '/templates', {
      auth: buildAuthParams(getAuth(context.auth), props),
      page: props.page,
      pagesize: props.pageSize,
    })
  },
})

const createTemplateAction = createAction({
  name: 'create_template',
  displayName: 'Create Template',
  description: 'Create a Transloadit Template.',
  requireAuth: true,
  props: templateBodyProps(),
  async run(context) {
    const props = context.propsValue as JsonRecord
    return signedFormRequest(context.auth, '/templates', 'POST', {
      auth: buildAuthParams(getAuth(context.auth), props),
      name: props.name,
      template: jsonObject(props.template, 'Template Instructions'),
      ...jsonObject(props.content, 'Raw Body Fields'),
    })
  },
})

const getTemplateAction = createAction({
  name: 'get_template',
  displayName: 'Get Template',
  description: 'Retrieve a Transloadit Template.',
  requireAuth: true,
  props: {
    templateId: Property.ShortText({ displayName: 'Template ID', required: true }),
    ...commonAuthProps(),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return signedQueryRequest(context.auth, `/templates/${encodeSegment(props.templateId, 'Template ID')}`, { auth: buildAuthParams(getAuth(context.auth), props) })
  },
})

const updateTemplateAction = createAction({
  name: 'update_template',
  displayName: 'Update Template',
  description: 'Edit a Transloadit Template.',
  requireAuth: true,
  props: {
    templateId: Property.ShortText({ displayName: 'Template ID', required: true }),
    ...templateBodyProps(),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return signedFormRequest(context.auth, `/templates/${encodeSegment(props.templateId, 'Template ID')}`, 'PUT', {
      auth: buildAuthParams(getAuth(context.auth), props),
      name: props.name,
      template: jsonObject(props.template, 'Template Instructions'),
      ...jsonObject(props.content, 'Raw Body Fields'),
    })
  },
})

const deleteTemplateAction = createAction({
  name: 'delete_template',
  displayName: 'Delete Template',
  description: 'Delete a Transloadit Template.',
  requireAuth: true,
  props: {
    templateId: Property.ShortText({ displayName: 'Template ID', required: true }),
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true }),
    ...commonAuthProps(),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    if (props.confirmDelete !== true) throw new Error('Confirm Delete is required.')
    return signedFormRequest(context.auth, `/templates/${encodeSegment(props.templateId, 'Template ID')}`, 'DELETE', { auth: buildAuthParams(getAuth(context.auth), props) })
  },
})

function credentialBody(props: JsonRecord): JsonRecord {
  return {
    name: props.name,
    type: props.type,
    content: jsonObject(props.content, 'Credential Content'),
  }
}

const listTemplateCredentialsAction = createAction({
  name: 'list_template_credentials',
  displayName: 'List Template Credentials',
  description: 'Retrieve Transloadit Template Credentials.',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 50 }),
    ...commonAuthProps(),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return signedQueryRequest(context.auth, '/template_credentials', {
      auth: buildAuthParams(getAuth(context.auth), props),
      page: props.page,
      pagesize: props.pageSize,
    })
  },
})

const createTemplateCredentialAction = createAction({
  name: 'create_template_credential',
  displayName: 'Create Template Credential',
  description: 'Create a Transloadit Template Credential for storage or third-party robots.',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Name', required: true }),
    type: Property.ShortText({ displayName: 'Type', description: 'Credential type such as s3, sftp, google, youtube.', required: true }),
    content: Property.Json({ displayName: 'Credential Content', required: true }),
    ...commonAuthProps(),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return signedFormRequest(context.auth, '/template_credentials', 'POST', { auth: buildAuthParams(getAuth(context.auth), props), ...credentialBody(props) })
  },
})

const getTemplateCredentialAction = createAction({
  name: 'get_template_credential',
  displayName: 'Get Template Credential',
  description: 'Retrieve a Transloadit Template Credential.',
  requireAuth: true,
  props: {
    credentialId: Property.ShortText({ displayName: 'Credential ID', required: true }),
    ...commonAuthProps(),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return signedQueryRequest(context.auth, `/template_credentials/${encodeSegment(props.credentialId, 'Credential ID')}`, { auth: buildAuthParams(getAuth(context.auth), props) })
  },
})

const updateTemplateCredentialAction = createAction({
  name: 'update_template_credential',
  displayName: 'Update Template Credential',
  description: 'Edit a Transloadit Template Credential.',
  requireAuth: true,
  props: {
    credentialId: Property.ShortText({ displayName: 'Credential ID', required: true }),
    name: Property.ShortText({ displayName: 'Name', required: false }),
    type: Property.ShortText({ displayName: 'Type', required: false }),
    content: Property.Json({ displayName: 'Credential Content', required: false }),
    ...commonAuthProps(),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return signedFormRequest(context.auth, `/template_credentials/${encodeSegment(props.credentialId, 'Credential ID')}`, 'PUT', { auth: buildAuthParams(getAuth(context.auth), props), ...cleanObject(credentialBody(props)) })
  },
})

const deleteTemplateCredentialAction = createAction({
  name: 'delete_template_credential',
  displayName: 'Delete Template Credential',
  description: 'Delete a Transloadit Template Credential.',
  requireAuth: true,
  props: {
    credentialId: Property.ShortText({ displayName: 'Credential ID', required: true }),
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true }),
    ...commonAuthProps(),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    if (props.confirmDelete !== true) throw new Error('Confirm Delete is required.')
    return signedFormRequest(context.auth, `/template_credentials/${encodeSegment(props.credentialId, 'Credential ID')}`, 'DELETE', { auth: buildAuthParams(getAuth(context.auth), props) })
  },
})

const getBillAction = createAction({
  name: 'get_bill',
  displayName: 'Get Bill',
  description: 'Retrieve a Transloadit monthly bill by date.',
  requireAuth: true,
  props: {
    date: Property.ShortText({ displayName: 'Date', description: 'Month/date path value documented by Transloadit, e.g. 2026-06.', required: true }),
    ...commonAuthProps(),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return signedQueryRequest(context.auth, `/bill/${encodeSegment(props.date, 'Date')}`, { auth: buildAuthParams(getAuth(context.auth), props) })
  },
})

const getQueueJobSlotsAction = createAction({
  name: 'get_queue_job_slots',
  displayName: 'Get Queue Job Slots',
  description: 'Retrieve currently used Transloadit priority job slots.',
  requireAuth: true,
  props: commonAuthProps(),
  async run(context) {
    const props = context.propsValue as JsonRecord
    return signedQueryRequest(context.auth, '/queues/job_slots', { auth: buildAuthParams(getAuth(context.auth), props) })
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Call a bounded signed Transloadit API endpoint. Mutations require confirmation.',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'GET',
      options: { options: ['GET', 'POST', 'PUT', 'DELETE'].map(value => ({ label: value, value })) },
    }),
    path: Property.ShortText({ displayName: 'API Path', required: true }),
    params: Property.Json({ displayName: 'Params Without Auth', required: false }),
    query: Property.Json({ displayName: 'Extra Query', required: false }),
    formFields: Property.Json({ displayName: 'Extra Form Fields', required: false }),
    confirmMutation: Property.Checkbox({ displayName: 'Confirm Mutation', required: false }),
    ...commonAuthProps(),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const method = String(props.method ?? 'GET').toUpperCase() as TransloaditMethod
    if (MUTATION_METHODS.has(method) && props.confirmMutation !== true) throw new Error('Confirm Mutation is required for mutating custom API calls.')
    const raw = requiredString(props.path, 'API Path')
    const path = raw.startsWith(API_BASE_URL) ? raw.slice(API_BASE_URL.length) : raw.startsWith('/') ? raw : `/${raw}`
    const allowedPrefixes = ['/assemblies', '/assembly_notifications', '/templates', '/template_credentials', '/bill', '/queues', '/token']
    if (path.includes('://') || path.includes('..') || !allowedPrefixes.some(prefix => path.startsWith(prefix))) {
      throw new Error(`API Path must be relative to Transloadit and start with one of: ${allowedPrefixes.join(', ')}.`)
    }
    const params = { ...jsonObject(props.params, 'Params'), auth: buildAuthParams(getAuth(context.auth), props) }
    return method === 'GET'
      ? signedQueryRequest(context.auth, path, params, jsonObject(props.query, 'Extra Query'))
      : signedFormRequest(context.auth, path, method, params, jsonObject(props.formFields, 'Extra Form Fields'))
  },
})

function listFromPayload(payload: unknown): JsonRecord[] {
  if (Array.isArray(payload)) return payload.filter(isRecord)
  if (isRecord(payload)) {
    for (const key of ['items', 'assemblies', 'results', 'data']) {
      const value = payload[key]
      if (Array.isArray(value)) return value.filter(isRecord)
    }
  }
  return []
}

function assemblyId(item: JsonRecord): string {
  return String(item.assembly_id ?? item.id ?? item.assembly_ssl_url ?? '')
}

function assemblyOk(item: unknown): string {
  return isRecord(item) ? String(item.ok ?? item.error ?? item.status ?? '') : ''
}

function isFailureStatus(status: string): boolean {
  const upper = status.toUpperCase()
  return FAILED_OK_PREFIXES.some(prefix => upper.startsWith(prefix)) || upper.includes('FAILED') || upper.includes('ERROR') || upper.includes('CANCELED')
}

function isCompletedStatus(status: string): boolean {
  const upper = status.toUpperCase()
  return COMPLETED_OK.has(upper) || upper.includes('COMPLETED')
}

const newAssemblyTrigger = createTrigger({
  name: 'new_assembly',
  displayName: 'New Assembly',
  description: 'Triggers when a new Transloadit Assembly appears in the signed Assembly list.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 50 }),
  },
  sampleData: { assembly_id: '7828446e5acd4aa996dce3455ec914e9', ok: 'ASSEMBLY_EXECUTING' },
  async onEnable(context) {
    const items = listFromPayload(await signedQueryRequest(context.auth, '/assemblies', { auth: buildAuthParams(getAuth(context.auth)), pagesize: (context.propsValue as JsonRecord).pageSize ?? 50 }))
    await context.store.put('transloaditAssemblyIds', JSON.stringify(items.map(assemblyId).filter(Boolean)))
  },
  async onDisable(context) {
    await context.store.delete('transloaditAssemblyIds')
  },
  async test(context) {
    return listFromPayload(await signedQueryRequest(context.auth, '/assemblies', { auth: buildAuthParams(getAuth(context.auth)), pagesize: 5 }))
  },
  async run(context) {
    const items = listFromPayload(await signedQueryRequest(context.auth, '/assemblies', { auth: buildAuthParams(getAuth(context.auth)), pagesize: (context.propsValue as JsonRecord).pageSize ?? 50 }))
    const seen = new Set(JSON.parse(((await context.store.get('transloaditAssemblyIds')) as string | null) ?? '[]') as string[])
    const fresh = items.filter(item => {
      const id = assemblyId(item)
      return id && !seen.has(id)
    })
    for (const item of items) {
      const id = assemblyId(item)
      if (id) seen.add(id)
    }
    await context.store.put('transloaditAssemblyIds', JSON.stringify([...seen].slice(-3000)))
    return fresh
  },
})

function watchedAssemblyTrigger(config: { name: string; displayName: string; description: string; mode: 'completed' | 'failed' | 'changed'; sampleData: JsonRecord }) {
  return createTrigger({
    name: config.name,
    displayName: config.displayName,
    description: config.description,
    type: TriggerStrategy.POLLING,
    requireAuth: true,
    props: {
      assemblyIdOrUrl: Property.ShortText({ displayName: 'Assembly ID or URL', required: true }),
    },
    sampleData: config.sampleData,
    async onEnable(context) {
      const status = await getAssemblyStatusAction.run(context as any)
      await context.store.put(`${config.name}:status`, JSON.stringify(status))
    },
    async onDisable(context) {
      await context.store.delete(`${config.name}:status`)
    },
    async test(context) {
      return [await getAssemblyStatusAction.run(context as any)]
    },
    async run(context) {
      const current = await getAssemblyStatusAction.run(context as any)
      const previous = ((await context.store.get(`${config.name}:status`)) as string | null) ?? ''
      const next = JSON.stringify(current)
      await context.store.put(`${config.name}:status`, next)
      if (!previous || previous === next) return []
      const status = assemblyOk(current)
      if (config.mode === 'changed') return [current]
      if (config.mode === 'completed' && isCompletedStatus(status)) return [current]
      if (config.mode === 'failed' && isFailureStatus(status)) return [current]
      return []
    },
  })
}

const assemblyStatusChangedTrigger = watchedAssemblyTrigger({
  name: 'assembly_status_changed',
  displayName: 'Assembly Status Changed',
  description: 'Triggers when the watched Transloadit Assembly status response changes.',
  mode: 'changed',
  sampleData: { assembly_id: '7828446e5acd4aa996dce3455ec914e9', ok: 'ASSEMBLY_EXECUTING' },
})

const assemblyCompletedTrigger = watchedAssemblyTrigger({
  name: 'assembly_completed',
  displayName: 'Assembly Completed',
  description: 'Triggers when the watched Transloadit Assembly reaches a completed status.',
  mode: 'completed',
  sampleData: { assembly_id: '7828446e5acd4aa996dce3455ec914e9', ok: 'ASSEMBLY_COMPLETED' },
})

const assemblyFailedTrigger = watchedAssemblyTrigger({
  name: 'assembly_failed',
  displayName: 'Assembly Failed',
  description: 'Triggers when the watched Transloadit Assembly reaches an error, failed, or canceled status.',
  mode: 'failed',
  sampleData: { assembly_id: '7828446e5acd4aa996dce3455ec914e9', error: 'ASSEMBLY_EXECUTION_FAILED' },
})

function webhookFields(context: any): { transloadit?: string; signature?: string; body: JsonRecord } {
  const payload = isRecord(context.payload) ? context.payload : {}
  const body = isRecord(payload.body) ? payload.body : payload
  const transloadit = typeof body.transloadit === 'string' ? body.transloadit : isRecord(body.transloadit) ? JSON.stringify(body.transloadit) : undefined
  const signature = typeof body.signature === 'string' ? body.signature : undefined
  return { transloadit, signature, body }
}

async function verifyWebhookSignature(auth: unknown, transloadit: string | undefined, signature: string | undefined): Promise<boolean | undefined> {
  if (!transloadit || !signature) return undefined
  const authValue = getAuth(auth)
  const separatorIndex = signature.indexOf(':')
  const algorithm = separatorIndex === -1 ? 'sha1' : signature.slice(0, separatorIndex).toLowerCase()
  const digest = separatorIndex === -1 ? signature : signature.slice(separatorIndex + 1)
  const hash = algorithm === 'sha1' ? 'SHA-1' : algorithm === 'sha256' ? 'SHA-256' : algorithm === 'sha384' ? 'SHA-384' : undefined
  if (!hash) return false
  return await hmacHex(authValue.authSecret, transloadit, hash) === digest
}

function parseWebhookAssembly(fields: { transloadit?: string; body: JsonRecord }): JsonRecord {
  if (fields.transloadit) {
    const parsed = parseJson(fields.transloadit, 'Transloadit webhook field')
    return isRecord(parsed) ? parsed : { transloadit: parsed }
  }
  return fields.body
}

function webhookTrigger(config: { name: string; displayName: string; description: string; mode?: 'completed' | 'failed' }) {
  return createTrigger({
    name: config.name,
    displayName: config.displayName,
    description: config.description,
    type: TriggerStrategy.WEBHOOK,
    requireAuth: true,
    props: {
      requireValidSignature: Property.Checkbox({ displayName: 'Require Valid Signature', required: false, defaultValue: false }),
    },
    sampleData: { assembly_id: '7828446e5acd4aa996dce3455ec914e9', ok: config.mode === 'failed' ? 'ASSEMBLY_EXECUTION_FAILED' : 'ASSEMBLY_COMPLETED', _signature_verified: true },
    async onEnable(context) {
      await context.store.put(`${config.name}:webhookUrl`, context.webhookUrl)
    },
    async onDisable(context) {
      await context.store.delete(`${config.name}:webhookUrl`)
    },
    async run(context) {
      const fields = webhookFields(context)
      const signatureVerified = await verifyWebhookSignature(context.auth, fields.transloadit, fields.signature)
      if ((context.propsValue as JsonRecord).requireValidSignature === true && signatureVerified !== true) {
        throw new Error('Transloadit webhook signature verification failed or signature/transloadit fields were unavailable.')
      }
      const assembly = parseWebhookAssembly(fields)
      const status = assemblyOk(assembly)
      if (config.mode === 'completed' && !isCompletedStatus(status)) return []
      if (config.mode === 'failed' && !isFailureStatus(status)) return []
      return [{ ...assembly, ...(signatureVerified !== undefined ? { _signature_verified: signatureVerified } : {}) }]
    },
  })
}

const webhookEventReceivedTrigger = webhookTrigger({
  name: 'webhook_event_received',
  displayName: 'Webhook Event Received',
  description: 'Receive any Transloadit Assembly Notification and verify the form-field signature when configured.',
})

const assemblyCompletedWebhookTrigger = webhookTrigger({
  name: 'assembly_completed_webhook',
  displayName: 'Assembly Completed Webhook',
  description: 'Receive Transloadit Assembly Notifications that completed successfully.',
  mode: 'completed',
})

const assemblyFailedWebhookTrigger = webhookTrigger({
  name: 'assembly_failed_webhook',
  displayName: 'Assembly Failed Webhook',
  description: 'Receive Transloadit Assembly Notifications that failed or were canceled.',
  mode: 'failed',
})

export const transloadit = createPiece({
  displayName: 'Transloadit',
  description: 'Create, monitor, replay, and manage Transloadit media processing Assemblies, Templates, Template Credentials, notifications, and common robot workflows.',
  auth: PieceAuth.CustomAuth({
    displayName: 'Transloadit Credentials',
    description: 'Transloadit Auth Key and Auth Secret used for signed params and optional bearer token creation.',
    required: true,
    props: {
      authKey: Property.ShortText({ displayName: 'Auth Key', required: true }),
      authSecret: PieceAuth.SecretText({ displayName: 'Auth Secret', required: true }),
      defaultTemplateId: Property.ShortText({ displayName: 'Default Template ID', required: false }),
      defaultNotifyUrl: Property.ShortText({ displayName: 'Default Notify URL', required: false }),
    },
  }),
  minimumSupportedRelease: '0.30.0',
  logoUrl: 'https://cdn.activepieces.com/pieces/transloadit.png',
  categories: [PieceCategory.CONTENT_AND_FILES, PieceCategory.DEVELOPER_TOOLS],
  authors: ['weavz'],
  actions: [
    generateSignatureAction,
    createBearerTokenAction,
    createAssemblyFromTemplateAction,
    createAssemblyWithStepsAction,
    createImportAssemblyAction,
    createImageResizeAssemblyAction,
    createVideoEncodeAssemblyAction,
    createAudioEncodeAssemblyAction,
    createDocumentConvertAssemblyAction,
    getAssemblyStatusAction,
    listAssembliesAction,
    cancelAssemblyAction,
    replayAssemblyAction,
    replayAssemblyNotificationAction,
    listTemplatesAction,
    createTemplateAction,
    getTemplateAction,
    updateTemplateAction,
    deleteTemplateAction,
    listTemplateCredentialsAction,
    createTemplateCredentialAction,
    getTemplateCredentialAction,
    updateTemplateCredentialAction,
    deleteTemplateCredentialAction,
    getBillAction,
    getQueueJobSlotsAction,
    customApiCallAction,
  ],
  triggers: [
    webhookEventReceivedTrigger,
    assemblyCompletedWebhookTrigger,
    assemblyFailedWebhookTrigger,
    newAssemblyTrigger,
    assemblyStatusChangedTrigger,
    assemblyCompletedTrigger,
    assemblyFailedTrigger,
  ],
})
