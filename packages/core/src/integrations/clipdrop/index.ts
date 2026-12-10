import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'
import { resolveFileInput } from '../file-inputs'

type ClipdropMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
type JsonRecord = Record<string, unknown>

const API_BASE_URL = 'https://clipdrop-api.co'
const MUTATION_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

function isRecord(value: unknown): value is JsonRecord {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function parseJson(text: string): unknown {
  if (!text.trim()) return undefined
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

function jsonObject(value: unknown, label: string): JsonRecord {
  if (value === undefined || value === null || value === '') return {}
  if (typeof value === 'string') {
    const parsed = parseJson(value)
    if (isRecord(parsed)) return parsed
  }
  if (isRecord(value)) return value
  throw new Error(`${label} must be a JSON object.`)
}

function cleanObject(input: JsonRecord): JsonRecord {
  const output: JsonRecord = {}
  for (const [key, value] of Object.entries(input)) {
    if (value === undefined || value === null || value === '') continue
    if (Array.isArray(value) && value.length === 0) continue
    if (isRecord(value) && Object.keys(value).length === 0) continue
    output[key] = value
  }
  return output
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunkSize = 0x8000
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize))
  }
  return btoa(binary)
}

function normalizePath(path: string): string {
  const trimmed = path.trim()
  if (!trimmed) throw new Error('Clipdrop API path is required.')
  if (/^https?:\/\//i.test(trimmed) && !trimmed.startsWith(API_BASE_URL)) {
    throw new Error(`Clipdrop API path must be relative to ${API_BASE_URL}.`)
  }
  const withoutBase = trimmed.startsWith(API_BASE_URL) ? trimmed.slice(API_BASE_URL.length) : trimmed
  const normalized = withoutBase.startsWith('/') ? withoutBase : `/${withoutBase}`
  if (normalized.includes('://') || normalized.includes('..')) {
    throw new Error('Clipdrop API path must be a relative path without traversal.')
  }
  return normalized
}

function requestUrl(path: string, query?: JsonRecord): string {
  const url = new URL(`${API_BASE_URL}${normalizePath(path)}`)
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value === undefined || value === null || value === '') continue
    if (Array.isArray(value)) {
      for (const item of value) {
        if (item !== undefined && item !== null && item !== '') url.searchParams.append(key, String(item))
      }
      continue
    }
    url.searchParams.set(key, String(value))
  }
  return url.toString()
}

function credits(response: Response): JsonRecord {
  return cleanObject({
    remainingCredits: response.headers.get('x-remaining-credits'),
    creditsConsumed: response.headers.get('x-credits-consumed'),
  })
}

function withCredits(data: unknown, response: Response): unknown {
  const creditHeaders = credits(response)
  if (Object.keys(creditHeaders).length === 0) return data
  if (isRecord(data)) return cleanObject({ ...data, ...creditHeaders })
  return cleanObject({ response: data, ...creditHeaders })
}

function assertInlineFile(value: unknown): void {
  if (typeof value === 'string' && /^https?:\/\//i.test(value.trim())) throw new Error('External file URLs are unavailable. Provide inline file data instead.')
  if (value && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Blob) && !(value instanceof ArrayBuffer) && !ArrayBuffer.isView(value)) {
    const file = value as JsonRecord
    if (typeof file.base64 === 'string') return
    if (file.data !== undefined) return assertInlineFile(file.data)
    if (file.content !== undefined) return assertInlineFile(file.content)
    if (typeof file.url === 'string') throw new Error('External file URLs are unavailable. Provide inline file data instead.')
  }
}

async function appendFile(form: FormData, field: string, file: unknown, defaultFilename: string): Promise<void> {
  if (file === undefined || file === null || file === '') return
  assertInlineFile(file)
  const resolved = await resolveFileInput(file, { defaultFilename })
  form.append(field, new Blob([resolved.bytes], { type: resolved.mimeType }), resolved.filename || defaultFilename)
}

function appendFormValue(form: FormData, field: string, value: unknown): void {
  if (value === undefined || value === null) return
  if (Array.isArray(value)) {
    for (const item of value) appendFormValue(form, field, item)
    return
  }
  if (isRecord(value)) {
    form.append(field, JSON.stringify(value))
    return
  }
  form.append(field, String(value))
}

function appendFormFields(form: FormData, fields: JsonRecord): void {
  for (const [field, value] of Object.entries(fields)) {
    if (value === undefined || value === null || value === '') continue
    appendFormValue(form, field, value)
  }
}

async function multipartForm(fields: JsonRecord, files: Array<{ field: string; file: unknown; defaultFilename: string }> = []): Promise<FormData> {
  const form = new FormData()
  appendFormFields(form, cleanObject(fields))
  for (const file of files) await appendFile(form, file.field, file.file, file.defaultFilename)
  return form
}

async function clipdropRequest<T = unknown>(
  auth: unknown,
  path: string,
  options: { method?: ClipdropMethod; query?: JsonRecord; body?: FormData; accept?: string } = {},
): Promise<T> {
  const method = options.method ?? 'GET'
  const response = await fetch(requestUrl(path, options.query), {
    method,
    redirect: 'manual',
    headers: {
      'x-api-key': secretTextValue(auth, 'Clipdrop API key'),
      Accept: options.accept || '*/*',
    },
    body: options.body && method !== 'GET' ? options.body : undefined,
  })
  if (response.status >= 300 && response.status < 400) throw new Error(`Clipdrop request redirected (${response.status}).`)
  const contentType = response.headers.get('content-type') || 'application/octet-stream'

  if (contentType.includes('application/json')) {
    const text = await response.text()
    const parsed = parseJson(text)
    if (!response.ok) {
      const detail = isRecord(parsed) ? parsed.error || parsed.message || parsed : text || response.statusText
      throw new Error(`Clipdrop API error (${response.status}): ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`)
    }
    return withCredits(parsed === undefined ? { success: true, status: response.status } : parsed, response) as T
  }

  const bytes = new Uint8Array(await response.arrayBuffer())
  if (!response.ok) {
    const text = new TextDecoder().decode(bytes)
    throw new Error(`Clipdrop API error (${response.status}): ${text || response.statusText}`)
  }
  const base64 = bytesToBase64(bytes)
  return cleanObject({
    contentType,
    sizeBytes: bytes.byteLength,
    base64,
    dataUrl: `data:${contentType};base64,${base64}`,
    ...credits(response),
  }) as T
}


function taskIdPath(prefix: string, taskId: unknown): string {
  const id = String(taskId ?? '').trim()
  if (!id) throw new Error('Task ID is required.')
  return `${prefix}/${encodeURIComponent(id)}`
}

function statusOf(response: unknown): string {
  if (!isRecord(response)) return ''
  const value = response.status
  return typeof value === 'string' ? value.trim().toLowerCase() : ''
}

const imageFileProp = Property.File({
  displayName: 'Image File',
  description: 'Image file, data URL, base64 payload, or inline file object. External URLs are unavailable.',
  required: true,
})

const acceptImageProp = Property.StaticDropdown({
  displayName: 'Accept',
  required: false,
  defaultValue: 'image/png',
  options: {
    options: [
      { label: 'PNG', value: 'image/png' },
      { label: 'WebP', value: 'image/webp' },
      { label: 'JPEG', value: 'image/jpeg' },
    ],
  },
})

const cleanupImage = createAction({
  name: 'cleanup_image',
  displayName: 'Cleanup Image',
  description: 'Remove selected objects from an image using an image and mask upload.',
  requireAuth: true,
  props: {
    image: imageFileProp,
    mask: Property.File({
      displayName: 'Mask File',
      description: 'PNG mask with the same resolution as the image. Masked areas are cleaned up.',
      required: true,
    }),
    mode: Property.StaticDropdown({
      displayName: 'Mode',
      required: false,
      defaultValue: 'fast',
      options: { options: [{ label: 'Fast', value: 'fast' }, { label: 'Quality', value: 'quality' }] },
    }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const form = await multipartForm({ mode: props.mode }, [
      { field: 'image_file', file: props.image, defaultFilename: 'clipdrop-image' },
      { field: 'mask_file', file: props.mask, defaultFilename: 'clipdrop-mask.png' },
    ])
    return clipdropRequest(context.auth, '/cleanup/v1', { method: 'POST', body: form, accept: 'image/png' })
  },
})

const removeBackground = createAction({
  name: 'remove_background',
  displayName: 'Remove Background',
  description: 'Remove the background from an uploaded PNG, JPG, or WebP image.',
  requireAuth: true,
  props: {
    image: imageFileProp,
    transparencyHandling: Property.StaticDropdown({
      displayName: 'Transparency Handling',
      required: false,
      defaultValue: 'return_input_if_non_opaque',
      options: {
        options: [
          { label: 'Return Input If Non-Opaque', value: 'return_input_if_non_opaque' },
          { label: 'Discard Alpha Layer', value: 'discard_alpha_layer' },
        ],
      },
    }),
    accept: acceptImageProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const form = await multipartForm({ transparency_handling: props.transparencyHandling }, [
      { field: 'image_file', file: props.image, defaultFilename: 'clipdrop-image' },
    ])
    return clipdropRequest(context.auth, '/remove-background/v1', { method: 'POST', body: form, accept: String(props.accept || 'image/png') })
  },
})

const removeText = createAction({
  name: 'remove_text',
  displayName: 'Remove Text',
  description: 'Remove text from an uploaded image.',
  requireAuth: true,
  props: {
    image: imageFileProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const form = await multipartForm({}, [{ field: 'image_file', file: props.image, defaultFilename: 'clipdrop-image' }])
    return clipdropRequest(context.auth, '/remove-text/v1', { method: 'POST', body: form, accept: 'image/png' })
  },
})

const replaceBackground = createAction({
  name: 'replace_background',
  displayName: 'Replace Background',
  description: 'Generate a new background for an uploaded product or object image.',
  requireAuth: true,
  props: {
    image: imageFileProp,
    prompt: Property.LongText({
      displayName: 'Prompt',
      description: 'Background prompt. Leave blank to ask Clipdrop to infer a scene from the subject.',
      required: false,
    }),
    accept: acceptImageProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const form = await multipartForm({ prompt: props.prompt ?? '' }, [
      { field: 'image_file', file: props.image, defaultFilename: 'clipdrop-image' },
    ])
    return clipdropRequest(context.auth, '/replace-background/v1', { method: 'POST', body: form, accept: String(props.accept || 'image/png') })
  },
})

const textToImage = createAction({
  name: 'text_to_image',
  displayName: 'Text To Image',
  description: 'Generate a 1024 by 1024 image from a text prompt.',
  requireAuth: true,
  props: {
    prompt: Property.LongText({ displayName: 'Prompt', description: 'Prompt text up to the Clipdrop API limit.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const form = await multipartForm({ prompt: props.prompt })
    return clipdropRequest(context.auth, '/text-to-image/v1', { method: 'POST', body: form, accept: 'image/png' })
  },
})

const uncropImage = createAction({
  name: 'uncrop_image',
  displayName: 'Uncrop Image',
  description: 'Outpaint an uploaded image by extending one or more image sides.',
  requireAuth: true,
  props: {
    image: imageFileProp,
    extendLeft: Property.Number({ displayName: 'Extend Left', required: false, defaultValue: 0 }),
    extendRight: Property.Number({ displayName: 'Extend Right', required: false, defaultValue: 0 }),
    extendUp: Property.Number({ displayName: 'Extend Up', required: false, defaultValue: 0 }),
    extendDown: Property.Number({ displayName: 'Extend Down', required: false, defaultValue: 0 }),
    seed: Property.Number({ displayName: 'Seed', description: 'Optional seed from 0 to 100000.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const form = await multipartForm({
      extend_left: props.extendLeft,
      extend_right: props.extendRight,
      extend_up: props.extendUp,
      extend_down: props.extendDown,
      seed: props.seed,
    }, [{ field: 'image_file', file: props.image, defaultFilename: 'clipdrop-image' }])
    return clipdropRequest(context.auth, '/uncrop/v1', { method: 'POST', body: form, accept: 'image/png' })
  },
})

const upscaleImage = createAction({
  name: 'upscale_image',
  displayName: 'Upscale Image',
  description: 'Synchronously upscale an uploaded image to a target width and height.',
  requireAuth: true,
  props: {
    image: imageFileProp,
    targetWidth: Property.Number({ displayName: 'Target Width', description: 'Synchronous API supports values from 1 to 4096.', required: true }),
    targetHeight: Property.Number({ displayName: 'Target Height', description: 'Synchronous API supports values from 1 to 4096.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const form = await multipartForm({
      target_width: props.targetWidth,
      target_height: props.targetHeight,
    }, [{ field: 'image_file', file: props.image, defaultFilename: 'clipdrop-image' }])
    return clipdropRequest(context.auth, '/image-upscaling/v1/upscale', { method: 'POST', body: form, accept: '*/*' })
  },
})

const startAsyncUpscale = createAction({
  name: 'start_async_upscale',
  displayName: 'Start Async Upscale',
  description: 'Register an asynchronous upscale task for larger images and outputs.',
  requireAuth: true,
  props: {
    image: imageFileProp,
    targetWidth: Property.Number({ displayName: 'Target Width', description: 'Async API supports values from 1 to 12000.', required: true }),
    targetHeight: Property.Number({ displayName: 'Target Height', description: 'Async API supports values from 1 to 12000.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const form = await multipartForm({
      target_width: props.targetWidth,
      target_height: props.targetHeight,
    }, [{ field: 'image_file', file: props.image, defaultFilename: 'clipdrop-image' }])
    return clipdropRequest(context.auth, '/image-upscaling/v1/async-upscale', { method: 'POST', body: form, accept: 'application/json' })
  },
})

const getAsyncTaskStatus = createAction({
  name: 'get_async_task_status',
  displayName: 'Get Async Task Status',
  description: 'Poll the status of an asynchronous Clipdrop task.',
  requireAuth: true,
  props: {
    taskId: Property.ShortText({ displayName: 'Task ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return clipdropRequest(context.auth, taskIdPath('/async-tasks/v1/task-status', props.taskId), { accept: 'application/json' })
  },
})

const getAsyncTaskResult = createAction({
  name: 'get_async_task_result',
  displayName: 'Get Async Task Result URL',
  description: 'Generate the signed download URL for a completed asynchronous Clipdrop task.',
  requireAuth: true,
  props: {
    taskId: Property.ShortText({ displayName: 'Task ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return clipdropRequest(context.auth, taskIdPath('/async-tasks/v1/result', props.taskId), { accept: 'application/json' })
  },
})

const downloadAsyncTaskResult = createAction({
  name: 'download_async_task_result', displayName: 'Download Async Task Result',
  description: 'Direct result downloads are unavailable. Use Get Async Task Result to obtain the provider URL.',
  requireAuth: true, props: { taskId: Property.ShortText({ displayName: 'Task ID', required: true }) },
  async run() { throw new Error('Direct result downloads are unavailable. Use Get Async Task Result to obtain the provider URL.') },
})

const customApiCall = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Call a Clipdrop API endpoint under https://clipdrop-api.co. Non-GET methods require confirmation.',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'GET',
      options: {
        options: [
          { label: 'GET', value: 'GET' },
          { label: 'POST', value: 'POST' },
          { label: 'PUT', value: 'PUT' },
          { label: 'PATCH', value: 'PATCH' },
          { label: 'DELETE', value: 'DELETE' },
        ],
      },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'Relative path under https://clipdrop-api.co.', required: true }),
    query: Property.Json({ displayName: 'Query Parameters', required: false }),
    formFields: Property.Json({ displayName: 'Form Fields', description: 'JSON object of multipart text fields for non-GET calls.', required: false }),
    fileFields: Property.Json({
      displayName: 'File Fields',
      description: 'JSON object mapping multipart file field names to file inputs, data URLs, base64 payloads, or HTTP(S) URLs.',
      required: false,
    }),
    accept: Property.ShortText({ displayName: 'Accept Header', required: false, defaultValue: '*/*' }),
    confirmMutation: Property.Checkbox({ displayName: 'Confirm Mutation', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const method = String(props.method || 'GET').toUpperCase() as ClipdropMethod
    if (MUTATION_METHODS.has(method) && props.confirmMutation !== true) {
      throw new Error('Confirm Mutation must be checked for non-GET Clipdrop API calls.')
    }
    const fileFields = jsonObject(props.fileFields, 'File Fields')
    const form = method === 'GET'
      ? undefined
      : await multipartForm(jsonObject(props.formFields, 'Form Fields'), Object.entries(fileFields).map(([field, file]) => ({
        field,
        file,
        defaultFilename: field,
      })))
    return clipdropRequest(context.auth, String(props.path), {
      method,
      query: jsonObject(props.query, 'Query Parameters'),
      body: form,
      accept: String(props.accept || '*/*'),
    })
  },
})

const asyncUpscaleStatusChanged = createTrigger({
  name: 'async_upscale_status_changed',
  displayName: 'Async Upscale Status Changed',
  description: 'Poll a Clipdrop async upscale task and emit when its status changes.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    taskId: Property.ShortText({ displayName: 'Task ID', required: true }),
  },
  sampleData: {
    status: 'queued',
    position: 1,
    eta: 1780000000000,
  },
  async onEnable(context) {
    await context.store.put('lastStatus', null)
  },
  async onDisable() {},
  async run(context) {
    const props = context.propsValue as JsonRecord
    const response = await clipdropRequest(context.auth, taskIdPath('/async-tasks/v1/task-status', props.taskId), { accept: 'application/json' })
    const status = statusOf(response)
    const lastStatus = await context.store.get('lastStatus')
    if (!status || lastStatus === status) return []
    await context.store.put('lastStatus', status)
    return [response]
  },
})

function terminalTaskTrigger(name: string, displayName: string, description: string, statuses: string[]) {
  return createTrigger({
    name,
    displayName,
    description,
    type: TriggerStrategy.POLLING,
    requireAuth: true,
    props: {
      taskId: Property.ShortText({ displayName: 'Task ID', required: true }),
    },
    sampleData: {
      status: statuses[0],
    },
    async onEnable(context) {
      await context.store.put('delivered', false)
    },
    async onDisable() {},
    async run(context) {
      const delivered = Boolean(await context.store.get('delivered'))
      if (delivered) return []
      const props = context.propsValue as JsonRecord
      const response = await clipdropRequest(context.auth, taskIdPath('/async-tasks/v1/task-status', props.taskId), { accept: 'application/json' })
      if (!statuses.includes(statusOf(response))) return []
      await context.store.put('delivered', true)
      return [response]
    },
  })
}

const asyncUpscaleCompleted = terminalTaskTrigger(
  'async_upscale_completed',
  'Async Upscale Completed',
  'Triggers once when a selected Clipdrop async upscale task completes.',
  ['completed'],
)

const asyncUpscaleFailed = terminalTaskTrigger(
  'async_upscale_failed',
  'Async Upscale Failed',
  'Triggers once when a selected Clipdrop async upscale task fails.',
  ['failed'],
)

export const clipdrop = createPiece({
  displayName: 'Clipdrop',
  description: 'Generate and edit images with Clipdrop APIs by Jasper, including cleanup, background removal, text removal, uncrop, text-to-image, and upscaling.',
  logoUrl: 'https://weavz.io/integrations/clipdrop.svg',
  authors: [],
  categories: [PieceCategory.ARTIFICIAL_INTELLIGENCE, PieceCategory.CONTENT_AND_FILES],
  auth: PieceAuth.SecretText({
    displayName: 'Clipdrop API Key',
    description: 'Clipdrop API key sent as the x-api-key header.',
    required: true,
  }),
  actions: [
    cleanupImage,
    removeBackground,
    removeText,
    replaceBackground,
    textToImage,
    uncropImage,
    upscaleImage,
    startAsyncUpscale,
    getAsyncTaskStatus,
    getAsyncTaskResult,
    downloadAsyncTaskResult,
    customApiCall,
  ],
  triggers: [
    asyncUpscaleStatusChanged,
    asyncUpscaleCompleted,
    asyncUpscaleFailed,
  ],
})
